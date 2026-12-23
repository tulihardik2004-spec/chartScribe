/* Node tests for gemini.js using a mocked fetch — run: node tests/gemini.test.js */
const assert = require('assert');
const G = require('../gemini.js');
const P = require('../parser.js');

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const r = await handler(url, init);
    const status = r.status || 200;
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
      json: async () => JSON.parse(body)
    };
  };
  fn.calls = calls;
  return fn;
}

const NOTES = '34F sore throat 3 days, fever 38.4, no cough. BP 118/76 HR 88 temp 38.4. throat red, no exudate. likely viral pharyngitis. paracetamol 500mg prn, fluids, review if fever >3 days';

const MODEL_JSON = {
  subjective: ['Sore throat for 3 days', 'Fever 38.4', 'No cough'],
  objective: ['BP 118/76, HR 88, temp 38.4', 'Throat red, no exudate'],
  assessment: ['Viral pharyngitis'],
  plan: ['Paracetamol 500mg prn', 'Fluids', 'Review if fever > 3 days']
};

function okInteraction(obj) {
  return { status: 200, body: { id: 'int_123', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(obj) }] }] } };
}

test('detectDemographics handles common formats', () => {
  assert.deepStrictEqual(P.detectDemographics('34F sore throat'), { age: '34', sex: 'female' });
  assert.deepStrictEqual(P.detectDemographics('52-year-old male with diabetes'), { age: '52', sex: 'male' });
  assert.deepStrictEqual(P.detectDemographics('female, 28, headache'), { age: '28', sex: 'female' });
  assert.deepStrictEqual(P.detectDemographics('no details here'), { age: '', sex: '' });
  assert.deepStrictEqual(P.detectDemographics('take 5 mg once daily'), { age: '', sex: '' });
});

test('buildPrompt includes notes, rules and context but never a patient name', () => {
  const prompt = G.buildPrompt(NOTES, { name: 'Maria', age: '34', visitType: 'New visit', location: 'Nairobi, Kenya' });
  assert(prompt.includes(NOTES));
  assert(prompt.includes('Never invent'));
  assert(prompt.includes('age: 34'));
  assert(prompt.includes('visit type: New visit'));
  assert(prompt.includes('location: Nairobi, Kenya'));
  assert(!prompt.includes('name: Maria'));
  assert(!prompt.includes('Maria'));
  assert(prompt.includes('de-identified'));
  assert(prompt.includes('Never output a patient name'));

  const dePrompt = G.buildPrompt(NOTES, { age: '34', language: 'Deutsch' });
  assert(dePrompt.includes('Write every SOAP item in Deutsch'));
  assert(!prompt.includes('Write every SOAP item'), 'English notes need no translation instruction');

  const guidePrompt = G.buildGuidePrompt(NOTES, { name: 'Maria', age: '34', location: 'Bengaluru, India' }, { S: ['Sore throat'] });
  assert(!guidePrompt.includes('Maria'));
  assert(guidePrompt.includes('Never include a patient name'));
  assert(guidePrompt.includes('location: Bengaluru, India'));
  assert(guidePrompt.includes('endemic'), 'guide prompt asks Gemini to weigh local epidemiology');
  assert(guidePrompt.includes('localContext'));

  const noGeo = G.buildGuidePrompt(NOTES, { age: '34' }, null);
  assert(!noGeo.includes('location:'));
  assert(noGeo.includes('reason without geography'));

  const roGuide = G.buildGuidePrompt(NOTES, { age: '34', language: 'Română' }, null);
  assert(roGuide.includes('Write all guide prose in Română'));
  assert(roGuide.includes('likelihood enum values'));
  assert(G.LANGUAGES.includes('Română') && G.LANGUAGES.includes('Deutsch') && G.LANGUAGES[0] === 'English');
});

test('extract prompt tells Gemini to omit patient identifiers', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { output_text: '34F sore throat' } }));
  await G.extract({ apiKey: 'k', attachments: [{ kind: 'image', mimeType: 'image/png', data: 'AAAA' }], fetchImpl: ok });
  const body = JSON.parse(ok.calls[0].init.body);
  assert(body.input[0].text.includes('Omit patient identifiers'));
  assert(body.input[0].text.includes('[name removed]'));
});

