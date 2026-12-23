/* ChartCadet note parser — turns rough clinical notes into structured sections.
   Works in the browser (window.ChartParser) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChartParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LABELS = {
    subjective: 'S', s: 'S', hpi: 'S', history: 'S', cc: 'S',
    objective: 'O', o: 'O', exam: 'O', examination: 'O', oex: 'O', 'o/e': 'O', vitals: 'O', investigations: 'O',
    assessment: 'A', a: 'A', impression: 'A', dx: 'A', diagnosis: 'A', diagnoses: 'A',
    plan: 'P', p: 'P', rx: 'P', management: 'P', treatment: 'P', advice: 'P'
  };

  var VITALS_RE = /\b(bp|blood pressure|hr|heart rate|pulse|temp|temperature|spo2|sats?|o2 sat|rr|respiratory rate|weight|wt|height|ht|bmi|rbg|grbs|glucose|hba1c|a1c|ldl|hdl|tsh|creatinine|hemoglobin|haemoglobin|hb|wbc|platelets?|inr|psa|esr|crp)\b\s*(?:[:=]|is|of)?\s*\d/i;

  var O_RES = [
    /\b(on exam(?:ination)?|physical exam(?:ination)?|examination|inspection|palpation|auscultation)\b/i,
    /\bexam\b/i,
    /\b(chest (?:is )?clear|clear (?:lungs|chest)|lungs? (?:are )?clear|no (?:wheez\w*|crackl\w*|crepitations?|added sounds))\b/i,
    /\b(wheez\w*|crackles|crepitations?|rhonchi|murmur|gallop|s1 s2|heart sounds|jvp)\b/i,
    /\b(tender(?:ness)?|rebound|guarding|organomegaly|hepatomegaly|splenomegaly|soft abdomen|abdomen (?:is )?(?:soft|distended))\b/i,
    /\b(erythema|exudate|swelling|edema|oedema|rash|lymphadenopathy|cyanosis|clubbing|icterus|jaundice|pallor|diaphoretic|anxious|ill-looking|distressed|no ulcers?)\b/i,
    /\b(alert|oriented|gcs|no focal (?:neuro )?deficit|neuro (?:exam )?(?:normal|intact)|foot exam (?:normal|intact))\b/i,
    /\b(throat (?:is )?red|red throat|redness|tonsils? (?:are )?(?:red|swollen|enlarged|normal)|bulging|effusion)\b/i,
    /\b(ecg|ekg|x-?ray|ultrasound|ct scan|mri|labs?|urinalysis|dipstick)\b.*\b(done|show(?:s|ed)?|reveal(?:s|ed)?|performed|normal|abnormal|negative|positive)\b/i,
    /\b(st elevation|st depression|t wave inversion|q waves?|sinus rhythm|afib|atrial fibrillation)\b/i
  ];

  var A_RES = [
    /\b(dx|diagnosis|diagnosed with|impression|assessment|likely|probable|probably|consistent with|suggestive of|suggests?|differential|rule out|r\/o|suspect\w*|most likely|working diagnosis)\b/i
  ];

  var P_RES = [
    /\b(rx|prescrib\w*|start(?:ing)?|begin|initiate|continue|stop|hold|add|switch|increase|decrease|titrate)\b/i,
    /\b(tab|cap|capsule|syrup|sachet|inhaler|nebuli[sz]er|injection|ointment|cream|drops|spray)\b/i,
    /\b\d+(?:\.\d+)?\s?(mg|mcg|g|ml|units?|iu)\b/i,
    /\b(tds|bd|bid|od|qd|qid|qhs|prn|stat|sos|nocte|mane|po|iv|im|sc|sl|orally|sublingual)\b/i,
    /\b(advise[ds]?|advice|recommend\w*|follow[- ]?up|f\/u|review\s+(?:in|at|after|with|by|if|when|next|on|results?)|return (?:if|in)|come back|refer(?:ral)?|order(?:ed)?|repeat|investigat\w*|monitor|educat\w*|counsel\w*|reassure[ds]?|rest|fluids?|hydrat\w*|avoid|admit|discharge|activate|book|schedule|check|test(?:s|ing)?|cbc|x-?ray|ecg|ekg|ultrasound|scan|mri|ct|hba1c|lipid profile|lft|rft|rbs|urine)\b/i
  ];

  // Strong plan cues: once seen in a sentence, following unclassified items inherit "Plan".
  var P_STICKY_RE = /\b(rx|prescrib\w*|start(?:ing)?|begin|initiate|continue|stop|add|switch|titrate|advise[ds]?|recommend\w*|refer(?:ral)?|repeat|order(?:ed)?|admit|discharge|activate|follow[- ]?up|review\s+(?:in|at|after|with|by|if|when|next|on))\b/i;

  var DEMO_RE = /^(\d{1,3})\s*(m|f|male|female)\b[\s,:-]*/i;

  function cleanText(raw) {
    return String(raw || '')
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  /* Ignore the privacy filter's redaction markers (e.g. "[name removed]") when structuring notes. */
  function dropMarkers(s) {
    return String(s || '')
      .replace(/(?:\s+(?:for|of|by|with|from|to|named|called))?\s*\[(?:[a-z ]*removed)\]/gi, ' ')
      .replace(/\s+/g, ' ');
  }

  function cleanMarkers(s) {
    return dropMarkers(s)
      .replace(/^[\s,;:\-\u2013\u2014]+/, '')
      .replace(/\s+([,.;:])/g, '$1')
      .trim();
  }

  /* Pull age/sex out of free text, e.g. "34F", "52-year-old male", "female, 28". */
  function detectDemographics(raw) {
    var text = cleanText(raw);
    var m = text.match(/\b(\d{1,3})[\s-]*(?:y\/o|yo|yrs?\.?|years?)[\s-]*(?:old)?[\s,]*(male|female|m|f)\b/i) ||
            text.match(/\b(\d{1,3})\s*(male|female|m|f)\b/i) ||
            text.match(/\b(male|female)\s*,?\s*(\d{1,3})\b/i);
    if (!m) return { age: '', sex: '' };
    var age, sexToken;
    if (/^(male|female)$/i.test(m[1])) { age = m[2]; sexToken = m[1]; }
    else { age = m[1]; sexToken = m[2]; }
    return { age: age, sex: /^m/i.test(sexToken) ? 'male' : 'female' };
  }

  function titleCaseFirst(s) {
    if (!s) return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function stripTrailingPunct(s) {
    return s.replace(/[\s.]+$/, '');
  }

  function normalizeClause(s) {
    return titleCaseFirst(stripTrailingPunct(s.trim()).replace(/\s+/g, ' '));
  }

  function scoreClause(clause) {
    var scores = { S: 0, O: 0, A: 0, P: 0 };
    if (VITALS_RE.test(clause)) scores.O += 3;
    var i;
    for (i = 0; i < O_RES.length; i++) if (O_RES[i].test(clause)) { scores.O += 2; break; }
    for (i = 0; i < A_RES.length; i++) if (A_RES[i].test(clause)) { scores.A += 2; break; }
    for (i = 0; i < P_RES.length; i++) if (P_RES[i].test(clause)) scores.P += 1;
    // A clause that is only a section word (e.g. "Plan") is not content.
    if (/^(plan|assessment|impression|objective|subjective|exam(?:ination)?|dx|rx)$/i.test(clause.replace(/[:.\-]+$/, '').trim())) {
      return { best: null, scores: scores };
    }
    var best = 'S', max = 0;
    ['S', 'O', 'A', 'P'].forEach(function (k) {
      if (scores[k] > max) { max = scores[k]; best = k; }
    });
    return { best: max > 0 ? best : null, scores: scores };
  }

  function splitItems(sentence) {
    return sentence
      .split(/[,;]+/)
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  function parseNotes(raw, meta) {
    meta = meta || {};
    var text = cleanText(raw);
    var sections = { S: [], O: [], A: [], P: [] };
    var demographics = { age: '', sex: '' };
    var seen = {};

    function push(section, clause) {
      var norm = normalizeClause(clause);
      if (!norm) return;
      // Drop standalone filler words.
      if (/^(patient|pt|presents?|presenting|complains?|c\/o|with|and|also|then|today|now|well|ok|okay)$/i.test(norm)) return;
      var key = section + '|' + norm.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      sections[section].push('• ' + norm);
    }

    text.split(/\n+/).forEach(function (rawLine) {
      var line = cleanMarkers(rawLine.trim());
      if (!line) return;

      // Split into sentences on full stops followed by whitespace, never on decimals like 38.4.
      var sentences = line.split(/\.\s+/);

      sentences.forEach(function (sentence) {
        sentence = cleanMarkers(sentence);
        if (!sentence) return;

        // Explicit label at the start of the sentence, e.g. "Impression: ...".
        var label = null;
        var m = sentence.match(/^([a-z\/]{1,12})\s*[:\-]\s*/i);
        if (m && LABELS[m[1].toLowerCase()]) {
          label = LABELS[m[1].toLowerCase()];
          sentence = sentence.slice(m[0].length);
        }

        // Pull "Age/Sex" out of the very first clause, e.g. "34F sore throat".
        var dm = sentence.match(DEMO_RE);
        if (dm && !demographics.age) {
          demographics.age = dm[1];
          demographics.sex = /^m/i.test(dm[2]) ? 'male' : 'female';
          sentence = sentence.slice(dm[0].length);
        }

        var sticky = label;
        splitItems(sentence).forEach(function (item) {
          if (!item || item === '.' || item === '-') return;
          if (label) {
            push(label, item);
            return;
          }
          var sc = scoreClause(item);
          if (sc.best) {
            push(sc.best, item);
            if (sc.best === 'P' && P_STICKY_RE.test(item) && sc.scores.P >= 2) sticky = 'P';
          } else if (sticky) {
            push(sticky, item);
          } else {
            push('S', item);
          }
        });
      });
    });

    // Respect explicit form fields; fall back to what we found in the text.
    var age = meta.age || demographics.age;
    var sex = demographics.sex;
    if (meta.age && /^\d+$/.test(String(meta.age))) age = String(meta.age);

    return {
      sections: sections,
      demographics: { age: age, sex: sex },
      isEmpty: !sections.S.length && !sections.O.length && !sections.A.length && !sections.P.length
    };
  }

  /* ---------- formatting ---------- */

  function sexWord(sex) {
    return sex === 'male' ? 'male' : sex === 'female' ? 'female' : '';
  }

  /* ChartCadet never stores or prints a patient name. Notes are always de-identified;
     the header carries only age and sex. */
  function patientLine(meta, parsed) {
    var age = parsed.demographics.age;
    var sex = sexWord(parsed.demographics.sex);
    var bits = [];
    if (age) bits.push(age + ' years');
    if (sex) bits.push(sex);
    return bits.length ? bits.join(', ') : 'De-identified patient';
  }

  function formatDate(d) {
    if (!(d instanceof Date)) d = new Date(d);
    if (isNaN(d.getTime())) d = new Date();
    try {
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch (e) {
      return d.toDateString();
    }
  }

  function plain(items) {
    return items.map(function (x) { return x.replace(/^•\s*/, ''); });
  }

  function joinSentence(items) {
    var list = plain(items);
    if (!list.length) return '';
    var out = list.join('; ');
    return out.charAt(0).toUpperCase() + out.slice(1) + '.';
  }

  function asProse(items) {
    return plain(items).join('; ');
  }

  function formatSoap(parsed, meta) {
    meta = meta || {};
    var s = parsed.sections;
    function block(title, items) {
      return '\n' + title + '\n' + (items.length ? items.join('\n') : '• Not documented') + '\n';
    }
    return (
      'SOAP NOTE\n' +
      'Patient: ' + patientLine(meta, parsed) + '\n' +
      'Visit: ' + (meta.visitType || 'New visit') + '\n' +
      'Date: ' + formatDate(meta.date || new Date()) + '\n' +
      block('SUBJECTIVE', s.S) +
      block('OBJECTIVE', s.O) +
      block('ASSESSMENT', s.A) +
      block('PLAN', s.P)
    ).trim() + '\n';
  }

  function formatReferral(parsed, meta) {
    meta = meta || {};
    var s = parsed.sections;
    var ago = parsed.demographics.age ? parsed.demographics.age + '-year-old ' : '';
    var sex = sexWord(parsed.demographics.sex);
    var who = (ago + (sex || 'patient')).trim();
    if (!parsed.demographics.age && !sex) who = 'this patient';
    var reason = plain(s.A)[0] || plain(s.O)[0] || 'further evaluation';
    reason = reason.replace(/^(likely|probable|probably|impression|assessment|diagnosis|dx|suspected)\s*[:\-]?\s*/i, '');

    var lines = [];
    lines.push(formatDate(meta.date || new Date()));
    lines.push('');
    lines.push('Dear Colleague,');
    lines.push('');
    lines.push('Re: ' + who);
    lines.push('');
    lines.push('Thank you for seeing this patient. I am referring them for further evaluation of: ' + reason + '.');
    lines.push('');
    if (s.S.length) {
      lines.push('Presenting history: ' + joinSentence(s.S));
      lines.push('');
    }
    if (s.O.length) {
      lines.push('Relevant findings: ' + joinSentence(s.O));
      lines.push('');
    }
    if (s.A.length) {
      lines.push('Assessment: ' + joinSentence(s.A));
      lines.push('');
    }
    if (s.P.length) {
      lines.push('Management so far: ' + joinSentence(s.P));
      lines.push('');
    }
    lines.push('I would be grateful for your assessment and would be happy to provide any further information you need.');
    lines.push('');
    lines.push('Yours sincerely,');
    lines.push((meta.doctor || '').trim() || '[Doctor name]');
    lines.push((meta.clinic || '').trim() || '[Clinic / Registration no.]');
    return lines.join('\n') + '\n';
  }

  function formatDischarge(parsed, meta) {
    meta = meta || {};
    var s = parsed.sections;
    var followUpRe = /\b(follow[- ]?up|f\/u|review|return|come back|book|schedule|repeat|admit|monitor)\b/i;
    var followUps = s.P.filter(function (x) { return followUpRe.test(x); });
    var meds = s.P.filter(function (x) { return !followUpRe.test(x); });

    var lines = [];
    lines.push('DISCHARGE SUMMARY');
    lines.push('Patient: ' + patientLine(meta, parsed));
    lines.push('Visit: ' + (meta.visitType || 'New visit'));
    lines.push('Date: ' + formatDate(meta.date || new Date()));
    lines.push('');
    lines.push('DIAGNOSIS');
    lines.push(plain(s.A).join('\n') || 'Not documented');
    lines.push('');
    lines.push('PRESENTING COMPLAINT / HISTORY');
    lines.push(joinSentence(s.S) || 'Not documented');
    lines.push('');
    lines.push('CLINICAL FINDINGS');
    lines.push(joinSentence(s.O) || 'Not documented');
    lines.push('');
    lines.push('COURSE & TREATMENT');
    lines.push(plain(meds).join('\n') || 'Not documented');
    lines.push('');
    lines.push('FOLLOW-UP');
    lines.push(plain(followUps).join('\n') || 'As advised by treating doctor');
    lines.push('');
    lines.push('Signed: ' + ((meta.doctor || '').trim() || '[Doctor name]'));
    return lines.join('\n') + '\n';
  }

  var EXAMPLES = {
    soreThroat: {
      age: '34', visitType: 'New visit', location: 'Bengaluru, India',
      notes: '34F sore throat 3 days, fever 38.4, no cough. BP 118/76 HR 88 temp 38.4. throat red, no exudate. likely viral pharyngitis. paracetamol 500mg prn, fluids, review if fever >3 days'
    },
    diabetes: {
      age: '52', visitType: 'Follow-up', location: 'Manila, Philippines',
      notes: '52M type 2 diabetes review. Reports good adherence to metformin, no polyuria or polydipsia. Home glucose 130-150 fasting. BP 138/84, wt 82kg, BMI 28. foot exam normal, no ulcers. HbA1c 7.8. Impression: type 2 diabetes, suboptimal control. Continue metformin 1g BD, add empagliflozin 10mg OD. Repeat HbA1c in 3 months, review in 6 weeks.'
    },
    chestPain: {
      age: '58', visitType: 'Urgent care', location: 'Cape Town, South Africa',
      notes: '58M sudden central chest pain x 2 hours, radiating to left arm, sweaty. BP 150/95, HR 102, SpO2 94% RA. Anxious, diaphoretic. Heart sounds normal, chest clear. Impression: suspected ACS. ECG done, ST elevation in II III aVF. Start aspirin 300mg, clopidogrel 300mg, GTN SL. Urgent cardiology referral, activate cath lab.'
    }
  };

  return {
    parseNotes: parseNotes,
    detectDemographics: detectDemographics,
    patientLine: patientLine,
    formatDate: formatDate,
    formatSoap: formatSoap,
    formatReferral: formatReferral,
    formatDischarge: formatDischarge,
    EXAMPLES: EXAMPLES
  };
});
