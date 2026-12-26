#!/usr/bin/env node
/* ChartCadet local server — serves the app and proxies Gemini requests so the API key
   never reaches the browser. Zero dependencies: run `node server.js`.
   Configuration comes from environment variables or a .env file next to this script:
     GEMINI_API_KEY   required for AI (https://aistudio.google.com/apikey)
     GEMINI_MODEL     optional, default gemini-helium
     PORT             optional, default 8080 (when set, as on hosting platforms, HOST defaults to 0.0.0.0)
     HOST             optional, default 127.0.0.1 (or 0.0.0.0 when PORT is set)
     AI_RATE_LIMIT    optional, max AI requests per IP per 10 minutes, default 30 (0 = unlimited)
     FREE_NOTES_LIMIT optional, free note generations per IP, default 15 (0 = unlimited)
     TRIAL_STORE      optional, file used to persist trial counts, default .trial-usage.json ("memory" = no file;
                      ignored for counting when Supabase is configured — counts live in the `trial` table then)
*/
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Gemini = require('./gemini.js');
const Privacy = require('./privacy.js');

const ROOT = __dirname;

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  try {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach(function (line) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) return;
      let val = m[2];
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (!(m[1] in process.env)) process.env[m[1]] = val;
    });
  } catch (e) {
    console.warn('Could not read .env:', e.message);
  }
}
loadDotEnv();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

// Only these files are served. .env, server.js, tests and everything else stay private.
const PUBLIC_FILES = new Set(['index.html', 'faq.html', 'styles.css', 'app.js', 'parser.js', 'privacy.js', 'pdf.js', 'office.js', 'gemini.js', 'i18n.js', 'README.md']);

function sendJson(res, status, obj) {
  res.writeHead(status, withSecurityHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
  res.end(JSON.stringify(obj));
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', function (c) {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        const err = new Error('Request body is too large.');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', function () {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (e) {
      if (done) return;
      done = true;
      reject(e);
    });
  });
}

const NO_KEY_ERROR = 'No GEMINI_API_KEY is configured on the server. Add it to .env and restart, or enter a key in AI settings in the app.';
const DEFAULT_BODY_LIMIT = 1024 * 1024;
// 18 MB of raw attachments become ~24 MB of base64 inside JSON, plus envelope overhead.
const EXTRACT_BODY_LIMIT = 27 * 1024 * 1024;
const MAX_ATTACHMENTS = 6;
const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 18 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);

/* ---------- per-IP rate limit to protect the server's Gemini key on a shared demo ---------- */
const RATE_WINDOW_MS = 10 * 60 * 1000;
const AI_ENDPOINTS = new Set(['/api/structure', '/api/guide', '/api/extract', '/api/ask']);
const rateBuckets = new Map();

function aiRateLimit() {
  const raw = process.env.AI_RATE_LIMIT;
  if (raw === undefined || raw === '') return 30;
  const n = parseInt(raw, 10);
  return isNaN(n) || n < 0 ? 30 : n; // 0 disables the limit
}

function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim().slice(0, 64);
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    // Proxies append the real peer address on the right, so use the last entry: a client can
    // send its own X-Forwarded-For prefix but cannot control what the proxy appends.
    const parts = xff.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (parts.length) return parts[parts.length - 1].slice(0, 64);
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkRateLimit(req, res) {
  const limit = aiRateLimit();
  if (!limit) return true;
  const now = Date.now();
  const ip = clientIp(req);
  let bucket = rateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
    rateBuckets.set(ip, bucket);
    if (rateBuckets.size > 5000) {
      for (const [key, b] of rateBuckets) { if (now >= b.resetAt) rateBuckets.delete(key); }
    }
  }
  if (bucket.count >= limit) {
    const retry = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.writeHead(429, withSecurityHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(retry)
    }));
    res.end(JSON.stringify({
      error: 'Too many AI requests from this network — please wait a few minutes and try again.',
      code: 'rate-limited'
    }));
    return false;
  }
  bucket.count++;
  return true;
}

/* ---------- demo trial: 5 free notes per visitor IP, enforced server-side so incognito
   windows or cleared browser storage don't reset it ---------- */