test('structure calls the Interactions endpoint with the right request and parses the reply', async () => {
  const fetchImpl = mockFetch(() => okInteraction(MODEL_JSON));
  const r = await G.structure({ apiKey: 'TEST_KEY_123', model: 'gemini-helium', notes: NOTES, meta: { name: 'Maria', age: '34' }, fetchImpl });
  const call = fetchImpl.calls[0];
  assert.strictEqual(call.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.strictEqual(call.init.method, 'POST');
  assert.strictEqual(call.init.headers['x-goog-api-key'], 'TEST_KEY_123');
  const body = JSON.parse(call.init.body);
  assert.strictEqual(body.model, 'gemini-helium');
  assert.strictEqual(body.store, false, 'patient text should not be stored by the API');
  assert.strictEqual(body.response_format.type, 'text');
  assert.strictEqual(body.response_format.mime_type, 'application/json');
  assert.deepStrictEqual(body.response_format.schema.required, ['subjective', 'objective', 'assessment', 'plan']);
  assert(body.input.includes('34F sore throat'), 'notes should be in the prompt');

  assert.deepStrictEqual(r.sections.S, ['• Sore throat for 3 days', '• Fever 38.4', '• No cough']);
  assert.deepStrictEqual(r.sections.O, ['• BP 118/76, HR 88, temp 38.4', '• Throat red, no exudate']);
  assert.deepStrictEqual(r.sections.A, ['• Viral pharyngitis']);
  assert.strictEqual(r.sections.P.length, 3);
  assert.strictEqual(r.engine, 'gemini');
  assert.strictEqual(r.model, 'gemini-helium');
  assert.strictEqual(r.isEmpty, false);
  assert.strictEqual(r.demographics.age, '34');
  assert.strictEqual(r.demographics.sex, 'female');
});

test('explicit age from the form overrides text demographics', async () => {
  const fetchImpl = mockFetch(() => okInteraction(MODEL_JSON));
  const r = await G.structure({ apiKey: 'k', notes: NOTES, meta: { age: '40' }, fetchImpl });
  assert.strictEqual(r.demographics.age, '40');
});

test('extractText handles all supported response shapes and skips thoughts', () => {
  const json = '{"a":1}';
  assert.strictEqual(G.extractText({ output_text: json }), json);
  assert.strictEqual(G.extractText({ steps: [{ type: 'thought', content: [{ type: 'text', text: 'hmm' }] }, { type: 'model_output', content: [{ type: 'text', text: json }] }] }), json);
  assert.strictEqual(G.extractText({ steps: [{ type: 'model_output', content: [{ type: 'thought', text: 'secret' }, { type: 'text', text: json }] }] }), json);
  assert.strictEqual(G.extractText({ outputs: [{ content: [{ type: 'text', text: json }] }] }), json);
  assert.strictEqual(G.extractText({ outputs: [{ type: 'text', text: json }] }), json);
  assert.strictEqual(G.extractText({ output: json }), json);
  assert.strictEqual(G.extractText({ candidates: [{ content: { parts: [{ text: json }] } }] }), json);
  assert.strictEqual(G.extractText({}), '');
});

test('parseModelOutput tolerates fences, duplicates, bullets and non-array values', () => {
  const fenced = '```json\n' + JSON.stringify({ subjective: ['• sore throat', 'Sore throat', 'fever'], objective: 'BP 120/80', plan: ['rest   well'] }) + '\n```';
  const r = G.parseModelOutput(fenced, { notes: 'x', meta: {}, model: 'm' });
  assert.deepStrictEqual(r.sections.S, ['• sore throat', '• fever']);
  assert.deepStrictEqual(r.sections.O, ['• BP 120/80']);
  assert.deepStrictEqual(r.sections.A, []);
  assert.deepStrictEqual(r.sections.P, ['• rest well']);
});

test('parseModelOutput rejects bad JSON and missing fields', () => {
  assert.throws(() => G.parseModelOutput('not json at all', {}), /not valid JSON/);
  assert.throws(() => G.parseModelOutput('{"foo":[]}', {}), /missing the SOAP fields/);
});

test('empty sections give isEmpty = true', () => {
  const r = G.parseModelOutput(JSON.stringify({ subjective: [], objective: [], assessment: [], plan: [] }), { notes: 'blah' });
  assert.strictEqual(r.isEmpty, true);
});

test('missing key and empty notes fail fast without calling fetch', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 200, text: async () => '{}' }; };
  await assert.rejects(() => G.structure({ notes: NOTES, fetchImpl }), (e) => e.code === 'no-key');
  await assert.rejects(() => G.structure({ apiKey: 'k', notes: '   ', fetchImpl }), (e) => e.code === 'empty');
  assert.strictEqual(called, false);
});

