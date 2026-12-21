/* ChartScribe UI logic — plain JS, no dependencies, runs from file:// */
(function () {
  'use strict';

  var P = window.ChartParser;
  var AI = window.ChartGemini || null;
  var PRIV = window.ChartPrivacy || null;
  var FREE_LIMIT = 5;
  var KEYS = { history: 'chartscribe.history.v1', uses: 'chartscribe.uses.v1', ai: 'chartscribe.ai.v1' };

  var state = {
    parsed: null, demographics: { age: '', sex: '' }, date: new Date(), currentId: null, activeTab: 'soap', engine: null,
    guide: null, guideLoading: false, guideError: '', attachments: []
  };
  var toastTimer = null;
  var busy = false;
  var serverInfo = null;
  var guideSeq = 0;

  function $(id) { return document.getElementById(id); }

  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage may be unavailable */ }
  }

  /* ---------- small helpers ---------- */

  function toast(msg, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 2800);
  }

  function grow(el) {
    el.style.height = 'auto';
    el.style.height = Math.max(el.scrollHeight + 2, 52) + 'px';
  }

  function linesFrom(el) {
    return el.value.split('\n').map(function (s) { return s.replace(/^•\s*/, '').trim(); }).filter(Boolean);
  }

  function withBullets(lines) {
    return (lines || []).map(function (s) { return '• ' + s.replace(/^•\s*/, ''); });
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* ---------- state read/write ---------- */

  function currentSections() {
    return { S: linesFrom($('soapS')), O: linesFrom($('soapO')), A: linesFrom($('soapA')), P: linesFrom($('soapP')) };
  }

  function sectionsWithBullets() {
    var s = currentSections();
    return { S: withBullets(s.S), O: withBullets(s.O), A: withBullets(s.A), P: withBullets(s.P) };
  }

  function currentMeta() {
    return {
      age: $('patientAge').value.trim(),
      visitType: $('visitType').value,
      date: state.date
    };
  }

  /* ---------- privacy (de-identification) ---------- */

  function scrubText(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (!PRIV) return { text: s, count: 0 };
    return PRIV.scrub(s);
  }

  function showPrivacyNote(count) {
    var el = $('privacyNote');
    if (!el) return;
    if (count > 0) {
      el.textContent = 'Privacy filter removed ' + count + ' possible identifier' + (count === 1 ? '' : 's') +
        ' (patient name, ID, date of birth, address, phone or email) before sending or saving. Please check the notes for anything it may have missed.';
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  /* Scrubs the notes box in place. Returns the cleaned, trimmed text. */
  function scrubNotesField(opts) {
    var res = scrubText($('notesInput').value);
    if (res.count) {
      $('notesInput').value = res.text;
      grow($('notesInput'));
      showPrivacyNote(res.count);
    } else if (opts && opts.clearNote) {
      showPrivacyNote(0);
    }
    return res.text.trim();
  }

  function updateLetters() {
    if (!state.parsed) return;
    var parsed = { sections: currentSections(), demographics: state.demographics };
    var meta = currentMeta();
    $('referralText').value = P.formatReferral(parsed, meta);
    $('dischargeText').value = P.formatDischarge(parsed, meta);
  }

  function activeText() {
    if (isGuideTab(state.activeTab)) return state.guide ? guideSectionToText(state.guide, state.activeTab) : '';
    if (!state.parsed) return '';
    if (state.activeTab === 'soap') {
      return P.formatSoap({ sections: currentSections(), demographics: state.demographics }, currentMeta());
    }
    if (state.activeTab === 'referral') return $('referralText').value;
    return $('dischargeText').value;
  }

  /* ---------- output rendering ---------- */

  function renderOutput() {
    if (!state.parsed) return;
    var s = state.parsed.sections;
    $('soapS').value = s.S.join('\n');
    $('soapO').value = s.O.join('\n');
    $('soapA').value = s.A.join('\n');
    $('soapP').value = s.P.join('\n');
    updateLetters();
    $('outputEmpty').classList.add('hidden');
    $('outputBody').classList.remove('hidden');
    updateOutputEngine();
    switchTab(state.activeTab);
    ['soapS', 'soapO', 'soapA', 'soapP', 'referralText', 'dischargeText'].forEach(function (id) { grow($(id)); });
  }

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('.tab').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var guideTab = isGuideTab(tab);
    $('soapPane').classList.toggle('hidden', tab !== 'soap');
    $('referralPane').classList.toggle('hidden', tab !== 'referral');
    $('dischargePane').classList.toggle('hidden', tab !== 'discharge');
    $('guidePane').classList.toggle('hidden', !guideTab);
    // The guide tabs can be opened before notes exist; the note tabs need generated notes.
    var showBody = !!state.parsed || guideTab;
    $('outputBody').classList.toggle('hidden', !showBody);
    $('outputEmpty').classList.toggle('hidden', showBody);
    $('outputActions').classList.toggle('hidden', !state.parsed);
    if (tab === 'referral') grow($('referralText'));
    if (tab === 'discharge') grow($('dischargeText'));
    if (guideTab) renderGuide();
  }

  /* ---------- demo trial: 5 free notes, no paid plan ---------- */

  function trialUsedUp() {
    return load(KEYS.uses, 0) >= FREE_LIMIT;
  }

  function idleGenerateLabel() {
    return trialUsedUp()
      ? 'Demo trial complete'
      : 'Generate notes <span class="kbd">Ctrl + Enter</span>';
  }

  function updateTrialUi() {
    var uses = load(KEYS.uses, 0);
    var left = Math.max(0, FREE_LIMIT - uses);
    var badge = $('trialBadge');
    badge.textContent = left === 0 ? 'Free trial used up' : left + ' free note' + (left === 1 ? '' : 's') + ' left';
    badge.classList.toggle('used-up', left === 0);
    var note = $('trialNote');
    if (note) {
      note.classList.toggle('hidden', left > 0);
      note.textContent = left === 0
        ? 'You have used all ' + FREE_LIMIT + ' free notes in this demo trial. New notes are turned off, but your saved notes stay in History.'
        : '';
    }
    var btn = $('generateBtn');
    if (btn && !busy) {
      btn.disabled = left === 0;
      btn.innerHTML = idleGenerateLabel();
    }
  }

  /* ---------- AI settings (Gemini) ---------- */

  function getAiSettings() {
    var s = load(KEYS.ai, null) || {};
    return {
      key: typeof s.key === 'string' ? s.key : '',
      model: (typeof s.model === 'string' && s.model) || (AI ? AI.DEFAULT_MODEL : ''),
      enabled: s.enabled !== false
    };
  }

  function resolveEngine() {
    if (!AI) return null;
    if (serverInfo && serverInfo.aiConfigured) return { mode: 'server', model: serverInfo.model || AI.DEFAULT_MODEL };
    if (serverLocked()) return null; // AI is managed by the site; browser keys are ignored here.
    var s = getAiSettings();
    if (s.enabled && s.key.trim()) return { mode: 'browser', key: s.key.trim(), model: (s.model || AI.DEFAULT_MODEL).trim() };
    return null;
  }

  /* When the page is served by server.js (http/https), AI is provided and locked by the site:
     visitors can't open AI settings, pick a model or enter their own key. file:// keeps settings. */
  var serverProbeDone = false;

  function serverLocked() {
    return !!serverInfo || (!serverProbeDone && /^https?:$/.test(location.protocol));
  }

  function fillModelOptions() {
    var sel = $('geminiModel');
    if (!sel || !AI) return;
    sel.innerHTML = AI.MODELS.map(function (m) {
      return '<option value="' + escapeHtml(m.id) + '">' + escapeHtml(m.label) + ' (' + escapeHtml(m.id) + ')</option>';
    }).join('');
  }

  function updateOutputEngine() {
    var el = $('outputEngine');
    if (!el) return;
    var e = state.engine;
    if (!e) { el.className = 'engine-chip hidden'; el.textContent = ''; return; }
    if (e.engine === 'gemini') {
      el.className = 'engine-chip ai';
      el.textContent = 'Structured with Gemini · ' + e.model;
    } else if (e.fellBack) {
      el.className = 'engine-chip warn';
      el.textContent = 'Gemini unavailable — structured with built-in rules';
    } else {
      el.className = 'engine-chip rules';
      el.textContent = 'Structured with built-in rules';
    }
  }

  function updateAiUi() {
    var engine = resolveEngine();
    var btn = $('aiBtn');
    var line = $('engineLine');
    var locked = serverLocked();
    var probing = locked && !serverInfo;
    btn.classList.toggle('hidden', probing);
    btn.classList.toggle('locked', locked);
    if (locked) { btn.setAttribute('aria-disabled', 'true'); btn.title = 'AI is provided by this site and cannot be changed'; }
    else { btn.removeAttribute('aria-disabled'); btn.removeAttribute('title'); }
    if (probing) {
      btn.classList.remove('on');
      line.classList.remove('on');
      line.textContent = '';
      updateOutputEngine();
      if ($('guideBody')) renderGuide();
      return;
    }
    if (engine) {
      btn.classList.add('on');
      btn.innerHTML = '<span class="dot"></span> AI: Gemini';
      line.classList.add('on');
      line.innerHTML = '⚡ <b>Gemini</b> (' + escapeHtml(engine.model) + ') will structure your notes — text is sent to Google.' +
        (locked ? ' AI is provided by this site.' : ' <button type="button" class="link-btn" data-open-ai>Settings</button>');
    } else {
      btn.classList.remove('on');
      btn.innerHTML = '<span class="dot"></span> ' + (locked ? 'AI: Unavailable' : 'AI: Built-in');
      line.classList.remove('on');
      line.innerHTML = locked
        ? 'AI isn\'t available on this site right now — the built-in rule engine will structure your typed notes.'
        : 'Built-in rule engine is active — <button type="button" class="link-btn" data-open-ai>connect Gemini</button> for smarter structuring.';
    }
    updateOutputEngine();
    if ($('guideBody')) renderGuide();
  }

  function openAiModal() {
    if (serverLocked()) return; // site-managed AI: settings are not available to visitors
    if (!AI) { toast('The Gemini module did not load'); return; }
    var s = getAiSettings();
    $('geminiKey').value = s.key;
    var known = AI.MODELS.some(function (m) { return m.id === s.model; });
    $('geminiModel').value = known ? s.model : AI.DEFAULT_MODEL;
    $('geminiModelCustom').value = known ? '' : s.model;
    $('geminiEnabled').checked = s.enabled;
    var status = $('aiStatus');
    status.textContent = '';
    status.className = 'ai-status';
    var callout = $('aiServerInfo');
    if (serverInfo && serverInfo.aiConfigured) {
      callout.innerHTML = '✓ Connected through the local server — your key stays on the server (model: <b>' + escapeHtml(serverInfo.model) + '</b>). The fields below are optional.';
      callout.classList.remove('hidden');
    } else if (serverInfo) {
      callout.innerHTML = 'Local server detected, but no <code>GEMINI_API_KEY</code> is set on it. Add one to <code>.env</code> and restart, or use the key field below.';
      callout.classList.remove('hidden');
    } else {
      callout.classList.add('hidden');
    }
    $('aiModal').classList.remove('hidden');
  }

  function closeAiModal() { $('aiModal').classList.add('hidden'); }

  function saveAiModal() {
    if (!AI) return;
    var key = $('geminiKey').value.trim();
    var custom = $('geminiModelCustom').value.trim();
    var model = custom || $('geminiModel').value || AI.DEFAULT_MODEL;
    save(KEYS.ai, { key: key, model: model, enabled: $('geminiEnabled').checked });
    updateAiUi();
    closeAiModal();
    var engine = resolveEngine();
    if (!engine) toast('Saved — no key entered, using built-in rules');
    else if (engine.mode === 'server') toast('Saved — using Gemini via the local server');
    else toast('Saved — Gemini will structure your notes');
  }

  function clearAiKey() {
    if (!AI) return;
    save(KEYS.ai, { key: '', model: AI.DEFAULT_MODEL, enabled: true });
    updateAiUi();
    openAiModal();
    toast(serverInfo && serverInfo.aiConfigured ? 'Browser key removed — the local server key is still active' : 'Gemini key removed from this browser');
  }

  async function testAiConnection() {
    if (!AI) return;
    var btn = $('aiTestBtn');
    var status = $('aiStatus');
    var key = $('geminiKey').value.trim();
    var custom = $('geminiModelCustom').value.trim();
    var model = custom || $('geminiModel').value || AI.DEFAULT_MODEL;
    var engine = null;
    if (serverInfo && serverInfo.aiConfigured && !key) engine = { mode: 'server', model: serverInfo.model };
    else if (key) engine = { mode: 'browser', model: model, key: key };
    if (!engine) {
      status.className = 'ai-status err';
      status.textContent = 'Enter a Gemini API key first (or set GEMINI_API_KEY on the local server).';
      return;
    }
    btn.disabled = true;
    var label = btn.textContent;
    btn.textContent = 'Testing…';
    status.className = 'ai-status';
    status.textContent = 'Contacting Gemini…';
    var t0 = Date.now();
    try {
      var res = engine.mode === 'server'
        ? await AI.testConnection({ mode: 'server' })
        : await AI.testConnection({ mode: 'browser', apiKey: engine.key, model: engine.model });
      var secs = ((Date.now() - t0) / 1000).toFixed(1);
      status.className = 'ai-status ok';
      status.textContent = '✓ Connected — ' + (res.model || engine.model) + ' responded in ' + secs + 's. Press Save settings to keep this.';
    } catch (err) {
      status.className = 'ai-status err';
      status.textContent = '✕ ' + ((err && err.message) || 'Connection failed.');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function setBusy(on, label) {
    busy = on;
    var btn = $('generateBtn');
    btn.disabled = on || trialUsedUp();
    if (on) btn.innerHTML = '<span class="spinner"></span> ' + escapeHtml(label || 'Working…');
    else btn.innerHTML = idleGenerateLabel();
  }

  /* ---------- attachments (images, PDFs, text files) ---------- */

  var MAX_ATTACHMENTS = 6;
  var MAX_ATTACH_BYTES = 12 * 1024 * 1024;
  var MAX_TEXT_BYTES = 300 * 1024;

  function detectFileKind(file) {
    var name = (file.name || '').toLowerCase();
    var mime = (file.type || '').toLowerCase().split(';')[0].trim();
    if (mime === 'application/pdf' || /\.pdf$/.test(name)) return { kind: 'document', mime: 'application/pdf' };
    if (/^image\/(png|jpeg|webp|heic|heif)$/.test(mime)) return { kind: 'image', mime: mime };
    if (/\.(jpe?g|png|webp|heic|heif)$/.test(name)) {
      var ext = name.split('.').pop();
      return { kind: 'image', mime: ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/' + ext };
    }
    if (mime === 'text/plain' || mime === 'text/csv' || mime === 'text/markdown' || /\.(txt|md|csv)$/.test(name)) return { kind: 'text', mime: 'text/plain' };
    return null;
  }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('Could not read the file.')); };
      r.readAsDataURL(file);
    });
  }

  function readFileAsText(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('Could not read the file.')); };
      r.readAsText(file);
    });
  }

  function loadImageElement(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Could not decode the image')); };
      img.src = src;
    });
  }

  /* Photos are downscaled to <= 1600px JPEG so uploads stay small and fast. Returns {mime, data}. */
  async function prepareImage(file) {
    var original = await readFileAsDataURL(file);
    var mime = (file.type || '').toLowerCase();
    if (mime === 'image/heic' || mime === 'image/heif') return { mime: mime, data: original };
    try {
      var img = await loadImageElement(original);
      var w0 = img.naturalWidth || img.width;
      var h0 = img.naturalHeight || img.height;
      var max = 1600;
      var scale = Math.min(1, max / Math.max(w0, h0));
      if (scale === 1 && original.length < 2.2 * 1024 * 1024) return { mime: mime || 'image/jpeg', data: original };
      var w = Math.max(1, Math.round(w0 * scale));
      var h = Math.max(1, Math.round(h0 * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return { mime: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.86) };
    } catch (e) {
      return { mime: mime || 'image/jpeg', data: original };
    }
  }

  function renderAttachments() {
    var list = $('attachList');
    if (!list) return;
    var atts = state.attachments;
    list.classList.toggle('hidden', !atts.length);
    list.innerHTML = atts.map(function (a) {
      var thumb = a.kind === 'image' && a.previewUrl
        ? '<img class="att-thumb" src="' + a.previewUrl + '" alt="">'
        : '<span class="att-icon ' + (a.kind === 'document' ? 'pdf' : 'img') + '">' + (a.kind === 'document' ? 'PDF' : 'IMG') + '</span>';
      return '<div class="att-chip">' + thumb +
        '<span class="att-meta"><span class="att-name">' + escapeHtml(a.name) + '</span>' +
        '<span class="att-size">' + escapeHtml(formatBytes(a.size)) + ' · read by Gemini</span></span>' +
        '<button type="button" class="att-remove" data-remove-att="' + escapeHtml(a.id) + '" aria-label="Remove ' + escapeHtml(a.name) + '">×</button></div>';
    }).join('');
  }

  function removeAttachment(id) {
    state.attachments = state.attachments.filter(function (a) { return a.id !== id; });
    renderAttachments();
  }

  function clearAttachments(silent) {
    state.attachments = [];
    renderAttachments();
    if ($('attachInput')) $('attachInput').value = '';
    if (!silent) toast('Attachments removed');
  }

  function appendTextToNotes(text) {
    var box = $('notesInput');
    var clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!clean) { toast('That text file is empty'); return; }
    var existing = box.value.replace(/\s+$/, '');
    box.value = (existing ? existing + '\n\n' : '') + clean;
    grow(box);
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var addedImages = 0;
    var addedText = 0;
    var problems = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var info = detectFileKind(file);
      if (!info) { problems.push((file.name || 'file') + ': unsupported type'); continue; }
      try {
        if (info.kind === 'text') {
          if (file.size > MAX_TEXT_BYTES) { problems.push((file.name || 'file') + ': text file is too large'); continue; }
          appendTextToNotes(await readFileAsText(file));
          addedText++;
        } else {
          if (state.attachments.length >= MAX_ATTACHMENTS) { problems.push('maximum ' + MAX_ATTACHMENTS + ' image/PDF attachments at once'); break; }
          if (file.size > MAX_ATTACH_BYTES) { problems.push((file.name || 'file') + ': larger than 12 MB'); continue; }
          var prepared;
          if (info.kind === 'image') {
            prepared = await prepareImage(file);
          } else {
            prepared = { mime: 'application/pdf', data: await readFileAsDataURL(file) };
          }
          var previewUrl = (info.kind === 'image' && prepared.mime !== 'image/heic' && prepared.mime !== 'image/heif') ? prepared.data : '';
          state.attachments.push({
            id: newId(), name: file.name || 'attachment', kind: info.kind, mimeType: prepared.mime,
            data: prepared.data, size: file.size, previewUrl: previewUrl
          });
          addedImages++;
        }
      } catch (err) {
        problems.push((file.name || 'file') + ': ' + ((err && err.message) || 'could not read file'));
      }
    }
    renderAttachments();
    var addedAny = addedImages + addedText;
    if (!problems.length) {
      if (addedImages) toast('Attachment added — press Generate notes and Gemini will read it', 3200);
      else if (addedText) toast('Text file added to your notes');
    } else if (addedAny) {
      toast('Added, but some files were skipped: ' + problems.join('; '), 6500);
    } else {
      toast(problems.join('; '), 6500);
    }
  }

  /* ---------- generate ---------- */

  async function generate() {
    if (busy) return;
    var raw = scrubNotesField({ clearNote: true });
    var pending = state.attachments.length;
    if (!raw && !pending) { toast('Type some rough notes first, or attach an image or file'); $('notesInput').focus(); return; }

    // Demo trial: stop accepting notes after the 5 free tries (no paid plan).
    var uses = load(KEYS.uses, 0);
    if (uses >= FREE_LIMIT) {
      toast('You have used all ' + FREE_LIMIT + ' free notes — this demo trial is complete.', 6000);
      return;
    }

    var engine = resolveEngine();
    if (pending && !engine) {
      toast(serverLocked()
        ? 'Reading images or PDFs needs Gemini, which isn\'t available on this site right now — type the notes instead.'
        : 'Connect Gemini to read image or PDF attachments — or type the notes yourself.', 6000);
      return;
    }

    var meta = { age: $('patientAge').value.trim(), visitType: $('visitType').value };
    var parsed = null;
    var aiError = '';
    var fellBack = false;
    var usedAttachment = false;

    if (engine) {
      var attachFailed = false;
      if (pending) {
        setBusy(true, 'Reading attachment' + (pending > 1 ? 's' : '') + '…');
        try {
          var attPayload = state.attachments.map(function (a) {
            return { kind: a.kind === 'document' ? 'document' : 'image', mimeType: a.mimeType, data: a.data, name: a.name };
          });
          var ex = engine.mode === 'server'
            ? await AI.extractViaServer({ attachments: attPayload, hint: raw })
            : await AI.extract({ attachments: attPayload, hint: raw, apiKey: engine.key, model: engine.model });
          var extracted = ((ex && ex.text) || '').trim();
          if (!extracted) throw new Error('Gemini could not read any clinical text from the attachment.');
          var exClean = scrubText(extracted);
          extracted = exClean.text.trim();
          if (exClean.count) showPrivacyNote(exClean.count);
          $('notesInput').value = (raw ? raw + '\n\n' : '') + extracted;
          grow($('notesInput'));
          raw = $('notesInput').value.trim();
          usedAttachment = true;
          clearAttachments(true);
        } catch (err) {
          setBusy(false);
          attachFailed = true;
          aiError = (err && err.message) || 'Could not read the attachment.';
          if (!raw) {
            toast('Could not read the attachment: ' + aiError, 7000);
            return;
          }
          fellBack = true;
        }
      }

      if (!attachFailed) {
        setBusy(true, 'Structuring with Gemini…');
        try {
          parsed = engine.mode === 'server'
            ? await AI.structureViaServer({ notes: raw, meta: meta })
            : await AI.structure({ notes: raw, meta: meta, apiKey: engine.key, model: engine.model });
          if (!parsed || parsed.isEmpty) {
            parsed = null;
            toast('Gemini found no clinical content in those notes', 5000);
            return;
          }
        } catch (err) {
          aiError = (err && err.message) || 'Gemini request failed.';
          parsed = null;
          fellBack = true;
        } finally {
          setBusy(false);
        }
      }
    }

    if (!parsed) {
      parsed = P.parseNotes(raw, meta);
      if (parsed.isEmpty) { toast(aiError || 'Could not find clinical content in those notes', 6000); return; }
    }

    // Count one note against the demo trial (5 notes total).
    save(KEYS.uses, uses + 1);
    updateTrialUi();

    // If the age field was blank, fill it from the notes ("34F ...").
    if (!$('patientAge').value && parsed.demographics && parsed.demographics.age) $('patientAge').value = parsed.demographics.age;

    state.parsed = parsed;
    state.demographics = parsed.demographics || { age: '', sex: '' };
    state.date = new Date();
    state.currentId = null;
    guideSeq++;
    state.guide = null;
    state.guideLoading = false;
    state.guideError = '';
    if (engine && !fellBack) state.engine = { engine: 'gemini', model: parsed.model || engine.model, mode: engine.mode };
    else state.engine = { engine: 'rules', fellBack: fellBack };
    renderOutput();
    if (engine && !fellBack) loadGuide(true);

    if (fellBack) toast('Gemini failed, so built-in rules were used. ' + aiError, 7000);
    else if (usedAttachment) toast('Attachment read and structured with Gemini — check the notes & each line');
    else if (engine) toast('Structured with Gemini — check each line before saving');
    else toast('Notes generated — check each line before saving');
  }

  /* ---------- clinical reasoning guide ---------- */

  function groupBy(list, key) {
    var order = [];
    var map = {};
    (list || []).forEach(function (item) {
      var name = (item && item[key]) || 'Other';
      if (!map[name]) { map[name] = { name: name, items: [] }; order.push(map[name]); }
      map[name].items.push(item);
    });
    return order;
  }

  function likelihoodClass(l) {
    var s = String(l || '').toLowerCase();
    if (s.indexOf('miss') >= 0) return { cls: 'miss', label: "Can't-miss" };
    if (s.indexOf('most') >= 0) return { cls: 'most', label: 'Most likely' };
    if (s.indexOf('likely') >= 0) return { cls: 'likely', label: 'Likely' };
    return { cls: 'possible', label: 'Possible' };
  }

  // The guide is split across four tabs beside SOAP Note, Referral Letter and Discharge Summary.
  var GUIDE_TABS = { diff: 'differentials', questions: 'questions', checks: 'checks', workup: 'investigations' };

  function isGuideTab(tab) {
    return Object.prototype.hasOwnProperty.call(GUIDE_TABS, tab);
  }

  function guideSectionToText(g, tab) {
    if (!g) return '';
    var out = [];
    if (tab === 'diff') {
      out.push('DIFFERENTIAL DIAGNOSIS');
      out.push('Generated with Gemini for learning and decision support — verify before use.');
      out.push('');
      if (g.redFlags && g.redFlags.length) {
        out.push('RULE OUT FIRST');
        g.redFlags.forEach(function (f) { out.push('• ' + f.finding + (f.concern ? ' — ' + f.concern : '')); });
        out.push('');
      }
      if (g.differentials && g.differentials.length) {
        g.differentials.forEach(function (d, i) {
          out.push((i + 1) + '. ' + d.diagnosis + ' [' + (d.likelihood || 'possible') + ']');
          if (d.rationale) out.push('   Fits: ' + d.rationale);
          if (d.distinguishing) out.push('   Distinguish: ' + d.distinguishing);
        });
      }
    } else if (tab === 'questions') {
      out.push('QUESTIONS TO ASK');
      out.push('');
      groupBy(g.questions, 'category').forEach(function (grp) {
        out.push('[' + grp.name + ']');
        grp.items.forEach(function (q) { out.push('• ' + q.question + (q.lookFor ? '  → ' + q.lookFor : '')); });
      });
    } else if (tab === 'checks') {
      out.push('SIGNS & SYMPTOMS TO CHECK');
      out.push('');
      groupBy(g.checks, 'system').forEach(function (grp) {
        out.push(grp.name + ':');
        grp.items.forEach(function (c) { out.push('• (' + (c.kind === 'symptom' ? 'symptom' : 'sign') + ') ' + c.finding + (c.why ? ' — ' + c.why : '')); });
      });
    } else if (tab === 'workup') {
      out.push('INITIAL WORKUP');
      out.push('');
      (g.investigations || []).forEach(function (it) { out.push('• ' + it.test + (it.why ? ' — ' + it.why : '')); });
    }
    return out.join('\n').trim() + '\n';
  }

  function guideToText(g) {
    if (!g) return '';
    var out = [];
    out.push('CLINICAL REASONING GUIDE');
    out.push('Generated with Gemini for learning and decision support — verify before use.');
    out.push('');
    if (g.redFlags && g.redFlags.length) {
      out.push('RULE OUT FIRST');
      g.redFlags.forEach(function (f) { out.push('• ' + f.finding + (f.concern ? ' — ' + f.concern : '')); });
      out.push('');
    }
    if (g.differentials && g.differentials.length) {
      out.push('DIFFERENTIAL DIAGNOSIS');
      g.differentials.forEach(function (d, i) {
        out.push((i + 1) + '. ' + d.diagnosis + ' [' + (d.likelihood || 'possible') + ']');
        if (d.rationale) out.push('   Fits: ' + d.rationale);
        if (d.distinguishing) out.push('   Distinguish: ' + d.distinguishing);
      });
      out.push('');
    }
    if (g.questions && g.questions.length) {
      out.push('QUESTIONS TO ASK');
      groupBy(g.questions, 'category').forEach(function (grp) {
        out.push('[' + grp.name + ']');
        grp.items.forEach(function (q) { out.push('• ' + q.question + (q.lookFor ? '  → ' + q.lookFor : '')); });
      });
      out.push('');
    }
    if (g.checks && g.checks.length) {
      out.push('SIGNS & SYMPTOMS TO CHECK');
      groupBy(g.checks, 'system').forEach(function (grp) {
        out.push(grp.name + ':');
        grp.items.forEach(function (c) { out.push('• (' + (c.kind === 'symptom' ? 'symptom' : 'sign') + ') ' + c.finding + (c.why ? ' — ' + c.why : '')); });
      });
      out.push('');
    }
    if (g.investigations && g.investigations.length) {
      out.push('INITIAL WORKUP');
      g.investigations.forEach(function (it) { out.push('• ' + it.test + (it.why ? ' — ' + it.why : '')); });
      out.push('');
    }
    return out.join('\n').trim() + '\n';
  }

  function guideEmptyHtml() {
    var notes = $('notesInput').value.trim();
    var engine = resolveEngine();
    if (state.guideLoading) {
      return '<div class="guide-loading"><span class="spinner dark"></span><div><b>Building your clinical reasoning guide…</b>' +
        '<div class="sub">Ranked differentials, questions to ask, signs to check and initial workup for this case.</div></div></div>';
    }
    if (!engine) {
      if (serverLocked()) {
        return '<div class="empty guide-empty"><div class="empty-icon">🧠</div><p><b>The differential &amp; workup guide needs Gemini.</b></p>' +
          '<p class="sub">AI isn\'t available on this site right now, so the guide can\'t be built. Typed notes can still be structured with the built-in rules.</p></div>';
      }
      return '<div class="empty guide-empty"><div class="empty-icon">🧠</div><p><b>The differential &amp; workup guide needs Gemini.</b></p>' +
        '<p class="sub">Connect Gemini to get ranked differentials, questions to ask the patient, essential signs to check and initial investigations for each note.</p>' +
        '<button type="button" class="btn primary" data-guide-action="connect-ai">Connect Gemini</button></div>';
    }
    if (!notes) {
      return '<div class="empty guide-empty"><div class="empty-icon">🩺</div><p><b>No note yet.</b></p>' +
        '<p class="sub">Type rough notes on the left — or attach a photo/PDF — then press <b>Generate notes</b>. The clinical guide is built alongside your SOAP note.</p></div>';
    }
    return '<div class="empty guide-empty"><div class="empty-icon">🧠</div><p><b>Clinical reasoning guide</b></p>' +
      '<p class="sub">Ranked differentials, questions to ask the patient, essential signs to check and initial workup — tailored to these notes.</p>' +
      '<button type="button" class="btn primary" data-guide-action="generate">Build clinical guide</button></div>';
  }

  function renderGuide() {
    var el = $('guideBody');
    if (!el) return;
    $('guideTabDot').classList.toggle('hidden', !state.guideLoading);
    var g = state.guide;
    if (!g) { el.innerHTML = guideEmptyHtml(); return; }

    var html = '<div class="guide-head"><div><h3>Clinical reasoning guide</h3>' +
      '<p class="sub">Generated by Gemini' + (g.model ? ' · ' + escapeHtml(g.model) : '') + ' — for learning and decision support. Verify with clinical judgment.</p></div>' +
      '<button type="button" class="btn ghost sm" data-guide-action="generate"' + (state.guideLoading ? ' disabled' : '') + '>' +
      (state.guideLoading ? 'Refreshing…' : 'Refresh guide') + '</button></div>';

    if (state.guideLoading) {
      html += '<div class="guide-loading slim"><span class="spinner dark"></span><span>Refreshing the guide…</span></div>';
    }
    if (state.guideError && !state.guideLoading) {
      html += '<div class="guide-error small">Refresh failed: ' + escapeHtml(state.guideError) + '</div>';
    }

    var tab = isGuideTab(state.activeTab) ? state.activeTab : 'diff';
    var shown = 0;

    if (tab === 'diff' && g.redFlags && g.redFlags.length) {
      html += '<section class="g-section g-redflags"><h4 class="g-h red">⚑ Rule out first</h4><ul>' + g.redFlags.map(function (f) {
        return '<li><b>' + escapeHtml(f.finding) + '</b>' + (f.concern ? ' <span>— ' + escapeHtml(f.concern) + '</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
      shown++;
    }

    if (tab === 'diff' && g.differentials && g.differentials.length) {
      html += '<section class="g-section diff-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">1</span>Differential diagnosis <span class="g-count">' + g.differentials.length + '</span></h4><div class="diff-list">' + g.differentials.map(function (d) {
        var lk = likelihoodClass(d.likelihood);
        return '<article class="diff"><div class="diff-top"><span class="diff-name">' + escapeHtml(d.diagnosis) + '</span>' +
          '<span class="lk ' + lk.cls + '">' + escapeHtml(lk.label) + '</span></div>' +
          (d.rationale ? '<p class="diff-why"><b>Fits:</b> ' + escapeHtml(d.rationale) + '</p>' : '') +
          (d.distinguishing ? '<p class="diff-why"><b>Distinguish:</b> ' + escapeHtml(d.distinguishing) + '</p>' : '') +
          '</article>';
      }).join('') + '</div></section>';
      shown++;
    }

    if (tab === 'questions' && g.questions && g.questions.length) {
      html += '<section class="g-section q-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">2</span>Questions to ask <span class="g-count">' + g.questions.length + '</span></h4>';
      groupBy(g.questions, 'category').forEach(function (grp) {
        html += '<div class="g-group"><div class="g-group-title">' + escapeHtml(grp.name) + '</div>' + grp.items.map(function (q) {
          return '<label class="q-item"><input type="checkbox"><span class="q-text"><span class="q-q">' + escapeHtml(q.question) + '</span>' +
            (q.lookFor ? '<span class="q-look">→ ' + escapeHtml(q.lookFor) + '</span>' : '') + '</span></label>';
        }).join('') + '</div>';
      });
      html += '</section>';
      shown++;
    }

    if (tab === 'checks' && g.checks && g.checks.length) {
      html += '<section class="g-section c-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">3</span>Signs &amp; symptoms to check <span class="g-count">' + g.checks.length + '</span></h4>';
      groupBy(g.checks, 'system').forEach(function (grp) {
        html += '<div class="g-group"><div class="g-group-title">' + escapeHtml(grp.name) + '</div>' + grp.items.map(function (c) {
          var isSx = c.kind === 'symptom';
          return '<div class="c-item"><span class="kind-badge ' + (isSx ? 'symptom' : 'sign') + '">' + (isSx ? 'Symptom' : 'Sign') + '</span>' +
            '<span><b>' + escapeHtml(c.finding) + '</b>' + (c.why ? ' — <span class="c-why">' + escapeHtml(c.why) + '</span>' : '') + '</span></div>';
        }).join('') + '</div>';
      });
      html += '</section>';
      shown++;
    }

    if (tab === 'workup' && g.investigations && g.investigations.length) {
      html += '<section class="g-section i-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">4</span>Initial workup <span class="g-count">' + g.investigations.length + '</span></h4><ul class="i-list">' + g.investigations.map(function (it) {
        return '<li><b>' + escapeHtml(it.test) + '</b>' + (it.why ? ' <span>— ' + escapeHtml(it.why) + '</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
      shown++;
    }

    if (!shown && !state.guideLoading) {
      html += '<div class="empty guide-empty"><p><b>Nothing in this section yet.</b></p>' +
        '<p class="sub">Gemini didn\'t return this part — press <b>Refresh guide</b> to try again.</p></div>';
    }

    el.innerHTML = html;
  }

  async function loadGuide(fromGenerate) {
    if (state.guideLoading) return;
    var raw = scrubNotesField();
    if (!raw) { toast('Type some rough notes first'); return; }
    // The guide for a freshly generated note is always allowed; manual builds stop once the 5 free tries are used.
    if (!fromGenerate && trialUsedUp()) {
      toast('You have used all ' + FREE_LIMIT + ' free notes — this demo trial is complete.', 6000);
      return;
    }
    var engine = resolveEngine();
    if (!engine) { renderGuide(); return; }

    var seq = ++guideSeq;
    state.guideLoading = true;
    state.guideError = '';
    renderGuide();

    var meta = { age: $('patientAge').value.trim(), visitType: $('visitType').value };
    var soap = currentSections();
    try {
      var g = engine.mode === 'server'
        ? await AI.guideViaServer({ notes: raw, meta: meta, soap: soap })
        : await AI.guide({ notes: raw, meta: meta, soap: soap, apiKey: engine.key, model: engine.model });
      if (seq !== guideSeq) return;
      if (!g || g.isEmpty) throw new Error('Gemini returned no guide content. Try again.');
      g.mode = engine.mode;
      g.generatedAt = new Date().toISOString();
      state.guide = g;
      state.guideLoading = false;
      state.guideError = '';
      renderGuide();
      toast('Clinical guide ready — differentials, questions, signs & workup');
    } catch (err) {
      if (seq !== guideSeq) return;
      state.guideLoading = false;
      state.guideError = (err && err.message) || 'Gemini request failed.';
      renderGuide();
      if (isGuideTab(state.activeTab)) toast('Could not build the guide: ' + state.guideError, 6000);
    }
  }

  /* ---------- copy / print / export ---------- */

  var DOC_TITLES = { soap: 'SOAP Note', diff: 'Differentials', questions: 'Questions to Ask', checks: 'Signs & Symptoms', workup: 'Initial Workup', referral: 'Referral Letter', discharge: 'Discharge Summary' };
  var DOC_FOOT = 'Generated with ChartScribe — de-identified draft. Verify every line before use. Not a substitute for clinical judgment.';

  function activeTabTitle() { return DOC_TITLES[state.activeTab] || 'Note'; }

  function docMetaBits() {
    var meta = currentMeta();
    var parsed = { demographics: state.demographics || { age: '', sex: '' } };
    return [
      'Patient: ' + P.patientLine(meta, parsed),
      'Visit: ' + (meta.visitType || 'New visit'),
      'Date: ' + P.formatDate(meta.date || new Date())
    ];
  }

  function docMetaHtml() {
    return '<p class="doc-meta">' + docMetaBits().map(escapeHtml).join(' <span class="doc-dot">·</span> ') + '</p>';
  }

  function soapPartHtml() {
    if (!state.parsed) return '';
    var s = currentSections();
    var secs = [['Subjective', s.S], ['Objective', s.O], ['Assessment', s.A], ['Plan', s.P]];
    var body = secs.map(function (pair) {
      var list = pair[1] && pair[1].length
        ? '<ul>' + pair[1].map(function (x) { return '<li>' + escapeHtml(x) + '</li>'; }).join('') + '</ul>'
        : '<p class="doc-none">Not documented</p>';
      return '<section class="doc-sec"><h2>' + pair[0] + '</h2>' + list + '</section>';
    }).join('');
    return '<section class="doc-part"><h1>SOAP Note</h1>' + docMetaHtml() + body + '</section>';
  }

  function guidePartHtml(which) {
    var g = state.guide;
    if (!g) return '';
    var body = '';
    if (which === 'diff') {
      if (g.redFlags && g.redFlags.length) {
        body += '<h2 class="doc-red">Rule out first</h2><ul class="doc-redlist">' + g.redFlags.map(function (f) {
          return '<li><b>' + escapeHtml(f.finding) + '</b>' + (f.concern ? ' — ' + escapeHtml(f.concern) : '') + '</li>';
        }).join('') + '</ul>';
      }
      if (g.differentials && g.differentials.length) {
        body += '<h2>Differential diagnosis</h2>' + g.differentials.map(function (d, i) {
          var lk = likelihoodClass(d.likelihood);
          return '<div class="doc-diff"><div class="doc-diff-top"><b>' + (i + 1) + '. ' + escapeHtml(d.diagnosis) + '</b>' +
            '<span class="doc-lik ' + lk.cls + '">' + escapeHtml(lk.label) + '</span></div>' +
            (d.rationale ? '<p><b>Fits:</b> ' + escapeHtml(d.rationale) + '</p>' : '') +
            (d.distinguishing ? '<p><b>Distinguish:</b> ' + escapeHtml(d.distinguishing) + '</p>' : '') + '</div>';
        }).join('');
      }
    } else if (which === 'questions' && g.questions && g.questions.length) {
      groupBy(g.questions, 'category').forEach(function (grp) {
        body += '<h2>' + escapeHtml(grp.name) + '</h2><ul class="doc-check">' + grp.items.map(function (q) {
          return '<li><span class="doc-box" aria-hidden="true">☐</span><span><b>' + escapeHtml(q.question) + '</b>' +
            (q.lookFor ? '<br><span class="doc-look">→ ' + escapeHtml(q.lookFor) + '</span>' : '') + '</span></li>';
        }).join('') + '</ul>';
      });
    } else if (which === 'checks' && g.checks && g.checks.length) {
      groupBy(g.checks, 'system').forEach(function (grp) {
        body += '<h2>' + escapeHtml(grp.name) + '</h2><ul class="doc-checks">' + grp.items.map(function (c) {
          var isSx = c.kind === 'symptom';
          return '<li><span class="doc-kind ' + (isSx ? 'symptom' : 'sign') + '">' + (isSx ? 'Symptom' : 'Sign') + '</span><span><b>' + escapeHtml(c.finding) + '</b>' +
            (c.why ? ' — ' + escapeHtml(c.why) : '') + '</span></li>';
        }).join('') + '</ul>';
      });
    } else if (which === 'workup' && g.investigations && g.investigations.length) {
      body += '<h2>Suggested investigations</h2><ol>' + g.investigations.map(function (it) {
        return '<li><b>' + escapeHtml(it.test) + '</b>' + (it.why ? ' — ' + escapeHtml(it.why) : '') + '</li>';
      }).join('') + '</ol>';
    }
    if (!body) return '';
    return '<section class="doc-part"><h1>' + DOC_TITLES[which] + '</h1>' + docMetaHtml() + body + '</section>';
  }

  function letterPartHtml(which) {
    if (!state.parsed) return '';
    var raw = ($(which === 'referral' ? 'referralText' : 'dischargeText').value || '').trim();
    if (!raw) return '';
    var blocks = raw.split(/\n{2,}/);
    if (which === 'discharge' && blocks.length && /^discharge summary$/i.test(blocks[0].trim())) blocks.shift();
    var headingRe = /^[A-Z][A-Z0-9 &/()'-]{2,40}$/;
    var html = '';
    var buf = [];
    function flush() {
      if (!buf.length) return;
      html += '<p>' + buf.map(escapeHtml).join('<br>') + '</p>';
      buf = [];
    }
    blocks.forEach(function (b) {
      b.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (line) {
        if (headingRe.test(line)) { flush(); html += '<h2>' + escapeHtml(line) + '</h2>'; }
        else buf.push(line);
      });
      flush();
    });
    return '<section class="doc-part"><h1>' + DOC_TITLES[which] + '</h1>' + html + '</section>';
  }

  function partHtml(tab) {
    if (tab === 'soap') return soapPartHtml();
    if (tab === 'referral' || tab === 'discharge') return letterPartHtml(tab);
    return guidePartHtml(tab);
  }

  function buildDocBody(scope) {
    if (scope === 'all') {
      return ['soap', 'diff', 'questions', 'checks', 'workup', 'referral', 'discharge'].map(partHtml).filter(Boolean).join('');
    }
    return partHtml(state.activeTab);
  }

  function buildDocHtml(scope) {
    var body = buildDocBody(scope);
    if (!body) return '';
    return '<article class="doc">' +
      '<header class="doc-head"><div class="doc-brand"><span class="doc-mark">+</span> Chart<b>Scribe</b></div><div class="doc-tag">De-identified draft</div></header>' +
      body +
      '<footer class="doc-foot">' + escapeHtml(DOC_FOOT) + '</footer></article>';
  }

  function docPlainText() {
    return activeText();
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function openCopyModal(text) {
    $('copyFallbackText').value = text;
    $('copyModal').classList.remove('hidden');
    setTimeout(function () {
      var ta = $('copyFallbackText');
      ta.focus();
      ta.select();
    }, 60);
  }

  function closeCopyModal() { $('copyModal').classList.add('hidden'); }

  /* Copies formatted rich text (headings, lists, bold) and plain text, so it pastes cleanly into
     Word, Google Docs, email and notes apps. Falls back to plain text, then to a manual copy box. */
  function copyRichText(plain, html, label) {
    function ok() { toast('Copied ' + label + ' — paste into Word, Docs, email or any notes app'); }
    function manual() { openCopyModal(plain); }
    function legacy() { if (legacyCopy(plain)) ok(); else manual(); }
    function plainOnly() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(plain).then(ok, legacy);
      } else legacy();
    }
    if (html && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
      try {
        var item = new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' })
        });
        navigator.clipboard.write([item]).then(ok, plainOnly);
        return;
      } catch (e) { /* fall through to plain text */ }
    }
    plainOnly();
  }

  function copyActive() {
    var plain = activeText();
    if (!plain) { toast('Generate a note first'); return; }
    copyRichText(plain, buildDocBody('tab'), activeTabTitle());
  }

  function openPrintModal() {
    if (!activeText()) { toast('Generate a note first'); return; }
    renderPrintPreview();
    $('printModal').classList.remove('hidden');
  }

  function closePrintModal() { $('printModal').classList.add('hidden'); }

  function renderPrintPreview() {
    var el = $('printPreview');
    if (!el) return;
    el.innerHTML = buildDocHtml('tab') || '<p class="doc-none">Nothing to preview yet.</p>';
    el.scrollTop = 0;
  }

  function downloadPdf(scope) {
    var html = buildDocHtml(scope);
    if (!html) { toast('Nothing to download yet'); return; }
    if (!window.ChartPdf || typeof window.ChartPdf.build !== 'function') { toast('PDF download is unavailable. Use Print instead.'); return; }
    var container = document.createElement('div');
    container.innerHTML = html;
    var parts = [];
    Array.prototype.forEach.call(container.querySelectorAll('.doc-part'), function (section) {
      var heading = section.querySelector('h1');
      var blocks = [];
      function visit(node) {
        if (node.nodeType !== 1) return;
        var tag = node.tagName.toLowerCase();
        if (tag === 'h1') return;
        if (tag === 'h2') { blocks.push({ t: 'h2', text: node.textContent.trim(), color: node.classList.contains('doc-red') ? 'red' : 'teal' }); return; }
        if (tag === 'p') { var p = node.textContent.trim(); if (p) blocks.push({ t: 'p', runs: [{ text: p }] }); return; }
        if (tag === 'ul' || tag === 'ol') {
          var items = Array.prototype.map.call(node.querySelectorAll(':scope > li'), function (li) { return [{ text: li.textContent.trim() }]; }).filter(function (runs) { return runs[0].text; });
          if (items.length) blocks.push({ t: tag, items: items });
          return;
        }
        if (node.classList && node.classList.contains('doc-diff-top')) { blocks.push({ t: 'p', runs: [{ text: node.textContent.trim(), bold: true }] }); return; }
        Array.prototype.forEach.call(node.children, visit);
      }
      Array.prototype.forEach.call(section.children, visit);
      parts.push({ title: heading ? heading.textContent.trim() : 'ChartScribe', meta: parts.length ? [] : docMetaBits(), blocks: blocks });
    });
    if (!parts.length) { toast('Nothing to download yet'); return; }
    var bytes = window.ChartPdf.build({ parts: parts, footer: DOC_FOOT, title: 'ChartScribe — ' + (scope === 'tab' ? activeTabTitle() : 'Full Chart') });
    var blob = new Blob([bytes], { type: 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'chartscribe-note-' + new Date().toISOString().split('T')[0] + '.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast('PDF downloaded');
  }

  function printPreview(scope) {
    var el = $('printPreview');
    if (!el) return;
    el.innerHTML = buildDocHtml(scope) || '<p class="doc-none">Nothing to preview yet.</p>';
    el.scrollTop = 0;
    window.print();
  }

  function copyPrintScope(scope) {
    var html = buildDocHtml(scope);
    if (!html) { toast('Nothing to copy yet'); return; }
    var plain = activeText();
    copyRichText(plain, buildDocBody(scope), scope === 'tab' ? activeTabTitle() : 'Full Chart');
  }

  /* ---------- history ---------- */

  function getHistory() { return load(KEYS.history, []); }

  function updateHistoryCount() {
    $('historyCount').textContent = String(getHistory().length);
  }

  function formatWhen(iso) {
    var d = new Date(iso);
    try {
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' +
        d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return d.toString(); }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function renderHistory() {
    var list = $('historyList');
    var history = getHistory();
    if (!history.length) {
      list.innerHTML = '<div class="history-empty">No saved notes yet.<br>Generate a note and press <b>Save to history</b>.</div>';
      return;
    }
    list.innerHTML = history.map(function (rec) {
      var a = (rec.sections && rec.sections.A) || [];
      var s = (rec.sections && rec.sections.S) || [];
      var headline = String(a[0] || s[0] || 'Saved note').replace(/^•\s*/, '');
      if (headline.length > 64) headline = headline.slice(0, 61) + '…';
      var title = escapeHtml(scrubText(headline).text);
      var preview = String(a[0] || s[0] || 'No content');
      var info = (rec.visitType || 'Visit') + (rec.age ? ' · ' + rec.age + ' y' : '') + ' · ' + formatWhen(rec.savedAt);
      return (
        '<article class="history-item">' +
          '<h3>' + title + '</h3>' +
          '<div class="history-meta">' + escapeHtml(info) + '</div>' +
          '<p class="history-preview">' + escapeHtml(scrubText(preview).text) + '</p>' +
          '<div class="history-actions">' +
            '<button class="btn ghost" type="button" data-action="open" data-id="' + escapeHtml(rec.id) + '">Open</button>' +
            '<button class="btn ghost danger" type="button" data-action="delete" data-id="' + escapeHtml(rec.id) + '">Delete</button>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function openDrawer() {
    renderHistory();
    $('drawerBackdrop').classList.remove('hidden');
    $('historyDrawer').classList.remove('hidden');
  }
  function closeDrawer() {
    $('drawerBackdrop').classList.add('hidden');
    $('historyDrawer').classList.add('hidden');
  }

  function openHistoryItem(id) {
    var rec = getHistory().filter(function (x) { return x.id === id; })[0];
    if (!rec) return;
    $('patientAge').value = rec.age || '';
    $('visitType').value = rec.visitType || 'New visit';
    var cleanNotes = scrubText(rec.notes || '');
    $('notesInput').value = cleanNotes.text;
    grow($('notesInput'));
    showPrivacyNote(cleanNotes.count);
    var cleanSections = {};
    ['S', 'O', 'A', 'P'].forEach(function (k) {
      var arr = rec.sections && Array.isArray(rec.sections[k]) ? rec.sections[k] : [];
      cleanSections[k] = arr.map(function (x) { return scrubText(x).text; });
    });
    state.parsed = { sections: sectionsWithBulletsFrom(cleanSections) };
    state.demographics = rec.demographics || { age: rec.age || '', sex: '' };
    state.date = new Date(rec.savedAt);
    state.currentId = rec.id;
    state.engine = rec.engine || null;
    guideSeq++;
    state.guide = rec.guide || null;
    state.guideLoading = false;
    state.guideError = '';
    state.activeTab = 'soap';
    closeDrawer();
    renderOutput();
    toast('Note loaded from history');
  }

  function sectionsWithBulletsFrom(s) {
    s = s || {};
    return { S: withBullets(s.S), O: withBullets(s.O), A: withBullets(s.A), P: withBullets(s.P) };
  }

  function deleteHistoryItem(id) {
    var history = getHistory().filter(function (x) { return x.id !== id; });
    save(KEYS.history, history);
    if (state.currentId === id) state.currentId = null;
    updateHistoryCount();
    renderHistory();
    toast('Note deleted');
  }

  function saveToHistory() {
    if (!state.parsed) return;
    scrubNotesField();
    var rawSections = currentSections();
    var sections = { S: [], O: [], A: [], P: [] };
    ['S', 'O', 'A', 'P'].forEach(function (k) {
      sections[k] = rawSections[k].map(function (x) { return scrubText(x).text; });
    });
    var hasContent = sections.S.length || sections.O.length || sections.A.length || sections.P.length;
    if (!hasContent) { toast('Nothing to save yet'); return; }

    var history = getHistory();
    var rec = {
      id: state.currentId || newId(),
      savedAt: new Date().toISOString(),
      age: $('patientAge').value.trim(),
      visitType: $('visitType').value,
      notes: scrubText($('notesInput').value).text,
      demographics: state.demographics,
      engine: state.engine || null,
      guide: state.guide || null,
      sections: sections
    };
    var idx = -1;
    for (var i = 0; i < history.length; i++) if (history[i].id === rec.id) { idx = i; break; }
    if (idx >= 0) history[idx] = rec; else history.unshift(rec);
    save(KEYS.history, history);
    state.currentId = rec.id;
    updateHistoryCount();
    renderHistory();
    toast(idx >= 0 ? 'Note updated in history' : 'Saved to history');
  }

  /* ---------- examples ---------- */

  function loadExample(key) {
    var ex = P.EXAMPLES[key];
    if (!ex) return;
    $('patientAge').value = ex.age;
    $('visitType').value = ex.visitType;
    $('notesInput').value = ex.notes;
    grow($('notesInput'));
    clearAttachments(true);
    showPrivacyNote(0);
    toast('Example loaded — press Generate notes');
  }

  /* Older saved notes may contain a name field or identifiers. Remove them on load. */
  function migrateHistoryPrivacy() {
    var history = getHistory();
    var changed = false;
    var out = history.map(function (rec) {
      if (!rec || typeof rec !== 'object') return rec;
      var copy = Object.assign({}, rec);
      var recChanged = false;
      if ('name' in copy) { delete copy.name; recChanged = true; }
      if (typeof copy.notes === 'string') {
        var n = scrubText(copy.notes);
        if (n.count) { copy.notes = n.text; recChanged = true; }
      }
      if (copy.sections && typeof copy.sections === 'object') {
        var secs = {};
        var secChanged = false;
        ['S', 'O', 'A', 'P'].forEach(function (k) {
          var arr = Array.isArray(copy.sections[k]) ? copy.sections[k] : [];
          secs[k] = arr.map(function (x) {
            var r = scrubText(x);
            if (r.count) secChanged = true;
            return r.text;
          });
        });
        if (secChanged) { copy.sections = secs; recChanged = true; }
      }
      if (recChanged) { changed = true; return copy; }
      return rec;
    });
    if (changed) save(KEYS.history, out);
  }

  /* ---------- event wiring ---------- */

  function init() {
    $('generateBtn').addEventListener('click', generate);
    $('notesInput').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); generate(); }
    });
    $('notesInput').addEventListener('input', function () { grow(this); });

    ['soapS', 'soapO', 'soapA', 'soapP'].forEach(function (id) {
      $(id).addEventListener('input', function () { grow(this); });
    });
    ['referralText', 'dischargeText'].forEach(function (id) {
      $(id).addEventListener('input', function () { grow(this); });
    });

    // Patient header changes should refresh the generated letters.
    ['patientAge', 'visitType'].forEach(function (id) {
      $(id).addEventListener('input', function () { if (state.parsed) updateLetters(); });
      $(id).addEventListener('change', function () { if (state.parsed) updateLetters(); });
    });

    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-tab');
        if (isGuideTab(tab)) { updateLetters(); switchTab(tab); return; }
        if (!state.parsed) return;
        updateLetters();
        switchTab(tab);
      });
    });

    $('guidePane').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-guide-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-guide-action');
      if (action === 'generate') loadGuide();
      else if (action === 'connect-ai') openAiModal();
    });

    document.querySelectorAll('.chip').forEach(function (btn) {
      btn.addEventListener('click', function () { loadExample(btn.getAttribute('data-example')); });
    });

    $('copyBtn').addEventListener('click', copyActive);
    $('pdfBtn').addEventListener('click', function () { downloadPdf('tab'); });
    $('printBtn').addEventListener('click', openPrintModal);
    $('closePrintBtn').addEventListener('click', closePrintModal);
    $('printModal').addEventListener('click', function (e) { if (e.target === this) closePrintModal(); });
    $('doCopyBtn').addEventListener('click', function () {
      var plain = docPlainText();
      if (!plain.trim()) { toast('Nothing to copy yet'); return; }
      copyRichText(plain, buildDocBody('tab'), activeTabTitle());
    });
    $('closeCopyBtn').addEventListener('click', closeCopyModal);
    $('copyFallbackCloseBtn').addEventListener('click', closeCopyModal);
    $('copyModal').addEventListener('click', function (e) { if (e.target === this) closeCopyModal(); });
    $('copySelectBtn').addEventListener('click', function () {
      var ta = $('copyFallbackText');
      ta.focus();
      ta.select();
      toast('Selected — press Ctrl+C (or ⌘C) to copy');
    });
    $('saveBtn').addEventListener('click', saveToHistory);

    // Print/Export modal buttons
    $('doPdfBtn').addEventListener('click', function () {
      var scope = $('scopeTabBtn').classList.contains('active') ? 'tab' : 'all';
      downloadPdf(scope);
      closePrintModal();
    });

    $('doPrintBtn').addEventListener('click', function () {
      var scope = $('scopeTabBtn').classList.contains('active') ? 'tab' : 'all';
      printPreview(scope);
      closePrintModal();
    });

    $('doCopyBtn').addEventListener('click', function () {
      var scope = $('scopeTabBtn').classList.contains('active') ? 'tab' : 'all';
      copyPrintScope(scope);
      closePrintModal();
    });

    $('historyBtn').addEventListener('click', openDrawer);
    $('closeDrawerBtn').addEventListener('click', closeDrawer);
    $('drawerBackdrop').addEventListener('click', closeDrawer);
    $('historyList').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('button[data-action]') : null;
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      if (btn.getAttribute('data-action') === 'open') openHistoryItem(id);
      else if (btn.getAttribute('data-action') === 'delete') deleteHistoryItem(id);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closePrintModal(); closeCopyModal(); closeDrawer(); closeAiModal(); }
    });

    // Attachments: picker, drag & drop, clipboard paste, remove
    $('attachBtn').addEventListener('click', function () { $('attachInput').click(); });
    $('attachInput').addEventListener('change', function () { var files = this.files; addFiles(files); this.value = ''; });
    $('attachList').addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-remove-att]') : null;
      if (btn) removeAttachment(btn.getAttribute('data-remove-att'));
    });
    var card = $('inputCard');
    var dragDepth = 0;
    function hasFiles(e) {
      var types = e.dataTransfer && e.dataTransfer.types;
      return !!types && Array.prototype.indexOf.call(types, 'Files') !== -1;
    }
    card.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth++; $('dropOverlay').classList.remove('hidden');
    });
    card.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    });
    card.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) $('dropOverlay').classList.add('hidden');
    });
    card.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); dragDepth = 0; $('dropOverlay').classList.add('hidden');
      addFiles(e.dataTransfer.files);
    });
    card.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      var files = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
          var f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
    // Dropping a file outside the card should not make the browser navigate away.
    window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', function (e) { if (hasFiles(e)) e.preventDefault(); });

    // Gemini / AI settings
    fillModelOptions();
    $('aiBtn').addEventListener('click', openAiModal);
    $('closeAiBtn').addEventListener('click', closeAiModal);
    $('aiSaveBtn').addEventListener('click', saveAiModal);
    $('aiClearBtn').addEventListener('click', clearAiKey);
    $('aiTestBtn').addEventListener('click', testAiConnection);
    $('aiModal').addEventListener('click', function (e) { if (e.target === this) closeAiModal(); });
    $('geminiKey').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); testAiConnection(); } });
    $('engineLine').addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-open-ai') !== null) openAiModal();
    });

    var overHttp = location.protocol === 'http:' || location.protocol === 'https:';
    if (!overHttp) serverProbeDone = true;
    updateAiUi();
    if (overHttp && AI) {
      AI.checkServer('').then(function (info) {
        if (info) serverInfo = info;
        serverProbeDone = true;
        updateAiUi();
      }).catch(function () { serverProbeDone = true; updateAiUi(); });
    }

    migrateHistoryPrivacy();
    // Drop the old demo "Pro plan" flag so every visitor gets exactly the 5-note demo trial.
    try { localStorage.removeItem('chartscribe.plan.v1'); } catch (e) {}
    updateTrialUi();
    updateHistoryCount();
    renderHistory();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
