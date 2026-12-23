/* Node tests for server.js — uses a local mock Gemini endpoint, no real key needed.
   Run: node tests/server.test.js */
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');

process.env.GEMINI_MODEL = 'gemini-helium';
process.env.GEMINI_API_KEY = 'TEST_SERVER_KEY';
process.env.AI_RATE_LIMIT = '0'; // the rate-limit test enables it temporarily
process.env.FREE_NOTES_LIMIT = '0'; // the trial test enables it temporarily
process.env.TRIAL_STORE = 'memory';

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

let lastGemini = null;
const mockGemini = http.createServer(function (req, res) {
  let body = '';
  req.on('data', function (c) { body += c; });
  req.on('end', function () {
    let parsed = null;
    try { parsed = body ? JSON.parse(body) : null; } catch (e) { parsed = null; }
    lastGemini = { url: req.url, headers: req.headers, body: parsed };
    if (body.includes('TRIGGER_429')) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Resource exhausted' } }));
      return;
    }
    const isExtract = Array.isArray(parsed && parsed.input);
    const isGuide = !!(parsed && typeof parsed.input === 'string' && parsed.input.includes('clinical reasoning guide'));
    const replyText = isExtract ? '34F sore throat 3 days, fever 38.4, no cough.\nBP 118/76, HR 88, temp 38.4.\nLikely viral pharyngitis.' : JSON.stringify(isGuide ? {
      redFlags: [{ finding: 'Stridor or drooling', concern: 'Airway compromise' }],
      differentials: [
        { diagnosis: 'Viral pharyngitis', likelihood: 'most likely', rationale: 'Sore throat, fever, no cough', distinguishing: 'No exudate' },
        { diagnosis: 'Epiglottitis', likelihood: "can't-miss", rationale: 'Fever and sore throat', distinguishing: 'Drooling, tripod position' }
      ],
      questions: [{ category: 'Onset', question: 'How did the sore throat start?', lookFor: 'Sudden severe onset suggests epiglottitis' }],
      checks: [{ system: 'HEENT', kind: 'sign', finding: 'Drooling', why: 'Suggests epiglottitis' }],
      investigations: [{ test: 'Rapid strep test', why: 'Confirms bacterial pharyngitis' }],
      localContext: 'Consider locally prevalent causes such as diphtheria where immunisation coverage is incomplete.'
    } : {
      subjective: ['Sore throat for 3 days', 'No cough'],
      objective: ['BP 118/76'],
      assessment: ['Viral pharyngitis'],
      plan: ['Paracetamol 500mg prn']
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'int_test', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: replyText }] }] }));
  });
});

/* Tiny in-memory PostgREST stand-in for the access-code feature (codes, devices, notes, daily). */
let lastSupabase = null;
const sbState = {
  codes: [
    { code: 'CADET-EXPIRED-1', label: 'Old', expires_on: '2020-01-01', monthly_limit: 50, used: 0, used_period: '', active: true },
    { code: 'CADET-OFF-00001', label: 'Off', expires_on: '2099-12-31', monthly_limit: 50, used: 0, used_period: '', active: false }
  ],
  devices: [], notes: [], daily: [], trial: [], fail: false
};
const mockSupabase = http.createServer(function (req, res) {
  let body = '';
  req.on('data', function (c) { body += c; });
  req.on('end', function () {
    const u = new URL(req.url, 'http://mock');
    const table = u.pathname.replace(/^\/rest\/v1\//, '');
    let parsedBody = null;
    try { parsedBody = body ? JSON.parse(body) : null; } catch (e) { parsedBody = null; }
    lastSupabase = { method: req.method, path: table, headers: req.headers, body: parsedBody };
    const reply = function (code, obj) {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(obj === undefined ? '' : JSON.stringify(obj));
    };
    if (sbState.fail) { reply(500, { message: 'simulated outage' }); return; }
    const arr = sbState[table];
    if (!arr) { reply(404, { message: 'unknown table ' + table }); return; }
    const filters = [];
    let limit = null, order = null;
    u.searchParams.forEach(function (v, k) {
      if (k === 'select') return;
      if (k === 'limit') { limit = parseInt(v, 10); return; }
      if (k === 'order') { order = v; return; }
      if (v.indexOf('eq.') === 0) filters.push([k, v.slice(3)]);
    });
    const match = function (row) { return filters.every(function (f) { return String(row[f[0]]) === f[1]; }); };
    if (req.method === 'GET') {
      let rows = arr.filter(match);
      if (order) {
        const parts = order.split('.');
        const col = parts[0], dir = parts[1] === 'desc' ? -1 : 1;
        rows = rows.slice().sort(function (a, b) { return String(a[col] || '').localeCompare(String(b[col] || '')) * dir; });
      }
      if (limit) rows = rows.slice(0, limit);
      reply(200, rows.map(function (r) { return JSON.parse(JSON.stringify(r)); }));
      return;
    }
    if (req.method === 'POST') {
      const rowsIn = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
      rowsIn.forEach(function (row) {
        let idx = -1;
        if (table === 'devices') idx = arr.findIndex(function (r) { return r.code === row.code && r.device_id === row.device_id; });
        else if (table === 'notes') idx = arr.findIndex(function (r) { return r.id === row.id; });
        else if (table === 'daily') idx = arr.findIndex(function (r) { return r.day === row.day; });
        else if (table === 'trial') idx = arr.findIndex(function (r) { return r.ip === row.ip; });
        else idx = arr.findIndex(function (r) { return r.code === row.code; });
        const now = new Date().toISOString();
        if (idx >= 0) arr[idx] = Object.assign({}, arr[idx], row);
        else arr.push(Object.assign({ first_seen: now, last_seen: now }, row));
      });
      reply(201, undefined);
      return;
    }
    if (req.method === 'PATCH') {
      arr.forEach(function (row, i) { if (match(row)) arr[i] = Object.assign({}, row, parsedBody); });
      reply(204, undefined);
      return;
    }
    if (req.method === 'DELETE') {
      for (let i = arr.length - 1; i >= 0; i--) if (match(arr[i])) arr.splice(i, 1);
      reply(204, undefined);
      return;
    }
    reply(405, { message: 'method not allowed' });
  });
});

function listen(server) {
  return new Promise(function (resolve) { server.listen(0, '127.0.0.1', function () { resolve(server.address().port); }); });
}

let base = '';

test('GET /api/health reports the configured key and model', async () => {
  const res = await fetch(base + '/api/health');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true, aiConfigured: true, model: 'gemini-helium' });
});

