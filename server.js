#!/usr/bin/env node
/* ChartCadet local server — serves the app and proxies Gemini requests so the API key
   never reaches the browser. Zero dependencies: run `node server.js`.
   Configuration comes from environment variables or a .env file next to this script:
     GEMINI_API_KEY   required for AI (https://aistudio.google.com/apikey)
     GEMINI_MODEL     optional, default gemini-helium
     PORT             optional, default 8080 (when set, as on hosting platforms, HOST defaults to 0.0.0.0)
     HOST             optional, default 127.0.0.1 (or 0.0.0.0 when PORT is set)
     AI_RATE_LIMIT    optional, max AI requests per IP per 10 minutes, default 30 (0 = unlimited)
     FREE_NOTES_LIMIT optional, free note generations per IP, default 5 (0 = unlimited)
     TRIAL_STORE      optional, file used to persist trial counts, default .trial-usage.json ("memory" = no file)
*/
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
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
const PUBLIC_FILES = new Set(['index.html', 'styles.css', 'app.js', 'parser.js', 'privacy.js', 'pdf.js', 'gemini.js', 'i18n.js', 'README.md']);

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
const AI_ENDPOINTS = new Set(['/api/structure', '/api/guide', '/api/extract']);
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
const TRIAL_DEFAULT_LIMIT = 5;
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

function trialBlocked(res, info) {
  sendJson(res, 429, {
    error: 'Demo trial complete — you have used all ' + info.limit + ' free notes.',
    code: 'trial-exhausted',
    trial: info
  });
  return false;
}

/* mode: 'consume' counts one note generation, 'extract' only checks notes remain,
   'guide' also allows the guide for a note that was already counted. */
function checkTrial(req, res, mode) {
  const limit = freeNotesLimit();
  if (!limit) return true;
  const ip = clientIp(req);
  const info = trialFor(ip);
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
    language: language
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

  if (!checkTrial(req, res, 'consume')) return;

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

  if (!checkTrial(req, res, 'guide')) return;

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
  if (!checkTrial(req, res, 'extract')) return;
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
      return sendJson(res, 200, trialFor(clientIp(req)));
    }
    if (req.method === 'POST' && AI_ENDPOINTS.has(pathname)) {
      if (!checkRateLimit(req, res)) return;
      if (pathname === '/api/structure') { handleStructure(req, res); return; }
      if (pathname === '/api/guide') { handleGuide(req, res); return; }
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
