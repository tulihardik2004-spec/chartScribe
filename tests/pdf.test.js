/* Node tests for pdf.js (in-browser PDF generator) — run: node tests/pdf.test.js */
const assert = require('assert');
const pdf = require('../pdf.js');

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

const SAMPLE_PARTS = [
  {
    title: 'SOAP Note',
    meta: ['Patient: 52 years, male', 'Visit: New visit', 'Date: 20 December 2026'],
    blocks: [
      { t: 'h2', text: 'Subjective' },
      { t: 'ul', items: [[{ text: 'Central chest pain for 1 hour, radiating to left arm' }], [{ text: 'Smoker' }]] },
      { t: 'h2', text: 'Plan' },
      { t: 'p', runs: [{ text: 'Aspirin ', bold: true }, { text: '300mg — give stat.' }] }
    ]
  },
  {
    title: 'Differentials',
    meta: ['Patient: 52 years, male'],
    blocks: [
      { t: 'h2', text: 'Rule out first', color: 'red' },
      { t: 'ul', color: 'red', items: [[{ text: 'ST-elevation MI', bold: true }, { text: ' — ECG now' }]] },
      { t: 'h2', text: 'Differential diagnosis' },
      { t: 'diff', items: [{ n: 1, title: 'Acute coronary syndrome', lik: 'MOST LIKELY', likCls: 'most', fits: 'Chest pain with diaphoresis.', dist: 'ECG ST elevation.' }] }
    ]
  },
  {
    title: 'Questions to Ask',
    meta: ['Patient: 52 years, male'],
    blocks: [
      { t: 'h2', text: 'Onset & Character' },
      { t: 'check', items: [{ runs: [{ text: 'When did the pain start?', bold: true }], sub: '→ sudden onset' }] }
    ]
  },
  {
    title: 'Signs & Symptoms',
    meta: ['Patient: 52 years, male'],
    blocks: [{ t: 'kind', items: [{ kind: 'Sign', runs: [{ text: 'BP 148/92', bold: true }] }, { kind: 'Symptom', runs: [{ text: 'Sweating', bold: true }] }] }]
  },
  {
    title: 'Initial Workup',
    meta: ['Patient: 52 years, male'],
    blocks: [{ t: 'ol', items: [[{ text: '12-lead ECG', bold: true }, { text: ' — immediately' }], [{ text: 'Troponin', bold: true }]] }]
  },
  {
    title: 'Referral Letter',
    meta: null,
    blocks: [{ t: 'p', gap: 1.5, runs: [{ text: '20 December 2026' }] }, { t: 'h2', text: 'Diagnosis' }, { t: 'p', gap: 1.5, runs: [{ text: 'Suspected ACS' }] }]
  }
];
const GOOD_PARTS = SAMPLE_PARTS.filter(p => p.title);

function render(parts, title) {
  const bytes = pdf.build({ parts: parts, title: title, footer: 'Generated with ChartCadet — de-identified draft.' });
  return { bytes, text: Buffer.from(bytes).toString('latin1') };
}

function xrefOffsets(text) {
  const m = /xref\n0 (\d+)\n/.exec(text);
  assert(m, 'xref table present');
  const total = Number(m[1]);
  const rows = text.slice(m.index + m[0].length).split('\n');
  return { total: total, rows: rows };
}

/* Minimal reader: unpacks the uncompressed content streams so we can assert text and operators. */
function pageStreams(text) {
  const out = [];
  const re = /<< \/Length (\d+) >>\nstream\n/g;
  let m;
  while ((m = re.exec(text))) {
    out.push(text.substr(m.index + m[0].length, Number(m[1])));
  }
  return out;
}