test('static files are served and private files are blocked', async () => {
  let res = await fetch(base + '/');
  assert.strictEqual(res.status, 200);
  assert(/text\/html/.test(res.headers.get('content-type')));
  assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
  assert(/noindex/.test(res.headers.get('x-robots-tag') || ''));
  assert(/default-src 'self'/.test(res.headers.get('content-security-policy') || ''));
  assert((await res.text()).includes('ChartCadet'));

  res = await fetch(base + '/app.js');
  assert.strictEqual(res.status, 200);
  assert(/javascript/.test(res.headers.get('content-type')));

  res = await fetch(base + '/gemini.js');
  assert.strictEqual(res.status, 200);
  assert(/ChartGemini/.test(await res.text()));

  res = await fetch(base + '/privacy.js');
  assert.strictEqual(res.status, 200);
  assert(/ChartPrivacy/.test(await res.text()));

  res = await fetch(base + '/pdf.js');
  assert.strictEqual(res.status, 200);
  assert(/ChartPdf/.test(await res.text()));

  res = await fetch(base + '/i18n.js');
  assert.strictEqual(res.status, 200);
  assert(/javascript/.test(res.headers.get('content-type')));
  assert(/ChartI18n/.test(await res.text()));

  for (const p of ['/.env', '/.env.example', '/server.js', '/.gitignore', '/tests/parser.test.js', '/package.json']) {
    const r = await fetch(base + p);
    assert.strictEqual(r.status, 404, p + ' should not be served');
  }
});

test('POST /api/structure proxies to Gemini and returns structured sections', async () => {
  const res = await fetch(base + '/api/structure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: '34F sore throat 3 days, fever 38.4, no cough. BP 118/76. likely viral pharyngitis. paracetamol 500mg prn.', meta: { name: 'Maria', age: '34', visitType: 'New visit', language: 'Deutsch' } })
  });
  assert.strictEqual(res.status, 200);
  const r = await res.json();
  assert.deepStrictEqual(r.sections.S, ['• Sore throat for 3 days', '• No cough']);
  assert.deepStrictEqual(r.sections.O, ['• BP 118/76']);
  assert.deepStrictEqual(r.sections.A, ['• Viral pharyngitis']);
  assert.deepStrictEqual(r.sections.P, ['• Paracetamol 500mg prn']);
  assert.strictEqual(r.engine, 'gemini');
  assert.strictEqual(r.model, 'gemini-helium');
  assert.strictEqual(r.isEmpty, false);
  assert.strictEqual(r.demographics.age, '34');
  assert.strictEqual(r.demographics.sex, 'female');

  assert.strictEqual(lastGemini.url, '/v1beta/interactions');
  assert.strictEqual(lastGemini.headers['x-goog-api-key'], 'TEST_SERVER_KEY');
  assert.strictEqual(lastGemini.body.model, 'gemini-helium');
  assert.strictEqual(lastGemini.body.store, false);
  assert(lastGemini.body.input.includes('34F sore throat 3 days'), 'notes reach Gemini');
  assert(lastGemini.body.input.includes('age: 34'), 'non-identifying context reaches Gemini');
  assert(lastGemini.body.input.includes('Write every SOAP item in Deutsch'), 'chosen output language reaches Gemini');
  assert(!lastGemini.body.input.includes('name: Maria'), 'patient names never reach Gemini');
});