const TRIAL_DEFAULT_LIMIT = 15;
const trialUsage = new Map(); // ip -> { used, updatedAt }
const guideGrants = new Map(); // ip -> guides still allowed for notes already counted
let trialLoaded = false;

function freeNotesLimit() {
  const raw = process.env.FREE_NOTES_LIMIT;
  if (raw === undefined || raw === '') return TRIAL_DEFAULT_LIMIT;
  const n = parseInt(raw, 10);
  return isNaN(n) || n < 0 ? TRIAL_DEFAULT_LIMIT : n; // 0 disables the trial limit
}

function trialStorePath() {
  return process.env.TRIAL_STORE || path.join(ROOT, '.trial-usage.json');
}

function loadTrialUsage() {
  if (trialLoaded) return;
  trialLoaded = true;
  const file = trialStorePath();
  if (file === 'memory') return;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const ips = raw && typeof raw === 'object' && raw.ips ? raw.ips : {};
    Object.keys(ips).forEach(function (ip) {
      const rec = ips[ip];
      const used = typeof rec === 'number' ? rec : (rec && Number(rec.used)) || 0;
      if (used > 0) trialUsage.set(ip, { used: used, updatedAt: (rec && rec.updatedAt) || Date.now() });
    });
  } catch (e) { /* first run or unreadable store: start empty */ }
}

function saveTrialUsage() {
  const file = trialStorePath();
  if (file === 'memory') return;
  try {
    const ips = {};
    for (const [ip, rec] of trialUsage) ips[ip] = rec;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, ips: ips }));
    fs.renameSync(tmp, file);
  } catch (e) { /* best effort — keep counting in memory */ }
}

function trialFor(ip) {
  loadTrialUsage();
  const limit = freeNotesLimit();
  const rec = trialUsage.get(ip);
  const used = rec ? rec.used : 0;
  return { limit: limit, used: used, remaining: limit ? Math.max(0, limit - used) : 0 };
}

/* Render's disk is ephemeral, so a file-only counter resets on every restart or spin-down.
   When Supabase is configured the count is kept in the `trial` table instead (keyed by a
   hash of the IP, never the raw address); the file stays as the offline fallback. */
function trialKey(ip) {
  return crypto.createHash('sha256').update('chartcadet-trial:' + String(ip || '')).digest('hex');
}

async function trialForIp(ip) {
  const local = trialFor(ip);
  if (!sbEnabled()) return local;
  const limit = freeNotesLimit();
  let used = local.used;
  try {
    const rows = await sb('trial?ip=eq.' + encodeURIComponent(trialKey(ip)) + '&select=used');
    const dbUsed = rows && rows[0] ? (Number(rows[0].used) || 0) : 0;
    if (dbUsed >= used) used = dbUsed;
    else {
      await sb('trial', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { ip: trialKey(ip), used: used, updated_at: new Date().toISOString() } });
    }
    if (used !== local.used) { trialUsage.set(ip, { used: used, updatedAt: Date.now() }); saveTrialUsage(); }
  } catch (e) { /* Supabase unreachable: fall back to the local count */ }
  return { limit: limit, used: used, remaining: limit ? Math.max(0, limit - used) : 0 };
}

async function saveTrialToDb(ip, used) {
  if (!sbEnabled()) return;
  try {
    await sb('trial', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { ip: trialKey(ip), used: used, updated_at: new Date().toISOString() } });
  } catch (e) { /* best effort — the local mirror still holds the count */ }
}

function trialBlocked(res, info) {
  sendJson(res, 429, {
    error: 'Demo trial complete — you have used all ' + info.limit + ' free notes.',
    code: 'trial-exhausted',
    trial: info
  });
  return false;
}

/* ---------- access codes: unlimited notes + server-saved history for people given a code.
   Codes live in a small Supabase (PostgREST) project; without SUPABASE_URL / SUPABASE_SERVICE_KEY
   every code feature is simply off and the site behaves exactly like the 5-note demo trial. ---------- */

const CODE_DEFAULT_MONTHLY_LIMIT = 130;
const CODE_DEFAULT_DEVICES = 2;
const CODE_DEFAULT_HOURLY = 15;
const DAILY_DEFAULT_CAP = 300;
const MAX_NOTE_BYTES = 900000;

