/* ChartCadet × Google Gemini — turns rough notes into structured SOAP sections
   using the Gemini Interactions API with a JSON-schema response.
   Browser: window.ChartGemini (requires ChartParser). Node: module.exports = factory(require('./parser.js')). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'));
  else root.ChartGemini = factory(root.ChartParser);
})(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  var API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  var DEFAULT_MODEL = 'gemini-helium';
  var TIMEOUT_MS = 90000;

  /* Token counts (when Gemini reports them) so the server can log the real cost per note. */
  function usageNumber() {
    for (var i = 0; i < arguments.length; i++) {
      if (typeof arguments[i] === 'number' && isFinite(arguments[i])) return arguments[i];
    }
    return null;
  }
  function usageFrom(data) {
    if (!data || typeof data !== 'object') return null;
    var u = data.usage || data.usageMetadata || data.usage_metadata || null;
    if (!u && Array.isArray(data.steps)) {
      for (var i = 0; i < data.steps.length; i++) {
        var s = data.steps[i];
        var su = s && (s.usage || s.usageMetadata || s.usage_metadata);
        if (su) { u = su; break; }
      }
    }
    if (!u || typeof u !== 'object') return null;
    var input = usageNumber(u.input_tokens, u.inputTokens, u.total_input_tokens, u.totalInputTokens, u.prompt_token_count, u.promptTokenCount, u.prompt_tokens);
    var output = usageNumber(u.output_tokens, u.outputTokens, u.total_output_tokens, u.totalOutputTokens, u.candidates_token_count, u.candidatesTokenCount, u.response_tokens);
    if (input === null && output === null) return null;
    return { input: input, output: output };
  }

  /* Latin-script output languages offered in the UI (the built-in PDF font can render these;
     other scripts still print correctly and fall back to ASCII in downloaded PDFs). */
  var LANGUAGES = ['English', 'Deutsch', 'Română', 'Español', 'Français', 'Italiano', 'Português', 'Nederlands', 'Polski', 'Türkçe', 'Čeština', 'Magyar', 'Svenska', 'Dansk', 'Norsk', 'Suomi'];

  var MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium — recommended, fast & efficient' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite — fastest on free tier, lowest cost' },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite — fast & cheap' },
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash — balanced' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash — stable, may be slow' },
    { id: 'gemini-4-neon', label: 'Gemini Neon — frontier (may need paid tier)' },
    { id: 'gemini-4-carbon', label: 'Gemini Carbon — strongest reasoning (may need paid tier)' }
  ];

  var SCHEMA = {
    type: 'object',
    properties: {
      subjective: {
        type: 'array', items: { type: 'string' },
        description: 'Symptoms, history and information reported by the patient, plus the reason for the visit.'
      },
      objective: {
        type: 'array', items: { type: 'string' },
        description: 'Vital signs, examination findings, and laboratory or imaging results.'
      },
      assessment: {
        type: 'array', items: { type: 'string' },
        description: 'Diagnoses, clinical impressions and differential diagnoses.'
      },
      plan: {
        type: 'array', items: { type: 'string' },
        description: 'Medications with dose/route/frequency, tests ordered, advice, referrals and follow-up.'
      }
    },
    required: ['subjective', 'objective', 'assessment', 'plan']
  };

  /* Schema for the clinical reasoning guide (differentials, questions, checks, workup). */
  var GUIDE_SCHEMA = {
    type: 'object',
    properties: {
      redFlags: {
        type: 'array',
        description: 'Emergency or must-not-miss features that have to be ruled out first.',
        items: {
          type: 'object',
          properties: {
            finding: { type: 'string', description: 'Specific red-flag symptom or sign to look for.' },
            concern: { type: 'string', description: 'Why it matters and what urgent diagnosis or action it points to.' }
          },
          required: ['finding', 'concern']
        }
      },
      differentials: {
        type: 'array',
        description: 'Ranked differential diagnoses, most likely first, 4 to 6 items including at least one can\'t-miss diagnosis.',
        items: {
          type: 'object',
          properties: {
            diagnosis: { type: 'string', description: 'Name of the diagnosis.' },
            likelihood: { type: 'string', enum: ['most likely', 'likely', 'possible', "can't-miss"], description: 'How strongly the documented case supports this diagnosis.' },
            rationale: { type: 'string', description: 'One short line on why this diagnosis fits the findings in the notes.' },
            distinguishing: { type: 'string', description: 'Key features that would confirm or exclude it.' }
          },
          required: ['diagnosis', 'likelihood', 'rationale', 'distinguishing']
        }
      },
      questions: {
        type: 'array',
        description: 'Specific history questions to ask the patient, at least 12 items.',
        items: {
          type: 'object',
          properties: {
            category: { type: 'string', description: 'Short topic label, e.g. "Onset & character", "Associated symptoms", "Risk factors".' },
            question: { type: 'string', description: 'The question as the clinician would ask the patient.' },
            lookFor: { type: 'string', description: 'What a positive answer suggests or which diagnosis it points to.' }
          },
          required: ['category', 'question', 'lookFor']
        }
      },
      checks: {
        type: 'array',
        description: 'Essential signs and symptoms to check, at least 15 items, covering the relevant body systems.',
        items: {
          type: 'object',
          properties: {
            system: { type: 'string', description: 'Body system or exam domain, e.g. "Vitals", "Respiratory", "Cardiovascular", "Abdomen", "Neurological", "Skin".' },
            kind: { type: 'string', enum: ['sign', 'symptom'], description: 'Whether the item is an examination sign or a symptom to check for.' },
            finding: { type: 'string', description: 'The sign or symptom to look for.' },
            why: { type: 'string', description: 'What it indicates or which diagnosis it supports.' }
          },
          required: ['system', 'kind', 'finding', 'why']
        }
      },
      investigations: {
        type: 'array',
        description: 'Initial bedside tests, laboratory tests or imaging, 4 to 8 items.',
        items: {
          type: 'object',
          properties: {
            test: { type: 'string', description: 'Name of the test or investigation.' },
            why: { type: 'string', description: 'What it helps confirm, exclude or monitor.' }
          },
          required: ['test', 'why']
        }
      },
      localContext: {
        type: 'string',
        description: 'If a patient location (city/country) is given: 1 to 2 sentences on how local epidemiology or exposures shaped the differential, questions, checks or workup (e.g. endemic infections, seasonal or environmental risks, locally common conditions). Empty string when no location is given or nothing local changes the reasoning.'
      }
    },
    required: ['redFlags', 'differentials', 'questions', 'checks', 'investigations']
  };

  function GeminiError(message, code, detail) {
    var e = new Error(message);
    e.name = 'GeminiError';
    e.code = code || 'unknown';
    if (detail) e.detail = detail;
    return e;
  }

  function getFetch(explicit) {
    if (explicit) return explicit;
    return typeof fetch !== 'undefined' ? fetch : null;
  }

  /* ---------- prompt ---------- */

  function previousContextLines(meta) {
    var prev = meta && typeof meta.previousContext === 'string' ? meta.previousContext.trim() : '';
    if (!prev) return [];
    return [
      'PREVIOUS VISITS FOR THIS SAME CASE (de-identified context only, oldest first):',
      '<<<',
      prev.slice(0, 12000),
      '>>>',
      'The ROUGH NOTES below describe the CURRENT visit only (often just what changed). Write the output for the current visit; carry forward still-active problems, medications and allergies from previous visits where relevant, note what changed since the last visit, and do not present resolved past problems as if they are current.',
      ''
    ];
  }

  function buildPrompt(notes, meta) {
    meta = meta || {};
    var lines = [];
    lines.push('You are a clinical documentation assistant. Convert the ROUGH NOTES below into a structured SOAP note.');
    lines.push('');
    lines.push('Rules:');
    lines.push('- Be faithful to the notes. Never invent symptoms, findings, diagnoses, medications, doses, results or follow-up that are not stated or directly implied.');
    lines.push('- Keep the original wording and clinical abbreviations where possible; only clean up grammar, spacing and capitalisation.');
    lines.push('- The notes are de-identified. Never output a patient name, address, date of birth, phone number, email, hospital/MRN or other identifier; if one appears, leave it out or replace it with [removed].');
    lines.push("- subjective: symptoms, history, the patient's reported information and the reason for the visit.");
    lines.push('- objective: vital signs, examination findings, and lab or imaging results. Keep a group of vitals given together as one item.');
    lines.push('- assessment: diagnoses, clinical impressions and differentials.');
    lines.push('- plan: each medication with its dose/route/frequency as its own item; then tests, advice, referrals and follow-up.');
    lines.push('- Each item is one short standalone line without a bullet character or section label.');
    lines.push('- If a section has no content in the notes, return an empty array for it.');
    var soapLang = meta.language && !/^english$/i.test(String(meta.language).trim()) ? String(meta.language).trim() : '';
    if (soapLang) lines.push('- Write every SOAP item in ' + soapLang + '. Translate the prose, but keep the JSON field names as defined in the schema, stay faithful to the notes, and keep standard clinical abbreviations and medication names unchanged.');
    lines.push('- Respond with only the JSON object matching the schema.');
    lines.push('');
    var ctx = [];
    if (meta.age) ctx.push('age: ' + meta.age);
    if (meta.visitType) ctx.push('visit type: ' + meta.visitType);
    if (meta.location) ctx.push('location: ' + meta.location);
    if (ctx.length) {
      lines.push('Patient context (for reference only, do not repeat it): ' + ctx.join(', '));
      lines.push('');
    }
    previousContextLines(meta).forEach(function (l) { lines.push(l); });
    lines.push('ROUGH NOTES:');
    lines.push('<<<');
    lines.push(String(notes || '').trim());
    lines.push('>>>');
    return lines.join('\n');
  }

  function buildGuidePrompt(notes, meta, soap) {
    meta = meta || {};
    var lines = [];
    lines.push('You are an experienced clinician teaching a medical student at the bedside. Build a concise, practical clinical reasoning guide from the case below.');
    lines.push('');
    lines.push('Rules:');
    lines.push('- Base the guide on the documented case. Never state as fact anything not in the notes; when information is missing, make the question or check about finding it.');
    lines.push('- The case is de-identified. Never include a patient name, address, date of birth, phone, email, hospital/MRN or other identifier in the guide.');
    lines.push('- redFlags: 2 to 5 emergency or urgent features to ask about or check first. If the case looks benign, say what finding would change that.');
    lines.push("- differentials: rank 4 to 6 diagnoses, most likely first, and always include at least one can't-miss diagnosis even if less likely. Tie each rationale to the notes; give the key features that would confirm or exclude it.");
    lines.push('- questions: write at least 12 specific history questions a clinician would actually ask this patient, grouped under short category labels. State what a positive answer would suggest.');
    lines.push("- checks: list at least 15 essential signs and symptoms to check, grouped by body system, always including vitals and a focused exam for both the leading and the can't-miss diagnoses. Cover every body system relevant to the differentials. Label each as sign or symptom and give its relevance in one short phrase.");
    lines.push('- investigations: 4 to 8 initial bedside tests, labs or imaging, each with a one-line reason.');
    lines.push("- Location & local epidemiology: when a patient location (city/country) is given, take it into account throughout. Consider infections endemic to that area, environmental, occupational or seasonal exposures, and locally common conditions when ranking differentials, writing questions and checks, and choosing initial investigations. Note the local link briefly in the relevant rationale or why. Do not add exotic diseases that do not fit the documented findings, and never assume travel or exposure the notes do not support. When no location is given, reason without geography.");
    lines.push('- localContext: 1 to 2 sentences summarising how the location shaped your reasoning (or an empty string when no location is given or nothing local changes it).');
    var guideLang = meta.language && !/^english$/i.test(String(meta.language).trim()) ? String(meta.language).trim() : '';
    if (guideLang) lines.push('- Write all guide prose in ' + guideLang + ': every red flag, differential name, rationale, distinguishing feature, question, lookFor, check finding, why, investigation test, why and localContext. Keep the JSON field names and the likelihood enum values exactly as defined in the schema (in English), and keep standard clinical abbreviations and medication names unchanged.');
    lines.push('- Keep every line specific to this case. No textbook filler and no generic advice such as "full history and examination".');
    lines.push('- Use plain clinical language suitable for a medical student or junior doctor.');
    lines.push('- Respond with only the JSON object matching the schema.');
    lines.push('');
    var ctx = [];
    if (meta.age) ctx.push('age: ' + meta.age);
    if (meta.visitType) ctx.push('visit type: ' + meta.visitType);
    if (meta.location) ctx.push('location: ' + meta.location);
    if (ctx.length) { lines.push('Patient context (for reference only, do not repeat it): ' + ctx.join(', ')); lines.push(''); }
    previousContextLines(meta).forEach(function (l) { lines.push(l); });
    if (soap && typeof soap === 'object') {
      var soapLines = [];
      ['S', 'O', 'A', 'P'].forEach(function (k) {
        var arr = Array.isArray(soap[k]) ? soap[k] : (soap[k] ? [soap[k]] : []);
        var items = arr.map(function (x) { return String(x).replace(/^[\s•\-*]+/, '').trim(); }).filter(Boolean);
        if (items.length) soapLines.push(k + ': ' + items.join('; '));
      });
      if (soapLines.length) {
        lines.push('STRUCTURED SOAP NOTE:');
        lines.push('<<<');
        lines.push(soapLines.join('\n'));
        lines.push('>>>');
        lines.push('');
      }
    }
    lines.push('ROUGH NOTES:');
    lines.push('<<<');
    lines.push(String(notes || '').trim());
    lines.push('>>>');
    return lines.join('\n');
  }

  /* ---------- response handling ---------- */

  function extractText(data) {
    if (!data) return '';
    if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;

    var texts = [];
    function collect(blocks) {
      (blocks || []).forEach(function (b) {
        if (typeof b === 'string') { texts.push(b); return; }
        if (!b || typeof b.text !== 'string') return;
        if (typeof b.type === 'string' && /thought|thinking|reasoning/i.test(b.type)) return;
        texts.push(b.text);
      });
    }

    (data.steps || []).forEach(function (step) {
      if (!step) return;
      var type = step.type || '';
      if (type === 'model_output' || type === 'model_output_step') collect(step.content);
    });
    if (!texts.length && Array.isArray(data.outputs)) {
      data.outputs.forEach(function (o) {
        if (!o) return;
        if (typeof o.text === 'string') collect([o]);
        else collect(o.content || o.parts);
      });
    }
    if (!texts.length && typeof data.output === 'string') texts.push(data.output);
    if (!texts.length && Array.isArray(data.candidates)) {
      data.candidates.forEach(function (c) { collect(c && c.content && c.content.parts); });
    }
    return texts.join('');
  }

  function stripFences(text) {
    return String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  function coerceList(v) {
    if (Array.isArray(v)) {
      return v.filter(function (x) { return typeof x === 'string' || typeof x === 'number'; })
        .map(function (x) { return String(x); });
    }
    if (typeof v === 'string' && v.trim()) return [v];
    return [];
  }

  function cleanItems(list) {
    var seen = {};
    var out = [];
    list.forEach(function (raw) {
      var s = String(raw).replace(/^[\s•\-*–—]+/, '').replace(/\s+/g, ' ').trim();
      if (!s) return;
      var key = s.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push(s);
    });
    return out;
  }

  function parseJsonObject(outText, errMsg) {
    var t = stripFences(outText);
    var obj = null;
    try { obj = JSON.parse(t); } catch (e1) {
      var a = t.indexOf('{');
      var b = t.lastIndexOf('}');
      if (a >= 0 && b > a) { try { obj = JSON.parse(t.slice(a, b + 1)); } catch (e2) { obj = null; } }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw GeminiError(errMsg || 'Gemini returned a response that was not valid JSON. Try again.', 'bad-response');
    }
    return obj;
  }

  /* Turn the model's JSON text into the same shape as ChartParser.parseNotes(). */
  function parseModelOutput(outText, opts) {
    opts = opts || {};
    var obj = parseJsonObject(outText, 'Gemini returned a response that was not valid JSON. Try again.');

    var map = { subjective: 'S', objective: 'O', assessment: 'A', plan: 'P' };
    var plain = { S: [], O: [], A: [], P: [] };
    var found = false;
    var total = 0;
    Object.keys(obj).forEach(function (k) {
      var key = map[String(k).toLowerCase()];
      if (!key) return;
      found = true;
      var items = cleanItems(coerceList(obj[k]));
      plain[key] = items;
      total += items.length;
    });
    if (!found) throw GeminiError('Gemini response was missing the SOAP fields. Try again.', 'bad-response');

    var sections = { S: [], O: [], A: [], P: [] };
    ['S', 'O', 'A', 'P'].forEach(function (k) {
      sections[k] = plain[k].map(function (x) { return '• ' + x; });
    });

    var meta = opts.meta || {};
    var demo = Parser.detectDemographics(opts.notes);
    return {
      sections: sections,
      demographics: { age: meta.age ? String(meta.age) : demo.age, sex: demo.sex },
      isEmpty: total === 0,
      engine: 'gemini',
      model: opts.model || DEFAULT_MODEL
    };
  }

  /* ---------- clinical reasoning guide parsing ---------- */

  function cleanStr(v) {
    if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim();
    if (typeof v === 'number') return String(v);
    return '';
  }

  function toArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') return [v];
    if (typeof v === 'string' && v.trim()) return [v];
    return [];
  }

  function normLikelihood(v, index) {
    var s = cleanStr(v).toLowerCase();
    if (/can'?t|cannot|must.?not|never.?miss|do not miss/.test(s)) return "can't-miss";
    if (/most/.test(s)) return 'most likely';
    if (/^likely$|^probable$|^high/.test(s)) return 'likely';
    if (/possible|less likely|unlikely|differential|low/.test(s)) return 'possible';
    return index === 0 ? 'most likely' : 'possible';
  }

  function parseGuideOutput(outText, opts) {
    opts = opts || {};
    var obj = parseJsonObject(outText, 'Gemini returned a clinical guide that was not valid JSON. Try again.');
    var keys = ['redFlags', 'differentials', 'questions', 'checks', 'investigations'];
    var hasAny = keys.some(function (k) { return Array.isArray(obj[k]) || (obj[k] && typeof obj[k] === 'object') || typeof obj[k] === 'string'; });
    if (!hasAny) throw GeminiError("Gemini's guide response was missing the expected fields. Try again.", 'bad-response');

    var redFlags = toArray(obj.redFlags).map(function (x) {
      if (typeof x === 'string') return { finding: cleanStr(x), concern: '' };
      x = x || {};
      return { finding: cleanStr(x.finding || x.flag || x.sign), concern: cleanStr(x.concern || x.why || x.reason) };
    }).filter(function (x) { return x.finding; }).slice(0, 8);

    var differentials = toArray(obj.differentials).map(function (x, i) {
      if (typeof x === 'string') return { diagnosis: cleanStr(x), likelihood: i === 0 ? 'most likely' : 'possible', rationale: '', distinguishing: '' };
      x = x || {};
      return {
        diagnosis: cleanStr(x.diagnosis || x.name),
        likelihood: normLikelihood(x.likelihood || x.probability, i),
        rationale: cleanStr(x.rationale || x.why || x.fits),
        distinguishing: cleanStr(x.distinguishing || x.keyFeatures || x.discriminator || x.howToDistinguish)
      };
    }).filter(function (x) { return x.diagnosis; }).slice(0, 8);

    var questions = toArray(obj.questions).map(function (x) {
      if (typeof x === 'string') return { category: 'History', question: cleanStr(x), lookFor: '' };
      x = x || {};
      return {
        category: cleanStr(x.category || x.topic) || 'History',
        question: cleanStr(x.question || x.q),
        lookFor: cleanStr(x.lookFor || x.rationale || x.why || x.pointsTo)
      };
    }).filter(function (x) { return x.question; }).slice(0, 25);

    var checks = toArray(obj.checks).map(function (x) {
      if (typeof x === 'string') return { system: 'General', kind: 'sign', finding: cleanStr(x), why: '' };
      x = x || {};
      var kind = /symptom/i.test(cleanStr(x.kind || x.type)) ? 'symptom' : 'sign';
      return {
        system: cleanStr(x.system || x.group) || 'General',
        kind: kind,
        finding: cleanStr(x.finding || x.item || x.name),
        why: cleanStr(x.why || x.rationale || x.significance)
      };
    }).filter(function (x) { return x.finding; }).slice(0, 30);

    var investigations = toArray(obj.investigations).map(function (x) {
      if (typeof x === 'string') return { test: cleanStr(x), why: '' };
      x = x || {};
      return { test: cleanStr(x.test || x.name), why: cleanStr(x.why || x.rationale || x.reason) };
    }).filter(function (x) { return x.test; }).slice(0, 12);

    var total = redFlags.length + differentials.length + questions.length + checks.length + investigations.length;
    return {
      redFlags: redFlags,
      differentials: differentials,
      questions: questions,
      checks: checks,
      investigations: investigations,
      localContext: cleanStr(obj.localContext || obj.local_context || obj.epidemiology || obj.locationContext),
      isEmpty: total === 0,
      engine: 'gemini',
      model: opts.model || DEFAULT_MODEL
    };
  }

  function apiMessage(data, fallbackText) {
    // Google can return the error either as { error: {...} } or [{ error: {...} }].
    var root = Array.isArray(data) ? data[0] : data;
    if (root && root.error) {
      if (typeof root.error === 'string') return root.error;
      if (root.error.message) return root.error.message;
    }
    return String(fallbackText || '').slice(0, 200);
  }

  function errorFromResponse(status, data, rawText, model) {
    var msg = apiMessage(data, rawText);
    var lower = msg.toLowerCase();
    var text;
    if (status === 400 && /api key not valid|api_key_invalid|invalid api key|api key expired/.test(lower)) {
      return GeminiError('Gemini rejected the API key. Check the key in AI settings.', 'auth', msg);
    }
    if (status === 401 || status === 403) {
      return GeminiError('Gemini rejected the API key, or the key lacks access to the Generative Language API.', 'auth', msg);
    }
    if (status === 404) {
      return GeminiError('Model "' + model + '" was not found for this API key. Choose a different model in AI settings.', 'not-found', msg);
    }
    if (status === 429) {
      return GeminiError('Gemini rate limit or quota reached for "' + model + '". Wait a moment, or pick a lighter model such as gemini-3.5-flash-lite in AI settings (frontier models may need a paid tier).', 'quota', msg);
    }
    if (status >= 500) {
      return GeminiError('Gemini is having trouble right now (HTTP ' + status + '). Try again in a moment.', 'server', msg);
    }
    text = 'Gemini returned an error (HTTP ' + status + ')' + (msg ? ': ' + msg : '.');
    return GeminiError(text, 'api', msg);
  }

  /* ---------- direct Gemini call ---------- */

  async function callInteractions(opts) {
    var model = String(opts.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    var base = String(opts.apiBase || API_BASE).replace(/\/+$/, '');
    var payload = {
      model: model,
      input: opts.input !== undefined ? opts.input : opts.prompt,
      store: false,
      generation_config: { temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.1 }
    };
    if (opts.schema) payload.response_format = { type: 'text', mime_type: 'application/json', schema: opts.schema };

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timeoutMs = opts.timeoutMs || TIMEOUT_MS;
    var timer = controller && timeoutMs > 0 ? setTimeout(function () { controller.abort(); }, timeoutMs) : null;

    var res, rawText = '', data = null;
    var attempt = 0;
    try {
      while (true) {
        try {
          res = await opts.fetchImpl(base + '/interactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
            body: JSON.stringify(payload),
            signal: controller ? controller.signal : undefined
          });
          rawText = await res.text();
        } catch (e) {
          if (e && e.name === 'AbortError') {
            throw GeminiError('Gemini took too long to respond. Try again, or pick a faster model.', 'timeout');
          }
          if (attempt++ < 1) {
            await new Promise(function (resolve) { setTimeout(resolve, 700); });
            continue;
          }
          throw GeminiError('Could not reach Gemini. Check your internet connection, or use the local server option (node server.js).', 'network', e && e.message ? e.message : String(e));
        }
        if (res.ok || attempt > 0 || (res.status !== 429 && res.status < 500)) break;
        attempt++;
        await new Promise(function (resolve) { setTimeout(resolve, 700); });
      }
    } finally {
      if (timer) clearTimeout(timer);
    }

    try { data = rawText ? JSON.parse(rawText) : null; } catch (e) { data = null; }
    if (!res.ok) throw errorFromResponse(res.status, data, rawText, model);

    var outText = extractText(data);
    if (!outText.trim()) throw GeminiError('Gemini returned an empty response. Try again.', 'bad-response');
    var u = usageFrom(data);
    if (typeof opts.onUsage === 'function') opts.onUsage(u);
    return outText;
  }

  function validateDirectCall(opts) {
    opts = opts || {};
    var notes = String(opts.notes || '').trim();
    if (!notes) throw GeminiError('Type some rough notes first.', 'empty');
    var apiKey = String(opts.apiKey || '').trim();
    if (!apiKey) throw GeminiError('Add your Gemini API key in AI settings first.', 'no-key');
    var fetchImpl = getFetch(opts.fetchImpl);
    if (!fetchImpl) throw GeminiError('Network requests are not available here.', 'unsupported');
    return {
      notes: notes,
      apiKey: apiKey,
      fetchImpl: fetchImpl,
      model: String(opts.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL
    };
  }

  async function structure(opts) {
    opts = opts || {};
    var v = validateDirectCall(opts);
    var usage = null;
    var outText = await callInteractions({
      apiKey: v.apiKey, model: v.model, prompt: buildPrompt(v.notes, opts.meta || {}),
      schema: SCHEMA, temperature: 0.1, apiBase: opts.apiBase, fetchImpl: v.fetchImpl, timeoutMs: opts.timeoutMs,
      onUsage: function (u) { usage = u; }
    });
    var result = parseModelOutput(outText, { notes: v.notes, meta: opts.meta, model: v.model });
    result.usage = usage;
    return result;
  }

  /* Clinical reasoning guide: differentials, questions to ask, signs/symptoms to check, initial workup. */
  async function guide(opts) {
    opts = opts || {};
    var v = validateDirectCall(opts);
    var usage = null;
    var outText = await callInteractions({
      apiKey: v.apiKey, model: v.model, prompt: buildGuidePrompt(v.notes, opts.meta || {}, opts.soap || null),
      schema: GUIDE_SCHEMA, temperature: 0.2, apiBase: opts.apiBase, fetchImpl: v.fetchImpl, timeoutMs: opts.timeoutMs,
      onUsage: function (u) { usage = u; }
    });
    var parsedGuide = parseGuideOutput(outText, { model: v.model });
    parsedGuide.usage = usage;
    return parsedGuide;
  }

  function buildAskPrompt(context, question, meta) {
    meta = meta || {};
    var lang = meta.language && LANGUAGES.indexOf(meta.language) >= 0 && meta.language !== 'English'
      ? '\nWrite the answer in ' + meta.language + '.'
      : '';
    return [
      'You are a clinical documentation assistant answering a doctor\'s question about ONE de-identified patient case. The case notes are between the markers below.',
      '',
      'Rules:',
      '- Answer ONLY from the case notes. If the answer is not stated in them, say "Not stated in the notes" and, if helpful, say what to check — never invent findings, values or history.',
      '- Cite the visit date for each fact you use (e.g. "on 12 Jan").',
      '- Be concise and clinical. Do not output any patient names or identifiers.',
      '- This is documentation support for a clinician, not medical advice to a patient.' + lang,
      '',
      '<<<CASE NOTES',
      String(context || '').slice(0, 12000),
      '>>>',
      '',
      'Question: ' + String(question || '').slice(0, 1000)
    ].join('\n');
  }

  /* Answer a clinician question grounded in one de-identified case's notes. Returns { answer, model, engine }. */
  async function ask(opts) {
    opts = opts || {};
    var question = String(opts.question || '').trim();
    if (!question) throw GeminiError('Type a question first.', 'empty');
    var context = String(opts.context || '').trim();
    if (!context) throw GeminiError('This case has no notes to answer from yet.', 'empty');
    var apiKey = String(opts.apiKey || '').trim();
    if (!apiKey) throw GeminiError('Add your Gemini API key in AI settings first.', 'no-key');
    var fetchImpl = getFetch(opts.fetchImpl);
    if (!fetchImpl) throw GeminiError('Network requests are not available here.', 'unsupported');
    var model = String(opts.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    var outText = await callInteractions({
      apiKey: apiKey, model: model, prompt: buildAskPrompt(context, question, opts.meta || {}),
      temperature: 0.2, apiBase: opts.apiBase, fetchImpl: fetchImpl, timeoutMs: opts.timeoutMs
    });
    var answer = stripFences(outText).trim();
    if (!answer) throw GeminiError('Gemini returned an empty answer. Try again.', 'bad-response');
    return { answer: answer, model: model, engine: 'gemini' };
  }

  var EXTRACT_INSTRUCTIONS = [
    'You are a medical scribe assistant. Read the attached file(s) — photos or scans of handwritten or printed clinical notes, referral letters, discharge summaries, lab or imaging reports, prescriptions, or PDFs — and transcribe ALL clinically relevant information into plain-text rough notes.',
    '',
    'Rules:',
    '- Output plain text only: no Markdown fences, no heading such as "Transcription", no commentary, no summary.',
    '- Include every clinically relevant detail present: patient age/sex, presenting complaint and history, symptoms and duration, vitals, examination findings, lab and imaging results with units, diagnoses or impressions, medications with dose/route/frequency, procedures, follow-up and referrals.',
    '- Omit patient identifiers: do NOT transcribe patient names, hospital/MRN or insurance numbers, dates of birth, addresses, phone numbers or email addresses. Replace any that appear with [name removed], [ID removed], [DOB removed], [address removed], [phone removed] or [email removed]. Keep age, sex and all clinical details.',
    '- Keep the original wording, clinical abbreviations and numbers. Do not interpret, diagnose, correct or invent anything. For any word you cannot read, write [illegible].',
    '- Write each item on its own short line in the order it appears, in the same language as the document.',
    '- If the file contains no clinical information at all, reply with the single line: NO_CLINICAL_CONTENT'
  ].join('\n');

  function buildExtractPrompt(hint) {
    var lines = [EXTRACT_INSTRUCTIONS];
    var h = String(hint || '').trim();
    if (h) {
      lines.push('');
      lines.push('The clinician already typed the notes below separately (use only as context to read unclear words; do not repeat them in your answer):');
      lines.push('<<<');
      lines.push(h.slice(0, 4000));
      lines.push('>>>');
    }
    return lines.join('\n');
  }

  function stripDataUrl(d) {
    return String(d || '').replace(/^data:[^,]*,/, '');
  }

  /* Transcribe clinical content from attached images/PDFs into rough-notes text. */
  async function extract(opts) {
    opts = opts || {};
    var list = (Array.isArray(opts.attachments) ? opts.attachments : []).filter(function (a) {
      return a && typeof a.data === 'string' && a.data.trim();
    });
    if (!list.length) throw GeminiError('Attach an image or PDF first.', 'empty');
    var apiKey = String(opts.apiKey || '').trim();
    if (!apiKey) throw GeminiError('Add your Gemini API key in AI settings first.', 'no-key');
    var fetchImpl = getFetch(opts.fetchImpl);
    if (!fetchImpl) throw GeminiError('Network requests are not available here.', 'unsupported');
    var model = String(opts.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

    var parts = [{ type: 'text', text: buildExtractPrompt(opts.hint) }];
    list.slice(0, 6).forEach(function (a) {
      var mime = String(a.mimeType || 'image/jpeg').toLowerCase();
      var isDoc = a.kind === 'document' || mime === 'application/pdf';
      parts.push({ type: isDoc ? 'document' : 'image', data: stripDataUrl(a.data), mime_type: mime });
    });

    var extractUsage = null;
    var outText = await callInteractions({
      apiKey: apiKey, model: model, input: parts, temperature: 0.1,
      apiBase: opts.apiBase, fetchImpl: fetchImpl, timeoutMs: opts.timeoutMs,
      onUsage: function (u) { extractUsage = u; }
    });
    var text = stripFences(outText).trim();
    if (/^NO_CLINICAL_CONTENT\b/.test(text)) {
      throw GeminiError('No clinical notes could be found in that attachment. Try a clearer photo or a different file.', 'empty');
    }
    if (!text) throw GeminiError('Gemini returned an empty transcription. Try again.', 'bad-response');
    return { text: text, model: model, engine: 'gemini', usage: extractUsage };
  }

  /* ---------- local server (-proxy) calls ---------- */

  // Both are stored as raw strings by app.js; nothing is sent when no code is active.
  function accessCode() {
    try { return (typeof localStorage !== 'undefined' && localStorage.getItem('chartcadet.code.v1')) || ''; } catch (e) { return ''; }
  }
  function deviceId() {
    try { return (typeof localStorage !== 'undefined' && localStorage.getItem('chartcadet.device.v1')) || ''; } catch (e) { return ''; }
  }

  async function postToServer(pathname, payload, opts) {
    opts = opts || {};
    var fetchImpl = getFetch(opts.fetchImpl);
    if (!fetchImpl) throw GeminiError('Network requests are not available here.', 'unsupported');
    var base = String(opts.serverBase || '').replace(/\/+$/, '');

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, opts.timeoutMs || TIMEOUT_MS) : null;

    var res, rawText = '', data = null;
    try {
      res = await fetchImpl(base + pathname, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Access-Code': accessCode(),
          'X-Device-Id': deviceId()
        },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      rawText = await res.text();
    } catch (e) {
      if (e && e.name === 'AbortError') throw GeminiError('The local server took too long to respond. Try again.', 'timeout');
      throw GeminiError('Could not reach the local ChartCadet server. Is "node server.js" still running?', 'network');
    } finally {
      if (timer) clearTimeout(timer);
    }

    try { data = rawText ? JSON.parse(rawText) : null; } catch (e) { data = null; }
    if (!res.ok) {
      throw GeminiError((data && data.error) || 'The local server returned an error (HTTP ' + res.status + ').', (data && data.code) || 'server');
    }
    if (!data || typeof data !== 'object') throw GeminiError('Unexpected response from the local server.', 'bad-response');
    return data;
  }

  async function structureViaServer(opts) {
    opts = opts || {};
    var data = await postToServer('/api/structure', { notes: String(opts.notes || ''), meta: opts.meta || {} }, opts);
    if (!data.sections) throw GeminiError('Unexpected response from the local server.', 'bad-response');
    return data;
  }

  async function guideViaServer(opts) {
    opts = opts || {};
    var data = await postToServer('/api/guide', { notes: String(opts.notes || ''), meta: opts.meta || {}, soap: opts.soap || null }, opts);
    if (!Array.isArray(data.differentials) && !Array.isArray(data.questions)) {
      throw GeminiError('Unexpected response from the local server.', 'bad-response');
    }
    return data;
  }

  async function askViaServer(opts) {
    opts = opts || {};
    var data = await postToServer('/api/ask', {
      question: String(opts.question || ''),
      context: String(opts.context || ''),
      meta: opts.meta || {}
    }, opts);
    if (typeof data.answer !== 'string' || !data.answer.trim()) {
      throw GeminiError('Unexpected response from the local server.', 'bad-response');
    }
    return data;
  }

  async function extractViaServer(opts) {
    opts = opts || {};
    var data = await postToServer('/api/extract', {
      attachments: Array.isArray(opts.attachments) ? opts.attachments : [],
      hint: String(opts.hint || '')
    }, opts);
    if (typeof data.text !== 'string') throw GeminiError('Unexpected response from the local server.', 'bad-response');
    return data;
  }

  /* Returns health info ({ok, aiConfigured, model}) when the page is served by server.js, else null. */
  async function checkServer(serverBase, fetchImpl) {
    fetchImpl = getFetch(fetchImpl);
    if (!fetchImpl) return null;
    try {
      var res = await fetchImpl(String(serverBase || '').replace(/\/+$/, '') + '/api/health');
      if (!res.ok) return null;
      var data = await res.json();
      return data && data.ok ? data : null;
    } catch (e) {
      return null;
    }
  }

  var TEST_NOTE = 'Connection test: 30F mild headache 1 day, no fever. BP 118/76. likely tension headache. paracetamol 500mg prn.';

  async function testConnection(opts) {
    opts = opts || {};
    if (opts.mode === 'server') {
      return structureViaServer({ notes: TEST_NOTE, meta: { age: '30' }, serverBase: opts.serverBase, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
    }
    return structure({
      apiKey: opts.apiKey, model: opts.model, notes: TEST_NOTE, meta: { age: '30' },
      apiBase: opts.apiBase, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs
    });
  }

  return {
    structure: structure,
    structureViaServer: structureViaServer,
    guide: guide,
    guideViaServer: guideViaServer,
    ask: ask,
    askViaServer: askViaServer,
    buildAskPrompt: buildAskPrompt,
    extract: extract,
    extractViaServer: extractViaServer,
    checkServer: checkServer,
    testConnection: testConnection,
    extractText: extractText,
    parseModelOutput: parseModelOutput,
    parseGuideOutput: parseGuideOutput,
    buildPrompt: buildPrompt,
    buildGuidePrompt: buildGuidePrompt,
    LANGUAGES: LANGUAGES,
    buildExtractPrompt: buildExtractPrompt,
    EXTRACT_INSTRUCTIONS: EXTRACT_INSTRUCTIONS,
    errorFromResponse: errorFromResponse,
    GeminiError: GeminiError,
    MODELS: MODELS,
    DEFAULT_MODEL: DEFAULT_MODEL,
    API_BASE: API_BASE,
    TEST_NOTE: TEST_NOTE,
    GUIDE_SCHEMA: GUIDE_SCHEMA
  };
});