test('HTTP errors are mapped to friendly messages', async () => {
  async function failWith(status, body) {
    const fetchImpl = mockFetch(() => ({ status, body }));
    try { await G.structure({ apiKey: 'k', model: 'gemini-helium', notes: NOTES, fetchImpl }); }
    catch (e) { return e; }
    throw new Error('expected failure');
  }
  let e = await failWith(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
  assert.strictEqual(e.code, 'auth');
  assert(/rejected the API key/.test(e.message));

  e = await failWith(403, { error: { message: 'Permission denied' } });
  assert.strictEqual(e.code, 'auth');

  // Real Google responses wrap the error in an array.
  e = await failWith(400, [{ error: { message: 'API key not valid. Please pass a valid API key.' } }]);
  assert.strictEqual(e.code, 'auth');
  assert.strictEqual(e.detail, 'API key not valid. Please pass a valid API key.');

  e = await failWith(404, { error: { message: 'models/gemini-helium is not found' } });
  assert.strictEqual(e.code, 'not-found');
  assert(/gemini-helium/.test(e.message));

  e = await failWith(429, { error: { message: 'Resource exhausted' } });
  assert.strictEqual(e.code, 'quota');

  e = await failWith(503, { error: { message: 'Overloaded' } });
  assert.strictEqual(e.code, 'server');

  e = await failWith(418, { error: { message: 'teapot' } });
  assert.strictEqual(e.code, 'api');
  assert(/HTTP 418/.test(e.message));
});

test('network failures and timeouts are reported clearly', async () => {
  const netFail = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(() => G.structure({ apiKey: 'k', notes: NOTES, fetchImpl: netFail }), (e) => e.code === 'network' && /Could not reach Gemini/.test(e.message));

  const hang = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => { const err = new Error('aborted'); err.name = 'AbortError'; reject(err); });
  });
  await assert.rejects(() => G.structure({ apiKey: 'k', notes: NOTES, fetchImpl: hang, timeoutMs: 25 }), (e) => e.code === 'timeout');
});

test('structureViaServer posts notes and relays server errors', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { sections: { S: ['• a'], O: [], A: [], P: [] }, demographics: { age: '', sex: '' }, isEmpty: false, engine: 'gemini', model: 'gemini-helium' } }));
  const r = await G.structureViaServer({ notes: NOTES, meta: { age: '34' }, fetchImpl: ok, serverBase: 'http://localhost:8080' });
  assert.strictEqual(ok.calls[0].url, 'http://localhost:8080/api/structure');
  assert.deepStrictEqual(JSON.parse(ok.calls[0].init.body), { notes: NOTES, meta: { age: '34' } });
  assert.deepStrictEqual(r.sections.S, ['• a']);

  const bad = mockFetch(() => ({ status: 503, body: { error: 'No GEMINI_API_KEY configured on the server.', code: 'no-key' } }));
  await assert.rejects(() => G.structureViaServer({ notes: NOTES, fetchImpl: bad }), (e) => e.code === 'no-key' && /No GEMINI_API_KEY/.test(e.message));
});

test('checkServer reads health info and returns null when unavailable', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { ok: true, aiConfigured: true, model: 'gemini-helium' } }));
  const info = await G.checkServer('', ok);
  assert.strictEqual(ok.calls[0].url, '/api/health');
  assert.deepStrictEqual(info, { ok: true, aiConfigured: true, model: 'gemini-helium' });
  assert.strictEqual(await G.checkServer('', mockFetch(() => ({ status: 404, body: 'nope' }))), null);
  assert.strictEqual(await G.checkServer('', async () => { throw new Error('offline'); }), null);
});