function sbEnabled() {
  return !!(String(process.env.SUPABASE_URL || '').trim() && String(process.env.SUPABASE_SERVICE_KEY || '').trim());
}

function envPositiveInt(name, dflt) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return dflt;
  const n = parseInt(raw, 10);
  return isNaN(n) || n <= 0 ? dflt : n;
}

async function sb(path, opts) {
  opts = opts || {};
  const base = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_KEY || '').trim();
  const r = await fetch(base + '/rest/v1/' + path, {
    method: opts.method || 'GET',
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      Prefer: opts.prefer || 'return=representation'
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await r.text();
  if (!r.ok) {
    const err = new Error('Supabase ' + r.status + ': ' + text.slice(0, 200));
    err.status = r.status;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

function requestCode(req) {
  const h = req.headers['x-access-code'];
  if (typeof h === 'string' && h.trim()) return h.trim().toUpperCase().slice(0, 40);
  const m = /[?&]code=([^&]+)/.exec(req.url || '');
  if (m) {
    try { return decodeURIComponent(m[1]).trim().toUpperCase().slice(0, 40); } catch (e) { /* malformed */ }
  }
  return '';
}

function requestDevice(req, body) {
  const h = req.headers['x-device-id'];
  if (typeof h === 'string' && h.trim()) return h.trim().slice(0, 64);
  const m = /[?&]device=([^&]+)/.exec(req.url || '');
  if (m) {
    try { return decodeURIComponent(m[1]).trim().slice(0, 64); } catch (e) { /* malformed */ }
  }
  if (body && typeof body.device === 'string' && body.device.trim()) return body.device.trim().slice(0, 64);
  return '';
}

function todayStr() { return new Date().toISOString().slice(0, 10); }

async function codeRow(code) {
  const rows = await sb('codes?code=eq.' + encodeURIComponent(code) + '&select=*');
  return rows && rows[0] ? rows[0] : null;
}

function codeUsedThisPeriod(c, period) {
  return c.used_period === period ? (Number(c.used) || 0) : 0;
}

const CODE_ERRORS = {
  'code-invalid': [403, 'That code is not valid. Check it for typos, or message me.'],
  'code-expired': [403, 'This code has expired — message me to renew it.'],
  'device-limit': [403, 'This code is already active on 2 devices — message me for a reset.'],
  'code-limit': [429, 'Monthly fair-use limit reached — message me to raise it.'],
  'code-hourly': [429, 'Too many notes from this code in the last hour — wait a bit and try again.'],
  'daily-cap': [503, 'ChartCadet is at capacity today — try again tomorrow.'],
  'code-store': [503, 'Access codes are not available right now — try again in a minute.']
};

function codeBlocked(res, reason) {
  const pair = CODE_ERRORS[reason] || CODE_ERRORS['code-store'];
  sendJson(res, pair[0], { error: pair[1], code: reason });
  return false;
}

const codeHourBuckets = new Map(); // code -> { count, resetAt }

function codeHourlyOk(code) {
  const limit = envPositiveInt('CODE_HOURLY', CODE_DEFAULT_HOURLY);
  const now = Date.now();
  let bucket = codeHourBuckets.get(code);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + 3600 * 1000 };
    codeHourBuckets.set(code, bucket);
    if (codeHourBuckets.size > 5000) {
      for (const [key, b] of codeHourBuckets) { if (now >= b.resetAt) codeHourBuckets.delete(key); }
    }
  }
  if (bucket.count >= limit) return false;
  bucket.count++;
  return true;
}

async function registerCodeDevice(code, device) {
  if (!device) return { ok: true };
  const known = await sb('devices?code=eq.' + encodeURIComponent(code) + '&device_id=eq.' + encodeURIComponent(device) + '&select=device_id');
  const nowIso = new Date().toISOString();
  if (known && known.length) {
    sb('devices?code=eq.' + encodeURIComponent(code) + '&device_id=eq.' + encodeURIComponent(device),
      { method: 'PATCH', prefer: 'return=minimal', body: { last_seen: nowIso } }).catch(function () {});
    return { ok: true };
  }
  const all = await sb('devices?code=eq.' + encodeURIComponent(code) + '&select=device_id');
  if ((all ? all.length : 0) >= envPositiveInt('CODE_DEVICES', CODE_DEFAULT_DEVICES)) return { ok: false };
  await sb('devices', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { code: code, device_id: device } });
  return { ok: true };
}