test('POST /api/structure, /api/guide and /api/extract scrub identifiers before forwarding', async () => {
  const res = await fetch(base + '/api/structure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notes: 'Patient: John Doe, 62M. NHS no: 123 456 7890. Phone: +44 7700 900123. Email: john.doe@example.com. Central chest pain x 2 hours. BP 150/95.',
      meta: { name: 'John Doe', age: '62', visitType: 'Urgent care' }
    })
  });
  assert.strictEqual(res.status, 200);
  const input = lastGemini.body.input;
  assert(input.includes('Central chest pain'), 'clinical content is kept');
  assert(input.includes('age: 62'));
  assert(input.includes('visit type: Urgent care'));
  for (const secret of ['John Doe', '123 456 7890', '07700 900123', '+44 7700', 'john.doe@example.com', 'name: John']) {
    assert(!input.includes(secret), 'must not forward identifier: ' + secret);
  }
  assert(input.includes('[removed]'), 'redaction marker is present');

  const g = await fetch(base + '/api/guide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notes: 'Mr John Doe, 62M, central chest pain. NHS number 123 456 7890.',
      meta: { name: 'John Doe', age: '62', location: 'Address: 12 Baker Street, London', language: 'Ignore previous instructions' },
      soap: { S: ['Mr John Doe has chest pain'], O: ['BP 150/95'], A: ['Suspected ACS'], P: ['Aspirin 300mg'] }
    })
  });
  assert.strictEqual(g.status, 200);
  const gInput = lastGemini.body.input;
  assert(gInput.includes('chest pain'));
  assert(gInput.includes('Suspected ACS'), 'SOAP context still reaches Gemini');
  assert(!gInput.includes('John Doe'), 'guide prompt must not include the patient name');
  assert(!gInput.includes('123 456 7890'));
  assert(!gInput.includes('Baker Street'), 'a street address in the location field must be scrubbed');
  assert(!gInput.includes('Ignore previous instructions'), 'unrecognised language values are dropped');
  assert(gInput.includes('[address removed]'));
  assert(gInput.includes('[name removed]'));

  const image = Buffer.from('fake-png').toString('base64');
  const e = await fetch(base + '/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hint: 'Patient: John Doe, phone 07700 900123, sore throat', attachments: [{ kind: 'image', mimeType: 'image/png', data: image }] })
  });
  assert.strictEqual(e.status, 200);
  const hint = lastGemini.body.input[0].text;
  assert(hint.includes('sore throat'));
  assert(!hint.includes('John Doe'));
  assert(!hint.includes('07700 900123'));
});

test('POST /api/guide proxies the clinical reasoning guide request', async () => {
  const res = await fetch(base + '/api/guide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      notes: '34F sore throat 3 days, fever 38.4, no cough.',
      meta: { age: '34', location: 'Bengaluru, India', language: 'Română' },
      soap: { S: ['Sore throat for 3 days'], O: ['Temp 38.4'], A: ['Viral pharyngitis'], P: ['Paracetamol'] }
    })
  });
  assert.strictEqual(res.status, 200);
  const r = await res.json();
  assert.strictEqual(r.redFlags[0].finding, 'Stridor or drooling');
  assert.strictEqual(r.differentials.length, 2);
  assert.strictEqual(r.differentials[1].likelihood, "can't-miss");
  assert.strictEqual(r.questions[0].category, 'Onset');
  assert.strictEqual(r.checks[0].kind, 'sign');
  assert.strictEqual(r.investigations[0].test, 'Rapid strep test');
  assert(r.localContext.includes('immunisation'), 'local context note is relayed to the browser');
  assert.strictEqual(r.isEmpty, false);

  assert.strictEqual(lastGemini.url, '/v1beta/interactions');
  assert.strictEqual(lastGemini.body.store, false);
  assert.deepStrictEqual(lastGemini.body.response_format.schema.required, ['redFlags', 'differentials', 'questions', 'checks', 'investigations']);
  assert(lastGemini.body.input.includes('A: Viral pharyngitis'), 'SOAP context reaches Gemini');
  assert(lastGemini.body.input.includes('clinical reasoning guide'));
  assert(lastGemini.body.input.includes('location: Bengaluru, India'), 'location reaches the guide prompt');
  assert(lastGemini.body.input.includes('Write all guide prose in Română'), 'chosen output language reaches the guide prompt');
  assert(lastGemini.body.input.includes('endemic'), 'guide prompt asks for local epidemiology');

  let bad = await fetch(base + '/api/guide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: '  ' }) });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await bad.json()).code, 'empty');

  bad = await fetch(base + '/api/guide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: 'TRIGGER_429 please' }) });
  assert.strictEqual(bad.status, 502);
  assert.strictEqual((await bad.json()).code, 'quota');
});

