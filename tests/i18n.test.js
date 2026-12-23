/* Node tests for i18n.js (interface translations) — run: node tests/i18n.test.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const I = require('../i18n.js');

const ROOT = path.join(__dirname, '..');
const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

test('English is the default and source language', () => {
  I.setLang('en');
  assert.strictEqual(I.getLang(), 'en');
  assert.strictEqual(I.t('Generate notes <span class="kbd">Ctrl + Enter</span>'), 'Generate notes <span class="kbd">Ctrl + Enter</span>');
  assert.strictEqual(I.t('Save to history'), 'Save to history');
  assert.deepStrictEqual(Object.keys(I.LANGS), ['en', 'ro']);
});

test('Romanian translates interface strings and interpolates placeholders', () => {
  assert.strictEqual(I.t('Save to history', null, 'ro'), 'Salvează în istoric');
  assert.strictEqual(I.t('History', null, 'ro'), 'Istoric');
  assert.strictEqual(I.t('Structured with Gemini · {model}', { model: 'gemini-helium' }, 'ro'), 'Structurat cu Gemini · gemini-helium');
  assert.strictEqual(I.t('{n} free notes left', { n: 4 }, 'ro'), '4 note gratuite rămase');
  assert.strictEqual(I.t('{n} free note left', { n: 1 }, 'ro'), '1 notă gratuită rămasă');
  // Unknown strings fall back to English instead of breaking.
  assert.strictEqual(I.t('Not in the dictionary', null, 'ro'), 'Not in the dictionary');
  // Missing variables leave the placeholder visible.
  assert.strictEqual(I.t('Copied {label} — paste into Word, Docs, email or any notes app', {}, 'ro').includes('{label}'), true);
});

test('setLang switches the active language and falls back to English for unknown codes', () => {
  I.setLang('ro');
  assert.strictEqual(I.getLang(), 'ro');
  assert.strictEqual(I.t('Copy'), 'Copiază');
  I.setLang('xx');
  assert.strictEqual(I.getLang(), 'en');
  assert.strictEqual(I.t('Copy'), 'Copy');
  I.setLang('ro');
  I.setLang('en');
});

test('every t() string used by app.js has a Romanian translation with matching placeholders', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const re = /\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
  const SAME_IN_BOTH = ['AI: Gemini']; // identical in English and Romanian
  const keys = new Set();
  let m;
  while ((m = re.exec(src))) keys.add(eval(m[1] + m[2] + m[1]));
  assert(keys.size > 100, 'expected the app UI to pass through t() (' + keys.size + ' keys)');
  for (const key of keys) {
    const ro = I.t(key, null, 'ro');
    assert(ro && ro.trim(), 'empty translation for: ' + key);
    if (!SAME_IN_BOTH.includes(key)) assert.notStrictEqual(ro, key, 'missing Romanian translation for: ' + JSON.stringify(key));
    const vars = key.match(/\{\w+\}/g) || [];
    for (const v of vars) assert(ro.includes(v), 'translation drops placeholder ' + v + ' for: ' + JSON.stringify(key));
  }
});

test('index.html markup-heavy blocks map to known translations without iframes/scripts', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
  const used = Array.from(html.matchAll(/data-i18n-html="([^"]+)"/g)).map(x => x[1]);
  assert(used.length >= 8, 'expected data-i18n-html blocks in index.html');
  for (const key of used) {
    assert(new RegExp('\\n\\s+' + key + ":\\s*'").test(i18n), 'missing HTML_RO translation for ' + key);
  }
  assert(html.includes('id="uiLang"'), 'top-bar interface language select exists');
  assert(html.indexOf('src="i18n.js"') > 0 && html.indexOf('src="i18n.js"') < html.indexOf('src="app.js"'), 'i18n.js loads before app.js');
  assert(html.includes('value="en"') && html.includes('value="ro"') && html.includes('Română'));
});

test('applyStatic is a safe no-op outside a browser', () => {
  assert.doesNotThrow(() => I.applyStatic('ro'));
  assert.doesNotThrow(() => I.applyStatic('en'));
});

let passed = 0;
for (const [name, fn] of CHECKS) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    console.error('  FAIL  ' + name + '\n        ' + (e && e.message));
    process.exitCode = 1;
  }
}
if (process.exitCode) console.error('\n' + passed + ' of ' + CHECKS.length + ' i18n tests passed; failures above.');
else console.log('\nAll ' + passed + ' i18n tests passed.');