async function bumpGlobalDaily() {
  const day = todayStr();
  const rows = await sb('daily?day=eq.' + day + '&select=*');
  const cur = rows && rows[0] ? (Number(rows[0].notes) || 0) : 0;
  await sb('daily', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { day: day, notes: cur + 1 } });
}

/* Returns true when the request may use AI under this code; sends the error response otherwise. */
async function checkCodeAccess(req, res, code, mode) {
  let c;
  try { c = await codeRow(code); } catch (e) { return codeBlocked(res, 'code-store'); }
  if (!c || c.active === false) return codeBlocked(res, 'code-invalid');
  if (String(c.expires_on || '') < todayStr()) return codeBlocked(res, 'code-expired');
  const period = todayStr().slice(0, 7);
  const used = codeUsedThisPeriod(c, period);
  const limit = Number(c.monthly_limit) || CODE_DEFAULT_MONTHLY_LIMIT;
  if (used >= limit) return codeBlocked(res, 'code-limit');
  if (mode === 'consume') {
    if (!codeHourlyOk(code)) return codeBlocked(res, 'code-hourly');
    try {
      const dev = await registerCodeDevice(code, requestDevice(req));
      if (!dev.ok) return codeBlocked(res, 'device-limit');
      const rows = await sb('daily?day=eq.' + todayStr() + '&select=*');
      const dailyUsed = rows && rows[0] ? (Number(rows[0].notes) || 0) : 0;
      if (dailyUsed >= envPositiveInt('DAILY_NOTE_CAP', DAILY_DEFAULT_CAP)) return codeBlocked(res, 'daily-cap');
      await sb('codes?code=eq.' + encodeURIComponent(code), { method: 'PATCH', prefer: 'return=minimal', body: { used: used + 1, used_period: period } });
      await bumpGlobalDaily();
    } catch (e) { return codeBlocked(res, 'code-store'); }
  }
  return true;
}

async function handleCodeTrial(req, res, code) {
  if (!sbEnabled()) return sendJson(res, 503, { error: 'Access codes are not configured on this server.', code: 'code-store' });
  try {
    const c = await codeRow(code);
    if (!c || c.active === false) return sendJson(res, 403, { error: CODE_ERRORS['code-invalid'][1], code: 'code-invalid' });
    if (String(c.expires_on || '') < todayStr()) return sendJson(res, 403, { error: CODE_ERRORS['code-expired'][1], code: 'code-expired' });
    const dev = await registerCodeDevice(code, requestDevice(req));
    if (!dev.ok) return sendJson(res, 403, { error: CODE_ERRORS['device-limit'][1], code: 'device-limit' });
    const period = todayStr().slice(0, 7);
    return sendJson(res, 200, {
      plan: 'code',
      unlimited: true,
      label: c.label || '',
      limit: Number(c.monthly_limit) || CODE_DEFAULT_MONTHLY_LIMIT,
      used: codeUsedThisPeriod(c, period),
      remaining: null,
      expires_on: c.expires_on
    });
  } catch (e) {
    return sendJson(res, 503, { error: CODE_ERRORS['code-store'][1], code: 'code-store' });
  }
}

/* ---------- saved notes for code holders (survive a cleared browser or a new device) ---------- */

function cleanSectionList(arr) {
  return (Array.isArray(arr) ? arr : [])
    .map(function (x) { return scrubText(String(x == null ? '' : x)).trim(); })
    .filter(Boolean)
    .slice(0, 60);
}