test('testConnection uses a small sample note', async () => {
  const fetchImpl = mockFetch(() => okInteraction(MODEL_JSON));
  const r = await G.testConnection({ apiKey: 'k', mode: 'browser', fetchImpl });
  assert(JSON.parse(fetchImpl.calls[0].init.body).input.includes('Connection test'));
  assert.strictEqual(r.engine, 'gemini');
});

const GUIDE_JSON = {
  redFlags: [{ finding: 'Stridor or drooling', concern: 'Airway compromise — emergency' }],
  differentials: [
    { diagnosis: 'Viral pharyngitis', likelihood: 'Most likely', rationale: 'Sore throat, fever, no cough', distinguishing: 'No exudate, no lymphadenopathy' },
    { diagnosis: 'Epiglottitis', likelihood: 'cannot miss', rationale: 'Fever and sore throat', distinguishing: 'Toxic, drooling, tripod position' },
    { diagnosis: 'Strep pharyngitis', likelihood: 'Possible', rationale: 'Fever', distinguishing: 'Centor criteria, exudates' }
  ],
  questions: [
    { category: 'Onset & character', question: 'How did the sore throat start?', lookFor: 'Sudden severe onset suggests epiglottitis' },
    { category: 'Associated symptoms', question: 'Any difficulty swallowing or breathing?', lookFor: 'Drooling or stridor is a red flag' }
  ],
  checks: [
    { system: 'Vitals', kind: 'sign', finding: 'Temperature', why: 'Confirms fever' },
    { system: 'HEENT', kind: 'sign', finding: 'Drooling', why: 'Suggests epiglottitis' },
    { system: 'HEENT', kind: 'symptom', finding: 'Odynophagia', why: 'Severe pain suggests deeper infection' }
  ],
  investigations: [
    { test: 'Rapid strep test', why: 'Confirms or excludes bacterial pharyngitis' }
  ],
  localContext: 'In Bengaluru, India, diphtheria and endemic arboviral illness remain relevant considerations for sore throat with fever; low threshold for review if exudate or unimmunised.'
};

test('guide sends the guide prompt and schema and normalizes the response', async () => {
  const fetchImpl = mockFetch(() => okInteraction(GUIDE_JSON));
  const soap = { S: ['Sore throat for 3 days', 'Fever 38.4'], O: ['Temp 38.4'], A: ['Viral pharyngitis'], P: ['Paracetamol'] };
  const r = await G.guide({ apiKey: 'k', model: 'gemini-3.5-flash-lite', notes: NOTES, meta: { age: '34', location: 'Bengaluru, India' }, soap, fetchImpl });
  const body = JSON.parse(fetchImpl.calls[0].init.body);
  assert.strictEqual(body.store, false);
  assert.deepStrictEqual(body.response_format.schema, G.GUIDE_SCHEMA);
  assert.strictEqual(body.generation_config.temperature, 0.2);
  assert(body.input.includes('clinical reasoning guide'));
  assert(body.input.includes('STRUCTURED SOAP NOTE'));
  assert(body.input.includes('A: Viral pharyngitis'));
  assert(body.input.includes('34F sore throat'));
  assert(body.input.includes('location: Bengaluru, India'));
  assert(body.response_format.schema.properties.localContext, 'schema accepts a local context note');

  assert.deepStrictEqual(r.redFlags, [{ finding: 'Stridor or drooling', concern: 'Airway compromise — emergency' }]);
  assert.strictEqual(r.differentials.length, 3);
  assert.strictEqual(r.differentials[0].likelihood, 'most likely');
  assert.strictEqual(r.differentials[1].likelihood, "can't-miss");
  assert.strictEqual(r.differentials[2].likelihood, 'possible');
  assert.strictEqual(r.differentials[0].distinguishing, 'No exudate, no lymphadenopathy');
  assert.strictEqual(r.questions[1].category, 'Associated symptoms');
  assert.strictEqual(r.checks[1].kind, 'sign');
  assert.strictEqual(r.checks[2].kind, 'symptom');
  assert.deepStrictEqual(r.investigations, [{ test: 'Rapid strep test', why: 'Confirms or excludes bacterial pharyngitis' }]);
  assert(r.localContext.includes('Bengaluru, India'));
  assert.strictEqual(r.engine, 'gemini');
  assert.strictEqual(r.model, 'gemini-3.5-flash-lite');
  assert.strictEqual(r.isEmpty, false);
});

