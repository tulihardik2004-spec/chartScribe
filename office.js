/* ChartCadet Office export — builds real Word (.docx) and Excel (.xlsx) files entirely in the
   browser (no libraries, no server round-trip). ZIP entries are written uncompressed (stored),
   which Office reads fine. Works in the browser (window.ChartOffice) and Node (module.exports).

   buildDocx({ parts: [{ title, meta: [..], blocks: [..] }], footer, labels }) → Uint8Array
     Parts and blocks use the same shape as ChartPdf.build().
   buildXlsx({ sheets: [{ name, rows: [[cell, ..], ..], cols: [width, ..] }] }) → Uint8Array */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChartOffice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- UTF-8, CRC32 and a minimal stored ZIP writer ---------- */

  function utf8(str) {
    var s = String(str == null ? '' : str);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 0x3F), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return new Uint8Array(out);
  }

  var CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    CRC_TABLE = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
    return CRC_TABLE;
  }
  function crc32(bytes) {
    var t = crcTable(), crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = t[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(files) {
    var now = new Date();
    var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    var entries = files.map(function (f) {
      var name = utf8(f.name);
      var data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      return { name: name, data: data, crc: crc32(data), offset: 0 };
    });
    var localSize = 0, centralSize = 0;
    entries.forEach(function (e) {
      e.offset = localSize;
      localSize += 30 + e.name.length + e.data.length;
      centralSize += 46 + e.name.length;
    });
    var buf = new ArrayBuffer(localSize + centralSize + 22);
    var view = new DataView(buf);
    var bytes = new Uint8Array(buf);
    var p = 0;
    entries.forEach(function (e) {
      view.setUint32(p, 0x04034b50, true); p += 4;
      view.setUint16(p, 20, true); p += 2;       // version needed
      view.setUint16(p, 0x0800, true); p += 2;   // UTF-8 file names
      view.setUint16(p, 0, true); p += 2;        // method: stored
      view.setUint16(p, dosTime, true); p += 2;
      view.setUint16(p, dosDate, true); p += 2;
      view.setUint32(p, e.crc, true); p += 4;
      view.setUint32(p, e.data.length, true); p += 4;
      view.setUint32(p, e.data.length, true); p += 4;
      view.setUint16(p, e.name.length, true); p += 2;
      view.setUint16(p, 0, true); p += 2;        // extra length
      bytes.set(e.name, p); p += e.name.length;
      bytes.set(e.data, p); p += e.data.length;
    });
    var cdStart = p;
    entries.forEach(function (e) {
      view.setUint32(p, 0x02014b50, true); p += 4;
      view.setUint16(p, 20, true); p += 2;       // made by
      view.setUint16(p, 20, true); p += 2;       // needed
      view.setUint16(p, 0x0800, true); p += 2;
      view.setUint16(p, 0, true); p += 2;
      view.setUint16(p, dosTime, true); p += 2;
      view.setUint16(p, dosDate, true); p += 2;
      view.setUint32(p, e.crc, true); p += 4;
      view.setUint32(p, e.data.length, true); p += 4;
      view.setUint32(p, e.data.length, true); p += 4;
      view.setUint16(p, e.name.length, true); p += 2;
      view.setUint16(p, 0, true); p += 2;        // extra
      view.setUint16(p, 0, true); p += 2;        // comment
      view.setUint16(p, 0, true); p += 2;        // disk
      view.setUint16(p, 0, true); p += 2;        // internal attrs
      view.setUint32(p, 0, true); p += 4;        // external attrs
      view.setUint32(p, e.offset, true); p += 4;
      bytes.set(e.name, p); p += e.name.length;
    });
    var cdSize = p - cdStart;
    view.setUint32(p, 0x06054b50, true); p += 4;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, 0, true); p += 2;
    view.setUint16(p, entries.length, true); p += 2;
    view.setUint16(p, entries.length, true); p += 2;
    view.setUint32(p, cdSize, true); p += 4;
    view.setUint32(p, cdStart, true); p += 4;
    view.setUint16(p, 0, true); p += 2;
    return bytes;
  }

  function xmlText(value) {
    var s = String(value == null ? '' : value), out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 9 || c === 10 || c === 13) { out += ' '; continue; }
      if (c < 32) continue;
      if (c >= 0xD800 && c <= 0xDBFF) {
        var n = s.charCodeAt(i + 1);
        if (n >= 0xDC00 && n <= 0xDFFF) { out += s.charAt(i) + s.charAt(i + 1); i++; continue; }
        out += '?'; continue;
      }
      if (c >= 0xDC00 && c <= 0xDFFF) { out += '?'; continue; }
      if (c === 0xFFFE || c === 0xFFFF) continue;
      out += s.charAt(i);
    }
    return out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- Word (.docx) ---------- */

  var PAGE_W = 11906, PAGE_H = 16838; // A4 in twips

  function docxColor(name) {
    var map = { gray: '6B7280', red: 'B91C1C', darkred: '7F1D1D', teal: 'C2410C', ink: '2B1A12' };
    return map[name] || name || '';
  }

  function docxRun(text, o) {
    o = o || {};
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    var inner = '';
    for (var i = 0; i < lines.length; i++) {
      if (i) inner += '<w:br/>';
      inner += '<w:t xml:space="preserve">' + xmlText(lines[i]) + '</w:t>';
    }
    var rpr = '<w:rPr>' + (o.bold ? '<w:b/>' : '') + (o.italic ? '<w:i/>' : '') +
      (o.color ? '<w:color w:val="' + docxColor(o.color) + '"/>' : '') +
      (o.size ? '<w:sz w:val="' + o.size + '"/><w:szCs w:val="' + o.size + '"/>' : '') + '</w:rPr>';
    return '<w:r>' + rpr + inner + '</w:r>';
  }

  function docxPara(runsXml, o) {
    o = o || {};
    var ppr = '<w:pPr>' +
      (o.keepNext ? '<w:keepNext/>' : '') +
      '<w:spacing w:before="' + (o.before || 0) + '" w:after="' + (o.after == null ? 60 : o.after) + '"/>' +
      (o.indent ? '<w:ind w:left="' + o.indent + '"' + (o.hanging ? ' w:hanging="' + o.hanging + '"' : '') + '/>' : '') +
      '</w:pPr>';
    return '<w:p>' + ppr + (runsXml || '') + '</w:p>';
  }

  function docxRuns(runs, base) {
    base = base || {};
    return (runs || []).map(function (r) {
      if (!r) return '';
      if (typeof r === 'string') return docxRun(r, base);
      return docxRun(r.text, {
        bold: r.bold || base.bold,
        italic: base.italic,
        color: r.color ? docxColor(r.color) : (base.color || ''),
        size: base.size
      });
    }).join('');
  }

  function docxBlocks(blocks, labels) {
    var out = [];
    (blocks || []).forEach(function (b) {
      if (!b || !b.t) return;
      if (b.t === 'h2') {
        out.push(docxPara(docxRun(b.text, { bold: true, size: 24, color: b.color === 'red' ? 'B91C1C' : '9A3412' }), { before: 220, after: 60, keepNext: true }));
        return;
      }
      if (b.t === 'p') {
        out.push(docxPara(docxRuns(b.runs, { color: b.color === 'gray' ? 'gray' : '' }), { after: 80 }));
        return;
      }
      if (b.t === 'ul') {
        var uc = b.color === 'red' ? 'darkred' : '';
        (b.items || []).forEach(function (runs) {
          out.push(docxPara(docxRun('•  ', { bold: true, color: 'C2410C' }) + docxRuns(runs, { color: uc }), { after: 40, indent: 360, hanging: 220 }));
        });
        return;
      }
      if (b.t === 'ol') {
        (b.items || []).forEach(function (runs, n) {
          out.push(docxPara(docxRun((n + 1) + '.  ', { bold: true, color: 'C2410C' }) + docxRuns(runs), { after: 40, indent: 360, hanging: 260 }));
        });
        return;
      }
      if (b.t === 'check') {
        (b.items || []).forEach(function (it) {
          out.push(docxPara(docxRun('☐  ', { color: '6B7280' }) + docxRuns(it.runs), { after: it.sub ? 20 : 60, indent: 360, hanging: 260 }));
          if (it.sub) out.push(docxPara(docxRun(it.sub, { size: 19, color: '6B7280' }), { after: 80, indent: 620 }));
        });
        return;
      }
      if (b.t === 'kind') {
        (b.items || []).forEach(function (it) {
          var isSx = /symptom/i.test(it.kind || '');
          var label = (isSx ? (labels.symptom || 'Symptom') : (labels.sign || 'Sign')) + ': ';
          out.push(docxPara(docxRun(label, { bold: true, size: 18, color: isSx ? '1D4ED8' : 'C2410C' }) + docxRuns(it.runs), { after: 50, indent: 360, hanging: 260 }));
        });
        return;
      }
      if (b.t === 'diff') {
        var likColor = { miss: 'B91C1C', most: '047857', likely: '1D4ED8', possible: '6B7280' };
        (b.items || []).forEach(function (d) {
          var runs = docxRun(d.n + '. ' + d.title, { bold: true });
          if (d.lik) runs += docxRun('  —  ' + d.lik, { bold: true, size: 18, color: likColor[d.likCls] || '6B7280' });
          out.push(docxPara(runs, { before: 120, after: 30, keepNext: true }));
          if (d.fits) out.push(docxPara(docxRun((labels.fits || 'Fits:') + ' ', { bold: true, color: 'C2410C' }) + docxRun(d.fits), { after: 20, indent: 360 }));
          if (d.dist) out.push(docxPara(docxRun((labels.distinguish || 'Distinguish:') + ' ', { bold: true, color: 'C2410C' }) + docxRun(d.dist), { after: 40, indent: 360 }));
        });
        return;
      }
    });
    return out.join('');
  }

  function buildDocx(opts) {
    opts = opts || {};
    var parts = opts.parts || [];
    var labels = opts.labels || {};
    var body = '';
    parts.forEach(function (p, idx) {
      if (!p) return;
      if (idx) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      if (p.title) body += docxPara(docxRun(p.title, { bold: true, size: 32, color: '9A3412' }), { after: 80, keepNext: true });
      if (p.meta && p.meta.length) body += docxPara(docxRun(p.meta.join('  ·  '), { italic: true, size: 18, color: '7C5533' }), { after: 140 });
      body += docxBlocks(p.blocks, labels);
    });
    if (opts.footer) body += docxPara(docxRun(opts.footer, { italic: true, size: 16, color: '7C5533' }), { before: 300, after: 0 });
    if (!body) body = docxPara(docxRun('Nothing to export yet.', { color: 'gray' }), {});
    var docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="' + PAGE_W + '" w:h="' + PAGE_H + '"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>' +
      '</w:body></w:document>';
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>';
    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';
    return zipStore([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rels },
      { name: 'word/document.xml', data: docXml }
    ]);
  }

  /* ---------- Excel (.xlsx) ---------- */

  var STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF9A3412"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  function colName(n) {
    var s = '';
    n = n + 1;
    while (n > 0) {
      var r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function sheetCell(ref, value, styleIdx) {
    var s = styleIdx ? ' s="' + styleIdx + '"' : '';
    if (typeof value === 'number' && isFinite(value)) return '<c r="' + ref + '"' + s + '><v>' + value + '</v></c>';
    var text = String(value);
    if (text.length > 32000) text = text.slice(0, 32000) + '…';
    return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + xmlText(text) + '</t></is></c>';
  }

  function sheetXml(sheet) {
    var cols = '';
    if (sheet.cols && sheet.cols.length) {
      cols = '<cols>' + sheet.cols.map(function (w, i) {
        return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
      }).join('') + '</cols>';
    }
    var body = (sheet.rows || []).map(function (row, r) {
      var cells = (row || []).map(function (v, c) {
        if (v === null || v === undefined || v === '') return '';
        return sheetCell(colName(c) + (r + 1), v, r === 0 ? 1 : 0);
      }).join('');
      return cells ? '<row r="' + (r + 1) + '">' + cells + '</row>' : '';
    }).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + cols +
      '<sheetData>' + body + '</sheetData></worksheet>';
  }

  function safeSheetName(name, used) {
    var base = String(name == null ? '' : name).replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet';
    var out = base, n = 2;
    while (used[out.toLowerCase()]) {
      var suffix = ' (' + n + ')';
      out = base.slice(0, 31 - suffix.length) + suffix;
      n++;
    }
    used[out.toLowerCase()] = true;
    return out;
  }

  function buildXlsx(opts) {
    opts = opts || {};
    var rawSheets = (opts.sheets || []).filter(function (s) { return s && s.rows && s.rows.length; });
    if (!rawSheets.length) rawSheets = [{ name: 'Sheet1', rows: [['Nothing to export yet.']] }];
    var used = {};
    var sheets = rawSheets.map(function (s) { return { name: safeSheetName(s.name, used), rows: s.rows, cols: s.cols }; });
    var files = [];
    var ctOverrides = '';
    var wbSheets = '';
    var wbRels = '';
    sheets.forEach(function (s, i) {
      var n = i + 1;
      ctOverrides += '<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      wbSheets += '<sheet name="' + xmlText(s.name) + '" sheetId="' + n + '" r:id="rId' + n + '"/>';
      wbRels += '<Relationship Id="rId' + n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + n + '.xml"/>';
      files.push({ name: 'xl/worksheets/sheet' + n + '.xml', data: sheetXml(s) });
    });
    wbRels += '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';
    files.unshift(
      {
        name: '[Content_Types].xml',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          ctOverrides + '</Types>'
      },
      {
        name: '_rels/.rels',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          '</Relationships>'
      },
      {
        name: 'xl/workbook.xml',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets>' + wbSheets + '</sheets></workbook>'
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wbRels + '</Relationships>'
      },
      { name: 'xl/styles.xml', data: STYLES_XML }
    );
    return zipStore(files);
  }

  return {
    buildDocx: buildDocx,
    buildXlsx: buildXlsx
  };
});