function noteToRow(code, payload, req) {
  const id = String(payload.id || '').trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(id)) return null;
  const sectionsIn = payload.sections && typeof payload.sections === 'object' ? payload.sections : {};
  const sections = {};
  ['S', 'O', 'A', 'P'].forEach(function (k) { sections[k] = cleanSectionList(sectionsIn[k]); });
  const notes = scrubText(typeof payload.notes === 'string' ? payload.notes : '').slice(0, 30000);
  let guide = payload.guide && typeof payload.guide === 'object' ? payload.guide : null;
  try { if (guide && JSON.stringify(guide).length > 400000) guide = null; } catch (e) { guide = null; }
  let engine = payload.engine && typeof payload.engine === 'object' ? payload.engine : null;
  try { if (engine && JSON.stringify(engine).length > 2000) engine = null; } catch (e) { engine = null; }
  const meta = {
    age: String(payload.age || '').slice(0, 8),
    visitType: String(payload.visitType || '').slice(0, 60),
    location: scrubText(String(payload.location || '')).slice(0, 80),
    language: String(payload.language || '').slice(0, 40),
    caseId: String(payload.caseId || '').slice(0, 24),
    demographics: payload.demographics && typeof payload.demographics === 'object'
      ? { age: String(payload.demographics.age || '').slice(0, 8), sex: String(payload.demographics.sex || '').slice(0, 12) } : null,
    engine: engine,
    notes: notes
  };
  const savedMs = typeof payload.savedAt === 'string' ? Date.parse(payload.savedAt) : NaN;
  const savedAt = isNaN(savedMs) ? new Date().toISOString() : new Date(savedMs).toISOString();
  const a = sections.A || [];
  const s = sections.S || [];
  const title = String(a[0] || s[0] || 'Saved note').replace(/^•\s*/, '').slice(0, 120);
  const usage = payload.usage && typeof payload.usage === 'object' ? payload.usage : null;
  const row = {
    id: id,
    code: code,
    created_at: savedAt,
    title: title,
    preview: notes.slice(0, 160),
    sections: sections,
    guide: guide,
    meta: meta,
    tokens_in: usage && typeof usage.input === 'number' && isFinite(usage.input) ? Math.round(usage.input) : null,
    tokens_out: usage && typeof usage.output === 'number' && isFinite(usage.output) ? Math.round(usage.output) : null,
    ip: clientIp(req),
    device_id: requestDevice(req, payload) || null
  };
  try { if (JSON.stringify(row).length > MAX_NOTE_BYTES) return null; } catch (e) { return null; }
  return row;
}

function noteFromRow(row) {
  const meta = row && row.meta && typeof row.meta === 'object' ? row.meta : {};
  return {
    id: row.id,
    savedAt: row.created_at || null,
    age: meta.age || '',
    visitType: meta.visitType || 'New visit',
    location: meta.location || '',
    language: meta.language || 'English',
    caseId: meta.caseId || '',
    notes: meta.notes || '',
    demographics: meta.demographics || { age: meta.age || '', sex: '' },
    engine: meta.engine || null,
    guide: row.guide || null,
    sections: row.sections || { S: [], O: [], A: [], P: [] },
    savedOnServer: true
  };
}

async function handleNotes(req, res) {
  const code = requestCode(req);
  if (!code) return sendJson(res, 400, { error: 'Missing access code.', code: 'no-code' });
  if (!sbEnabled()) return sendJson(res, 503, { error: 'Saved notes are not configured on this server.', code: 'code-store' });
  try {
    const c = await codeRow(code);
    if (!c || c.active === false) return sendJson(res, 403, { error: CODE_ERRORS['code-invalid'][1], code: 'code-invalid' });
    // Reading and deleting stay allowed after a code expires: old notes must never be lost.
    if (req.method === 'GET') {
      const rows = await sb('notes?code=eq.' + encodeURIComponent(code) + '&order=created_at.desc&limit=200&select=*');
      return sendJson(res, 200, { notes: (rows || []).map(noteFromRow) });
    }
    if (req.method === 'DELETE') {
      const m = /[?&]id=([^&]+)/.exec(req.url || '');
      let id = '';
      try { id = m ? decodeURIComponent(m[1]).slice(0, 80) : ''; } catch (e) { id = ''; }
      if (!id) return sendJson(res, 400, { error: 'Missing note id.', code: 'bad-request' });
      await sb('notes?id=eq.' + encodeURIComponent(id) + '&code=eq.' + encodeURIComponent(code), { method: 'DELETE', prefer: 'return=minimal' });
      return sendJson(res, 200, { ok: true });
    }
    const payload = await readJsonPayload(req, res, DEFAULT_BODY_LIMIT);
    if (!payload) return;
    const row = noteToRow(code, payload, req);
    if (!row) return sendJson(res, 400, { error: 'That note could not be saved (invalid or too large).', code: 'bad-request' });
    await sb('notes', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: row });
    return sendJson(res, 200, { ok: true, id: row.id });
  } catch (e) {
    return sendJson(res, 503, { error: CODE_ERRORS['code-store'][1], code: 'code-store' });
  }
}

