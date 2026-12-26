/* ChartCadet PDF generator — builds a real, print-ready PDF file entirely in the browser
   (no libraries, no server round-trip). Works in the browser (window.ChartPdf) and Node (module.exports).

   build({ parts: [{ title, meta: [..], blocks: [..] }], footer, title }) → Uint8Array (PDF bytes)

   Block types:
     { t: 'h2', text, color: 'red' | 'teal' }
     { t: 'p', runs: [{ text, bold, color }], gap }
     { t: 'ul', items: [ runs ] }
     { t: 'ol', items: [ runs ] }
     { t: 'check', items: [{ runs, sub }] }          draws a tick box
     { t: 'kind', items: [{ kind: 'Sign' | 'Symptom', runs }] }
     { t: 'diff', items: [{ n, title, lik, likCls, fits, dist }] }
     { t: 'spacer', h } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChartPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PAGE_W = 595.28, PAGE_H = 841.89; // A4 in points
  var M_L = 52, M_R = 52, CONTENT_W = PAGE_W - M_L - M_R;
  var TOP_Y = PAGE_H - 78, M_B = 58;

  var INK = [0.17, 0.10, 0.07];
  var TEAL = [0.604, 0.204, 0.071];
  var TEAL_BRIGHT = [0.918, 0.345, 0.047];
  var RED = [0.73, 0.11, 0.11];
  var DARK_RED = [0.50, 0.08, 0.08];
  var GRAY = [0.36, 0.45, 0.53];
  var LIGHT = [0.62, 0.70, 0.78];
  var SOFT_INK = [0.23, 0.33, 0.42];
  var BLUE = [0.11, 0.31, 0.85];
  var GREEN = [0.0, 0.47, 0.34];

  // Helvetica / Helvetica-Bold advance widths (per 1000 units) for ASCII 32..126.
  var W_REG = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
    334, 260, 334, 584
  ];
  var W_BOLD = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
    333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
    333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500,
    389, 280, 389, 584
  ];

  // Unicode → WinAnsiEncoding byte for common typographic characters.
  var SPECIAL = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E,
    0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
    0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F
  };

  function toWinAnsi(input) {
    var s = String(input == null ? '' : input);
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c === 9 || c === 10 || c === 13) { out += ' '; continue; }
      if (c < 32 || (c >= 127 && c < 161)) continue;
      if (c <= 126) { out += s.charAt(i); continue; }
      if (c === 0xA0 || c === 0xAD) { out += ' '; continue; }
      if (c <= 0xFF) { out += String.fromCharCode(c); continue; }
      if (SPECIAL[c] !== undefined) { out += String.fromCharCode(SPECIAL[c]); continue; }
      if (c === 0x2192) { out += '->'; continue; }
      if (c === 0x2190) { out += '<-'; continue; }
      // Latin letters that NFD does not reduce to ASCII (Turkish dotless i, Polish ł, etc.)
      if (c === 0x131) { out += 'i'; continue; }
      if (c === 0x130) { out += 'I'; continue; }
      if (c === 0x142) { out += 'l'; continue; }
      if (c === 0x141) { out += 'L'; continue; }
      if (c === 0x111) { out += 'd'; continue; }
      if (c === 0x110) { out += 'D'; continue; }
      if (c === 0x2265) { out += '>='; continue; }
      if (c === 0x2264) { out += '<='; continue; }
      if (c === 0x2010 || c === 0x2011 || c === 0x2012) { out += '-'; continue; }
      if (c === 0x2032) { out += "'"; continue; }
      if (c === 0x2033) { out += '"'; continue; }
      if (c === 0x200B) continue;
      if (c === 0x2610 || c === 0x25A1 || c === 0x25A2) { out += '[ ]'; continue; }
      var ch = s.charAt(i);
      if (typeof ch.normalize === 'function') {
        var n = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (n && /^[\x20-\x7E]+$/.test(n)) { out += n; continue; }
      }
      if (c >= 0xD800 && c <= 0xDBFF) i++;
      out += '?';
    }
    return out;
  }

  function charWidth(code, bold) {
    if (code >= 32 && code <= 126) return (bold ? W_BOLD : W_REG)[code - 32];
    if (code === 0x95 || code === 0xB7) return 333; // bullet / middle dot
    if (code >= 0x91 && code <= 0x97) return bold ? 389 : 333;
    return bold ? 611 : 556;
  }

  function measure(text, size, bold) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += charWidth(text.charCodeAt(i), bold);
    return w * size / 1000;
  }

  function esc(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  function fmt(n) { return (Math.round(n * 100) / 100).toString(); }

  function mergeChars(chars) {
    var segs = [];
    chars.forEach(function (c) {
      var last = segs[segs.length - 1];
      if (last && !!last.bold === !!c.bold && last.color === c.color) last.text += c.ch;
      else segs.push({ text: c.ch, bold: !!c.bold, color: c.color });
    });
    return segs;
  }

  /* Split styled runs into wrapped lines that fit maxW at the given font size. */
  function wrapRuns(runs, size, maxW) {
    var atoms = [];
    (runs || []).forEach(function (run) {
      if (!run) return;
      var bold = !!run.bold;
      var txt = toWinAnsi(run.text == null ? '' : run.text);
      if (run.color === 'red') run = { text: run.text, bold: run.bold, _c: RED };
      else if (run.color === 'gray') run = { text: run.text, bold: run.bold, _c: GRAY };
      var color = run._c || (Array.isArray(run.color) ? run.color : null);
      txt.split(/(\s+)/).forEach(function (part) {
        if (!part) return;
        if (/^\s+$/.test(part)) atoms.push({ space: true, w: measure(part, size, bold) });
        else atoms.push({ segs: [{ text: part, bold: bold, color: color }], w: measure(part, size, bold) });
      });
    });

    var lines = [], cur = [], curW = 0;
    function flush() {
      while (cur.length && cur[cur.length - 1].space) { curW -= cur[cur.length - 1].w; cur.pop(); }
      if (cur.length) lines.push({ atoms: cur, w: curW });
      cur = []; curW = 0;
    }

    atoms.forEach(function (a) {
      if (a.space) { if (cur.length) { cur.push(a); curW += a.w; } return; }
      if (curW + a.w > maxW && cur.length) flush();
      if (a.w > maxW) {
        var chars = [];
        a.segs.forEach(function (sg) {
          for (var i = 0; i < sg.text.length; i++) chars.push({ ch: sg.text[i], bold: sg.bold, color: sg.color });
        });
        var piece = [], pieceW = 0;
        chars.forEach(function (c) {
          var cw = measure(c.ch, size, c.bold);
          if (pieceW + cw > maxW && piece.length) {
            lines.push({ atoms: [{ segs: mergeChars(piece), w: pieceW }], w: pieceW });
            piece = []; pieceW = 0;
          }
          piece.push(c); pieceW += cw;
        });
        if (piece.length) { cur.push({ segs: mergeChars(piece), w: pieceW }); curW += pieceW; }
        return;
      }
      cur.push(a); curW += a.w;
    });
    flush();
    return lines;
  }

  function Builder(opts) {
    opts = opts || {};
    this.pages = [];
    this.page = null;
    this.y = 0;
    this.footerText = opts.footer || 'ChartCadet — de-identified draft. Verify before use.';
    this.forName = opts.forName || '';
    this.firstPart = true;
    this.newPage();
  }

  Builder.prototype.op = function (s) { this.page.ops.push(s); };

  Builder.prototype.newPage = function () {
    this.page = { ops: [] };
    this.pages.push(this.page);
    // Running header: small brand mark + label, rule underneath.
    this.op(fmt(M_L) + ' ' + fmt(PAGE_H - 52) + ' 13 13 re f ' + TEAL_BRIGHT.join(' ') + ' rg');
    this.op('1 1 1 rg BT /F2 10 Tf 1 0 0 1 ' + fmt(M_L + 4.2) + ' ' + fmt(PAGE_H - 48.2) + ' Tm (+) Tj ET');
    this.textLine('ChartCadet', M_L + 19, PAGE_H - 48.2, 11, true, INK);
    var tag = (this.forName ? 'FOR ' + toWinAnsi(String(this.forName)).toUpperCase() + ' · ' : '') + 'DE-IDENTIFIED DRAFT';
    this.textLine(tag, PAGE_W - M_R - measure(tag, 7.3, true), PAGE_H - 48.2, 7.3, true, GRAY);
    this.op(fmt(M_L) + ' ' + fmt(PAGE_H - 57) + ' m ' + fmt(PAGE_W - M_R) + ' ' + fmt(PAGE_H - 57) + ' l 1.1 w ' + TEAL_BRIGHT.join(' ') + ' RG S');
    this.y = TOP_Y;
  };

  Builder.prototype.ensure = function (h) {
    if (this.y - h < M_B) this.newPage();
  };

  Builder.prototype.textLine = function (text, x, y, size, bold, color) {
    var c = color || INK;
    if (!Array.isArray(c)) c = c === 'red' ? RED : c === 'gray' ? GRAY : INK;
    this.op('BT ' + (bold ? '/F2 ' : '/F1 ') + fmt(size) + ' Tf ' + c.join(' ') + ' rg 1 0 0 1 ' + fmt(x) + ' ' + fmt(y) + ' Tm (' + esc(toWinAnsi(text)) + ') Tj ET');
  };

  Builder.prototype.drawLine = function (line, x, y, size, defaultColor) {
    // Merge consecutive atoms that share a style into one string. Whitespace stays inside the
    // text, so the PDF advances exactly as measured and copy-paste / text extraction keep spaces.
    var chunks = [];
    var cur = null;
    function add(text, bold, color) {
      if (!Array.isArray(color)) color = color === 'red' ? RED : color === 'gray' ? GRAY : (defaultColor || INK);
      if (!Array.isArray(color)) color = INK;
      if (!cur || cur.bold !== bold || cur.color.join(',') !== color.join(',')) {
        cur = { text: '', bold: bold, color: color };
        chunks.push(cur);
      }
      cur.text += text;
    }
    line.atoms.forEach(function (a) {
      if (a.space) { if (cur) cur.text += ' '; return; }
      a.segs.forEach(function (sg) {
        add(sg.text, !!sg.bold, sg.color || defaultColor || INK);
      });
    });
    chunks = chunks.filter(function (c) { return c.text.length > 0; });
    if (!chunks.length) return;
    var ops = ['BT'];
    var cx = x;
    chunks.forEach(function (ch, i) {
      var font = (ch.bold ? '/F2 ' : '/F1 ') + fmt(size);
      if (i === 0) ops.push(font + ' Tf ' + ch.color.join(' ') + ' rg 1 0 0 1 ' + fmt(cx) + ' ' + fmt(y) + ' Tm (' + esc(ch.text) + ') Tj');
      else ops.push(font + ' Tf ' + ch.color.join(' ') + ' rg (' + esc(ch.text) + ') Tj');
      cx += measure(ch.text, size, ch.bold);
    });
    ops.push('ET');
    this.op(ops.join(' '));
  };

  Builder.prototype.wrapAt = function (runs, x, maxW, size, lineH, color) {
    var lines = wrapRuns(runs, size, maxW);
    for (var i = 0; i < lines.length; i++) {
      this.ensure(lineH);
      this.y -= lineH;
      this.drawLine(lines[i], x, this.y, size, color);
    }
    return lines.length;
  };

  Builder.prototype.part = function (part) {
    if (!part) return;
    if (!this.firstPart) this.newPage();
    this.firstPart = false;

    this.ensure(24);
    this.y -= 20;
    this.textLine(part.title || '', M_L, this.y, 18, true, INK);
    this.y -= 7;
    if (part.meta && part.meta.length) {
      this.wrapAt([{ text: part.meta.join('  ·  '), color: GRAY }], M_L, CONTENT_W, 8.6, 11.5, GRAY);
    }
    this.y -= 8;
    (part.blocks || []).forEach(function (b) { this.block(b); }, this);
  };

  Builder.prototype.block = function (b) {
    if (!b) return;
    if (b.t === 'spacer') { this.y -= (b.h || 6); return; }

    if (b.t === 'h2') {
      this.y -= 7;
      this.ensure(16);
      this.y -= 11;
      var hc = b.color === 'red' ? RED : TEAL;
      this.textLine(String(b.text || '').toUpperCase(), M_L, this.y, 8.6, true, hc);
      this.y -= 5;
      return;
    }

    if (b.t === 'p') {
      var pc = b.color === 'gray' ? GRAY : INK;
      this.wrapAt(b.runs || [], M_L, CONTENT_W, 9.8, 13.4, pc);
      this.y -= (b.gap == null ? 5 : b.gap);
      return;
    }

    if (b.t === 'ul') {
      var uc = b.color === 'red' ? DARK_RED : INK;
      (b.items || []).forEach(function (runs) {
        var lines = wrapRuns(runs, 9.8, CONTENT_W - 14);
        lines.forEach(function (ln, idx) {
          this.ensure(13.4);
          this.y -= 13.4;
          if (idx === 0) this.textLine('•', M_L + 4, this.y, 9.8, false, uc);
          this.drawLine(ln, M_L + 14, this.y, 9.8, uc);
        }, this);
        this.y -= 2.6;
      }, this);
      this.y -= 3;
      return;
    }

    if (b.t === 'ol') {
      (b.items || []).forEach(function (runs, n) {
        var label = (n + 1) + '.';
        var lw = measure(label, 9.8, true);
        var lines = wrapRuns(runs, 9.8, CONTENT_W - 22);
        lines.forEach(function (ln, idx) {
          this.ensure(13.4);
          this.y -= 13.4;
          if (idx === 0) this.textLine(label, M_L + 15 - lw, this.y, 9.8, true, TEAL);
          this.drawLine(ln, M_L + 22, this.y, 9.8, INK);
        }, this);
        this.y -= 2.6;
      }, this);
      this.y -= 3;
      return;
    }

    if (b.t === 'check') {
      (b.items || []).forEach(function (it) {
        var lines = wrapRuns(it.runs, 9.8, CONTENT_W - 18);
        lines.forEach(function (ln, idx) {
          this.ensure(13.4);
          this.y -= 13.4;
          if (idx === 0) this.op('0.36 0.45 0.53 RG 0.8 w ' + fmt(M_L + 1) + ' ' + fmt(this.y - 1.6) + ' 8 8 re S');
          this.drawLine(ln, M_L + 16, this.y, 9.8, INK);
        }, this);
        if (it.sub) this.wrapAt([{ text: it.sub, color: GRAY }], M_L + 16, CONTENT_W - 18, 8.6, 11.6, GRAY);
        this.y -= 3.2;
      }, this);
      this.y -= 3;
      return;
    }

    if (b.t === 'kind') {
      (b.items || []).forEach(function (it) {
        var isSx = /symptom/i.test(it.kind || '');
        var label = isSx ? 'SYMPTOM' : 'SIGN';
        var lines = wrapRuns(it.runs, 9.8, CONTENT_W - 44);
        lines.forEach(function (ln, idx) {
          this.ensure(13.4);
          this.y -= 13.4;
          if (idx === 0) this.textLine(label, M_L + 1, this.y, 6.8, true, isSx ? BLUE : TEAL);
          this.drawLine(ln, M_L + 44, this.y, 9.8, INK);
        }, this);
        this.y -= 3.2;
      }, this);
      this.y -= 3;
      return;
    }

    if (b.t === 'diff') {
      var likColor = { miss: RED, most: GREEN, likely: BLUE, possible: GRAY };
      (b.items || []).forEach(function (d) {
        var tag = toWinAnsi(d.lik || '');
        var tagW = tag ? measure(tag, 7.4, true) + 10 : 0;
        var lines = wrapRuns([{ text: d.n + '. ' + d.title, bold: true }], 10.2, CONTENT_W - (tagW ? tagW + 8 : 0));
        lines.forEach(function (ln, idx) {
          this.ensure(15);
          this.y -= 15;
          this.drawLine(ln, M_L, this.y, 10.2, INK);
          if (idx === 0 && tag) this.textLine(tag, PAGE_W - M_R - measure(tag, 7.4, true), this.y + 0.6, 7.4, true, likColor[d.likCls] || GRAY);
        }, this);
        if (d.fits) this.wrapAt([{ text: 'Fits: ', bold: true, color: TEAL }, { text: d.fits }], M_L + 2, CONTENT_W - 4, 9.0, 12.4, SOFT_INK);
        if (d.dist) this.wrapAt([{ text: 'Distinguish: ', bold: true, color: TEAL }, { text: d.dist }], M_L + 2, CONTENT_W - 4, 9.0, 12.4, SOFT_INK);
        this.y -= 7;
      }, this);
      return;
    }
  };

  Builder.prototype.finish = function () {
    var total = this.pages.length;
    var foot = toWinAnsi(this.footerText);
    var self = this;
    this.pages.forEach(function (pg, i) {
      var y = 30;
      pg.ops.push(fmt(M_L) + ' ' + fmt(y + 11) + ' m ' + fmt(PAGE_W - M_R) + ' ' + fmt(y + 11) + ' l 0.4 w 0.82 0.87 0.91 RG S');
      pg.ops.push('BT /F1 7.2 Tf ' + GRAY.join(' ') + ' rg 1 0 0 1 ' + fmt(M_L) + ' ' + fmt(y) + ' Tm (' + esc(foot) + ') Tj ET');
      var right = 'Page ' + (i + 1) + ' of ' + total;
      pg.ops.push('BT /F1 7.2 Tf ' + GRAY.join(' ') + ' rg 1 0 0 1 ' + fmt(PAGE_W - M_R - measure(right, 7.2, false)) + ' ' + fmt(y) + ' Tm (' + esc(right) + ') Tj ET');
    });
    self.total = total;
  };

  function assemble(pages, title) {
    var n = pages.length;
    var maxId = 5 + 2 * n;
    var kids = [];
    for (var i = 0; i < n; i++) kids.push((6 + 2 * i) + ' 0 R');

    var bodies = {};
    bodies[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    bodies[2] = '<< /Type /Pages /Count ' + n + ' /Kids [' + kids.join(' ') + '] >>';
    bodies[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    bodies[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    bodies[5] = '<< /Title (' + esc(toWinAnsi(title || 'ChartCadet')) + ') /Creator (ChartCadet) /Producer (ChartCadet PDF) >>';

    pages.forEach(function (pg, idx) {
      var pageId = 6 + 2 * idx;
      var contentId = pageId + 1;
      var content = pg.ops.join('\n') + '\n';
      bodies[pageId] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] ' +
        '/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentId + ' 0 R >>';
      bodies[contentId] = '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream';
    });

    var pdf = '%PDF-1.4\n%' + String.fromCharCode(0xE2, 0xE3, 0xCF, 0xD3) + '\n';
    var offsets = [0];
    for (var id = 1; id <= maxId; id++) {
      offsets[id] = pdf.length;
      pdf += id + ' 0 obj\n' + bodies[id] + '\nendobj\n';
    }
    var xrefPos = pdf.length;
    pdf += 'xref\n0 ' + (maxId + 1) + '\n0000000000 65535 f \n';
    for (id = 1; id <= maxId; id++) {
      var off = String(offsets[id]);
      while (off.length < 10) off = '0' + off;
      pdf += off + ' 00000 n \n';
    }
    pdf += 'trailer\n<< /Size ' + (maxId + 1) + ' /Root 1 0 R /Info 5 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';

    var bytes = new Uint8Array(pdf.length);
    for (var k = 0; k < pdf.length; k++) bytes[k] = pdf.charCodeAt(k) & 0xFF;
    return bytes;
  }

  function build(opts) {
    opts = opts || {};
    var parts = opts.parts || [];
    var b = new Builder({ footer: opts.footer, forName: opts.forName });
    parts.forEach(function (p) { b.part(p); });
    if (!parts.length) {
      b.y -= 20;
      b.textLine('Nothing to print yet.', M_L, b.y, 11, false, GRAY);
    }
    b.finish();
    var title = opts.title || (parts[0] && parts[0].title) || 'ChartCadet';
    return assemble(b.pages, title);
  }

  return {
    build: build,
    pageCount: function (opts) {
      var b = new Builder({ footer: (opts || {}).footer, forName: (opts || {}).forName });
      ((opts || {}).parts || []).forEach(function (p) { b.part(p); });
      b.finish();
      return b.pages.length;
    },
    _toWinAnsi: toWinAnsi,
    _wrapRuns: wrapRuns
  };
});
