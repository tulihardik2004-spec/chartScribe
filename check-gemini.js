#!/usr/bin/env node
/* Live Gemini connection check.
   Reads GEMINI_API_KEY and GEMINI_MODEL from the environment or .env, sends a tiny sample
   note through the real Gemini API and prints the structured result or the error.
   Usage:  node check-gemini.js            (uses GEMINI_MODEL from .env, default gemini-helium)
           node check-gemini.js gemini-helium   (try another model)
*/
'use strict';

const Gemini = require('./gemini.js');
const { loadDotEnv } = require('./server.js');
loadDotEnv();

const key = (process.env.GEMINI_API_KEY || '').trim();
const model = (process.argv[2] || process.env.GEMINI_MODEL || Gemini.DEFAULT_MODEL).trim();

(async function () {
  if (!key) {
    console.error('No GEMINI_API_KEY found. Put your key in .env (GEMINI_API_KEY=...) and try again.');
    process.exit(1);
  }
  const masked = key.slice(0, 3) + '…' + key.slice(-2) + ' (' + key.length + ' chars)';
  console.log('Testing key ' + masked + ' with model ' + model + ' …');
  const t0 = Date.now();
  try {
    const r = await Gemini.testConnection({ mode: 'browser', apiKey: key, model: model });
    console.log('✓ Connected in ' + ((Date.now() - t0) / 1000).toFixed(2) + 's — model reported: ' + (r.model || model));
    console.log('Structured response:');
    console.log(JSON.stringify(r.sections, null, 2));
    process.exit(0);
  } catch (e) {
    console.error('✕ ' + ((e && e.message) || 'Request failed.'));
    if (e && e.detail) console.error('  Details from Gemini: ' + e.detail);
    console.error('  Code: ' + ((e && e.code) || 'unknown') + '  (after ' + ((Date.now() - t0) / 1000).toFixed(2) + 's)');
    process.exit(1);
  }
})();
