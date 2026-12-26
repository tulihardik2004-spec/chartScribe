/* Node tests for office.js (Word .docx + Excel .xlsx builders) — run: node tests/office.test.js */
const assert = require('assert');
const zlib = require('zlib');
const O = require('../office.js');

const CHECKS = [];
function test(name, fn) { CHECKS.push([name, fn]); }

/* Minimal stored-ZIP reader: verifies signatures, CRC and sizes, returns { name: text }. */
function readZip(bytes) {
  assert(bytes instanceof Uint8Array, 'bytes are a Uint8Array');
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert(eocd >= 0, 'end-of-central-directory record present');
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  assert.strictEqual(buf.readUInt16LE(eocd + 8), total, 'entry count matches');
  assert.strictEqual(cdOff + cdSize, eocd, 'central directory ends at EOCD');
  const files = {};
  let p = cdOff;
  for (let i = 0; i < total; i++) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014b50, 'central directory entry signature');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('utf8');
    assert.strictEqual(buf.readUInt32LE(lho), 0x04034b50, 'local header signature for ' + name);
    const lnlen = buf.readUInt16LE(lho + 26);
    const lelen = buf.readUInt16LE(lho + 28);
    const dataStart = lho + 30 + lnlen + lelen;
    const data = buf.slice(dataStart, dataStart + csize);
    assert.strictEqual(method, 0, 'stored (uncompressed) entry ' + name);
    assert.strictEqual(csize, usize, 'stored sizes match for ' + name);
    if (typeof zlib.crc32 === 'function') assert.strictEqual(zlib.crc32(data) >>> 0, crc, 'CRC32 matches for ' + name);
    files[name] = data.toString('utf8');
    p += 46 + nlen + elen + clen;
  }
  return files;
}