/* mode: 'consume' counts one note generation, 'extract' only checks notes remain,
   'guide' also allows the guide for a note that was already counted. */
async function checkTrial(req, res, mode) {
  const code = requestCode(req);
  if (code) {
    if (!sbEnabled()) return codeBlocked(res, 'code-store');
    return checkCodeAccess(req, res, code, mode);
  }
  const limit = freeNotesLimit();
  if (!limit) return true;
  const ip = clientIp(req);
  const info = await trialForIp(ip);
  if (mode === 'guide') {
    if (info.used < limit) return true;
    const grants = guideGrants.get(ip) || 0;
    if (grants > 0) { guideGrants.set(ip, grants - 1); return true; }
    return trialBlocked(res, info);
  }
  if (info.used >= limit) return trialBlocked(res, info);
  if (mode === 'extract') return true;
  trialUsage.set(ip, { used: info.used + 1, updatedAt: Date.now() });
  guideGrants.set(ip, (guideGrants.get(ip) || 0) + 1);
  if (trialUsage.size > 20000) {
    const cutoff = Date.now() - 180 * 24 * 3600 * 1000;
    for (const [key, rec] of trialUsage) { if (rec.updatedAt < cutoff) trialUsage.delete(key); }
  }
  saveTrialUsage();
  await saveTrialToDb(ip, info.used + 1);
  return true;
}

async function readJsonPayload(req, res, limit) {
  try {
    const parsed = JSON.parse((await readBody(req, limit || DEFAULT_BODY_LIMIT)) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    sendJson(res, e.statusCode || 400, { error: e.statusCode ? e.message : 'Invalid JSON body.', code: 'bad-request' });
    return null;
  }
}

/* ---------- privacy: the server never forwards names or obvious identifiers ---------- */

function scrubText(value) {
  return Privacy.scrub(typeof value === 'string' ? value : '').text;
}

/* Basic hardening headers for every response (no inline scripts, no third-party assets). */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://generativelanguage.googleapis.com; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
};

function withSecurityHeaders(extra) {
  return Object.assign({}, SECURITY_HEADERS, extra || {});
}

/* Keep only the non-identifying patient context fields the prompts use. */
function cleanMeta(meta) {
  meta = meta && typeof meta === 'object' ? meta : {};
  const age = typeof meta.age === 'number' ? String(meta.age) : (typeof meta.age === 'string' ? meta.age : '');
  const location = typeof meta.location === 'string' ? scrubText(meta.location).trim().slice(0, 80) : '';
  const rawLang = typeof meta.language === 'string' ? meta.language.trim() : '';
  const language = (Gemini.LANGUAGES || []).indexOf(rawLang) >= 0 ? rawLang : '';
  return {
    age: age.slice(0, 8),
    visitType: typeof meta.visitType === 'string' ? meta.visitType.slice(0, 60) : '',
    location: location,
    language: language,
    previousContext: typeof meta.previousContext === 'string' ? scrubText(meta.previousContext).trim().slice(0, 12000) : ''
  };
}

function cleanSoap(soap) {
  if (!soap || typeof soap !== 'object') return null;
  const out = {};
  ['S', 'O', 'A', 'P'].forEach(function (k) {
    const arr = Array.isArray(soap[k]) ? soap[k] : (soap[k] ? [soap[k]] : []);
    out[k] = arr.slice(0, 40).map(function (x) { return scrubText(String(x == null ? '' : x)).trim(); }).filter(Boolean);
  });
  return out;
}

function handleGeminiError(res, e) {
  return sendJson(res, e && e.code === 'timeout' ? 504 : 502, {
    error: (e && e.message) || 'Gemini request failed.',
    code: (e && e.code) || 'server'
  });
}