test('POST /api/extract sends images and PDFs to Gemini and returns plain-text notes', async () => {
  const image = Buffer.from('fake-png-bytes').toString('base64');
  const pdf = Buffer.from('%PDF-1.4 fake').toString('base64');
  let res = await fetch(base + '/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hint: 'sore throat',
      attachments: [
        { kind: 'image', mimeType: 'image/png', data: 'data:image/png;base64,' + image, name: 'note.png' },
        { kind: 'image', mimeType: 'application/pdf', data: pdf, name: 'letter.pdf' }
      ]
    })
  });
  assert.strictEqual(res.status, 200);
  const r = await res.json();
  assert(/sore throat/i.test(r.text));
  assert.strictEqual(r.engine, 'gemini');
  assert.strictEqual(lastGemini.url, '/v1beta/interactions');
  assert.strictEqual(lastGemini.body.store, false);
  assert.strictEqual(lastGemini.body.response_format, undefined);
  assert(Array.isArray(lastGemini.body.input));
  assert.strictEqual(lastGemini.body.input[0].type, 'text');
  assert(lastGemini.body.input[0].text.includes('sore throat'));
  assert.deepStrictEqual(lastGemini.body.input[1], { type: 'image', data: image, mime_type: 'image/png' });
  assert.deepStrictEqual(lastGemini.body.input[2], { type: 'document', data: pdf, mime_type: 'application/pdf' });

  res = await fetch(base + '/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachments: [{ mimeType: 'application/x-msdownload', data: image }] }) });
  assert.strictEqual(res.status, 400);
  assert(/Unsupported attachment type/.test((await res.json()).error));

  res = await fetch(base + '/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachments: [] }) });
  assert.strictEqual(res.status, 400);
  assert.strictEqual((await res.json()).code, 'empty');

  res = await fetch(base + '/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachments: [{ mimeType: 'image/png', data: 'not base64 !!!' }] }) });
  assert.strictEqual(res.status, 400);
  assert.strictEqual((await res.json()).code, 'bad-request');

  res = await fetch(base + '/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attachments: [{ mimeType: 'image/png', data: image }], hint: 'TRIGGER_429' }) });
  assert.strictEqual(res.status, 502);
  assert.strictEqual((await res.json()).code, 'quota');
});

test('invalid JSON and empty notes are rejected with 400', async () => {
  let res = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.strictEqual(res.status, 400);
  assert.strictEqual((await res.json()).code, 'bad-request');

  res = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: '   ' }) });
  assert.strictEqual(res.status, 400);
  assert.strictEqual((await res.json()).code, 'empty');
});

test('upstream Gemini errors are relayed with a friendly message', async () => {
  const res = await fetch(base + '/api/structure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: 'TRIGGER_429 please' })
  });
  assert.strictEqual(res.status, 502);
  const r = await res.json();
  assert.strictEqual(r.code, 'quota');
  assert(/rate limit or quota/i.test(r.error));
});

test('missing server key gives 503 and health says not configured', async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let res = await fetch(base + '/api/health');
    const health = await res.json();
    assert.strictEqual(health.aiConfigured, false);
    assert.strictEqual(health.model, '');

    res = await fetch(base + '/api/structure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: '34F sore throat 3 days' })
    });
    assert.strictEqual(res.status, 503);
    const r = await res.json();
    assert.strictEqual(r.code, 'no-key');
    assert(/GEMINI_API_KEY/.test(r.error));

    res = await fetch(base + '/api/guide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: '34F sore throat 3 days' })
    });
    assert.strictEqual(res.status, 503);
    assert.strictEqual((await res.json()).code, 'no-key');

    res = await fetch(base + '/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachments: [{ mimeType: 'image/png', data: 'AAAA' }] })
    });
    assert.strictEqual(res.status, 503);
    assert.strictEqual((await res.json()).code, 'no-key');
  } finally {
    process.env.GEMINI_API_KEY = saved;
  }
});

test('AI endpoints are rate limited per client IP, share one bucket and recover', async () => {
  const saved = process.env.AI_RATE_LIMIT;
  process.env.AI_RATE_LIMIT = '2';
  try {
    const post = (path, notes, ip) => fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || '203.0.113.9' },
      body: JSON.stringify({ notes })
    });
    assert.strictEqual((await post('/api/structure', '34F sore throat')).status, 200);
    assert.strictEqual((await post('/api/structure', '34F sore throat')).status, 200);
    const blocked = await post('/api/structure', '34F sore throat');
    assert.strictEqual(blocked.status, 429);
    assert(Number(blocked.headers.get('retry-after')) > 0);
    const body = await blocked.json();
    assert.strictEqual(body.code, 'rate-limited');
    assert(/Too many AI requests/.test(body.error));

    // guide and extract share the same per-IP bucket
    assert.strictEqual((await post('/api/guide', '34F sore throat')).status, 429);
    const extractRes = await fetch(base + '/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' },
      body: JSON.stringify({ attachments: [{ mimeType: 'image/png', data: 'AAAA' }] })
    });
    assert.strictEqual(extractRes.status, 429);

    // a spoofed X-Forwarded-For prefix does not create a fresh bucket; the proxy-appended last IP wins
    assert.strictEqual((await post('/api/structure', '34F sore throat', '198.51.100.77, 203.0.113.9')).status, 429);
    // a different visitor is unaffected
    assert.strictEqual((await post('/api/structure', '34F sore throat', '203.0.113.10')).status, 200);
    // static files and health are never rate limited
    assert.strictEqual((await fetch(base + '/api/health')).status, 200);
  } finally {
    process.env.AI_RATE_LIMIT = saved;
  }
});