test('docx: real ZIP package with the three required Word parts', () => {
  const bytes = O.buildDocx({
    parts: [{
      title: 'SOAP Note',
      meta: ['Patient: 34 years, female', 'Visit: Follow-up'],
      blocks: [
        { t: 'h2', text: 'Subjective' },
        { t: 'ul', items: [[{ text: 'Sore throat & fever <38.4>' }], [{ text: 'No cough', bold: true }]] },
        { t: 'h2', text: 'Assessment' },
        { t: 'p', runs: [{ text: 'Likely viral pharyngitis — "ăâîșț"', bold: true }] },
        { t: 'p', runs: [{ text: 'Not documented', color: 'gray' }] }
      ]
    }],
    footer: 'Generated with ChartCadet — de-identified draft.'
  });
  assert.strictEqual(bytes[0], 0x50); assert.strictEqual(bytes[1], 0x4b);
  const files = readZip(bytes);
  assert.deepStrictEqual(Object.keys(files).sort(), ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
  assert(/wordprocessingml\.document\.main\+xml/.test(files['[Content_Types].xml']));
  assert(/Target="word\/document\.xml"/.test(files['_rels/.rels']));
  const doc = files['word/document.xml'];
  assert(/^<\?xml[^>]+\?>\n<w:document [^>]+><w:body>/.test(doc), 'document skeleton');
  assert(/<w:sectPr>.*<\/w:sectPr><\/w:body><\/w:document>$/.test(doc), 'section properties close the body');
  assert(doc.includes('SOAP Note') && doc.includes('Subjective') && doc.includes('Assessment'));
  assert(doc.includes('Sore throat &amp; fever &lt;38.4&gt;'), 'XML-escapes the text');
  assert(doc.includes('Likely viral pharyngitis — &quot;ăâîșț&quot;'), 'keeps unicode diacritics as UTF-8');
  assert(doc.includes('Generated with ChartCadet — de-identified draft.'));
  assert(/<w:b\/>/.test(doc) && /<w:i\/>/.test(doc), 'bold and italic runs');
});

test('docx: guide blocks (diff, check, kind, ol) render every field', () => {
  const files = readZip(O.buildDocx({
    parts: [{
      title: 'Differentials',
      meta: [],
      blocks: [
        { t: 'diff', items: [{ n: 1, title: 'Strep pharyngitis', lik: 'Most likely', likCls: 'most', fits: 'Fever + sore throat', dist: 'No cough, cervical nodes' }] },
        { t: 'check', items: [{ runs: [{ text: 'Sick contacts?', bold: true }], sub: '→ exposure history' }] },
        { t: 'kind', items: [{ kind: 'symptom', runs: [{ text: 'Odynophagia', bold: true }] }, { kind: 'sign', runs: [{ text: 'Exudate', bold: true }] }] },
        { t: 'ol', items: [[{ text: 'Rapid strep test', bold: true }, { text: ' — confirms GAS' }]] }
      ]
    }, {
      title: 'Referral Letter',
      blocks: [{ t: 'p', runs: [{ text: 'Dear colleague,', color: 'gray' }] }]
    }],
    labels: { fits: 'Se potrivește:', distinguish: 'Lămurire:', sign: 'Semn', symptom: 'Simptom' }
  }));
  const doc = files['word/document.xml'];
  assert(doc.includes('1. Strep pharyngitis') && doc.includes('Most likely'));
  assert(doc.includes('Se potrivește:') && doc.includes('Fever + sore throat'));
  assert(doc.includes('Lămurire:') && doc.includes('No cough, cervical nodes'));
  assert(doc.includes('☐') && doc.includes('Sick contacts?') && doc.includes('→ exposure history'));
  assert(doc.includes('Simptom:') && doc.includes('Semn:'));
  assert(doc.includes('1.  ') && doc.includes('Rapid strep test'));
  assert(doc.includes('<w:br w:type="page"/>'), 'parts start on a new page');
  assert((doc.match(/<w:t xml:space="preserve">/g) || []).length > 10);
});

test('docx: control characters, newlines and lone surrogates never break the XML', () => {
  const files = readZip(O.buildDocx({
    parts: [{ title: 'Line\x01break', blocks: [{ t: 'p', runs: [{ text: 'first\nsecond\u0000\u0007' }, { text: 'bad \uD83D surrogate \uDE00 here' }] }] }]
  }));
  const doc = files['word/document.xml'];
  assert(!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(doc), 'no raw control characters');
  assert(doc.includes('<w:br/>') && doc.includes('first') && doc.includes('second'));
  assert(doc.includes('>Linebreak<'));
});

test('xlsx: workbook with sheets, shared strings, numbers and styles', () => {
  const bytes = O.buildXlsx({
    sheets: [
      { name: 'Fișă SOAP', cols: [16, 90], rows: [['Secțiune', 'Element'], ['Subjective', 'Durere & febră <38.4>'], ['Plan', 'x'], ['Count', 3]] },
      { name: 'Visits', rows: [['Visit', 'Date'], ['1', '26 Dec 2026']] }
    ]
  });
  assert.strictEqual(bytes[0], 0x50); assert.strictEqual(bytes[1], 0x4b);
  const files = readZip(bytes);
  assert.deepStrictEqual(Object.keys(files).sort(), [
    '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml',
    'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'
  ]);
  assert(files['[Content_Types].xml'].includes('/xl/worksheets/sheet2.xml'));
  assert(files['[Content_Types].xml'].includes('spreadsheetml.sheet.main+xml'));
  assert(files['_rels/.rels'].includes('Target="xl/workbook.xml"'));
  assert(files['xl/workbook.xml'].includes('<sheet name="Fișă SOAP" sheetId="1" r:id="rId1"/>'));
  assert(files['xl/workbook.xml'].includes('<sheet name="Visits" sheetId="2" r:id="rId2"/>'));
  assert(files['xl/_rels/workbook.xml.rels'].includes('Target="worksheets/sheet2.xml"'));
  assert(files['xl/_rels/workbook.xml.rels'].includes('Target="styles.xml"'));
  const s1 = files['xl/worksheets/sheet1.xml'];
  assert(s1.includes('<col min="1" max="1" width="16" customWidth="1"/>'));
  assert(s1.includes('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Secțiune</t></is></c>'), 'header cell is bold-styled inline string');
  assert(s1.includes('<c r="B2" t="inlineStr"><is><t xml:space="preserve">Durere &amp; febră &lt;38.4&gt;</t></is></c>'));
  assert(s1.includes('<c r="B4"><v>3</v></c>'), 'numbers stay numeric');
  assert(/<row r="1">.*<\/row><row r="2">/.test(s1));
  const s2 = files['xl/worksheets/sheet2.xml'];
  assert(s2.includes('<c r="A2" t="inlineStr"><is><t xml:space="preserve">1</t></is></c>'));
});

test('xlsx: sheet names are sanitised, truncated and de-duplicated as Excel requires', () => {
  const long = 'A very long sheet name that goes well past the thirty-one character limit';
  const files = readZip(O.buildXlsx({
    sheets: [
      { name: long, rows: [['x']] },
      { name: 'Bad/Name:[*?]', rows: [['x']] },
      { name: 'Visits', rows: [['a']] },
      { name: 'visits', rows: [['b']] },
      { name: '   ', rows: [['c']] }
    ]
  }));
  const wb = files['xl/workbook.xml'];
  const names = Array.from(wb.matchAll(/<sheet name="([^"]+)"/g)).map(m => m[1]);
  assert.strictEqual(names.length, 5);
  assert(names[0].length <= 31 && long.startsWith(names[0]), 'long name truncated to 31 chars');
  assert.strictEqual(names[1], 'Bad Name', 'illegal characters replaced');
  assert.strictEqual(names[2], 'Visits');
  assert.strictEqual(names[3], 'visits (2)', 'duplicate names get a suffix');
  assert.strictEqual(names[4], 'Sheet', 'blank name falls back');
  for (const n of names) assert(!/[\[\]:*?\/\\]/.test(n) && n.length >= 1 && n.length <= 31);
});

test('xlsx: empty workbook still yields a valid file', () => {
  const files = readZip(O.buildXlsx({ sheets: [] }));
  assert(files['xl/workbook.xml'].includes('<sheet name="Sheet1"'));
  assert(files['xl/worksheets/sheet1.xml'].includes('Nothing to export yet.'));
});

let passed = 0;
for (const [name, fn] of CHECKS) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    console.error('  FAIL  ' + name + '\n        ' + (e && e.stack || e));
    process.exitCode = 1;
  }
}
if (process.exitCode) console.error('\n' + passed + ' of ' + CHECKS.length + ' office tests passed; failures above.');
else console.log('\nAll ' + passed + ' office tests passed.');