test('parseGuideOutput tolerates fences, string shorthand and odd likelihoods', () => {
  const raw = '```json\n' + JSON.stringify({
    redFlags: ['Unable to speak'],
    differentials: [{ diagnosis: 'Pneumonia', likelihood: 'high' }, 'Bronchitis'],
    questions: ['Do you smoke?', { category: '', question: 'Any weight loss?' }],
    checks: [{ kind: 'Symptom', finding: 'Night sweats' }, { system: 'Chest', kind: 'sign', finding: 'Crackles', why: 'Consolidation' }],
    investigations: ['Chest X-ray']
  }) + '\n```';
  const r = G.parseGuideOutput(raw, {});
  assert.deepStrictEqual(r.redFlags, [{ finding: 'Unable to speak', concern: '' }]);
  assert.strictEqual(r.differentials[0].likelihood, 'likely');
  assert.strictEqual(r.differentials[1].likelihood, 'possible');
  assert.strictEqual(r.questions[0].category, 'History');
  assert.strictEqual(r.questions[1].category, 'History');
  assert.strictEqual(r.checks[0].system, 'General');
  assert.strictEqual(r.checks[0].kind, 'symptom');
  assert.deepStrictEqual(r.investigations, [{ test: 'Chest X-ray', why: '' }]);
  assert.strictEqual(r.localContext, '');
});

test('parseGuideOutput keeps an optional local context note from the model', () => {
  const r = G.parseGuideOutput(JSON.stringify({
    redFlags: [], differentials: [{ diagnosis: 'Pulmonary TB', likelihood: 'likely' }], questions: [], checks: [], investigations: [],
    localContext: '  TB is endemic in the Philippines;   test early in patients with diabetes and weight loss.  '
  }), {});
  assert.strictEqual(r.localContext, 'TB is endemic in the Philippines; test early in patients with diabetes and weight loss.');
});

test('parseGuideOutput rejects bad JSON and missing fields', () => {
  assert.throws(() => G.parseGuideOutput('nope', {}), (e) => e.code === 'bad-response' && /not valid JSON/.test(e.message));
  assert.throws(() => G.parseGuideOutput('{"foo":[]}', {}), (e) => e.code === 'bad-response' && /missing the expected fields/.test(e.message));
  const empty = G.parseGuideOutput(JSON.stringify({ redFlags: [], differentials: [], questions: [], checks: [], investigations: [] }), {});
  assert.strictEqual(empty.isEmpty, true);
});

test('guide fails fast without a key or notes', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 200, text: async () => '{}' }; };
  await assert.rejects(() => G.guide({ notes: NOTES, fetchImpl }), (e) => e.code === 'no-key');
  await assert.rejects(() => G.guide({ apiKey: 'k', notes: '  ', fetchImpl }), (e) => e.code === 'empty');
  assert.strictEqual(called, false);
});

test('guideViaServer posts notes, meta and soap to /api/guide', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { redFlags: [], differentials: [{ diagnosis: 'X', likelihood: 'likely', rationale: '', distinguishing: '' }], questions: [], checks: [], investigations: [], isEmpty: false, engine: 'gemini', model: 'gemini-helium' } }));
  const soap = { S: ['a'], O: [], A: [], P: [] };
  const r = await G.guideViaServer({ notes: NOTES, meta: { age: '34' }, soap, fetchImpl: ok, serverBase: 'http://localhost:8080' });
  assert.strictEqual(ok.calls[0].url, 'http://localhost:8080/api/guide');
  assert.deepStrictEqual(JSON.parse(ok.calls[0].init.body), { notes: NOTES, meta: { age: '34' }, soap });
  assert.strictEqual(r.differentials[0].diagnosis, 'X');

  const bad = mockFetch(() => ({ status: 502, body: { error: 'Gemini is having trouble right now (HTTP 503).', code: 'server' } }));
  await assert.rejects(() => G.guideViaServer({ notes: NOTES, fetchImpl: bad }), (e) => e.code === 'server' && /having trouble/.test(e.message));

  const wrong = mockFetch(() => ({ status: 200, body: { hello: 'world' } }));
  await assert.rejects(() => G.guideViaServer({ notes: NOTES, fetchImpl: wrong }), (e) => e.code === 'bad-response');
});