test('builds a structurally valid PDF with a correct xref table', () => {
  const { bytes, text } = render(GOOD_PARTS, 'ChartCadet — Full chart');
  assert(bytes instanceof Uint8Array);
  assert(text.startsWith('%PDF-1.4\n'));
  assert(text.endsWith('%%EOF\n'));

  const xref = xrefOffsets(text);
  assert.strictEqual(xref.total, 1 + 5 + 2 * GOOD_PARTS.length);
  for (let id = 1; id < xref.total; id++) {
    const off = Number(xref.rows[id].slice(0, 10));
    assert(text.startsWith(id + ' 0 obj\n', off), 'object ' + id + ' offset points at its header');
  }
  const sx = /startxref\n(\d+)\n%%EOF/.exec(text);
  assert(text.startsWith('xref\n', Number(sx[1])), 'startxref points at the xref table');

  // Stream /Length values match the bytes actually written.
  const re = /<< \/Length (\d+) >>\nstream\n/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    assert.strictEqual(text.substr(start + Number(m[1]), 10), '\nendstream', 'stream length is exact');
  }
});

test('each part starts on its own page and page count is reported', () => {
  assert.strictEqual(pdf.pageCount({ parts: GOOD_PARTS }), GOOD_PARTS.length);
  const { text } = render(GOOD_PARTS);
  assert.strictEqual((text.match(/\/Type \/Page\b/g) || []).length, GOOD_PARTS.length);
  assert.strictEqual((text.match(/\/Type \/Pages/g) || []).length, 1);
  assert(new RegExp('/Count ' + GOOD_PARTS.length + ' /Kids').test(text));
});

test('titles, headings and wrapped body text appear in the page content', () => {
  const { text } = render(GOOD_PARTS);
  const streams = pageStreams(text).join('\n');
  assert(streams.includes('(SOAP Note) Tj'));
  assert(streams.includes('(SUBJECTIVE) Tj'));
  // Text keeps real spaces inside each styled run, so extraction and copy-paste read normally.
  assert(streams.includes('(Central chest pain for 1 hour, radiating to left arm) Tj'));
  assert(streams.includes('(Smoker) Tj'));
  assert(streams.includes('(Aspirin ) Tj'));
  assert(streams.includes('(300mg \x97 give stat.) Tj'));
  // Em dash is encoded as WinAnsi 0x97 (not a UTF-8 multi-byte sequence).
  assert(streams.includes('\x97'));
  // Bullet glyph is WinAnsi 0x95.
  assert(streams.includes('(\x95) Tj'));

  // Guide parts: red flag heading, diff tag, checkbox, kind labels, numbered list.
  assert(streams.includes('(RULE OUT FIRST) Tj'));
  assert(streams.includes('(ST-elevation MI ) Tj'));
  assert(streams.includes('(\x97 ECG now) Tj'));
  assert(streams.includes('(1. Acute coronary syndrome) Tj'));
  assert(streams.includes('(MOST LIKELY) Tj'));
  assert(streams.includes('(When did the pain start?) Tj'));
  assert(streams.includes('(-> sudden onset) Tj'), 'arrow is converted to an ASCII arrow');
  assert(streams.includes('(SYMPTOM) Tj'));
  assert(streams.includes('(SIGN) Tj'));
  assert(streams.includes('(Sweating) Tj'));
  assert(streams.includes('(1.) Tj'));
  assert(streams.includes('(12-lead ECG ) Tj'));
  assert(streams.includes('(Troponin) Tj'));
  // Checkbox is drawn as a stroked rectangle for the check list.
  assert(/ RG 0\.8 w [\d.]+ [\d.]+ 8 8 re S/.test(streams));
});

test('every page carries the brand header, draft tag and footer text', () => {
  const { text } = render(GOOD_PARTS);
  const streams = pageStreams(text);
  assert.strictEqual(streams.length, GOOD_PARTS.length);
  streams.forEach(function (s, i) {
    assert(s.includes('(ChartCadet) Tj'), 'brand on page ' + (i + 1));
    assert(s.includes('(DE-IDENTIFIED DRAFT) Tj'), 'draft tag on page ' + (i + 1));
    assert(s.includes('Generated with ChartCadet'), 'footer on page ' + (i + 1));
    assert(s.includes('(Page ' + (i + 1) + ' of ' + GOOD_PARTS.length + ') Tj'), 'page number on page ' + (i + 1));
  });
});

