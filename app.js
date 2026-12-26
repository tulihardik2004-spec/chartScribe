/* ChartCadet UI logic — plain JS, no dependencies, runs from file:// */
(function () {
  'use strict';

  var P = window.ChartParser;
  var AI = window.ChartGemini || null;
  var PRIV = window.ChartPrivacy || null;
  var I18N = window.ChartI18n || null;
  var FREE_LIMIT = 15;
  var KEYS = {
    history: 'chartcadet.history.v1', uses: 'chartcadet.uses.v1', ai: 'chartcadet.ai.v1',
    code: 'chartcadet.code.v1', device: 'chartcadet.device.v1'
  };

  // Interface string lookup (English source → current UI language, with {placeholder} interpolation).
  function t(text, vars) {
    if (I18N) return I18N.t(text, vars);
    var out = String(text == null ? '' : text);
    if (vars) out = out.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m; });
    return out;
  }

  var state = {
    parsed: null, demographics: { age: '', sex: '' }, date: new Date(), currentId: null, activeTab: 'soap', engine: null,
    guide: null, guideLoading: false, guideError: '', attachments: [], caseAttachments: [], visitVaultLoaded: false, usage: null
  };
  var toastTimer = null;
  var busy = false;
  var serverInfo = null;
  var serverTrial = null;
  var serverPlan = null;
  var guideSeq = 0;
  var activeCaseId = null;
  var printSeq = 0;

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

  /* Longitudinal case code: random, meaningless on its own — never a name or MRN.
     Doctors recognise their patient by age/sex/conditions + this code in History. */
  function newCaseCode() {
    var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var code = '';
    for (var i = 0; i < 4; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
    return 'CASE-' + code;
  }

  function normalizeCaseCode(raw) {
    var code = String(raw || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
    return code || '';
  }

  function caseCodeFromField() {
    var el = $('caseCode');
    return el ? normalizeCaseCode(el.value) : '';
  }

  function setCaseCode(code) {
    var el = $('caseCode');
    if (el) el.value = code || '';
  }

  /* ---------- state read/write ---------- */

  function currentSections() {
    return { S: linesFrom($('soapS')), O: linesFrom($('soapO')), A: linesFrom($('soapA')), P: linesFrom($('soapP')) };
  }

  function sectionsWithBullets() {
    var s = currentSections();
    return { S: withBullets(s.S), O: withBullets(s.O), A: withBullets(s.A), P: withBullets(s.P) };
  }

  function locationValue() {
    return scrubText($('patientLocation').value.trim()).text.trim();
  }

  function languageValue() {
    var sel = $('noteLanguage');
    return sel ? sel.value : 'English';
  }

  function currentMeta() {
    return {
      age: $('patientAge').value.trim(),
      visitType: $('visitType').value,
      location: locationValue(),
      language: languageValue(),
      date: state.date
    };
  }

  /* ---------- privacy (de-identification) ---------- */

  function scrubText(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (!PRIV) return { text: s, count: 0 };
    return PRIV.scrub(s);
  }

  var lastPrivacyCount = null;

  function showPrivacyNote(count) {
    var el = $('privacyNote');
    if (!el) return;
    lastPrivacyCount = count;
    if (count > 0) {
      el.textContent = count === 1
        ? t('Privacy filter removed {n} possible identifier before sending or saving. Please check the notes for anything it may have missed.', { n: count })
        : t('Privacy filter removed {n} possible identifiers before sending or saving. Please check the notes for anything it may have missed.', { n: count });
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
    renderOutputAttachments();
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
    if ($('outputAttachments')) $('outputAttachments').classList.toggle('hidden', !state.parsed || !(state.caseAttachments && state.caseAttachments.length));
    if (tab === 'referral') grow($('referralText'));
    if (tab === 'discharge') grow($('dischargeText'));
    if (guideTab) renderGuide();
  }

  /* ---------- access codes: unlimited notes + account-saved notes for people given a code ---------- */

  // Both are raw strings (not JSON) because gemini.js reads them directly when calling the server.
  function getCode() {
    try { return (localStorage.getItem(KEYS.code) || '').trim().toUpperCase(); } catch (e) { return ''; }
  }
  function setCode(code) {
    try {
      if (code) localStorage.setItem(KEYS.code, code);
      else localStorage.removeItem(KEYS.code);
    } catch (e) { /* storage may be unavailable */ }
  }
  function deviceId() {
    var id = '';
    try { id = localStorage.getItem(KEYS.device) || ''; } catch (e) {}
    if (!id) {
      id = (window.crypto && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : newId() + '-' + newId();
      try { localStorage.setItem(KEYS.device, id); } catch (e) {}
    }
    return id;
  }
  function planActive() { return !!(serverPlan && serverPlan.plan === 'code' && !serverPlan.blocked); }
  function planBlocked() { return !!(serverPlan && serverPlan.plan === 'code' && serverPlan.blocked); }
  function planMessage() { return t((serverPlan && serverPlan.message) || 'Access codes are not available right now — try again in a minute.'); }
  /* The personal label set on the code (e.g. "Andrei") is printed on PDFs and print previews. */
  function planForName() {
    if (!planActive()) return '';
    return String(serverPlan.label || '').trim().slice(0, 32);
  }

  var PLAN_ERRORS = ['code-invalid', 'code-expired', 'code-limit', 'code-hourly', 'device-limit', 'daily-cap', 'code-store'];
  function isPlanError(err) { return !!(err && PLAN_ERRORS.indexOf(err.code) >= 0); }

  /* ---------- demo trial: 5 free notes, no paid plan ---------- */

  // When served by server.js the count comes from the server (per visitor IP), so incognito
  // windows and cleared browser storage don't reset it. file:// keeps using localStorage.
  function trialUsed() {
    if (planActive()) return 0;
    if (serverTrial) return serverTrial.used || 0;
    return load(KEYS.uses, 0);
  }

  function refreshTrial() {
    if (!/^https?:$/.test(location.protocol) || typeof fetch !== 'function') return Promise.resolve();
    var code = getCode();
    var url = code
      ? '/api/trial?code=' + encodeURIComponent(code) + '&device=' + encodeURIComponent(deviceId())
      : '/api/trial';
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (x) {
      var d = x && x.d;
      if (x.ok && d && d.plan === 'code') {
        serverPlan = d;
        serverTrial = null;
        updateTrialUi();
        return;
      }
      if (code && d && (d.code === 'code-expired' || d.code === 'device-limit')) {
        serverPlan = { plan: 'code', blocked: true, code: d.code, message: d.error || '' };
        serverTrial = null;
        updateTrialUi();
        return;
      }
      if (code && d && d.code === 'code-invalid') setCode('');
      serverPlan = null;
      if (d && typeof d.used === 'number' && d.limit) {
        FREE_LIMIT = d.limit;
        serverTrial = { limit: d.limit, used: d.used, remaining: d.remaining };
      }
      updateTrialUi();
    }).catch(function () {});
  }

  function trialUsedUp() {
    if (planActive()) return false;
    if (planBlocked()) return true;
    return trialUsed() >= FREE_LIMIT;
  }

  function idleGenerateLabel() {
    if (planBlocked()) return serverPlan.code === 'code-expired' ? t('Code expired') : t('Code not active');
    return trialUsedUp()
      ? t('Demo trial complete')
      : t('Generate notes <span class="kbd">Ctrl + Enter</span>');
  }

  function updateTrialUi() {
    var badge = $('trialBadge');
    var note = $('trialNote');
    var btn = $('generateBtn');
    if (planBlocked()) {
      badge.textContent = serverPlan.code === 'code-expired' ? t('Code expired') : t('Code not active');
      badge.classList.remove('unlimited');
      badge.classList.add('used-up');
      badge.title = '';
      if (note) { note.classList.remove('hidden'); note.textContent = planMessage(); }
      if (btn && !busy) { btn.disabled = true; btn.innerHTML = idleGenerateLabel(); }
      return;
    }
    if (planActive()) {
      badge.textContent = t('Unlimited notes');
      badge.classList.remove('used-up');
      badge.classList.add('unlimited');
      badge.title = (serverPlan.label ? serverPlan.label + ' · ' : '') +
        t('{used} of {limit} notes used this month', { used: serverPlan.used || 0, limit: serverPlan.limit || 0 }) +
        (serverPlan.expires_on ? ' · ' + t('Code valid until {date}', { date: serverPlan.expires_on }) : '');
      if (note) { note.classList.add('hidden'); note.textContent = ''; }
      if (btn && !busy) { btn.disabled = false; btn.innerHTML = idleGenerateLabel(); }
      return;
    }
    var uses = trialUsed();
    var left = Math.max(0, FREE_LIMIT - uses);
    badge.textContent = left === 0
      ? t('Free trial used up')
      : (left === 1 ? t('{n} free note left', { n: left }) : t('{n} free notes left', { n: left }));
    badge.classList.toggle('used-up', left === 0);
    badge.classList.remove('unlimited');
    badge.title = '';
    if (note) {
      note.classList.toggle('hidden', left > 0);
      note.textContent = left === 0
        ? t('You have used all {n} free notes in this demo trial. New notes are turned off, but your saved notes stay in History.', { n: FREE_LIMIT })
        : '';
    }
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
      el.textContent = t('Structured with Gemini · {model}', { model: e.model });
    } else if (e.fellBack) {
      el.className = 'engine-chip warn';
      el.textContent = t('Gemini unavailable — structured with built-in rules');
    } else {
      el.className = 'engine-chip rules';
      el.textContent = t('Structured with built-in rules');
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
    if (locked) { btn.setAttribute('aria-disabled', 'true'); btn.title = t('AI is provided by this site and cannot be changed'); }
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
      btn.innerHTML = '<span class="dot"></span> ' + t('AI: Gemini');
      line.classList.add('on');
      line.innerHTML = t('⚡ <b>Gemini</b> ({model}) will structure your notes — text is sent to Google.', { model: escapeHtml(engine.model) }) +
        (locked ? t(' AI is provided by this site.') : t(' <button type="button" class="link-btn" data-open-ai>Settings</button>'));
    } else {
      btn.classList.remove('on');
      btn.innerHTML = '<span class="dot"></span> ' + (locked ? t('AI: Unavailable') : t('AI: Built-in'));
      line.classList.remove('on');
      line.innerHTML = locked
        ? t("AI isn't available on this site right now — the built-in rule engine will structure your typed notes.")
        : t('Built-in rule engine is active — <button type="button" class="link-btn" data-open-ai>connect Gemini</button> for smarter structuring.');
    }
    updateOutputEngine();
    if ($('guideBody')) renderGuide();
  }

  function openAiModal() {
    if (serverLocked()) return; // site-managed AI: settings are not available to visitors
    if (!AI) { toast(t('The Gemini module did not load')); return; }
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
      callout.innerHTML = t('✓ Connected through the local server — your key stays on the server (model: <b>{model}</b>). The fields below are optional.', { model: escapeHtml(serverInfo.model) });
      callout.classList.remove('hidden');
    } else if (serverInfo) {
      callout.innerHTML = t('Local server detected, but no <code>GEMINI_API_KEY</code> is set on it. Add one to <code>.env</code> and restart, or use the key field below.');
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
    if (!engine) toast(t('Saved — no key entered, using built-in rules'));
    else if (engine.mode === 'server') toast(t('Saved — using Gemini via the local server'));
    else toast(t('Saved — Gemini will structure your notes'));
  }

  function clearAiKey() {
    if (!AI) return;
    save(KEYS.ai, { key: '', model: AI.DEFAULT_MODEL, enabled: true });
    updateAiUi();
    openAiModal();
    toast(serverInfo && serverInfo.aiConfigured ? t('Browser key removed — the local server key is still active') : t('Gemini key removed from this browser'));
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
      status.textContent = t('Enter a Gemini API key first (or set GEMINI_API_KEY on the local server).');
      return;
    }
    btn.disabled = true;
    var label = btn.textContent;
    btn.textContent = t('Testing…');
    status.className = 'ai-status';
    status.textContent = t('Contacting Gemini…');
    var t0 = Date.now();
    try {
      var res = engine.mode === 'server'
        ? await AI.testConnection({ mode: 'server' })
        : await AI.testConnection({ mode: 'browser', apiKey: engine.key, model: engine.model });
      var secs = ((Date.now() - t0) / 1000).toFixed(1);
      status.className = 'ai-status ok';
      status.textContent = t('✓ Connected — {model} responded in {secs}s. Press Save settings to keep this.', { model: res.model || engine.model, secs: secs });
    } catch (err) {
      status.className = 'ai-status err';
      status.textContent = '✕ ' + ((err && err.message) || t('Connection failed.'));
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  function setBusy(on, label) {
    busy = on;
    var btn = $('generateBtn');
    btn.disabled = on || trialUsedUp();
    if (on) btn.innerHTML = '<span class="spinner"></span> ' + escapeHtml(label || t('Working…'));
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
      r.onerror = function () { reject(new Error(t('Could not read the file.'))); };
      r.readAsDataURL(file);
    });
  }

  function readFileAsText(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error(t('Could not read the file.'))); };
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
    var items = state.caseAttachments.map(function (a) { return { att: a, kept: true }; })
      .concat(state.attachments.map(function (a) { return { att: a, kept: false }; }));
    list.classList.toggle('hidden', !items.length);
    list.innerHTML = items.map(function (it) {
      var a = it.att;
      var thumb = a.kind === 'image' && a.previewUrl
        ? '<img class="att-thumb" src="' + a.previewUrl + '" alt="">'
        : '<span class="att-icon ' + (a.kind === 'document' ? 'pdf' : 'img') + '">' + (a.kind === 'document' ? 'PDF' : 'IMG') + '</span>';
      return '<div class="att-chip">' + thumb +
        '<span class="att-meta"><span class="att-name">' + escapeHtml(a.name) + '</span>' +
        '<span class="att-size">' + escapeHtml(formatBytes(a.size)) + escapeHtml(it.kept ? t(' · kept with this visit') : t(' · read by Gemini')) + '</span></span>' +
        '<button type="button" class="att-remove" data-remove-att="' + escapeHtml(a.id) + '" aria-label="' + t('Remove {name}', { name: escapeHtml(a.name) }) + '">×</button></div>';
    }).join('');
    renderOutputAttachments();
  }

  function renderOutputAttachments() {
    var box = $('outputAttachments');
    if (!box) return;
    var atts = (state.caseAttachments || []).filter(function (a) { return a && a.id; });
    var show = !!state.parsed && atts.length > 0;
    box.classList.toggle('hidden', !show);
    if (!show) { box.innerHTML = ''; return; }
    atts.forEach(function (a) { if (!vaultRuntime[a.id]) vaultRuntime[a.id] = a; });
    var label = state.currentId ? t('Kept with this visit') : t('Read by Gemini — kept when you save');
    box.innerHTML = '<span class="output-atts-label">' + escapeHtml(label) + '</span>' +
      '<div class="case-att-row">' + atts.map(function (a) { return attChipHtml(a); }).join('') + '</div>';
  }

  function removeAttachment(id) {
    var wasKept = state.caseAttachments.some(function (a) { return a.id === id; });
    state.attachments = state.attachments.filter(function (a) { return a.id !== id; });
    state.caseAttachments = state.caseAttachments.filter(function (a) { return a.id !== id; });
    if (wasKept && state.currentId) {
      vaultDeleteRecord(id).catch(function () {});
      delete vaultRuntime[id];
      if ($('historyDrawer') && !$('historyDrawer').classList.contains('hidden')) renderHistory();
    }
    renderAttachments();
  }

  function clearAttachments(silent) {
    state.attachments = [];
    state.caseAttachments = [];
    state.visitVaultLoaded = false;
    renderAttachments();
    if ($('attachInput')) $('attachInput').value = '';
    if (!silent) toast(t('Attachments removed'));
  }

  /* ---------- per-visit attachment vault (IndexedDB, this browser only) ---------- */

  var VAULT_DB = 'chartcadet-vault.v1';
  var vaultDbPromise = null;
  var vaultRuntime = {}; // att.id -> stored record, used by the case timeline viewer

  function vaultDb() {
    if (vaultDbPromise) return vaultDbPromise;
    vaultDbPromise = new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') { reject(new Error('no-indexeddb')); return; }
      var req = indexedDB.open(VAULT_DB, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('attachments')) {
          var store = db.createObjectStore('attachments', { keyPath: 'id' });
          store.createIndex('visitId', 'visitId', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('vault-open-failed')); };
    }).catch(function (e) { vaultDbPromise = null; throw e; });
    return vaultDbPromise;
  }

  function vaultReplaceVisit(visitId, caseId, atts) {
    return vaultDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('attachments', 'readwrite');
        var store = tx.objectStore('attachments');
        var keysReq = store.index('visitId').getAllKeys(visitId);
        keysReq.onsuccess = function () {
          keysReq.result.forEach(function (k) { store.delete(k); });
          atts.forEach(function (a) {
            store.put({
              id: a.id, visitId: visitId, caseId: caseId || '', name: a.name || 'attachment',
              kind: a.kind, mimeType: a.mimeType, size: a.size || 0, data: a.data,
              previewUrl: a.previewUrl || '', addedAt: new Date().toISOString()
            });
          });
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error || new Error('vault-write-failed')); };
        tx.onabort = function () { reject(tx.error || new Error('vault-write-aborted')); };
      });
    });
  }

  function vaultGetByVisit(visitId) {
    return vaultDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('attachments', 'readonly').objectStore('attachments').index('visitId').getAll(visitId);
        req.onsuccess = function () {
          var list = (req.result || []).sort(function (a, b) { return String(a.addedAt).localeCompare(String(b.addedAt)); });
          list.forEach(function (r) { vaultRuntime[r.id] = r; });
          resolve(list);
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function vaultGetByVisits(visitIds) {
    return vaultDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('attachments', 'readonly').objectStore('attachments').getAll();
        req.onsuccess = function () {
          var want = {};
          (visitIds || []).forEach(function (id) { want[id] = true; });
          var map = {};
          (req.result || []).forEach(function (r) {
            if (!want[r.visitId]) return;
            vaultRuntime[r.id] = r;
            (map[r.visitId] = map[r.visitId] || []).push(r);
          });
          Object.keys(map).forEach(function (k) {
            map[k].sort(function (a, b) { return String(a.addedAt).localeCompare(String(b.addedAt)); });
          });
          resolve(map);
        };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function vaultDeleteByVisit(visitId) {
    return vaultDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('attachments', 'readwrite');
        var store = tx.objectStore('attachments');
        var keysReq = store.index('visitId').getAllKeys(visitId);
        keysReq.onsuccess = function () {
          keysReq.result.forEach(function (k) { delete vaultRuntime[k]; store.delete(k); });
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function vaultDeleteRecord(attId) {
    return vaultDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('attachments', 'readwrite');
        tx.objectStore('attachments').delete(attId);
        tx.oncomplete = function () { delete vaultRuntime[attId]; resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  /* Stores the draft's attachments with its visit record on every save; silently skipped
     when IndexedDB is unavailable so notes still save exactly as before. */
  function syncVaultForRecord(rec) {
    if (!rec) return;
    var seen = {};
    var atts = [];
    state.caseAttachments.concat(state.attachments).forEach(function (a) {
      if (!a || !a.id || seen[a.id]) return;
      seen[a.id] = true;
      atts.push(a);
    });
    if (atts.length) vaultReplaceVisit(rec.id, rec.caseId, atts).catch(function () {});
    else if (state.visitVaultLoaded) vaultDeleteByVisit(rec.id).catch(function () {});
    renderOutputAttachments();
  }

  function appendTextToNotes(text) {
    var box = $('notesInput');
    var clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!clean) { toast(t('That text file is empty')); return; }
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
      if (!info) { problems.push((file.name || 'file') + ': ' + t('unsupported type')); continue; }
      try {
        if (info.kind === 'text') {
          if (file.size > MAX_TEXT_BYTES) { problems.push((file.name || 'file') + ': ' + t('text file is too large')); continue; }
          appendTextToNotes(await readFileAsText(file));
          addedText++;
        } else {
          if (state.attachments.length >= MAX_ATTACHMENTS) { problems.push(t('maximum {n} image/PDF attachments at once', { n: MAX_ATTACHMENTS })); break; }
          if (file.size > MAX_ATTACH_BYTES) { problems.push((file.name || 'file') + ': ' + t('larger than 12 MB')); continue; }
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
        problems.push((file.name || 'file') + ': ' + ((err && err.message) || t('could not read file')));
      }
    }
    renderAttachments();
    var addedAny = addedImages + addedText;
    if (!problems.length) {
      if (addedImages) toast(t('Attachment added — press Generate notes and Gemini will read it'), 3200);
      else if (addedText) toast(t('Text file added to your notes'));
    } else if (addedAny) {
      toast(t('Added, but some files were skipped: {list}', { list: problems.join('; ') }), 6500);
    } else {
      toast(problems.join('; '), 6500);
    }
  }

  /* ---------- generate ---------- */

  async function generate() {
    if (busy) return;
    var raw = scrubNotesField({ clearNote: true });
    var pending = state.attachments.length;
    var queuedAtts = state.attachments.slice();
    if (!raw && !pending) { toast(t('Type some rough notes first, or attach an image or file')); $('notesInput').focus(); return; }

    // Demo trial: stop accepting notes after the 5 free tries (no paid plan).
    if (trialUsedUp()) {
      if (planBlocked()) toast(planMessage(), 7000);
      else toast(t('You have used all {n} free notes — this demo trial is complete.', { n: FREE_LIMIT }), 6000);
      return;
    }
    var uses = trialUsed();

    var engine = resolveEngine();
    if (pending && !engine) {
      toast(serverLocked()
        ? t("Reading images or PDFs needs Gemini, which isn't available on this site right now — type the notes instead.")
        : t('Connect Gemini to read image or PDF attachments — or type the notes yourself.'), 6000);
      return;
    }

    var meta = { age: $('patientAge').value.trim(), visitType: $('visitType').value, location: locationValue(), language: languageValue(), previousContext: priorCaseContext() };
    var parsed = null;
    var aiError = '';
    var fellBack = false;
    var usedAttachment = false;

    if (engine) {
      var attachFailed = false;
      if (pending) {
        setBusy(true, t(pending > 1 ? 'Reading attachments…' : 'Reading attachment…'));
        try {
          var attPayload = state.attachments.map(function (a) {
            return { kind: a.kind === 'document' ? 'document' : 'image', mimeType: a.mimeType, data: a.data, name: a.name };
          });
          var ex = engine.mode === 'server'
            ? await AI.extractViaServer({ attachments: attPayload, hint: raw })
            : await AI.extract({ attachments: attPayload, hint: raw, apiKey: engine.key, model: engine.model });
          var extracted = ((ex && ex.text) || '').trim();
          if (!extracted) throw new Error(t('Gemini could not read any clinical text from the attachment.'));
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
          if (err && err.code === 'trial-exhausted') {
            refreshTrial();
            toast(t('You have used all {n} free notes — this demo trial is complete.', { n: FREE_LIMIT }), 6000);
            return;
          }
          if (isPlanError(err)) {
            refreshTrial();
            toast(t(err.message || 'Access codes are not available right now — try again in a minute.'), 7000);
            return;
          }
          attachFailed = true;
          aiError = (err && err.message) || t('Could not read the attachment.');
          if (!raw) {
            toast(t('Could not read the attachment: {err}', { err: aiError }), 7000);
            return;
          }
          fellBack = true;
        }
      }

      if (!attachFailed) {
        setBusy(true, t('Structuring with Gemini…'));
        try {
          parsed = engine.mode === 'server'
            ? await AI.structureViaServer({ notes: raw, meta: meta })
            : await AI.structure({ notes: raw, meta: meta, apiKey: engine.key, model: engine.model });
          if (!parsed || parsed.isEmpty) {
            parsed = null;
            toast(t('Gemini found no clinical content in those notes'), 5000);
            return;
          }
        } catch (err) {
          if (err && err.code === 'trial-exhausted') {
            refreshTrial();
            toast(t('You have used all {n} free notes — this demo trial is complete.', { n: FREE_LIMIT }), 6000);
            return;
          }
          if (isPlanError(err)) {
            refreshTrial();
            toast(t(err.message || 'Access codes are not available right now — try again in a minute.'), 7000);
            return;
          }
          aiError = (err && err.message) || t('Gemini request failed.');
          parsed = null;
          fellBack = true;
        } finally {
          setBusy(false);
        }
      }
    }

    if (!parsed) {
      parsed = P.parseNotes(raw, meta);
      if (parsed.isEmpty) { toast(aiError || t('Could not find clinical content in those notes'), 6000); return; }
      mergePriorIntoParsed(parsed);
    }

    // Count one note against the demo trial (5 notes total), or refresh the fair-use counter for a code.
    if (planActive()) {
      refreshTrial();
    } else {
      if (serverTrial) serverTrial = { limit: FREE_LIMIT, used: Math.min(FREE_LIMIT, uses + 1), remaining: Math.max(0, FREE_LIMIT - uses - 1) };
      else save(KEYS.uses, uses + 1);
      updateTrialUi();
      refreshTrial();
    }

    // If the age field was blank, fill it from the notes ("34F ...").
    if (!$('patientAge').value && parsed.demographics && parsed.demographics.age) $('patientAge').value = parsed.demographics.age;

    state.parsed = parsed;
    state.usage = parsed.usage || null;
    state.demographics = parsed.demographics || { age: '', sex: '' };
    state.date = new Date();
    state.currentId = null;
    // Attachments read for this new draft stay attached to it and are saved with the visit.
    state.caseAttachments = attachFailed ? [] : queuedAtts;
    state.visitVaultLoaded = false;
    renderAttachments();
    if (!caseCodeFromField()) setCaseCode(newCaseCode());
    guideSeq++;
    state.guide = null;
    state.guideLoading = false;
    state.guideError = '';
    if (engine && !fellBack) state.engine = { engine: 'gemini', model: parsed.model || engine.model, mode: engine.mode };
    else state.engine = { engine: 'rules', fellBack: fellBack };
    renderOutput();
    if (planActive()) autoSaveToAccount();
    if (engine && !fellBack) loadGuide(true);

    if (fellBack) toast(t('Gemini failed, so built-in rules were used. {err}', { err: aiError }), 7000);
    else if (usedAttachment) toast(t('Attachment read and structured with Gemini — check the notes & each line'));
    else if (engine) toast(meta.previousContext ? t('Structured with Gemini using previous visits of this case — check each line before saving') : t('Structured with Gemini — check each line before saving'));
    else toast(t('Notes generated — check each line before saving'));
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
    if (s.indexOf('miss') >= 0) return { cls: 'miss', label: t("Can't-miss") };
    if (s.indexOf('most') >= 0) return { cls: 'most', label: t('Most likely') };
    if (s.indexOf('likely') >= 0) return { cls: 'likely', label: t('Likely') };
    return { cls: 'possible', label: t('Possible') };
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
      out.push(t('DIFFERENTIAL DIAGNOSIS'));
      out.push(t('Generated with Gemini for learning and decision support — verify before use.'));
      if (g.localContext) { out.push(''); out.push(t('LOCAL CONTEXT')); out.push(g.localContext); }
      out.push('');
      if (g.redFlags && g.redFlags.length) {
        out.push(t('RULE OUT FIRST'));
        g.redFlags.forEach(function (f) { out.push('• ' + f.finding + (f.concern ? ' — ' + f.concern : '')); });
        out.push('');
      }
      if (g.differentials && g.differentials.length) {
        g.differentials.forEach(function (d, i) {
          out.push((i + 1) + '. ' + d.diagnosis + ' [' + t(likelihoodKey(d.likelihood)) + ']');
          if (d.rationale) out.push('   ' + t('Fits:') + ' ' + d.rationale);
          if (d.distinguishing) out.push('   ' + t('Distinguish:') + ' ' + d.distinguishing);
        });
      }
    } else if (tab === 'questions') {
      out.push(t('QUESTIONS TO ASK'));
      out.push('');
      groupBy(g.questions, 'category').forEach(function (grp) {
        out.push('[' + grp.name + ']');
        grp.items.forEach(function (q) { out.push('• ' + q.question + (q.lookFor ? '  → ' + q.lookFor : '')); });
      });
    } else if (tab === 'checks') {
      out.push(t('SIGNS & SYMPTOMS TO CHECK'));
      out.push('');
      groupBy(g.checks, 'system').forEach(function (grp) {
        out.push(grp.name + ':');
        grp.items.forEach(function (c) { out.push('• (' + (c.kind === 'symptom' ? t('symptom') : t('sign')) + ') ' + c.finding + (c.why ? ' — ' + c.why : '')); });
      });
    } else if (tab === 'workup') {
      out.push(t('INITIAL WORKUP'));
      out.push('');
      (g.investigations || []).forEach(function (it) { out.push('• ' + it.test + (it.why ? ' — ' + it.why : '')); });
    }
    return out.join('\n').trim() + '\n';
  }

  // Non-localized likelihood key used in text exports.
  function likelihoodKey(l) {
    var s = String(l || '').toLowerCase();
    if (s.indexOf('miss') >= 0) return 'Can\'t-miss';
    if (s.indexOf('most') >= 0) return 'Most likely';
    if (s.indexOf('likely') >= 0) return 'Likely';
    return 'Possible';
  }

  function guideToText(g) {
    if (!g) return '';
    var out = [];
    out.push(t('CLINICAL REASONING GUIDE'));
    out.push(t('Generated with Gemini for learning and decision support — verify before use.'));
    if (g.localContext) { out.push(''); out.push(t('LOCAL CONTEXT')); out.push(g.localContext); }
    out.push('');
    if (g.redFlags && g.redFlags.length) {
      out.push(t('RULE OUT FIRST'));
      g.redFlags.forEach(function (f) { out.push('• ' + f.finding + (f.concern ? ' — ' + f.concern : '')); });
      out.push('');
    }
    if (g.differentials && g.differentials.length) {
      out.push(t('DIFFERENTIAL DIAGNOSIS'));
      g.differentials.forEach(function (d, i) {
        out.push((i + 1) + '. ' + d.diagnosis + ' [' + t(likelihoodKey(d.likelihood)) + ']');
        if (d.rationale) out.push('   ' + t('Fits:') + ' ' + d.rationale);
        if (d.distinguishing) out.push('   ' + t('Distinguish:') + ' ' + d.distinguishing);
      });
      out.push('');
    }
    if (g.questions && g.questions.length) {
      out.push(t('QUESTIONS TO ASK'));
      groupBy(g.questions, 'category').forEach(function (grp) {
        out.push('[' + grp.name + ']');
        grp.items.forEach(function (q) { out.push('• ' + q.question + (q.lookFor ? '  → ' + q.lookFor : '')); });
      });
      out.push('');
    }
    if (g.checks && g.checks.length) {
      out.push(t('SIGNS & SYMPTOMS TO CHECK'));
      groupBy(g.checks, 'system').forEach(function (grp) {
        out.push(grp.name + ':');
        grp.items.forEach(function (c) { out.push('• (' + (c.kind === 'symptom' ? t('symptom') : t('sign')) + ') ' + c.finding + (c.why ? ' — ' + c.why : '')); });
      });
      out.push('');
    }
    if (g.investigations && g.investigations.length) {
      out.push(t('INITIAL WORKUP'));
      g.investigations.forEach(function (it) { out.push('• ' + it.test + (it.why ? ' — ' + it.why : '')); });
      out.push('');
    }
    return out.join('\n').trim() + '\n';
  }

  var GUIDE_ICO_BRAIN = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#93c5fd" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3.5a3.5 3.5 0 0 0-3.4 4.3A3.4 3.4 0 0 0 4 14.3a3.5 3.5 0 0 0 5 4.9V5.2A1.7 1.7 0 0 0 9 3.5z"/><path d="M15 3.5a3.5 3.5 0 0 1 3.4 4.3A3.4 3.4 0 0 1 20 14.3a3.5 3.5 0 0 1-5 4.9V5.2a1.7 1.7 0 0 1 0-1.7z"/><path d="M9 8.5h2M9 13h2M13 10.5h2"/></svg>';
  var GUIDE_ICO_STETH = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#93c5fd" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3v6a4 4 0 0 0 8 0V3"/><path d="M9 13v2a5 5 0 0 0 10 0v-3"/><circle cx="19" cy="9.5" r="2.1"/></svg>';

  function guideEmptyHtml() {
    var notes = $('notesInput').value.trim();
    var engine = resolveEngine();
    if (state.guideLoading) {
      return '<div class="guide-loading"><span class="spinner dark"></span><div><b>' + t('Building your clinical reasoning guide…') + '</b>' +
        '<div class="sub">' + t('Ranked differentials, questions to ask, signs to check and initial workup for this case.') + '</div></div></div>';
    }
    if (!engine) {
      if (serverLocked()) {
        return '<div class="empty guide-empty"><div class="empty-icon">' + GUIDE_ICO_BRAIN + '</div><p><b>' + t('The differential &amp; workup guide needs Gemini.') + '</b></p>' +
          '<p class="sub">' + t("AI isn't available on this site right now, so the guide can't be built. Typed notes can still be structured with the built-in rules.") + '</p></div>';
      }
      return '<div class="empty guide-empty"><div class="empty-icon">' + GUIDE_ICO_BRAIN + '</div><p><b>' + t('The differential &amp; workup guide needs Gemini.') + '</b></p>' +
        '<p class="sub">' + t('Connect Gemini to get ranked differentials, questions to ask the patient, essential signs to check and initial investigations for each note.') + '</p>' +
        '<button type="button" class="btn primary" data-guide-action="connect-ai">' + t('Connect Gemini') + '</button></div>';
    }
    if (!notes) {
      return '<div class="empty guide-empty"><div class="empty-icon">' + GUIDE_ICO_STETH + '</div><p><b>' + t('No note yet.') + '</b></p>' +
        '<p class="sub">' + t('Type rough notes on the left — or attach a photo/PDF — then press <b>Generate notes</b>. The clinical guide is built alongside your SOAP note.') + '</p></div>';
    }
    return '<div class="empty guide-empty"><div class="empty-icon">' + GUIDE_ICO_BRAIN + '</div><p><b>' + t('Clinical reasoning guide') + '</b></p>' +
      '<p class="sub">' + t('Ranked differentials, questions to ask the patient, essential signs to check and initial workup — tailored to these notes.') + '</p>' +
      '<button type="button" class="btn primary" data-guide-action="generate">' + t('Build clinical guide') + '</button></div>';
  }

  function renderGuide() {
    var el = $('guideBody');
    if (!el) return;
    $('guideTabDot').classList.toggle('hidden', !state.guideLoading);
    var g = state.guide;
    if (!g) { el.innerHTML = guideEmptyHtml(); return; }

    var html = '<div class="guide-head"><div><h3>' + t('Clinical reasoning guide') + '</h3>' +
      '<p class="sub">' + t('Generated by Gemini') + (g.model ? ' · ' + escapeHtml(g.model) : '') + t(' — for learning and decision support. Verify with clinical judgment.') + '</p></div>' +
      '<button type="button" class="btn ghost sm" data-guide-action="generate"' + (state.guideLoading ? ' disabled' : '') + '>' +
      (state.guideLoading ? t('Refreshing…') : t('Refresh guide')) + '</button></div>';

    if (state.guideLoading) {
      html += '<div class="guide-loading slim"><span class="spinner dark"></span><span>' + t('Refreshing the guide…') + '</span></div>';
    }
    if (state.guideError && !state.guideLoading) {
      html += '<div class="guide-error small">' + t('Refresh failed: {err}', { err: escapeHtml(state.guideError) }) + '</div>';
    }

    var tab = isGuideTab(state.activeTab) ? state.activeTab : 'diff';
    var shown = 0;

    if (tab === 'diff' && state.guide && state.guide.localContext && !state.guideLoading) {
      var loc = state.guide.location || '';
      html += '<aside class="g-local"><div class="g-local-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg></div><div><b>' + t('Local context') + (loc ? ' · ' + escapeHtml(loc) : '') + '</b><p>' + escapeHtml(state.guide.localContext) + '</p></div></aside>';
    }

    if (tab === 'diff' && g.redFlags && g.redFlags.length) {
      html += '<section class="g-section g-redflags"><h4 class="g-h red">⚑ ' + t('Rule out first') + '</h4><ul>' + g.redFlags.map(function (f) {
        return '<li><b>' + escapeHtml(f.finding) + '</b>' + (f.concern ? ' <span>— ' + escapeHtml(f.concern) + '</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
      shown++;
    }

    if (tab === 'diff' && g.differentials && g.differentials.length) {
      html += '<section class="g-section diff-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">1</span>' + t('Differential diagnosis') + ' <span class="g-count">' + g.differentials.length + '</span></h4><div class="diff-list">' + g.differentials.map(function (d) {
        var lk = likelihoodClass(d.likelihood);
        return '<article class="diff"><div class="diff-top"><span class="diff-name">' + escapeHtml(d.diagnosis) + '</span>' +
          '<span class="lk ' + lk.cls + '">' + escapeHtml(lk.label) + '</span></div>' +
          (d.rationale ? '<p class="diff-why"><b>' + t('Fits:') + '</b> ' + escapeHtml(d.rationale) + '</p>' : '') +
          (d.distinguishing ? '<p class="diff-why"><b>' + t('Distinguish:') + '</b> ' + escapeHtml(d.distinguishing) + '</p>' : '') +
          '</article>';
      }).join('') + '</div></section>';
      shown++;
    }

    if (tab === 'questions' && g.questions && g.questions.length) {
      html += '<section class="g-section q-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">2</span>' + t('Questions to ask') + ' <span class="g-count">' + g.questions.length + '</span></h4>';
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
      html += '<section class="g-section c-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">3</span>' + t('Signs &amp; symptoms to check') + ' <span class="g-count">' + g.checks.length + '</span></h4>';
      groupBy(g.checks, 'system').forEach(function (grp) {
        html += '<div class="g-group"><div class="g-group-title">' + escapeHtml(grp.name) + '</div>' + grp.items.map(function (c) {
          var isSx = c.kind === 'symptom';
          return '<div class="c-item"><span class="kind-badge ' + (isSx ? 'symptom' : 'sign') + '">' + (isSx ? t('Symptom') : t('Sign')) + '</span>' +
            '<span><b>' + escapeHtml(c.finding) + '</b>' + (c.why ? ' — <span class="c-why">' + escapeHtml(c.why) + '</span>' : '') + '</span></div>';
        }).join('') + '</div>';
      });
      html += '</section>';
      shown++;
    }

    if (tab === 'workup' && g.investigations && g.investigations.length) {
      html += '<section class="g-section i-section"><h4 class="g-h"><span class="g-h-ico" aria-hidden="true">4</span>' + t('Initial workup') + ' <span class="g-count">' + g.investigations.length + '</span></h4><ul class="i-list">' + g.investigations.map(function (it) {
        return '<li><b>' + escapeHtml(it.test) + '</b>' + (it.why ? ' <span>— ' + escapeHtml(it.why) + '</span>' : '') + '</li>';
      }).join('') + '</ul></section>';
      shown++;
    }

    if (!shown && !state.guideLoading) {
      html += '<div class="empty guide-empty"><p><b>' + t('Nothing in this section yet.') + '</b></p>' +
        '<p class="sub">' + t("Gemini didn't return this part — press <b>Refresh guide</b> to try again.") + '</p></div>';
    }

    el.innerHTML = html;
  }

  async function loadGuide(fromGenerate) {
    if (state.guideLoading) return;
    var raw = scrubNotesField();
    if (!raw) { toast(t('Type some rough notes first')); return; }
    // The guide for a freshly generated note is always allowed; manual builds stop once the 5 free tries are used.
    if (!fromGenerate && trialUsedUp()) {
      if (planBlocked()) toast(planMessage(), 7000);
      else toast(t('You have used all {n} free notes — this demo trial is complete.', { n: FREE_LIMIT }), 6000);
      return;
    }
    var engine = resolveEngine();
    if (!engine) { renderGuide(); return; }

    var seq = ++guideSeq;
    state.guideLoading = true;
    state.guideError = '';
    renderGuide();

    var meta = { age: $('patientAge').value.trim(), visitType: $('visitType').value, location: locationValue(), language: languageValue(), previousContext: priorCaseContext() };
    var soap = currentSections();
    try {
      var g = engine.mode === 'server'
        ? await AI.guideViaServer({ notes: raw, meta: meta, soap: soap })
        : await AI.guide({ notes: raw, meta: meta, soap: soap, apiKey: engine.key, model: engine.model });
      if (seq !== guideSeq) return;
      if (!g || g.isEmpty) throw new Error(t('Gemini returned no guide content. Try again.'));
      g.mode = engine.mode;
      g.location = meta.location;
      g.generatedAt = new Date().toISOString();
      state.guide = g;
      state.guideLoading = false;
      state.guideError = '';
      state.usage = g.usage || state.usage;
      renderGuide();
      if (planActive() && state.parsed) autoSaveToAccount();
      toast(t('Clinical guide ready — differentials, questions, signs & workup'));
    } catch (err) {
      if (seq !== guideSeq) return;
      state.guideLoading = false;
      if (isPlanError(err)) {
        refreshTrial();
        renderGuide();
        toast(t(err.message || 'Access codes are not available right now — try again in a minute.'), 7000);
        return;
      }
      state.guideError = (err && err.message) || t('Gemini request failed.');
      renderGuide();
      if (isGuideTab(state.activeTab)) toast(t('Could not build the guide: {err}', { err: state.guideError }), 6000);
    }
  }

  /* ---------- copy / print / export ---------- */

  var DOC_TITLES = { soap: 'SOAP Note', diff: 'Differentials', questions: 'Questions to Ask', checks: 'Signs & Symptoms', workup: 'Initial Workup', referral: 'Referral Letter', discharge: 'Discharge Summary' };
  var DOC_FOOT = 'Generated with ChartCadet — de-identified draft. Verify every line before use. Not a substitute for clinical judgment.';

  function activeTabTitle() { return t(DOC_TITLES[state.activeTab] || 'Note'); }

  function localizedDate(d) {
    if (!(d instanceof Date)) d = new Date(d);
    if (isNaN(d.getTime())) d = new Date();
    var locale = I18N && I18N.getLang() === 'ro' ? 'ro-RO' : 'en-GB';
    try {
      return d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {
      return d.toDateString();
    }
  }

  function caseDocBit() {
    var code = caseCodeFromField();
    if (!code) return '';
    var recs = caseRecords(code);
    var idx = -1;
    recs.forEach(function (r, i) { if (r.id === state.currentId) idx = i; });
    var visitNo = idx >= 0 ? idx + 1 : recs.length + 1;
    var total = Math.max(recs.length, visitNo);
    return t('Case: ') + code + ' · ' + t('Visit {n} of {m}', { n: visitNo, m: total });
  }

  function caseVisitsForDoc() {
    var code = caseCodeFromField();
    if (!code) return [];
    var visits = caseRecords(code).map(function (rec) {
      var secs = {};
      ['S', 'O', 'A', 'P'].forEach(function (k) {
        secs[k] = ((rec.sections && rec.sections[k]) || []).map(function (x) { return scrubText(x).text.replace(/^•\s*/, ''); }).filter(Boolean);
      });
      var demo = rec.demographics || {};
      return { when: rec.savedAt, sections: secs, visitType: rec.visitType || '', age: demo.age || rec.age || '', sex: demo.sex || '' };
    });
    var isSaved = visits.length && caseRecords(code).some(function (r) { return r.id === state.currentId; });
    if (state.parsed && !isSaved) {
      var cur = currentSections();
      var curSecs = {};
      ['S', 'O', 'A', 'P'].forEach(function (k) { curSecs[k] = (cur[k] || []).map(function (x) { return scrubText(x).text; }); });
      var demo2 = state.demographics || {};
      visits.push({ when: (state.date || new Date()).toISOString(), sections: curSecs, visitType: $('visitType').value, age: demo2.age || '', sex: demo2.sex || '' });
    }
    return visits;
  }

  function visitMetaBits(v, i, total) {
    var who = [];
    if (v.age) who.push(v.age + t(' years'));
    if (v.sex === 'male' || v.sex === 'female') who.push(t(v.sex));
    var bits = [
      t('Patient: ') + (who.length ? who.join(', ') : t('De-identified patient')),
      t('Case: ') + caseCodeFromField() + ' · ' + t('Visit {n} of {m}', { n: i + 1, m: total }),
      t('Visit: ') + t(v.visitType || 'Visit'),
      t('Date: ') + formatWhen(v.when)
    ];
    return bits;
  }

  function visitSoapPartHtml(v, i, total) {
    var secs = [['Subjective', v.sections.S], ['Objective', v.sections.O], ['Assessment', v.sections.A], ['Plan', v.sections.P]];
    var body = secs.map(function (pair) {
      var list = pair[1] && pair[1].length
        ? '<ul>' + pair[1].map(function (x) { return '<li>' + escapeHtml(x) + '</li>'; }).join('') + '</ul>'
        : '<p class="doc-none">' + t('Not documented') + '</p>';
      return '<section class="doc-sec"><h2>' + t(pair[0]) + '</h2>' + list + '</section>';
    }).join('');
    var meta = '<p class="doc-meta">' + visitMetaBits(v, i, total).map(escapeHtml).join(' <span class="doc-dot">·</span> ') + '</p>';
    return '<section class="doc-part"><h1>' + t('SOAP Note') + ' — ' + t('Visit {n} of {m}', { n: i + 1, m: total }) + '</h1>' + meta + body + '</section>';
  }

  function docMetaBits() {
    var meta = currentMeta();
    var parsed = { demographics: state.demographics || { age: '', sex: '' } };
    var demo = parsed.demographics || {};
    var who = [];
    if (demo.age) who.push(demo.age + t(' years'));
    if (demo.sex === 'male' || demo.sex === 'female') who.push(t(demo.sex));
    var bits = [
      t('Patient: ') + (who.length ? who.join(', ') : t('De-identified patient')),
      t('Visit: ') + t(meta.visitType || 'New visit'),
      t('Date: ') + localizedDate(meta.date || new Date())
    ];
    var caseBit = caseDocBit();
    if (caseBit) bits.splice(1, 0, caseBit);
    if (meta.location) bits.splice(2, 0, t('Location: ') + meta.location);
    return bits;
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
        : '<p class="doc-none">' + t('Not documented') + '</p>';
      return '<section class="doc-sec"><h2>' + t(pair[0]) + '</h2>' + list + '</section>';
    }).join('');
    return '<section class="doc-part"><h1>' + t('SOAP Note') + '</h1>' + docMetaHtml() + body + '</section>';
  }

  function guidePartHtml(which) {
    var g = state.guide;
    if (!g) return '';
    var body = '';
    if (which === 'diff') {
      if (g.localContext) {
        body += '<h2>' + t('Local context') + (g.location ? ' · ' + escapeHtml(g.location) : '') + '</h2><p>' + escapeHtml(g.localContext) + '</p>';
      }
      if (g.redFlags && g.redFlags.length) {
        body += '<h2 class="doc-red">' + t('Rule out first') + '</h2><ul class="doc-redlist">' + g.redFlags.map(function (f) {
          return '<li><b>' + escapeHtml(f.finding) + '</b>' + (f.concern ? ' — ' + escapeHtml(f.concern) : '') + '</li>';
        }).join('') + '</ul>';
      }
      if (g.differentials && g.differentials.length) {
        body += '<h2>' + t('Differential diagnosis') + '</h2>' + g.differentials.map(function (d, i) {
          var lk = likelihoodClass(d.likelihood);
          return '<div class="doc-diff"><div class="doc-diff-top"><b>' + (i + 1) + '. ' + escapeHtml(d.diagnosis) + '</b>' +
            '<span class="doc-lik ' + lk.cls + '">' + escapeHtml(lk.label) + '</span></div>' +
            (d.rationale ? '<p><b>' + t('Fits:') + '</b> ' + escapeHtml(d.rationale) + '</p>' : '') +
            (d.distinguishing ? '<p><b>' + t('Distinguish:') + '</b> ' + escapeHtml(d.distinguishing) + '</p>' : '') + '</div>';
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
          return '<li><span class="doc-kind ' + (isSx ? 'symptom' : 'sign') + '">' + (isSx ? t('Symptom') : t('Sign')) + '</span><span><b>' + escapeHtml(c.finding) + '</b>' +
            (c.why ? ' — ' + escapeHtml(c.why) : '') + '</span></li>';
        }).join('') + '</ul>';
      });
    } else if (which === 'workup' && g.investigations && g.investigations.length) {
      body += '<h2>' + t('Suggested investigations') + '</h2><ol>' + g.investigations.map(function (it) {
        return '<li><b>' + escapeHtml(it.test) + '</b>' + (it.why ? ' — ' + escapeHtml(it.why) : '') + '</li>';
      }).join('') + '</ol>';
    }
    if (!body) return '';
    return '<section class="doc-part"><h1>' + t(DOC_TITLES[which]) + '</h1>' + docMetaHtml() + body + '</section>';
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
    return '<section class="doc-part"><h1>' + t(DOC_TITLES[which]) + '</h1>' + docMetaHtml() + html + '</section>';
  }

  function partHtml(tab) {
    if (tab === 'soap') return soapPartHtml();
    if (tab === 'referral' || tab === 'discharge') return letterPartHtml(tab);
    return guidePartHtml(tab);
  }

  function buildDocBody(scope) {
    if (scope === 'all') {
      var visits = caseVisitsForDoc();
      if (visits.length >= 2 && state.parsed) {
        var visitParts = visits.map(function (v, i) { return visitSoapPartHtml(v, i, visits.length); }).join('');
        var rest = ['diff', 'questions', 'checks', 'workup', 'referral', 'discharge'].map(partHtml).filter(Boolean).join('');
        return visitParts + rest;
      }
      return ['soap', 'diff', 'questions', 'checks', 'workup', 'referral', 'discharge'].map(partHtml).filter(Boolean).join('');
    }
    return partHtml(state.activeTab);
  }

  function buildDocHtml(scope) {
    var body = buildDocBody(scope);
    if (!body) return '';
    return '<article class="doc">' +
      '<header class="doc-head"><div class="doc-brand"><span class="doc-mark">+</span> Chart<b>Cadet</b></div><div class="doc-tag">' +
      escapeHtml(t('De-identified draft') + (planForName() ? ' · ' + t('For {name}', { name: planForName() }) : '')) + '</div></header>' +
      body +
      '<footer class="doc-foot">' + escapeHtml(t(DOC_FOOT)) + '</footer></article>';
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
    function ok() { toast(t('Copied {label} — paste into Word, Docs, email or any notes app', { label: label })); }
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
    if (!plain) { toast(t('Generate a note first')); return; }
    copyRichText(plain, buildDocBody('tab'), activeTabTitle());
  }

  function openPrintModal() {
    if (!activeText()) { toast(t('Generate a note first')); return; }
    setScope('tab');
    $('printModal').classList.remove('hidden');
  }

  function closePrintModal() { $('printModal').classList.add('hidden'); }

  function currentScope() {
    return $('scopeAllBtn').classList.contains('active') ? 'all' : 'tab';
  }

  function setScope(scope) {
    var tab = scope !== 'all';
    $('scopeTabBtn').classList.toggle('active', tab);
    $('scopeAllBtn').classList.toggle('active', !tab);
    $('scopeTabBtn').setAttribute('aria-pressed', tab ? 'true' : 'false');
    $('scopeAllBtn').setAttribute('aria-pressed', !tab ? 'true' : 'false');
    renderPrintPreview(scope);
  }

  function renderPrintPreview(scope) {
    var el = $('printPreview');
    if (!el) return;
    scope = scope || currentScope();
    el.innerHTML = buildDocHtml(scope) || ('<p class="doc-none">' + t('Nothing to preview yet.') + '</p>');
    el.scrollTop = 0;
  }

  function sanitizePdfParts(value) {
    if (typeof value === 'string') {
      return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ').replace(/[\uD800-\uDFFF]/g, '?');
    }
    if (Array.isArray(value)) return value.map(sanitizePdfParts);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (k) { out[k] = sanitizePdfParts(value[k]); });
      return out;
    }
    return value;
  }

  function downloadPdf(scope) {
    if (!window.ChartPdf || typeof window.ChartPdf.build !== 'function') { console.error('ChartCadet: ChartPdf builder missing'); toast(t('PDF download is unavailable. Use Print instead.')); return; }
    var parts;
    var bytes, blob, url;
    try {
      parts = buildPdfParts(scope);
      if (!parts.length) { toast(t('Nothing to download yet')); return; }
      var pdfOpts = {
        parts: parts,
        footer: t(DOC_FOOT),
        forName: planForName(),
        title: 'ChartCadet — ' + (scope === 'tab' ? activeTabTitle() : t('Full Chart'))
      };
      try {
        bytes = window.ChartPdf.build(pdfOpts);
      } catch (buildErr) {
        console.error('ChartCadet PDF build failed, retrying with sanitized parts:', buildErr);
        try {
          pdfOpts.parts = sanitizePdfParts(parts);
          bytes = window.ChartPdf.build(pdfOpts);
        } catch (e2) {
          // Last resort: build section by section, dropping any section that throws,
          // so one bad section never loses the whole PDF.
          var acc = [];
          var built = null;
          var lastErr = e2;
          for (var pi = 0; pi < pdfOpts.parts.length; pi++) {
            try {
              built = window.ChartPdf.build({ parts: acc.concat([pdfOpts.parts[pi]]), footer: pdfOpts.footer, forName: pdfOpts.forName, title: pdfOpts.title });
              acc.push(pdfOpts.parts[pi]);
            } catch (pe) {
              console.error('ChartCadet PDF section dropped:', pdfOpts.parts[pi] && pdfOpts.parts[pi].title, pe);
              lastErr = pe;
            }
          }
          if (!acc.length) throw lastErr;
          bytes = built;
        }
      }
      var head = '';
      for (var i = 0; i < 4 && i < bytes.length; i++) head += String.fromCharCode(bytes[i]);
      if (head !== '%PDF') throw new Error('Generated file is not a valid PDF (header: ' + head + ')');
      blob = new Blob([bytes], { type: 'application/pdf' });
      url = URL.createObjectURL(blob);
    } catch (err) {
      console.error('ChartCadet PDF download failed:', err);
      var errText = String((err && err.message) || err);
      try { localStorage.setItem('chartcadet.pdfError', errText + '\n' + String((err && err.stack) || '').slice(0, 600)); } catch (e0) { /* storage unavailable */ }
      document.title = 'PDF ERROR: ' + errText.slice(0, 60);
      toast(t('PDF download failed: {err}', { err: errText.slice(0, 140) }), 20000);
      return;
    }
    var a = document.createElement('a');
    a.href = url;
    a.download = 'chartcadet-' + (caseCodeFromField() ? caseCodeFromField().toLowerCase() + '-' : '') + (scope === 'tab' ? (state.activeTab || 'note') : 'full-chart') + '-' + new Date().toISOString().split('T')[0] + '.pdf';
    a.rel = 'noopener';
    a.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none;';
    document.body.appendChild(a);
    a.click();
    // Revoking immediately can cancel the download in some browsers (especially larger
    // full-chart PDFs) before it starts — clean up after a generous delay instead.
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 60000);
    toast(t('PDF downloaded'));
  }

  function saveBlobDownload(bytes, mime, filename) {
    var url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none;';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 60000);
  }

  function exportBaseName(scope) {
    return 'chartcadet-' + (caseCodeFromField() ? caseCodeFromField().toLowerCase() + '-' : '') +
      (scope === 'tab' ? (state.activeTab || 'note') : 'full-chart') + '-' + new Date().toISOString().split('T')[0];
  }

  function downloadWord(scope) {
    if (!window.ChartOffice || typeof window.ChartOffice.buildDocx !== 'function') {
      console.error('ChartCadet: ChartOffice builder missing');
      toast(t('Word export is unavailable right now.'));
      return;
    }
    var bytes;
    try {
      var parts = buildPdfParts(scope);
      if (!parts.length) { toast(t('Nothing to download yet')); return; }
      bytes = window.ChartOffice.buildDocx({
        parts: parts,
        footer: t(DOC_FOOT),
        title: 'ChartCadet — ' + (scope === 'tab' ? activeTabTitle() : t('Full Chart')),
        labels: { fits: t('Fits:'), distinguish: t('Distinguish:'), sign: t('Sign'), symptom: t('Symptom') }
      });
      if (!bytes || bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4B) throw new Error('Generated file is not a valid Word document');
    } catch (err) {
      console.error('ChartCadet Word download failed:', err);
      toast(t('Word download failed: {err}', { err: String((err && err.message) || err).slice(0, 140) }), 20000);
      return;
    }
    saveBlobDownload(bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', exportBaseName(scope) + '.docx');
    toast(t('Word document downloaded'));
  }

  /* One sheet per tab that makes sense as rows; the whole chart always goes into the workbook. */
  function workbookSheets() {
    var sheets = [];
    if (state.parsed) {
      var s = currentSections();
      var rows = [[t('Section'), t('Item')]];
      [['Subjective', s.S], ['Objective', s.O], ['Assessment', s.A], ['Plan', s.P]].forEach(function (pair) {
        (pair[1] || []).forEach(function (x) { rows.push([t(pair[0]), scrubText(String(x).replace(/^•\s*/, '')).text]); });
      });
      if (rows.length > 1) sheets.push({ name: t('SOAP Note'), cols: [16, 90], rows: rows });
    }
    var g = state.guide;
    if (g) {
      if (g.redFlags && g.redFlags.length) {
        sheets.push({
          name: t('Rule out first'), cols: [42, 58],
          rows: [[t('Finding'), t('Concern')]].concat(g.redFlags.map(function (f) { return [f.finding || '', f.concern || '']; }))
        });
      }
      if (g.differentials && g.differentials.length) {
        sheets.push({
          name: t('Differentials'), cols: [5, 34, 14, 48, 48],
          rows: [['#', t('Diagnosis'), t('Likelihood'), t('Fits:'), t('Distinguishing')]].concat(g.differentials.map(function (d, i) {
            return [i + 1, d.diagnosis || '', likelihoodClass(d.likelihood).label, d.rationale || '', d.distinguishing || ''];
          }))
        });
      }
      if (g.questions && g.questions.length) {
        sheets.push({
          name: t('Questions to Ask'), cols: [22, 55, 55],
          rows: [[t('Category'), t('Question'), t('What to look for')]].concat(g.questions.map(function (q) {
            return [q.category || '', q.question || '', q.lookFor || ''];
          }))
        });
      }
      if (g.checks && g.checks.length) {
        sheets.push({
          name: t('Signs & Symptoms'), cols: [22, 12, 46, 50],
          rows: [[t('System'), t('Type'), t('Finding'), t('Why')]].concat(g.checks.map(function (c) {
            return [c.system || '', /symptom/i.test(c.kind || '') ? t('Symptom') : t('Sign'), c.finding || '', c.why || ''];
          }))
        });
      }
      if (g.investigations && g.investigations.length) {
        sheets.push({
          name: t('Initial Workup'), cols: [5, 42, 63],
          rows: [['#', t('Test'), t('Why')]].concat(g.investigations.map(function (it, i) {
            return [i + 1, it.test || '', it.why || ''];
          }))
        });
      }
    }
    var visits = caseVisitsForDoc();
    if (visits && visits.length) {
      sheets.push({
        name: t('Visits'), cols: [8, 20, 12, 44, 44, 44, 44],
        rows: [['Visit', 'Date', 'Type', 'Subjective', 'Objective', 'Assessment', 'Plan'].map(function (c) { return t(c); })].concat(visits.map(function (v, i) {
          return [i + 1, formatWhen(v.when), t(v.visitType || 'Visit'), (v.sections.S || []).join('; '), (v.sections.O || []).join('; '), (v.sections.A || []).join('; '), (v.sections.P || []).join('; ')];
        }))
      });
    }
    return sheets;
  }

  function downloadExcel() {
    if (!window.ChartOffice || typeof window.ChartOffice.buildXlsx !== 'function') {
      console.error('ChartCadet: ChartOffice builder missing');
      toast(t('Excel export is unavailable right now.'));
      return;
    }
    var bytes;
    try {
      var sheets = workbookSheets();
      if (!sheets.length) { toast(t('Generate a note first')); return; }
      bytes = window.ChartOffice.buildXlsx({ sheets: sheets });
      if (!bytes || bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4B) throw new Error('Generated file is not a valid Excel workbook');
    } catch (err) {
      console.error('ChartCadet Excel download failed:', err);
      toast(t('Excel download failed: {err}', { err: String((err && err.message) || err).slice(0, 140) }), 20000);
      return;
    }
    saveBlobDownload(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'chartcadet-' + (caseCodeFromField() ? caseCodeFromField().toLowerCase() + '-' : '') + 'workbook-' + new Date().toISOString().split('T')[0] + '.xlsx');
    toast(t('Excel workbook downloaded'));
  }

  /* Build the PDF parts directly from state (not by re-parsing HTML) so headings, bold labels,
     checkboxes, sign/symptom badges and differential tags keep their formatting. */
  function pdfSoapPart() {
    if (!state.parsed) return null;
    var s = currentSections();
    var secs = [['Subjective', s.S], ['Objective', s.O], ['Assessment', s.A], ['Plan', s.P]];
    var blocks = [];
    secs.forEach(function (pair) {
      blocks.push({ t: 'h2', text: t(pair[0]) });
      var lines = pair[1] || [];
      if (lines.length) blocks.push({ t: 'ul', items: lines.map(function (x) { return [{ text: x }]; }) });
      else blocks.push({ t: 'p', runs: [{ text: t('Not documented'), color: 'gray' }], gap: 8 });
    });
    return { title: t('SOAP Note'), meta: docMetaBits(), blocks: blocks };
  }

  function pdfGuidePart(which) {
    var g = state.guide;
    if (!g) return null;
    var blocks = [];
    if (which === 'diff') {
      if (g.localContext) {
        blocks.push({ t: 'h2', text: t('Local context') + (g.location ? ' — ' + g.location : '') });
        blocks.push({ t: 'p', runs: [{ text: g.localContext }] });
      }
      if (g.redFlags && g.redFlags.length) {
        blocks.push({ t: 'h2', text: t('Rule out first'), color: 'red' });
        blocks.push({ t: 'ul', color: 'red', items: g.redFlags.map(function (f) {
          var runs = [{ text: f.finding, bold: true }];
          if (f.concern) runs.push({ text: ' — ' + f.concern });
          return runs;
        }) });
      }
      if (g.differentials && g.differentials.length) {
        blocks.push({ t: 'h2', text: t('Differential diagnosis') });
        blocks.push({ t: 'diff', items: g.differentials.map(function (d, i) {
          var lk = likelihoodClass(d.likelihood);
          return {
            n: i + 1, title: d.diagnosis, lik: lk.label, likCls: lk.cls,
            fits: d.rationale || '', dist: d.distinguishing || ''
          };
        }) });
      }
    } else if (which === 'questions' && g.questions && g.questions.length) {
      groupBy(g.questions, 'category').forEach(function (grp) {
        blocks.push({ t: 'h2', text: grp.name });
        blocks.push({ t: 'check', items: grp.items.map(function (q) {
          return { runs: [{ text: q.question, bold: true }], sub: q.lookFor ? '→ ' + q.lookFor : '' };
        }) });
      });
    } else if (which === 'checks' && g.checks && g.checks.length) {
      groupBy(g.checks, 'system').forEach(function (grp) {
        blocks.push({ t: 'h2', text: grp.name });
        blocks.push({ t: 'kind', items: grp.items.map(function (c) {
          var isSx = c.kind === 'symptom';
          var runs = [{ text: c.finding, bold: true }];
          if (c.why) runs.push({ text: ' — ' + c.why });
          return { kind: isSx ? 'symptom' : 'sign', runs: runs };
        }) });
      });
    } else if (which === 'workup' && g.investigations && g.investigations.length) {
      blocks.push({ t: 'h2', text: t('Suggested investigations') });
      blocks.push({ t: 'ol', items: g.investigations.map(function (it) {
        var runs = [{ text: it.test, bold: true }];
        if (it.why) runs.push({ text: ' — ' + it.why });
        return runs;
      }) });
    }
    if (!blocks.length) return null;
    return { title: t(DOC_TITLES[which]), meta: docMetaBits(), blocks: blocks };
  }

  function pdfLetterPart(which) {
    if (!state.parsed) return null;
    var raw = ($(which === 'referral' ? 'referralText' : 'dischargeText').value || '').trim();
    if (!raw) return null;
    var chunks = raw.split(/\n{2,}/);
    if (which === 'discharge' && chunks.length && /^discharge summary$/i.test(chunks[0].trim())) chunks.shift();
    var headingRe = /^[A-Z][A-Z0-9 &/()'-]{2,40}$/;
    var blocks = [];
    chunks.forEach(function (chunk) {
      chunk.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (line) {
        if (headingRe.test(line)) blocks.push({ t: 'h2', text: line });
        else blocks.push({ t: 'p', runs: [{ text: line }] });
      });
    });
    if (!blocks.length) return null;
    return { title: t(DOC_TITLES[which]), meta: docMetaBits(), blocks: blocks };
  }

  function pdfVisitSoapPart(v, i, total) {
    var secs = [['Subjective', v.sections.S], ['Objective', v.sections.O], ['Assessment', v.sections.A], ['Plan', v.sections.P]];
    var blocks = [];
    secs.forEach(function (pair) {
      blocks.push({ t: 'h2', text: t(pair[0]) });
      var lines = pair[1] || [];
      if (lines.length) blocks.push({ t: 'ul', items: lines.map(function (x) { return [{ text: x }]; }) });
      else blocks.push({ t: 'p', runs: [{ text: t('Not documented'), color: 'gray' }], gap: 8 });
    });
    return { title: t('SOAP Note') + ' — ' + t('Visit {n} of {m}', { n: i + 1, m: total }), meta: visitMetaBits(v, i, total), blocks: blocks };
  }

  function buildPdfParts(scope) {
    function safePart(label, fn) {
      try { return fn(); } catch (e) { console.error('ChartCadet PDF part failed:', label, e); return null; }
    }
    if (scope === 'all' && state.parsed) {
      var visits = safePart('case visits', function () { return caseVisitsForDoc(); }) || [];
      if (visits.length >= 2) {
        var parts = visits.map(function (v, i) { return safePart('visit soap', function () { return pdfVisitSoapPart(v, i, visits.length); }); }).filter(Boolean);
        ['diff', 'questions', 'checks', 'workup', 'referral', 'discharge'].forEach(function (tab) {
          var part = safePart(tab, function () { return (tab === 'referral' || tab === 'discharge') ? pdfLetterPart(tab) : pdfGuidePart(tab); });
          if (part) parts.push(part);
        });
        if (parts.length) return parts;
      }
    }
    var order = scope === 'all'
      ? ['soap', 'diff', 'questions', 'checks', 'workup', 'referral', 'discharge']
      : [state.activeTab];
    return order.map(function (tab) {
      return safePart(tab, function () {
        if (tab === 'soap') return pdfSoapPart();
        if (tab === 'referral' || tab === 'discharge') return pdfLetterPart(tab);
        return pdfGuidePart(tab);
      });
    }).filter(Boolean);
  }

  function printPreview(scope) {
    var html = buildDocHtml(scope);
    if (!html) { toast(t('Nothing to print yet')); return; }
    var el = $('printPreview');
    if (el) { el.innerHTML = html; el.scrollTop = 0; }
    // The print stylesheet hides the whole app and prints only #printArea, so fill it first.
    var area = $('printArea');
    var seq = ++printSeq;
    area.innerHTML = html;
    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener('afterprint', cleanup);
      if (seq === printSeq) area.innerHTML = '';
    }
    window.addEventListener('afterprint', cleanup);
    try { window.print(); } catch (e) { cleanup(); toast(t('Could not open the print dialog')); return; }
    setTimeout(cleanup, 30000);
  }

  /* Plain-text version matching the selected print/export scope (used for the clipboard). */
  function scopePlainText(scope) {
    if (scope !== 'all') return activeText();
    var out = [];
    if (state.parsed) out.push(P.formatSoap({ sections: currentSections(), demographics: state.demographics }, currentMeta()));
    if (state.guide) {
      ['diff', 'questions', 'checks', 'workup'].forEach(function (t) {
        var x = guideSectionToText(state.guide, t);
        if (x && x.trim()) out.push(x.trim());
      });
    }
    if (state.parsed) {
      ['referral', 'discharge'].forEach(function (t) {
        var v = ($(t === 'referral' ? 'referralText' : 'dischargeText').value || '').trim();
        if (v) out.push(v);
      });
    }
    return out.join('\n\n');
  }

  function copyPrintScope(scope) {
    var html = buildDocBody(scope);
    if (!html) { toast(t('Nothing to copy yet')); return; }
    var plain = scopePlainText(scope);
    copyRichText(plain, html, scope === 'tab' ? activeTabTitle() : t('Full Chart'));
  }

  /* ---------- history ---------- */

  function getHistory() { return load(KEYS.history, []); }

  function updateHistoryCount() {
    $('historyCount').textContent = String(getHistory().length);
  }

  function formatWhen(iso) {
    var d = new Date(iso);
    var locale = I18N && I18N.getLang() === 'ro' ? 'ro-RO' : 'en-GB';
    try {
      return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' +
        d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return d.toString(); }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function historyHeadline(rec) {
    var a = (rec.sections && rec.sections.A) || [];
    var s = (rec.sections && rec.sections.S) || [];
    var headline = String(a[0] || s[0] || 'Saved note').replace(/^•\s*/, '');
    if (headline.length > 64) headline = headline.slice(0, 61) + '…';
    return headline;
  }

  function renderHistory() {
    var list = $('historyList');
    var history = getHistory();
    if (!history.length) {
      list.innerHTML = '<div class="history-empty">' + t('No saved notes yet.<br>Generate a note and press <b>Save to history</b>.') + '</div>';
      return;
    }
    var groups = [];
    var byKey = {};
    history.forEach(function (rec) {
      var key = rec.caseId || ('single-' + rec.id);
      if (!byKey[key]) { byKey[key] = { key: key, caseId: rec.caseId || '', records: [] }; groups.push(byKey[key]); }
      byKey[key].records.push(rec);
    });
    groups.forEach(function (g) {
      g.records.sort(function (a, b) { return String(a.savedAt).localeCompare(String(b.savedAt)); });
      g.latest = g.records[g.records.length - 1];
    });
    groups.sort(function (a, b) { return String(b.latest.savedAt).localeCompare(String(a.latest.savedAt)); });
    list.innerHTML = groups.map(function (g) {
      var recs = g.records;
      var latest = g.latest;
      var title = escapeHtml(scrubText(historyHeadline(latest)).text);
      var preview = String(((latest.sections && latest.sections.A) || [])[0] || ((latest.sections && latest.sections.S) || [])[0] || 'No content');
      if (/^(Saved note|No content)$/.test(preview)) preview = t(preview);
      var dateRange = recs.length > 1
        ? formatWhen(recs[0].savedAt) + ' → ' + formatWhen(latest.savedAt)
        : formatWhen(latest.savedAt);
      var visitsTxt = recs.length === 1 ? t('{n} visit', { n: 1 }) : t('{n} visits', { n: recs.length });
      var info = (g.caseId ? g.caseId + ' · ' : '') + visitsTxt +
        (latest.age ? ' · ' + latest.age + t(' y') : '') + ' · ' + dateRange;
      var visitRows = recs.map(function (r, i) {
        return '<div class="case-visit-row"><span>' + t('Visit') + ' ' + (i + 1) + ' · ' + escapeHtml(formatWhen(r.savedAt)) + '</span>' +
          '<span><button class="btn ghost sm" type="button" data-action="open" data-id="' + escapeHtml(r.id) + '">' + t('Open') + '</button> ' +
          '<button class="btn ghost sm danger" type="button" data-action="delete" data-id="' + escapeHtml(r.id) + '">' + t('Delete') + '</button></span></div>';
      }).join('');
      return (
        '<article class="history-item">' +
          '<h3>' + title + '</h3>' +
          '<div class="history-meta">' + escapeHtml(info) + '</div>' +
          '<p class="history-preview">' + escapeHtml(scrubText(preview).text) + '</p>' +
          '<div class="history-atts hidden" data-key="' + escapeHtml(g.key) + '"></div>' +
          '<div class="history-actions">' +
            '<button class="btn ghost" type="button" data-action="open" data-id="' + escapeHtml(latest.id) + '">' + t('Open latest') + '</button>' +
            (g.caseId ? '<button class="btn ghost" type="button" data-action="followup" data-case="' + escapeHtml(g.caseId) + '">' + t('Add follow-up') + '</button>' : '') +
            (g.caseId ? '<button class="btn ghost" type="button" data-action="case" data-case="' + escapeHtml(g.caseId) + '">' + t('Timeline & Ask') + '</button>' : '') +
            '<button class="btn ghost danger" type="button" data-action="delete-case" data-case="' + escapeHtml(g.key) + '">' + t('Delete case') + '</button>' +
          '</div>' +
          '<div class="case-visits">' + visitRows + '</div>' +
        '</article>'
      );
    }).join('');
    fillHistoryAttachments(list, groups);
  }

  var historyAttSeq = 0;

  function fillHistoryAttachments(list, groups) {
    var ids = [];
    groups.forEach(function (g) { g.records.forEach(function (r) { ids.push(r.id); }); });
    if (!ids.length) return;
    var seq = ++historyAttSeq;
    vaultGetByVisits(ids).then(function (map) {
      if (seq !== historyAttSeq) return;
      var slots = list.querySelectorAll('.history-atts');
      for (var i = 0; i < slots.length; i++) {
        var el = slots[i];
        var key = el.getAttribute('data-key');
        var group = null;
        for (var j = 0; j < groups.length; j++) if (groups[j].key === key) { group = groups[j]; break; }
        if (!group) continue;
        var atts = [];
        group.records.forEach(function (r) { (map[r.id] || []).forEach(function (a) { atts.push(a); }); });
        if (!atts.length) continue;
        el.innerHTML = '<div class="case-att-row">' + atts.map(function (a) { return attChipHtml(a); }).join('') + '</div>';
        el.classList.remove('hidden');
      }
    }).catch(function () {});
  }

  function deleteCase(key) {
    var removed = getHistory().filter(function (x) { return (x.caseId || ('single-' + x.id)) === key; });
    var history = getHistory().filter(function (x) { return (x.caseId || ('single-' + x.id)) !== key; });
    save(KEYS.history, history);
    removed.forEach(function (rec) { vaultDeleteByVisit(rec.id).catch(function () {}); });
    if (state.currentId && removed.some(function (x) { return x.id === state.currentId; })) {
      state.currentId = null;
      state.caseAttachments = [];
      state.visitVaultLoaded = false;
      renderAttachments();
    }
    updateHistoryCount();
    renderHistory();
    var code = getCode();
    if (code && typeof fetch === 'function' && /^https?:$/.test(location.protocol)) {
      removed.forEach(function (rec) {
        fetch('/api/notes?id=' + encodeURIComponent(rec.id) + '&code=' + encodeURIComponent(code), {
          method: 'DELETE',
          headers: { 'X-Device-Id': deviceId() }
        }).catch(function () {});
      });
    }
    toast(t('Case deleted'));
  }

  function openDrawer() {
    renderHistory();
    $('drawerBackdrop').classList.remove('hidden');
    $('historyDrawer').classList.remove('hidden');
    if (getCode()) refreshHistoryFromServer();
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
    $('patientLocation').value = rec.location || '';
    setCaseCode(rec.caseId || '');
    clearAttachments(true);
    if ($('noteLanguage')) {
      var langSel = rec.language || 'English';
      var hasOpt = Array.prototype.some.call($('noteLanguage').options, function (o) { return o.value === langSel; });
      $('noteLanguage').value = hasOpt ? langSel : 'English';
    }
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
    state.usage = rec.usage || null;
    guideSeq++;
    state.guide = rec.guide || null;
    state.guideLoading = false;
    state.guideError = '';
    state.activeTab = 'soap';
    closeDrawer();
    renderOutput();
    toast(t('Note loaded from history'));
    var openedId = rec.id;
    vaultGetByVisit(openedId).then(function (atts) {
      if (state.currentId !== openedId) return;
      state.caseAttachments = atts;
      state.visitVaultLoaded = true;
      renderAttachments();
    }).catch(function () {});
  }

  function sectionsWithBulletsFrom(s) {
    s = s || {};
    return { S: withBullets(s.S), O: withBullets(s.O), A: withBullets(s.A), P: withBullets(s.P) };
  }

  function deleteHistoryItem(id) {
    var history = getHistory().filter(function (x) { return x.id !== id; });
    save(KEYS.history, history);
    vaultDeleteByVisit(id).catch(function () {});
    if (state.currentId === id) {
      state.currentId = null;
      state.caseAttachments = [];
      state.visitVaultLoaded = false;
      renderAttachments();
    }
    updateHistoryCount();
    renderHistory();
    var code = getCode();
    if (code && typeof fetch === 'function' && /^https?:$/.test(location.protocol)) {
      fetch('/api/notes?id=' + encodeURIComponent(id) + '&code=' + encodeURIComponent(code), {
        method: 'DELETE',
        headers: { 'X-Device-Id': deviceId() }
      }).catch(function () {});
    }
    toast(t('Note deleted'));
  }

  function buildRecord() {
    scrubNotesField();
    var rawSections = currentSections();
    var sections = { S: [], O: [], A: [], P: [] };
    ['S', 'O', 'A', 'P'].forEach(function (k) {
      sections[k] = rawSections[k].map(function (x) { return scrubText(x).text; });
    });
    var hasContent = sections.S.length || sections.O.length || sections.A.length || sections.P.length;
    if (!hasContent) return null;
    return {
      id: state.currentId || newId(),
      savedAt: new Date().toISOString(),
      age: $('patientAge').value.trim(),
      visitType: $('visitType').value,
      location: locationValue(),
      caseId: caseCodeFromField() || newCaseCode(),
      language: languageValue(),
      notes: scrubText($('notesInput').value).text,
      demographics: state.demographics,
      engine: state.engine || null,
      guide: state.guide || null,
      sections: sections,
      usage: state.usage || null
    };
  }

  function upsertLocalHistory(rec) {
    var history = getHistory();
    var idx = -1;
    for (var i = 0; i < history.length; i++) if (history[i].id === rec.id) { idx = i; break; }
    if (idx >= 0) history[idx] = rec; else history.unshift(rec);
    save(KEYS.history, history);
    state.currentId = rec.id;
    setCaseCode(rec.caseId || '');
    updateHistoryCount();
    renderHistory();
    return idx;
  }

  /* Code holders: notes are kept on the server too, so they survive a cleared browser or a new device. */
  function pushNoteToServer(rec) {
    var code = getCode();
    if (!code || !rec || typeof fetch !== 'function' || !/^https?:$/.test(location.protocol)) return;
    fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': code, 'X-Device-Id': deviceId() },
      body: JSON.stringify(rec)
    }).catch(function () {});
  }

  function autoSaveToAccount() {
    if (!planActive() || !state.parsed) return;
    var rec = buildRecord();
    if (!rec) return;
    upsertLocalHistory(rec);
    pushNoteToServer(rec);
    syncVaultForRecord(rec);
  }

  function refreshHistoryFromServer() {
    var code = getCode();
    if (!code || typeof fetch !== 'function' || !/^https?:$/.test(location.protocol)) return Promise.resolve();
    return fetch('/api/notes?code=' + encodeURIComponent(code) + '&device=' + encodeURIComponent(deviceId()), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.notes)) return;
        var serverNotes = d.notes;
        var ids = {};
        serverNotes.forEach(function (n) { if (n && n.id) ids[n.id] = true; });
        var localOnly = getHistory().filter(function (n) { return n && n.id && !ids[n.id]; });
        var merged = serverNotes.concat(localOnly);
        merged.sort(function (a, b) { return String(b.savedAt || '').localeCompare(String(a.savedAt || '')); });
        save(KEYS.history, merged);
        updateHistoryCount();
        renderHistory();
      }).catch(function () {});
  }

  /* ---------- longitudinal cases: timeline + ask about the case ---------- */

  function caseRecords(caseId) {
    return getHistory().filter(function (x) { return x.caseId === caseId; })
      .sort(function (a, b) { return String(a.savedAt).localeCompare(String(b.savedAt)); });
  }

  function caseSectionsText(rec, keys) {
    var out = [];
    (keys || ['S', 'O', 'A', 'P']).forEach(function (k) {
      var arr = (rec.sections && rec.sections[k]) || [];
      arr.forEach(function (x) { out.push(scrubText(x).text.replace(/^•\s*/, '')); });
    });
    return out.filter(Boolean);
  }

  function buildCaseContext(records) {
    var lines = ['De-identified case timeline (' + records.length + ' visit(s), oldest first).'];
    records.forEach(function (rec, i) {
      var when = formatWhen(rec.savedAt);
      var a = caseSectionsText(rec, ['A']);
      var s = caseSectionsText(rec, ['S']);
      var p = caseSectionsText(rec, ['P']);
      var o = caseSectionsText(rec, ['O']);
      lines.push('');
      lines.push('Visit ' + (i + 1) + ' — ' + when + ' (' + (rec.visitType || 'Visit') + (rec.age ? ', age ' + rec.age : '') + ')');
      if (s.length) lines.push('Subjective: ' + s.join('; '));
      if (o.length) lines.push('Objective: ' + o.join('; '));
      if (a.length) lines.push('Assessment: ' + a.join('; '));
      if (p.length) lines.push('Plan: ' + p.join('; '));
    });
    var text = scrubText(lines.join('\n')).text;
    return text.length > 12000 ? text.slice(-12000) : text;
  }

  function priorCaseContext() {
    var code = caseCodeFromField();
    if (!code) return '';
    var recs = caseRecords(code).filter(function (r) { return r.id !== state.currentId; });
    return recs.length ? scrubText(buildCaseContext(recs)).text : '';
  }

  /* Built-in fallback carry-forward: latest prior visit's Assessment/Plan items not already present. */
  function mergePriorIntoParsed(parsed) {
    var code = caseCodeFromField();
    if (!code || !parsed || !parsed.sections) return;
    var recs = caseRecords(code).filter(function (r) { return r.id !== state.currentId; });
    if (!recs.length) return;
    var latest = recs[recs.length - 1];
    ['A', 'P'].forEach(function (k) {
      var have = {};
      (parsed.sections[k] || []).forEach(function (x) { have[String(x).replace(/^•\s*/, '').trim().toLowerCase()] = true; });
      caseSectionsText(latest, [k]).forEach(function (item) {
        if (!have[item.trim().toLowerCase()]) parsed.sections[k].push('• ' + item);
      });
    });
  }

  function localCaseAnswer(question, records) {
    var stop = { what: 1, when: 1, were: 1, was: 1, this: 1, that: 1, with: 1, from: 1, about: 1, patient: 1 };
    var words = String(question || '').toLowerCase().match(/[a-z0-9][a-z0-9\-]{2,}/g) || [];
    var keys = words.filter(function (w) { return w.length > 3 && !stop[w]; });
    var hits = [];
    records.forEach(function (rec) {
      caseSectionsText(rec).forEach(function (line) {
        var hay = line.toLowerCase();
        var score = 0;
        keys.forEach(function (k) { if (hay.indexOf(k) >= 0) score++; });
        if (score) hits.push({ score: score, when: formatWhen(rec.savedAt), line: line });
      });
    });
    if (!hits.length) {
      return t('Not stated in the notes. Connect Gemini (AI settings / server key) to ask about this case, or check the timeline above.');
    }
    hits.sort(function (a, b) { return b.score - a.score; });
    return t('From the notes (built-in search — connect Gemini for a fuller answer):') + '\n' +
      hits.slice(0, 6).map(function (h) { return '- [' + h.when + '] ' + h.line; }).join('\n');
  }

  function attChipHtml(a, rec) {
    var thumb = a.kind === 'image' && a.previewUrl
      ? '<img class="case-att-thumb" src="' + a.previewUrl + '" alt="">'
      : '<span class="att-icon ' + (a.kind === 'document' ? 'pdf' : 'img') + '">' + (a.kind === 'document' ? 'PDF' : 'IMG') + '</span>';
    return '<span class="case-att-chip">' +
      '<button class="case-att-btn" type="button" data-att-view="' + escapeHtml(a.id) + '" title="' + escapeHtml(t('View attachment')) + '">' + thumb +
      '<span class="case-att-name">' + escapeHtml(a.name) + '</span></button>' +
      (rec ? '<button class="att-remove" type="button" data-att-del="' + escapeHtml(a.id) + '" data-visit="' + escapeHtml(rec.id) + '" aria-label="' + escapeHtml(t('Remove attachment')) + '">×</button>' : '') +
      '</span>';
  }

  function caseAttachmentRow(rec, atts) {
    if (!atts || !atts.length) return '';
    return '<div class="case-att-row">' + atts.map(function (a) { return attChipHtml(a, rec); }).join('') + '</div>';
  }

  function renderCaseTimeline(records, attMap) {
    $('caseTimeline').innerHTML = records.map(function (rec, i) {
      var a = caseSectionsText(rec, ['A']);
      var s = caseSectionsText(rec, ['S']);
      var p = caseSectionsText(rec, ['P']);
      var headline = escapeHtml(scrubText(a[0] || s[0] || 'Saved note').text);
      var plan = p.length ? '<div class="case-plan">' + escapeHtml(p.join(' · ')) + '</div>' : '';
      return '<div class="case-visit"><div class="case-visit-head">' + t('Visit') + ' ' + (i + 1) + ' · ' +
        escapeHtml(formatWhen(rec.savedAt)) + '</div><div class="case-visit-title">' + headline + '</div>' + plan +
        caseAttachmentRow(rec, attMap && attMap[rec.id]) + '</div>';
    }).join('');
  }

  function openCase(caseId) {
    var records = caseRecords(caseId);
    if (!records.length) return;
    activeCaseId = caseId;
    var first = records[0];
    var desc = [first.age ? first.age + t(' y') : '', records.length === 1 ? t('{n} visit', { n: 1 }) : t('{n} visits', { n: records.length })]
      .filter(Boolean).join(' · ');
    $('caseTitle').textContent = caseId + (desc ? ' — ' + desc : '');
    $('caseAskAnswer').textContent = '';
    renderCaseTimeline(records, {});
    $('caseModal').classList.remove('hidden');
    vaultGetByVisits(records.map(function (r) { return r.id; })).then(function (map) {
      if (activeCaseId === caseId) renderCaseTimeline(caseRecords(caseId), map);
    }).catch(function () {});
  }

  function refreshCaseTimeline() {
    if (!activeCaseId) return;
    var caseId = activeCaseId;
    vaultGetByVisits(caseRecords(caseId).map(function (r) { return r.id; })).then(function (map) {
      if (activeCaseId === caseId) renderCaseTimeline(caseRecords(caseId), map);
    }).catch(function () {});
  }

  /* ---------- attachment viewer (files kept with a case visit) ---------- */

  var viewerBlobUrl = '';

  function dataUrlToBlobUrl(dataUrl) {
    try {
      var s = String(dataUrl || '');
      var comma = s.indexOf(',');
      if (comma < 0) return '';
      var head = s.slice(0, comma);
      var body = s.slice(comma + 1);
      var mimeMatch = /^data:([^;,]+)/.exec(head);
      var mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      var raw = /;base64/i.test(head) ? atob(body) : decodeURIComponent(body);
      var bytes = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch (e) { return ''; }
  }

  function openAttViewer(attId) {
    var att = vaultRuntime[attId];
    if (!att) return;
    if (viewerBlobUrl) { try { URL.revokeObjectURL(viewerBlobUrl); } catch (e) {} viewerBlobUrl = ''; }
    $('attViewerTitle').textContent = att.name || t('Attachment');
    var kindLabel = att.kind === 'document' ? 'PDF' : t('Image');
    $('attViewerMeta').textContent = kindLabel + ' · ' + formatBytes(att.size || 0) + ' · ' + t('stored in this browser with this visit');
    var body = $('attViewerBody');
    if (att.kind === 'image' && att.previewUrl) {
      body.innerHTML = '<img class="att-viewer-img" src="' + att.previewUrl + '" alt="' + escapeHtml(att.name || '') + '">';
    } else {
      body.innerHTML = '<p class="att-viewer-note">' + escapeHtml(t('No preview here — open or download this file to view it.')) + '</p>';
    }
    viewerBlobUrl = dataUrlToBlobUrl(att.data);
    var openBtn = $('attViewerOpen');
    var dlBtn = $('attViewerDownload');
    if (viewerBlobUrl) {
      openBtn.href = viewerBlobUrl;
      openBtn.classList.remove('hidden');
      dlBtn.href = viewerBlobUrl;
      dlBtn.setAttribute('download', att.name || 'attachment');
      dlBtn.classList.remove('hidden');
    } else {
      openBtn.classList.add('hidden');
      dlBtn.classList.add('hidden');
    }
    $('attViewerModal').classList.remove('hidden');
  }

  function closeAttViewer() {
    var m = $('attViewerModal');
    if (m) m.classList.add('hidden');
    if (viewerBlobUrl) { try { URL.revokeObjectURL(viewerBlobUrl); } catch (e) {} viewerBlobUrl = ''; }
    if ($('attViewerBody')) $('attViewerBody').innerHTML = '';
  }

  function removeVaultAttachment(attId, visitId) {
    vaultDeleteRecord(attId).catch(function () {});
    delete vaultRuntime[attId];
    if (state.currentId === visitId) {
      state.caseAttachments = state.caseAttachments.filter(function (a) { return a.id !== attId; });
      renderAttachments();
    }
    refreshCaseTimeline();
    if ($('historyDrawer') && !$('historyDrawer').classList.contains('hidden')) renderHistory();
    toast(t('Attachment removed'));
  }

  function closeCaseModal() {
    var m = $('caseModal');
    if (m) m.classList.add('hidden');
    activeCaseId = null;
  }

  function startFollowUp(codeArg) {
    var code = codeArg || activeCaseId;
    if (!code) return;
    setCaseCode(code);
    var vt = $('visitType');
    if (vt) vt.value = 'Follow-up';
    $('notesInput').value = '';
    grow($('notesInput'));
    clearAttachments(true);
    showPrivacyNote(0);
    guideSeq++;
    state.parsed = null;
    state.currentId = null;
    state.guide = null;
    state.guideLoading = false;
    state.guideError = '';
    closeCaseModal();
    closeDrawer();
    renderOutput();
    $('notesInput').focus();
    toast(t('Type only what changed for {code} — previous visits are included automatically.', { code: code }), 5000);
  }

  async function askAboutCase() {
    var qEl = $('caseAskInput');
    var question = qEl.value.trim();
    if (!question) { toast(t('Type a question about this case first')); return; }
    var records = caseRecords(activeCaseId);
    if (!records.length) return;
    var btn = $('caseAskBtn');
    btn.disabled = true;
    $('caseAskAnswer').textContent = t('Asking…');
    try {
      var context = buildCaseContext(records);
      var meta = { language: languageValue() };
      var engine = resolveEngine();
      var answer = null;
      if (engine && engine.mode === 'server' && AI && AI.askViaServer) {
        answer = (await AI.askViaServer({ question: question, context: context, meta: meta })).answer;
        refreshTrial();
      } else if (engine && engine.mode === 'browser' && AI && AI.ask) {
        answer = (await AI.ask({ apiKey: engine.key, model: engine.model, question: question, context: context, meta: meta })).answer;
      }
      $('caseAskAnswer').textContent = answer || localCaseAnswer(question, records);
    } catch (err) {
      if (err && err.code === 'trial-exhausted') {
        toast(t('You have used all {n} free notes — this demo trial is complete.', { n: FREE_LIMIT }), 6000);
        refreshTrial();
        $('caseAskAnswer').textContent = t('Demo trial complete — asking is turned off, but your saved case timeline stays here.');
      } else if (isPlanError(err)) {
        refreshTrial();
        $('caseAskAnswer').textContent = t(err.message || 'Access codes are not available right now — try again in a minute.');
      } else {
        $('caseAskAnswer').textContent = (err && err.message) || t('Could not answer right now — try again.');
      }
    } finally {
      btn.disabled = false;
    }
  }

  function saveToHistory() {
    if (!state.parsed) return;
    var rec = buildRecord();
    if (!rec) { toast(t('Nothing to save yet')); return; }
    var caseExisted = getHistory().some(function (x) { return x.caseId === rec.caseId && x.id !== rec.id; });
    var idx = upsertLocalHistory(rec);
    syncVaultForRecord(rec);
    if (idx >= 0) toast(t('Note updated in history'));
    else if (caseExisted) toast(t('Saved as a new visit under {code} — next time, type only what changed.', { code: rec.caseId }), 5000);
    else toast(t('Saved — your case code is {code}. Reuse it next visit and type only what changed.', { code: rec.caseId }), 6000);
    if (getCode()) pushNoteToServer(rec);
  }

  /* ---------- examples ---------- */

  /* Guided first-run sample: Visit 1 already saved under CASE-DEMO, form ready for its follow-up. */
  function loadSampleCase() {
    var history = getHistory().filter(function (r) { return r.caseId !== 'CASE-DEMO'; });
    history.unshift({
      id: 'demo-visit1',
      caseId: 'CASE-DEMO',
      savedAt: new Date().toISOString(),
      age: '34', visitType: 'New visit', location: '', language: 'English',
      notes: '34F sore throat 3 days, fever 38.4, no cough. BP 118/76 HR 88 temp 38.4. Throat red, no exudate. Likely viral pharyngitis. Paracetamol 500mg prn, fluids, review if fever persists beyond 3 days.',
      demographics: { age: '34', sex: 'female' },
      engine: { engine: 'demo' },
      guide: null,
      sections: {
        S: ['Sore throat for 3 days', 'Fever 38.4', 'No cough'],
        O: ['BP 118/76, HR 88, Temp 38.4', 'Throat red, no exudate'],
        A: ['Likely viral pharyngitis'],
        P: ['Paracetamol 500mg prn', 'Fluids', 'Review if fever persists beyond 3 days']
      }
    });
    save(KEYS.history, history);
    updateHistoryCount();
    renderHistory();

    $('patientAge').value = '34';
    $('visitType').value = 'Follow-up';
    $('patientLocation').value = '';
    setCaseCode('CASE-DEMO');
    $('notesInput').value = 'Fever gone today, throat pain much better, mild cough remains. Continue paracetamol 500mg twice daily for 3 days, fluids, review if fever returns.';
    grow($('notesInput'));
    clearAttachments(true);
    showPrivacyNote(0);
    guideSeq++;
    state.parsed = null;
    state.currentId = null;
    state.guide = null;
    state.guideLoading = false;
    state.guideError = '';
    renderOutput();
    $('notesInput').focus();
    toast(t('Sample Visit 1 saved under CASE-DEMO — edit the follow-up notes and press Generate'), 6000);
  }

  function loadExample(key) {
    var ex = P.EXAMPLES[key];
    if (!ex) return;
    $('patientAge').value = ex.age;
    $('visitType').value = ex.visitType;
    $('patientLocation').value = ex.location || '';
    setCaseCode('');
    $('notesInput').value = ex.notes;
    grow($('notesInput'));
    clearAttachments(true);
    showPrivacyNote(0);
    toast(t('Example loaded — press Generate notes'));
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
      if (!copy.caseId) { copy.caseId = newCaseCode(); recChanged = true; }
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

  /* ---------- interface language ---------- */

  function applyLanguage(lang) {
    if (!I18N) return;
    lang = I18N.LANGS[lang] ? lang : 'en';
    I18N.setLang(lang);
    I18N.applyStatic(lang);
    var sel = $('uiLang');
    if (sel && sel.value !== lang) sel.value = lang;
    updateTrialUi();
    updateAiUi();
    updateOutputEngine();
    renderAttachments();
    renderHistory();
    if ($('guideBody')) renderGuide();
    if (lastPrivacyCount !== null) showPrivacyNote(lastPrivacyCount);
    if (state.parsed) updateLetters();
  }

  /* ---------- "Have a code?" row ---------- */

  function showCodeMsg(msg) {
    var el = $('codeMsg');
    if (el) el.textContent = msg || '';
  }

  function toggleCodeRow(show) {
    var row = $('codeRow');
    if (!row) return;
    var on = show === undefined ? row.classList.contains('hidden') : show;
    row.classList.toggle('hidden', !on);
    if (on) {
      var inp = $('codeInput');
      if (inp) { inp.value = getCode(); inp.focus(); }
      showCodeMsg('');
    }
  }

  function applyCodeFromInput() {
    var inp = $('codeInput');
    var code = String((inp && inp.value) || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) { showCodeMsg(t('Type the code you were given.')); if (inp) inp.focus(); return Promise.resolve(); }
    var btn = $('codeApply');
    if (btn) btn.disabled = true;
    showCodeMsg(t('Checking…'));
    var url = '/api/trial?code=' + encodeURIComponent(code) + '&device=' + encodeURIComponent(deviceId());
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (x) {
      if (btn) btn.disabled = false;
      var d = (x && x.d) || {};
      if (x.ok && d.plan === 'code') {
        setCode(code);
        serverPlan = d;
        serverTrial = null;
        toggleCodeRow(false);
        if (inp) inp.value = '';
        showCodeMsg('');
        updateTrialUi();
        toast(t('Unlimited notes on — saved to your account'), 4500);
        refreshHistoryFromServer();
        return;
      }
      showCodeMsg(t(d.error || 'That code is not valid. Check it for typos, or message me.'));
    }).catch(function () {
      if (btn) btn.disabled = false;
      showCodeMsg(t('Access codes are not available right now — try again in a minute.'));
    });
  }

  /* ---------- event wiring ---------- */

  function init() {
    if (I18N) {
      var initialLang = I18N.getLang();
      I18N.applyStatic(initialLang);
      var langSel = $('uiLang');
      if (langSel) {
        langSel.value = initialLang;
        langSel.addEventListener('change', function () { applyLanguage(langSel.value); });
      }
    }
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
    $('wordBtn').addEventListener('click', function () { downloadWord('tab'); });
    $('xlsxBtn').addEventListener('click', downloadExcel);
    $('printBtn').addEventListener('click', openPrintModal);
    $('closePrintBtn').addEventListener('click', closePrintModal);
    $('printModal').addEventListener('click', function (e) { if (e.target === this) closePrintModal(); });
    $('scopeTabBtn').addEventListener('click', function () { setScope('tab'); });
    $('scopeAllBtn').addEventListener('click', function () { setScope('all'); });
    $('closeCopyBtn').addEventListener('click', closeCopyModal);
    $('copyFallbackCloseBtn').addEventListener('click', closeCopyModal);
    $('copyModal').addEventListener('click', function (e) { if (e.target === this) closeCopyModal(); });
    $('copySelectBtn').addEventListener('click', function () {
      var ta = $('copyFallbackText');
      ta.focus();
      ta.select();
      toast(t('Selected — press Ctrl+C (or ⌘C) to copy'));
    });
    $('saveBtn').addEventListener('click', saveToHistory);
    var sampleBtn = $('sampleCaseBtn');
    if (sampleBtn) sampleBtn.addEventListener('click', loadSampleCase);

    // Print/Export modal buttons
    $('doPdfBtn').addEventListener('click', function () {
      var scope = currentScope();
      downloadPdf(scope);
      closePrintModal();
    });

    $('doWordBtn').addEventListener('click', function () {
      var scope = currentScope();
      downloadWord(scope);
      closePrintModal();
    });

    $('doXlsxBtn').addEventListener('click', function () {
      closePrintModal();
      downloadExcel();
    });

    $('doPrintBtn').addEventListener('click', function () {
      var scope = currentScope();
      closePrintModal();
      printPreview(scope);
    });

    $('doCopyBtn').addEventListener('click', function () {
      var scope = currentScope();
      closePrintModal();
      copyPrintScope(scope);
    });

    $('historyBtn').addEventListener('click', openDrawer);
    $('closeDrawerBtn').addEventListener('click', closeDrawer);
    $('drawerBackdrop').addEventListener('click', closeDrawer);
    $('historyList').addEventListener('click', function (e) {
      var view = e.target.closest ? e.target.closest('[data-att-view]') : null;
      if (view) { openAttViewer(view.getAttribute('data-att-view')); return; }
      var btn = e.target.closest ? e.target.closest('button[data-action]') : null;
      if (!btn) return;
      var id = btn.getAttribute('data-id');
      if (btn.getAttribute('data-action') === 'open') openHistoryItem(id);
      else if (btn.getAttribute('data-action') === 'case') openCase(btn.getAttribute('data-case'));
      else if (btn.getAttribute('data-action') === 'followup') startFollowUp(btn.getAttribute('data-case'));
      else if (btn.getAttribute('data-action') === 'delete') deleteHistoryItem(id);
      else if (btn.getAttribute('data-action') === 'delete-case') deleteCase(btn.getAttribute('data-case'));
    });

    $('closeCaseBtn').addEventListener('click', closeCaseModal);
    $('caseModal').addEventListener('click', function (e) { if (e.target === this) closeCaseModal(); });
    $('caseTimeline').addEventListener('click', function (e) {
      var view = e.target.closest ? e.target.closest('[data-att-view]') : null;
      if (view) { openAttViewer(view.getAttribute('data-att-view')); return; }
      var del = e.target.closest ? e.target.closest('[data-att-del]') : null;
      if (del) removeVaultAttachment(del.getAttribute('data-att-del'), del.getAttribute('data-visit'));
    });
    if ($('outputAttachments')) {
      $('outputAttachments').addEventListener('click', function (e) {
        var view = e.target.closest ? e.target.closest('[data-att-view]') : null;
        if (view) openAttViewer(view.getAttribute('data-att-view'));
      });
    }
    $('closeAttViewerBtn').addEventListener('click', closeAttViewer);
    $('attViewerCloseBtn').addEventListener('click', closeAttViewer);
    $('attViewerModal').addEventListener('click', function (e) { if (e.target === this) closeAttViewer(); });
    $('caseAskBtn').addEventListener('click', askAboutCase);
    $('caseFollowBtn').addEventListener('click', function () { startFollowUp(); });
    $('caseAskInput').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); askAboutCase(); }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!$('attViewerModal').classList.contains('hidden')) { closeAttViewer(); return; }
        closePrintModal(); closeCopyModal(); closeDrawer(); closeAiModal(); toggleCodeRow(false); closeCaseModal();
      }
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

    if ($('codeBtn')) {
      $('codeBtn').addEventListener('click', function () { toggleCodeRow(); });
      $('codeApply').addEventListener('click', applyCodeFromInput);
      $('codeCancel').addEventListener('click', function () { toggleCodeRow(false); showCodeMsg(''); });
      $('codeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyCodeFromInput(); } });
    }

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
    try { localStorage.removeItem('chartcadet.plan.v1'); } catch (e) {}
    updateTrialUi();
    if (overHttp) refreshTrial().then(function () { if (getCode()) refreshHistoryFromServer(); });
    updateHistoryCount();
    renderHistory();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