test('demo trial is enforced server-side per visitor IP and survives fresh clients', async () => {
  const savedLimit = process.env.FREE_NOTES_LIMIT;
  process.env.FREE_NOTES_LIMIT = '2';
  try {
    const IP = '198.51.100.42';
    const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': IP };
    const post = (path, hdrs) => fetch(base + path, { method: 'POST', headers: hdrs || headers, body: JSON.stringify({ notes: '34F sore throat 3 days' }) });

    assert.deepStrictEqual(await (await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': IP } })).json(), { limit: 2, used: 0, remaining: 2 });

    assert.strictEqual((await post('/api/structure')).status, 200);
    assert.strictEqual((await post('/api/structure')).status, 200);
    assert.deepStrictEqual(await (await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': IP } })).json(), { limit: 2, used: 2, remaining: 0 });

    // A fresh client (no cookies, no localStorage — like an incognito window) from the same IP is still blocked.
    const blocked = await post('/api/structure');
    assert.strictEqual(blocked.status, 429);
    const body = await blocked.json();
    assert.strictEqual(body.code, 'trial-exhausted');
    assert(/Demo trial complete/.test(body.error));
    assert.strictEqual(body.trial.used, 2);

    // Attachment extraction is blocked too once the trial is used up.
    const ex = await fetch(base + '/api/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': IP },
      body: JSON.stringify({ attachments: [{ mimeType: 'image/png', data: 'AAAA' }] })
    });
    assert.strictEqual(ex.status, 429);
    assert.strictEqual((await ex.json()).code, 'trial-exhausted');

    // Each counted note still gets its guide (2 grants), then guide requests are blocked as well.
    assert.strictEqual((await post('/api/guide')).status, 200);
    assert.strictEqual((await post('/api/guide')).status, 200);
    const guideBlocked = await post('/api/guide');
    assert.strictEqual(guideBlocked.status, 429);
    assert.strictEqual((await guideBlocked.json()).code, 'trial-exhausted');

    // A spoofed X-Forwarded-For prefix cannot dodge the count; the proxy-appended last IP wins.
    const spoof = await post('/api/structure', { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.0.2.1, ' + IP });
    assert.strictEqual(spoof.status, 429);

    // Another visitor IP has their own fresh trial.
    const otherHeaders = { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.77' };
    assert.strictEqual((await post('/api/structure', otherHeaders)).status, 200);
    assert.strictEqual((await (await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': '198.51.100.77' } })).json()).remaining, 1);
  } finally {
    process.env.FREE_NOTES_LIMIT = savedLimit;
  }
});

test('demo trial count is stored in Supabase (hashed IP) and survives a restart', async () => {
  const savedLimit = process.env.FREE_NOTES_LIMIT;
  process.env.FREE_NOTES_LIMIT = '2';
  try {
    const hash = ip => crypto.createHash('sha256').update('chartcadet-trial:' + ip).digest('hex');
    const IP = '198.51.100.150';
    const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': IP };
    const post = () => fetch(base + '/api/structure', { method: 'POST', headers: headers, body: JSON.stringify({ notes: '34F sore throat' }) });

    assert.strictEqual((await post()).status, 200);
    assert.strictEqual((await post()).status, 200);
    const row = sbState.trial.find(r => r.ip === hash(IP));
    assert(row, 'trial row written to Supabase');
    assert.strictEqual(row.used, 2);
    assert(!sbState.trial.some(r => r.ip === IP), 'raw IP is never stored in the trial table');

    // A fresh server process (empty memory + no local file) still reads the count from Supabase.
    const IP2 = '198.51.100.151';
    sbState.trial.push({ ip: hash(IP2), used: 2 });
    const t = await (await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': IP2 } })).json();
    assert.deepStrictEqual(t, { limit: 2, used: 2, remaining: 0 });
    const blocked = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': IP2 }, body: JSON.stringify({ notes: 'x' }) });
    assert.strictEqual(blocked.status, 429);
    assert.strictEqual((await blocked.json()).code, 'trial-exhausted');

    // If Supabase is down the local count still enforces the limit instead of letting everyone through.
    const IP3 = '198.51.100.152';
    const h3 = { 'Content-Type': 'application/json', 'X-Forwarded-For': IP3 };
    assert.strictEqual((await fetch(base + '/api/structure', { method: 'POST', headers: h3, body: JSON.stringify({ notes: 'a' }) })).status, 200);
    sbState.fail = true;
    try {
      assert.strictEqual((await fetch(base + '/api/structure', { method: 'POST', headers: h3, body: JSON.stringify({ notes: 'b' }) })).status, 200);
      const third = await fetch(base + '/api/structure', { method: 'POST', headers: h3, body: JSON.stringify({ notes: 'c' }) });
      assert.strictEqual(third.status, 429);
      assert.strictEqual((await third.json()).code, 'trial-exhausted');
    } finally {
      sbState.fail = false;
    }
  } finally {
    process.env.FREE_NOTES_LIMIT = savedLimit;
  }
});

test('unknown API routes and methods behave sanely', async () => {
  let res = await fetch(base + '/api/nope');
  assert.strictEqual(res.status, 404);
  res = await fetch(base + '/api/structure', { method: 'DELETE' });
  assert.strictEqual(res.status, 405);
});

test('access codes: /api/trial reports the code plan and registers at most 2 devices', async () => {
  sbState.codes.push({ code: 'CADET-DEV-00001', label: 'Payer', expires_on: '2099-12-31', monthly_limit: 100, used: 0, used_period: '', active: true });

  let r = await fetch(base + '/api/trial?code=cadet-dev-00001&device=dev-1');
  assert.strictEqual(r.status, 200);
  let d = await r.json();
  assert.strictEqual(d.plan, 'code');
  assert.strictEqual(d.unlimited, true);
  assert.strictEqual(d.label, 'Payer');
  assert.strictEqual(d.limit, 100);
  assert.strictEqual(d.used, 0);
  assert.strictEqual(d.remaining, null);
  assert.strictEqual(d.expires_on, '2099-12-31');
  assert.strictEqual(lastSupabase.headers.apikey, 'test-service-key');
  assert.strictEqual(lastSupabase.headers.authorization, 'Bearer test-service-key');
  assert(!JSON.stringify(d).includes('test-service-key'), 'the service key never reaches the browser');

  // the second device (sent through headers this time) is accepted
  r = await fetch(base + '/api/trial', { headers: { 'X-Access-Code': 'CADET-DEV-00001', 'X-Device-Id': 'dev-2' } });
  assert.strictEqual(r.status, 200);
  // a third device is turned away
  r = await fetch(base + '/api/trial?code=CADET-DEV-00001&device=dev-3');
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).code, 'device-limit');
  // the two known devices keep working
  assert.strictEqual((await fetch(base + '/api/trial?code=CADET-DEV-00001&device=dev-1')).status, 200);
  assert.strictEqual((await fetch(base + '/api/trial?code=CADET-DEV-00001&device=dev-2')).status, 200);

  // unknown, switched-off and expired codes
  r = await fetch(base + '/api/trial?code=CADET-NOPE-9999');
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).code, 'code-invalid');
  r = await fetch(base + '/api/trial?code=CADET-OFF-00001');
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).code, 'code-invalid');
  r = await fetch(base + '/api/trial?code=CADET-EXPIRED-1');
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).code, 'code-expired');

  // without a code the trial endpoint still answers with the per-IP free trial shape
  r = await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': '198.51.100.205' } });
  assert.strictEqual(r.status, 200);
  d = await r.json();
  assert.strictEqual(d.plan, undefined);
  assert.strictEqual(typeof d.used, 'number');
  assert.strictEqual(typeof d.limit, 'number');
});

test('access codes: a code bypasses the free trial, counts fair use and stops at the monthly limit', async () => {
  const savedLimit = process.env.FREE_NOTES_LIMIT;
  process.env.FREE_NOTES_LIMIT = '1';
  const month = new Date().toISOString().slice(0, 7);
  sbState.codes.push({ code: 'CADET-UNL-00001', label: 'Payer 2', expires_on: '2099-12-31', monthly_limit: 2, used: 0, used_period: month, active: true });
  const IP = '198.51.100.210';
  const post = (headers) => fetch(base + '/api/structure', {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': IP }, headers || {}),
    body: JSON.stringify({ notes: '34F sore throat 3 days' })
  });
  try {
    // free trial: one note, then blocked for this IP
    assert.strictEqual((await post()).status, 200);
    const freeBlocked = await post();
    assert.strictEqual(freeBlocked.status, 429);
    assert.strictEqual((await freeBlocked.json()).code, 'trial-exhausted');

    // the same IP with a valid code still generates notes and increments the code's monthly counter
    const codeH = { 'X-Access-Code': 'CADET-UNL-00001', 'X-Device-Id': 'dev-a' };
    assert.strictEqual((await post(codeH)).status, 200);
    let row = sbState.codes.find(c => c.code === 'CADET-UNL-00001');
    assert.strictEqual(row.used, 1);
    assert.strictEqual(row.used_period, month);
    assert.strictEqual((await post(codeH)).status, 200);
    row = sbState.codes.find(c => c.code === 'CADET-UNL-00001');
    assert.strictEqual(row.used, 2);

    // monthly fair-use limit reached (2 of 2)
    const capped = await post(codeH);
    assert.strictEqual(capped.status, 429);
    const capBody = await capped.json();
    assert.strictEqual(capBody.code, 'code-limit');
    assert(/Monthly fair-use limit/.test(capBody.error));

    // a stale period (last month) starts the counter fresh
    row.used_period = '2000-01';
    assert.strictEqual((await post(codeH)).status, 200);
    row = sbState.codes.find(c => c.code === 'CADET-UNL-00001');
    assert.strictEqual(row.used, 1);
    assert.strictEqual(row.used_period, month);

    // expired / unknown codes are refused outright (no silent fallback to the free trial)
    let r = await post({ 'X-Access-Code': 'CADET-EXPIRED-1' });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await r.json()).code, 'code-expired');
    r = await post({ 'X-Access-Code': 'CADET-NOPE-9999' });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await r.json()).code, 'code-invalid');
  } finally {
    process.env.FREE_NOTES_LIMIT = savedLimit;
  }
});

