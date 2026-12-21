/* ChartScribe privacy helpers — best-effort removal of obvious patient identifiers from free text
   before it is sent to Gemini or saved to history. Works in Node and in the browser (file:// too).
   This is a safety net, not a guarantee: the app never asks for a patient name, and users are told
   not to type identifiers. It deliberately only catches high-confidence patterns. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChartPrivacy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RULES = [
    // Email addresses
    {
      re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      to: '[email removed]'
    },
    // NHS-style 10 digit numbers
    {
      re: /\bNHS(?:\s*(?:no\.?|number|#))?\s*[:\-]?\s*\d{3}[\s-]?\d{3}[\s-]?\d{4}\b/gi,
      to: '[NHS number removed]'
    },
    // Date of birth
    {
      re: /\b(?:DOB|D\.?O\.?B\.?|date\s+of\s+birth)\s*[:\-]?\s*(?:\d{1,4}[\/.\-\s]\d{1,2}[\/.\-\s]\d{1,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{2,4}|[A-Za-z]+\s+\d{1,2},?\s+\d{2,4})/gi,
      to: '[DOB removed]'
    },
    // Labeled phone numbers
    {
      re: /\b(?:phone|tel|telephone|mobile|cell|contact(?:\s+number)?|whatsapp)\s*(?:no\.?|number|#)?\s*[:\-]?\s*\+?\d[\d\s().\-]{6,}\d\b/gi,
      to: '[phone removed]'
    },
    // Labeled addresses (stop at the end of the sentence)
    {
      re: /\b(?:(?:home|residential)\s+)?address\s*(?:line\s*\d)?\s*[:\-]\s*[^\n]+?(?=\.(?:\s|$)|[\n]|$)/gi,
      to: '[address removed]'
    },
    // Hospital / record / insurance identifiers
    {
      re: /\b(?:MRN|hospital\s+(?:no\.?|number|id)|medical\s+record\s+(?:no\.?|number|id)|patient\s+(?:id|no\.?|number)|unit\s+(?:no\.?|number)|SSN|social\s+security(?:\s+number)?|NHI(?:\s+number)?|Medicare(?:\s+(?:no\.?|number))?|insurance\s+(?:id|no\.?|number)|policy\s+(?:no\.?|number))\s*[:#\-]?\s*[A-Z0-9][A-Za-z0-9\-\/]{2,}\b/gi,
      to: '[ID removed]'
    },
    // Short labeled IDs such as "ID: AB12345"
    {
      re: /\b(?:ID|ID#|id\s*no\.?)\s*[:#]\s*[A-Za-z0-9][A-Za-z0-9\-\/]{3,}\b/g,
      to: '[ID removed]'
    },
    // Labeled names: "Patient name: John Doe", "Name: Jane", "Surname = Smith"
    {
      re: /\b((?:patient|pt|full|first|last|sur|given|family|maiden)\s*name|name)\s*[:=]\s*[^\n.;,]+/gi,
      to: function (m, label) { return label + ': [removed]'; }
    },
    // "Patient: John Doe" or "Patient John Doe" (at least two capitalised words)
    {
      re: /\b(Patient|Pt)\.?\s*[:\-]?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}\b/g,
      to: function (m, label) { return label + ': [removed]'; }
    },
    // "Mr John Doe", "Mrs. Jane Smith", "Ms A B Carter"
    {
      re: /\b(?:Mr|Mrs|Ms|Miss|Mx|Master|Mstr|Mister)\.?\s+[A-Z][a-zA-Z'\u2019\-]*(?:\s+[A-Z][a-zA-Z'\u2019\-]*){0,3}\b/g,
      to: '[name removed]'
    }
  ];

  /* Replaces likely identifiers in text. Returns { text, count } where count is the number of
     substitutions made. Text without identifiers is returned unchanged. */
  function scrub(text) {
    var out = text === null || text === undefined ? '' : String(text);
    var count = 0;
    for (var i = 0; i < RULES.length; i++) {
      var rule = RULES[i];
      rule.re.lastIndex = 0;
      out = out.replace(rule.re, function () {
        count++;
        if (typeof rule.to === 'function') return rule.to.apply(null, arguments);
        return rule.to;
      });
      rule.re.lastIndex = 0;
    }
    return { text: out, count: count };
  }

  return { scrub: scrub };
});