test('extract sends image and document parts without a JSON schema and returns the transcription', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { id: 'int_x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: '34F sore throat 3 days, fever 38.4. BP 118/76. likely viral pharyngitis.' }] }] } }));
  const r = await G.extract({
    apiKey: 'k', model: 'gemini-3.5-flash-lite', hint: 'typed notes',
    attachments: [
      { kind: 'image', mimeType: 'image/png', data: 'data:image/png;base64,AAAA', name: 'note.png' },
      { kind: 'document', mimeType: 'application/pdf', data: 'BBBB', name: 'letter.pdf' }
    ],
    fetchImpl: ok
  });
  const body = JSON.parse(ok.calls[0].init.body);
  assert.strictEqual(ok.calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.strictEqual(body.store, false);
  assert.strictEqual(body.response_format, undefined, 'plain text output, no JSON schema');
  assert(Array.isArray(body.input));
  assert.strictEqual(body.input[0].type, 'text');
  assert(body.input[0].text.includes('medical scribe assistant'));
  assert(body.input[0].text.includes('typed notes'));
  assert.deepStrictEqual(body.input[1], { type: 'image', data: 'AAAA', mime_type: 'image/png' });
  assert.deepStrictEqual(body.input[2], { type: 'document', data: 'BBBB', mime_type: 'application/pdf' });
  assert.strictEqual(r.text, '34F sore throat 3 days, fever 38.4. BP 118/76. likely viral pharyngitis.');
  assert.strictEqual(r.engine, 'gemini');
  assert.strictEqual(r.model, 'gemini-3.5-flash-lite');
});

test('extract handles no-clinical-content replies and validates its inputs', async () => {
  const nothing = mockFetch(() => ({ status: 200, body: { output_text: 'NO_CLINICAL_CONTENT' } }));
  await assert.rejects(
    () => G.extract({ apiKey: 'k', attachments: [{ kind: 'image', mimeType: 'image/png', data: 'AAAA' }], fetchImpl: nothing }),
    (e) => e.code === 'empty' && /No clinical notes/.test(e.message)
  );

  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 200, text: async () => '{}' }; };
  await assert.rejects(() => G.extract({ apiKey: 'k', attachments: [], fetchImpl }), (e) => e.code === 'empty');
  await assert.rejects(() => G.extract({ attachments: [{ kind: 'image', mimeType: 'image/png', data: 'AAAA' }], fetchImpl }), (e) => e.code === 'no-key');
  assert.strictEqual(called, false);
});

test('extractViaServer posts attachments to /api/extract', async () => {
  const ok = mockFetch(() => ({ status: 200, body: { text: '34F sore throat', model: 'gemini-helium', engine: 'gemini' } }));
  const attachments = [{ kind: 'image', mimeType: 'image/jpeg', data: 'AAAA', name: 'p.jpg' }];
  const r = await G.extractViaServer({ attachments, hint: 'hi', fetchImpl: ok, serverBase: 'http://localhost:8080' });
  assert.strictEqual(ok.calls[0].url, 'http://localhost:8080/api/extract');
  assert.deepStrictEqual(JSON.parse(ok.calls[0].init.body), { attachments, hint: 'hi' });
  assert.strictEqual(r.text, '34F sore throat');

  const wrong = mockFetch(() => ({ status: 200, body: { nope: true } }));
  await assert.rejects(() => G.extractViaServer({ attachments, fetchImpl: wrong }), (e) => e.code === 'bad-response');
});

(async function run() {
  let failed = 0;
  for (const [name, fn] of CHECKS) {
    try { await fn(); console.log('  PASS  ' + name); }
    catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n        ') : e)); }
  }
  if (failed) { console.log('\n' + failed + ' test(s) failed.'); process.exit(1); }
  console.log('\nAll ' + CHECKS.length + ' Gemini tests passed.');
})();