async function handleStructure(req, res) {
  const payload = await readJsonPayload(req, res);
  if (!payload) return;
  const notes = scrubText(typeof payload.notes === 'string' ? payload.notes : '').trim();
  if (!notes) return sendJson(res, 400, { error: 'Type some rough notes first.', code: 'empty' });

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return sendJson(res, 503, { error: NO_KEY_ERROR, code: 'no-key' });

  if (!(await checkTrial(req, res, 'consume'))) return;

  const model = (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();
  try {
    const result = await Gemini.structure({
      notes: notes,
      meta: cleanMeta(payload.meta),
      apiKey: apiKey,
      model: model,
      apiBase: process.env.GEMINI_API_BASE || undefined
    });
    return sendJson(res, 200, result);
  } catch (e) {
    return handleGeminiError(res, e);
  }
}

async function handleGuide(req, res) {
  const payload = await readJsonPayload(req, res);
  if (!payload) return;
  const notes = scrubText(typeof payload.notes === 'string' ? payload.notes : '').trim();
  if (!notes) return sendJson(res, 400, { error: 'Type some rough notes first.', code: 'empty' });

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return sendJson(res, 503, { error: NO_KEY_ERROR, code: 'no-key' });

  if (!(await checkTrial(req, res, 'guide'))) return;

  const model = (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();
  try {
    const result = await Gemini.guide({
      notes: notes,
      meta: cleanMeta(payload.meta),
      soap: cleanSoap(payload.soap),
      apiKey: apiKey,
      model: model,
      apiBase: process.env.GEMINI_API_BASE || undefined
    });
    return sendJson(res, 200, result);
  } catch (e) {
    return handleGeminiError(res, e);
  }
}

async function handleAsk(req, res) {
  const payload = await readJsonPayload(req, res);
  if (!payload) return;
  const question = scrubText(typeof payload.question === 'string' ? payload.question : '').trim().slice(0, 1000);
  const context = scrubText(typeof payload.context === 'string' ? payload.context : '').trim().slice(0, 12000);
  if (!question) return sendJson(res, 400, { error: 'Type a question first.', code: 'empty' });
  if (!context) return sendJson(res, 400, { error: 'This case has no notes to answer from yet.', code: 'empty' });

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return sendJson(res, 503, { error: NO_KEY_ERROR, code: 'no-key' });

  if (!(await checkTrial(req, res, 'consume'))) return;

  const model = (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();
  try {
    const result = await Gemini.ask({
      question: question,
      context: context,
      meta: cleanMeta(payload.meta),
      apiKey: apiKey,
      model: model,
      apiBase: process.env.GEMINI_API_BASE || undefined
    });
    return sendJson(res, 200, result);
  } catch (e) {
    return handleGeminiError(res, e);
  }
}

async function handleExtract(req, res) {
  const payload = await readJsonPayload(req, res, EXTRACT_BODY_LIMIT);
  if (!payload) return;
  const list = Array.isArray(payload.attachments) ? payload.attachments : [];
  if (!list.length) return sendJson(res, 400, { error: 'Attach an image or PDF first.', code: 'empty' });
  if (list.length > MAX_ATTACHMENTS) return sendJson(res, 400, { error: 'Too many attachments (maximum ' + MAX_ATTACHMENTS + ').', code: 'bad-request' });

  const attachments = [];
  let total = 0;
  for (const raw of list) {
    const mime = String((raw && raw.mimeType) || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_ATTACHMENT_MIME.has(mime)) {
      return sendJson(res, 400, { error: 'Unsupported attachment type' + (mime ? ' (' + mime + ')' : '') + '. Use a JPG, PNG, WEBP or HEIC image, or a PDF.', code: 'bad-request' });
    }
    const data = typeof (raw && raw.data) === 'string' ? raw.data.replace(/^data:[^,]*,/, '') : '';
    if (!data || !/^[A-Za-z0-9+/=\r\n]+$/.test(data)) {
      return sendJson(res, 400, { error: 'Attachment data is missing or not valid base64.', code: 'bad-request' });
    }
    const bytes = Math.floor(data.length * 3 / 4);
    if (bytes > MAX_ATTACHMENT_BYTES) return sendJson(res, 413, { error: 'That file is too large (maximum 12 MB per attachment).', code: 'too-large' });
    total += bytes;
    if (total > MAX_TOTAL_BYTES) return sendJson(res, 413, { error: 'The attachments are too large together (maximum 18 MB in total).', code: 'too-large' });
    attachments.push({
      kind: mime === 'application/pdf' ? 'document' : 'image',
      mimeType: mime,
      data: data,
      name: typeof (raw && raw.name) === 'string' ? raw.name.slice(0, 120) : ''
    });
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return sendJson(res, 503, { error: NO_KEY_ERROR, code: 'no-key' });
  if (!(await checkTrial(req, res, 'extract'))) return;
  const model = (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();
  try {
    const result = await Gemini.extract({
      attachments: attachments,
      hint: scrubText(typeof payload.hint === 'string' ? payload.hint : ''),
      apiKey: apiKey,
      model: model,
      apiBase: process.env.GEMINI_API_BASE || undefined
    });
    // Defense in depth: never return identifiers from the transcription either.
    if (result && typeof result.text === 'string') result.text = scrubText(result.text);
    return sendJson(res, 200, result);
  } catch (e) {
    return handleGeminiError(res, e);
  }
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { rel = '/'; }
  if (rel === '/' || rel === '') rel = '/index.html';
  const name = rel.replace(/^\/+/, '');
  if (!PUBLIC_FILES.has(name)) {
    res.writeHead(404, withSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end('Not found');
    return;
  }
  fs.readFile(path.join(ROOT, name), function (err, buf) {
    if (err) {
      res.writeHead(404, withSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Not found');
      return;
    }
    res.writeHead(200, withSecurityHeaders({
      'Content-Type': MIME[path.extname(name).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    }));
    if (req.method === 'HEAD') res.end(); else res.end(buf);
  });
}

function createServer() {
  return http.createServer(function (req, res) {
    const pathname = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && pathname === '/api/health') {
      const key = (process.env.GEMINI_API_KEY || '').trim();
      return sendJson(res, 200, {
        ok: true,
        aiConfigured: !!key,
        model: key ? (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim() : ''
      });
    }
    if (req.method === 'GET' && pathname === '/api/trial') {
      const code = requestCode(req);
      if (code) { handleCodeTrial(req, res, code); return; }
      trialForIp(clientIp(req)).then(function (info) { sendJson(res, 200, info); });
      return;
    }
    if (pathname === '/api/notes' && (req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE')) {
      handleNotes(req, res);
      return;
    }
    if (req.method === 'POST' && AI_ENDPOINTS.has(pathname)) {
      if (!checkRateLimit(req, res)) return;
      if (pathname === '/api/structure') { handleStructure(req, res); return; }
      if (pathname === '/api/guide') { handleGuide(req, res); return; }
      if (pathname === '/api/ask') { handleAsk(req, res); return; }
      handleExtract(req, res);
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
      return;
    }
    res.writeHead(405, withSecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end('Method not allowed');
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  // Hosting platforms (Render, Railway, Fly, etc.) set PORT and expect the app on all interfaces.
  const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const server = createServer();
  server.listen(port, host, function () {
    const key = (process.env.GEMINI_API_KEY || '').trim();
    const model = (process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();
    const open = host === '0.0.0.0' || host === '::';
    console.log('ChartCadet is running at http://' + (open ? 'localhost' : host) + ':' + port +
      (open ? '  (listening on all network interfaces — share using this PC\'s IP or a tunnel)' : ''));
    if (key) {
      console.log('Gemini: connected via server key (model: ' + model + '). Rate limit: ' +
        (aiRateLimit() ? aiRateLimit() + ' AI requests per IP per 10 min' : 'off') + '.');
    } else {
      console.log('Gemini: no GEMINI_API_KEY set. Copy .env.example to .env and add your key, then restart —');
      console.log('        or open the app and paste a key under "AI: Built-in" in the top bar.');
    }
  });
}

module.exports = { createServer: createServer, loadDotEnv: loadDotEnv };