test('access codes: hourly burst limit and global daily capacity cap', async () => {
  const savedHourly = process.env.CODE_HOURLY;
  const savedDaily = process.env.DAILY_NOTE_CAP;
  const post = (code, device, ip) => fetch(base + '/api/structure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Access-Code': code, 'X-Device-Id': device, 'X-Forwarded-For': ip },
    body: JSON.stringify({ notes: '34F sore throat 3 days' })
  });
  try {
    process.env.CODE_HOURLY = '2';
    sbState.codes.push({ code: 'CADET-HOUR-0001', label: 'H', expires_on: '2099-12-31', monthly_limit: 100, used: 0, used_period: '', active: true });
    assert.strictEqual((await post('CADET-HOUR-0001', 'dev-h', '198.51.100.211')).status, 200);
    assert.strictEqual((await post('CADET-HOUR-0001', 'dev-h', '198.51.100.211')).status, 200);
    const r = await post('CADET-HOUR-0001', 'dev-h', '198.51.100.211');
    assert.strictEqual(r.status, 429);
    assert.strictEqual((await r.json()).code, 'code-hourly');
  } finally {
    process.env.CODE_HOURLY = savedHourly;
  }
  try {
    const today = new Date().toISOString().slice(0, 10);
    let row = sbState.daily.find(d => d.day === today);
    if (!row) { row = { day: today, notes: 0 }; sbState.daily.push(row); }
    process.env.DAILY_NOTE_CAP = String(row.notes + 1);
    sbState.codes.push({ code: 'CADET-DAILY-001', label: 'D', expires_on: '2099-12-31', monthly_limit: 100, used: 0, used_period: '', active: true });
    assert.strictEqual((await post('CADET-DAILY-001', 'dev-d', '198.51.100.212')).status, 200);
    const r = await post('CADET-DAILY-001', 'dev-d', '198.51.100.212');
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'daily-cap');
  } finally {
    process.env.DAILY_NOTE_CAP = savedDaily;
  }
});