test('an optional "For <name>" label is printed in the header of every page', () => {
  const bytes = pdf.build({ parts: GOOD_PARTS, title: 'T', footer: 'f', forName: 'Andrei' });
  const streams = pageStreams(Buffer.from(bytes).toString('latin1'));
  assert.strictEqual(streams.length, GOOD_PARTS.length);
  streams.forEach(function (s, i) {
    assert(s.includes('(FOR ANDREI \u00B7 DE-IDENTIFIED DRAFT) Tj'), 'personal tag on page ' + (i + 1));
  });
  const plain = render(GOOD_PARTS);
  assert(!pageStreams(plain.text).join('').includes('FOR '), 'no personal tag when no name is set');
  const folded = pdf.build({ parts: GOOD_PARTS, forName: '\u0218tefan' });
  const s2 = pageStreams(Buffer.from(folded).toString('latin1'))[0];
  assert(s2.includes('(FOR STEFAN \u00B7 DE-IDENTIFIED DRAFT) Tj'), 'diacritics fold to WinAnsi-safe letters');
  assert.strictEqual(pdf.pageCount({ parts: GOOD_PARTS, forName: 'Andrei' }), GOOD_PARTS.length);
});

test('long text wraps without overflowing the page and continues across pages', () => {
  const longPara = new Array(1201).join('word ');
  const parts = [{ title: 'Long note', meta: ['Patient: 40 years, female'], blocks: [{ t: 'p', runs: [{ text: longPara }] }] }];
  const pages = pdf.pageCount({ parts: parts });
  assert(pages >= 2, 'long content spills onto more pages, got ' + pages);
  const { text } = render(parts);
  const streams = pageStreams(text);
  assert.strictEqual(streams.length, pages);
  const words = streams.join(' ').match(/word/g) || [];
  assert.strictEqual(words.length, 1200, 'every wrapped word is drawn once');
  // Wrapped lines are emitted as whole strings (one Tj per line), not word fragments.
  const lines = streams.join(' ').match(/\(word(?: word)*\) Tj/g) || [];
  assert(lines.length >= 40, 'text is grouped into wrapped lines, got ' + lines.length);
  // No text is placed left of the margin or past the right margin.
  streams.forEach(function (s) {
    const re = /1 0 0 1 ([\d.]+) ([\d.]+) Tm \(/g;
    let m;
    while ((m = re.exec(s))) {
      const x = Number(m[1]);
      assert(x >= 40 && x <= 560, 'x position stays inside the page: ' + x);
      const y = Number(m[2]);
      assert(y >= 30 && y <= 800, 'y position stays inside the page: ' + y);
    }
  });
});

test('handles empty input and typographic characters safely', () => {
  const empty = render([], 'Empty');
  assert.strictEqual(pdf.pageCount({ parts: [] }), 1);
  assert(empty.text.includes('Nothing to print yet.'));

  const tricky = render([{
    title: 'Referral — Dr O’Brien',
    meta: null,
    blocks: [{ t: 'p', runs: [{ text: 'Café naïve → “quoted” ☐ 5 ≥ 3 (100%) \\ backslash' }] }]
  }]);
  // WinAnsi bytes for accented letters and curly quotes; parens/backslash escaped in literals.
  const streams = pageStreams(tricky.text).join('\n');
  assert(streams.includes('(Caf\xE9 na\xEFve -> \x93quoted\x94 [ ] 5 >= 3'));
  assert(streams.includes('\\(100%\\)'));
  assert(streams.includes('\\\\ backslash) Tj'));
  assert(streams.includes('(Referral \x97 Dr O\x92Brien) Tj'));
  assert(!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(streams), 'no raw control characters in content streams');

  // Latin Extended letters from German / Romanian / Turkish / Polish stay readable in PDFs.
  const intl = render([{ title: 'Notiz', meta: null, blocks: [{ t: 'p', runs: [{ text: 'Größe ș ț ğ ş ı ł — Deutsch Română Türkçe Polski' }] }] }]);
  const intlStreams = pageStreams(intl.text).join('\n');
  assert(intlStreams.includes('Gr\xF6\xDFe s t g s i l \x97 Deutsch Rom\xE2na T\xFCrk\xE7e Polski'));
});

let passed = 0;
for (const [name, fn] of CHECKS) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (err) {
    console.log('  FAIL  ' + name);
    console.log('        ' + (err && err.stack || err));
    process.exitCode = 1;
  }
}
if (passed === CHECKS.length) console.log('All ' + passed + ' PDF tests passed.');