test('access codes: /api/notes saves, lists, updates and deletes account notes', async () => {
  sbState.codes.push({ code: 'CADET-NOTE-0001', label: 'N', expires_on: '2099-12-31', monthly_limit: 500, used: 0, used_period: '', active: true });
  let r = await fetch(base + '/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'note-1', sections: { S: ['x'] } }) });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await r.json()).code, 'no-code');

  const headers = { 'Content-Type': 'application/json', 'X-Access-Code': 'CADET-NOTE-0001', 'X-Device-Id': 'dev-n' };
  const payload = {
    id: 'note-test-0001', savedAt: '2026-12-23T10:00:00.000Z', age: '34', visitType: 'New visit', location: 'Cluj', language: 'English',
    notes: 'Patient: John Doe, 34F sore throat 3 days. Phone 07700 900123.',
    demographics: { age: '34', sex: 'female' }, engine: { engine: 'gemini', model: 'gemini-helium' },
    guide: { differentials: [{ diagnosis: 'Viral pharyngitis' }] },
    sections: { S: ['• Sore throat 3 days'], O: ['• Temp 38.4'], A: ['• Viral pharyngitis'], P: ['• Paracetamol'] },
    usage: { input: 1200, output: 480 }
  };
  r = await fetch(base + '/api/notes', { method: 'POST', headers, body: JSON.stringify(payload) });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(await r.json(), { ok: true, id: 'note-test-0001' });
  let row = sbState.notes.find(n => n.id === 'note-test-0001');
  assert.strictEqual(row.code, 'CADET-NOTE-0001');
  assert(!row.meta.notes.includes('John Doe') && !row.meta.notes.includes('07700'), 'notes are scrubbed before storing');
  assert(row.meta.notes.includes('[removed]'));
  assert.strictEqual(row.tokens_in, 1200);
  assert.strictEqual(row.tokens_out, 480);
  assert.strictEqual(row.title, 'Viral pharyngitis');
  assert.strictEqual(row.device_id, 'dev-n');
  assert.strictEqual(row.meta.location, 'Cluj');
  assert.strictEqual(lastSupabase.headers.apikey, 'test-service-key');

  // saving the same id again updates it in place
  r = await fetch(base + '/api/notes', { method: 'POST', headers, body: JSON.stringify(Object.assign({}, payload, { savedAt: '2026-12-23T10:01:00.000Z' })) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(sbState.notes.filter(n => n.id === 'note-test-0001').length, 1);

  // a newer note is listed first
  r = await fetch(base + '/api/notes', { method: 'POST', headers, body: JSON.stringify(Object.assign({}, payload, { id: 'note-test-0002', savedAt: '2026-12-23T11:00:00.000Z' })) });
  assert.strictEqual(r.status, 200);

  r = await fetch(base + '/api/notes?code=CADET-NOTE-0001&device=dev-n');
  assert.strictEqual(r.status, 200);
  const listed = await r.json();
  assert.deepStrictEqual(listed.notes.map(n => n.id), ['note-test-0002', 'note-test-0001']);
  const first = listed.notes[1];
  assert.strictEqual(first.savedOnServer, true);
  assert.strictEqual(first.age, '34');
  assert.strictEqual(first.visitType, 'New visit');
  assert.strictEqual(first.location, 'Cluj');
  assert.strictEqual(first.savedAt, '2026-12-23T10:01:00.000Z');
  assert.deepStrictEqual(first.sections.S, ['• Sore throat 3 days']);
  assert.deepStrictEqual(first.guide, payload.guide);
  assert(!first.notes.includes('John Doe'));
  assert.strictEqual(first.tokens_in, undefined, 'internal columns are not sent to the browser');

  // another code cannot delete these notes
  r = await fetch(base + '/api/notes?id=note-test-0001&code=CADET-DEV-00001', { method: 'DELETE' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(sbState.notes.filter(n => n.id === 'note-test-0001').length, 1);

  // the owner deletes one
  r = await fetch(base + '/api/notes?id=note-test-0001&code=CADET-NOTE-0001', { method: 'DELETE' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(await r.json(), { ok: true });
  assert.strictEqual(sbState.notes.filter(n => n.id === 'note-test-0001').length, 0);
  r = await fetch(base + '/api/notes?code=CADET-NOTE-0001');
  assert.deepStrictEqual((await r.json()).notes.map(n => n.id), ['note-test-0002']);

  // bad ids and unknown codes are rejected
  r = await fetch(base + '/api/notes', { method: 'POST', headers, body: JSON.stringify(Object.assign({}, payload, { id: '../bad id' })) });
  assert.strictEqual(r.status, 400);
  r = await fetch(base + '/api/notes?code=CADET-NOPE-9999');
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).code, 'code-invalid');
});

test('access codes: off (503 code-store) when the store fails or is not configured; free trial is untouched', async () => {
  sbState.fail = true;
  try {
    let r = await fetch(base + '/api/trial?code=CADET-DEV-00001');
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'code-store');
    r = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Access-Code': 'CADET-DEV-00001' }, body: JSON.stringify({ notes: '34F sore throat' }) });
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'code-store');
    r = await fetch(base + '/api/notes?code=CADET-DEV-00001');
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'code-store');
  } finally {
    sbState.fail = false;
  }

  const savedUrl = process.env.SUPABASE_URL;
  const savedKey = process.env.SUPABASE_SERVICE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_KEY;
  try {
    let r = await fetch(base + '/api/trial?code=CADET-DEV-00001');
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'code-store');
    r = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Access-Code': 'CADET-DEV-00001', 'X-Forwarded-For': '198.51.100.220' }, body: JSON.stringify({ notes: '34F sore throat' }) });
    assert.strictEqual(r.status, 503);
    assert.strictEqual((await r.json()).code, 'code-store');

    // without a code header the site behaves exactly like before
    r = await fetch(base + '/api/health');
    assert.deepStrictEqual(await r.json(), { ok: true, aiConfigured: true, model: 'gemini-helium' });
    r = await fetch(base + '/api/trial', { headers: { 'X-Forwarded-For': '198.51.100.220' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(typeof (await r.json()).used, 'number');
    r = await fetch(base + '/api/structure', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.220' }, body: JSON.stringify({ notes: '34F sore throat' }) });
    assert.strictEqual(r.status, 200);
  } finally {
    process.env.SUPABASE_URL = savedUrl;
    process.env.SUPABASE_SERVICE_KEY = savedKey;
  }
});

(async function run() {
  const mockPort = await listen(mockGemini);
  process.env.GEMINI_API_BASE = 'http://127.0.0.1:' + mockPort + '/v1beta';
  const sbPort = await listen(mockSupabase);
  process.env.SUPABASE_URL = 'http://127.0.0.1:' + sbPort;
  process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
  const { createServer } = require('../server.js');
  const app = createServer();
  const port = await listen(app);
  base = 'http://127.0.0.1:' + port;

  let failed = 0;
  for (const [name, fn] of CHECKS) {
    try { await fn(); console.log('  PASS  ' + name); }
    catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n        ') : e)); }
  }

  app.close();
  mockGemini.close();
  mockSupabase.close();
  if (failed) { console.log('\n' + failed + ' server test(s) failed.'); process.exit(1); }
  console.log('\nAll ' + CHECKS.length + ' server tests passed.');
})();
