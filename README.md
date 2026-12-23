# ChartCadet — from rough notes to rounds-ready charts

A privacy-first web app built for medical students and new doctors: type messy clinical notes — or attach a photo or PDF of them — and get editable **SOAP notes**, a **differential & workup guide** right beside the note, a **referral letter** and a **discharge summary**. The guide gives ranked differentials, red flags, questions to ask the patient, signs & symptoms to check, and initial workup. Gemini reads attachments, structures the notes and builds the guide; a built-in rule engine always works as a fallback for typed notes.

**Privacy by design:** there is no patient-name field anywhere, outputs and saved notes are de-identified (age and sex only), and obvious identifiers typed or transcribed into the notes are automatically replaced before anything is sent or saved. See [Privacy & de-identification](#privacy--de-identification).

## Run it

**Option A — with Gemini (recommended, key stays on the server):**

1. Copy `.env.example` to `.env` and paste your key from https://aistudio.google.com/apikey after `GEMINI_API_KEY=`
2. Run `node server.js` (no `npm install` needed — zero dependencies) and open `http://localhost:8080`
3. The top bar should show **AI: Gemini**. `node check-gemini.js` does a quick live check of the key/model from `.env`.

**Option B — no server:**

- Double-click `index.html` (everything works with built-in rules, no internet needed), or run `python -m http.server 8080`.
- To use Gemini from the app itself, click **AI: Built-in** in the top bar and paste your key there. The key is saved only in that browser, and calls go straight to Google — some embedded preview browsers block that, so use Option A if "Test connection" says it can't reach Gemini.

## Privacy & de-identification

ChartCadet is built to handle **de-identified** notes only. It reduces the chance of patient identifiers entering the notes, the outputs, the AI request or saved history:

- **No patient-name field.** The form asks only for age and visit type. Notes headers show age/sex only: `Patient: 34 years, female`, referral `Re: 34-year-old male`, discharge `Patient: 52 years, male`. History items are titled by their assessment, not a name.
- **Automatic identifier filter (`privacy.js`).** Before notes are sent to Gemini, saved, or reused for the guide, high-confidence patterns are replaced and the notes box is updated:
  - titled names (`Mr John Doe`, `Mrs Jane Smith`, `Ms A B Carter`) → `[name removed]`
  - labelled names (`Patient name: …`, `Name: …`, `Surname = …`) and `Patient: John Doe` → `[removed]`
  - NHS numbers, MRN / hospital / patient / insurance / policy IDs, SSN → `[NHS number removed]` / `[ID removed]`
  - labelled dates of birth → `[DOB removed]`; labelled phone/contact numbers → `[phone removed]`; emails → `[email removed]`; labelled addresses → `[address removed]`
  - A note appears under the notes box listing how many identifiers were removed. The filter is deliberately conservative and **best-effort** — it does not catch every possible identifier, so the app banner and footer ask users to type de-identified notes only.
- **Attachments.** Gemini is instructed to transcribe clinical content only and replace names/IDs/DOB/addresses/phone/email with redaction markers; the transcription is run through the same filter in the browser (and again on the server) before it appears in the notes box. Photos/PDFs themselves still reach Gemini (with `store: false`), so do not attach files containing identifiers unless your AI provider terms allow it.
- **Defence in depth on the server.** `server.js` ignores any `name` field, strips patient context down to age/visit type, and runs the identifier filter over notes, hints and SOAP context before relaying them to Gemini. The filter also runs over `/api/extract` output.
- **AI prompts** explicitly state the case is de-identified and instruct Gemini never to output names or identifiers (transcription prompt: omit them and use redaction markers).
- **Local-only history, cleaned on load.** Saved notes stay in `localStorage` in each visitor's browser and are never uploaded to the server. Older saved records that contain a name field or identifiers are migrated (name removed, notes/sections scrubbed) when the app loads.
- **Nothing stored server-side.** No database, no logs of note text; the Gemini request sets `store: false`. Attachments live in memory only while processing.
- **Hardening headers:** `Content-Security-Policy` (self + Google Gemini only, no inline scripts), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow` and `Permissions-Policy` on every server response. `.env`, `server.js`, tests and config files are never served.
- **Draft disclaimers** appear under the output and in the footer: outputs are drafts to verify, not medical advice or a diagnosis.

> **Important:** These are product-level privacy safeguards, not a legal certification. Whether your use complies with HIPAA, UK GDPR, the EU AI Act, medical-device rules or local law depends on how and where you deploy it, your agreements with Google and your clinical governance. ChartCadet is a documentation and learning aid, not a regulated medical device or a substitute for clinical judgment. Before using it with real patient data, get local legal/compliance advice and put appropriate contracts and policies in place.

## Sharing it with others (demo mode)

When people open ChartCadet through `server.js` (http/https), the app runs in **demo mode**:

- **AI is locked to the site.** Visitors see a static **AI: Gemini** status; there is no AI settings button, no key field, no model picker, and any old browser key is ignored. Only the server's `GEMINI_API_KEY` and `GEMINI_MODEL` are used. (Double-clicking `index.html` on your own copy still opens the settings so you can test with your own key.)
- **Histories are private by default.** Saved notes live only in each visitor's own browser (`localStorage`), so nobody else can see them and the history drawer says so. People using a paid **access code** also get their notes saved to the account (Supabase) so they come back on either of their 2 devices. The server never stores notes for visitors without a code. Each visitor's notes stay on their device/browser; clearing site data removes them, and they don't sync between devices unless a code is active. (If two people share one browser profile, they share that browser's history.)
- **No patient names anywhere.** The name field is gone for everyone; the identifier filter and de-identified letter headers apply in both demo and local modes.
- **Attachments stay in memory** for the current note only and are not saved.
- **The Gemini key is protected** by a per-IP rate limit of 30 AI requests per 10 minutes (`AI_RATE_LIMIT`, `0` disables it) and by never leaving the server.
- **Access codes (paid testers, optional):** the header has a **Have a code?** button. With `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` set (and the four tables `codes`, `devices`, `notes`, `daily` created — run `supabase.sql` in the Supabase SQL Editor), a valid code in the `codes` table gives unlimited notes (fair-use 130 per month by default, per-code adjustable in `monthly_limit`), saves notes to the server so history follows the code, and prints the code's `label` as "For <name>" on the PDF/print header. Each code works on 2 devices (`CODE_DEVICES`), max 15 notes per hour per code (`CODE_HOURLY`), and a global daily cap (`DAILY_NOTE_CAP`, default 300). An expired or inactive code shows a message and stops generating but keeps its history readable. Without the two env vars the button is the only visible change — every code request returns `code-store` and the 5-free-notes trial works exactly as before.
- **Demo trial — 5 free notes, no payment:** each visitor gets 5 note generations. When served by `server.js`, the count is tracked **server-side per visitor IP** and persisted to `.trial-usage.json` next to `server.js`, so incognito windows, clearing site data or switching browsers on the same network do **not** reset it. The header badge counts down (the 5th note's guide is still built). After that the Generate button is disabled, the notes box stops accepting generations, the guide can't be refreshed, attachments are refused and the AI endpoints return `429 trial-exhausted` with a clear "demo trial complete" notice — there is no Upgrade button or pricing/checkout of any kind. Saved notes stay available in History. `FREE_NOTES_LIMIT` changes the number (`0` disables the limit); `file://` use without the server falls back to `localStorage`. When Supabase is configured the count is stored in the `trial` table (hashed IP) so Render restarts, redeploys and free-tier spin-downs no longer reset it; without Supabase it falls back to the `.trial-usage.json` file (which Render wipes on restart). Notes: visitors sharing one public IP (e.g. campus Wi-Fi) share the 5-note pool; real per-person accounts need a login.

### Ways to send it to testers

1. **Instant public link from this PC (no account needed):** with `node server.js` running, start a Cloudflare quick tunnel:
   ```
   cloudflared tunnel --url http://localhost:8080
   ```
   It prints a `https://<random>.trycloudflare.com` link you can send to anyone. The link works only while your PC, `node server.js` and the tunnel are all running, and the URL changes each time you restart it. Anyone with the link uses your Gemini key, so keep the rate limit on and watch your usage.
2. **Same Wi-Fi:** run `HOST=0.0.0.0 node server.js` (PowerShell: `$env:HOST='0.0.0.0'; node server.js`) and share `http://<your-LAN-IP>:8080`. Only for people on your network; Windows Firewall may ask for permission.
3. **Stable public URL (deploy):** push this folder to a Git repo and deploy it as a Node web service — zero build step, `npm start` / `node server.js`.
   - **Render:** New → Blueprint and pick the repo (it reads `render.yaml`), or New → Web Service with start command `node server.js` and health check `/api/health`. Set `GEMINI_API_KEY` in the dashboard (never commit `.env`), optionally `GEMINI_MODEL` and `AI_RATE_LIMIT`.
   - **Railway / Heroku-style / Fly.io:** works as-is with `PORT` set by the platform; the `Dockerfile` is ready for container hosts (`docker build -t chartcadet . && docker run -p 8080:8080 -e GEMINI_API_KEY=... chartcadet`). When `PORT` is set, the server listens on `0.0.0.0`.
   - Put a spending cap on the Gemini key before sharing publicly. Free-tier keys can hit quota if several testers generate notes at once; the app shows a friendly message or falls back to built-in rules.

## What's included

| Feature | Where |
|---|---|
| Gemini structuring (Interactions API, JSON schema, `store: false`) | `gemini.js` |
| Attachments: camera/gallery photos, PDFs, text files (picker, drag & drop, paste) | `gemini.js` (`extract`), `server.js` (`/api/extract`), `app.js` |
| Clinical reasoning guide split into tabs: Differentials, Questions to Ask, Signs & Symptoms, Initial Workup | `gemini.js`, `app.js` |
| Rough notes → SOAP / Referral / Discharge (fallback, no AI, de-identified headers) | `parser.js` |
| Identifier filter (names, IDs, DOB, phone, email, address) + legacy-history cleanup | `privacy.js`, `app.js`, `server.js` |
| UI: generation, tabs, formatted copy, print preview / PDF, HTML export, history drawer, AI settings | `app.js`, `index.html`, `styles.css` |
| Interface language selector: English + Romanian UI, document headings and messages | `i18n.js`, `app.js`, `index.html` |
| Optional local server + Gemini proxy (`/api/structure`, `/api/guide`, `/api/extract`), demo-mode lock, per-IP rate limit, server-side trial counter and security headers | `server.js` |
| Demo trial: 5 free notes, then generation stops (no payment/upgrade) | `app.js`, `server.js` |
| Deploy files (`Dockerfile`, `.dockerignore`, `render.yaml`) | repo root |
| Tests (no key or network needed) | `npm test` → 10 parser, 6 privacy, 6 PDF, 24 Gemini, 11 server, 6 i18n |

## Copy, print & export

- **Copy** copies the **active tab** as both plain text and rich HTML, so pasting into Word, Google Docs, email or a notes app keeps the title, headings, bullet lists and bold labels. If the browser blocks clipboard access, plain-text copy is tried, and if that is blocked too a small dialog shows the text already selected so you can press **Ctrl+C** (or long-press → Copy).
- **Print / Save PDF** opens a **print preview** with a clean, formatted document (ChartCadet header, patient header with age/sex only, headings, lists, likelihood tags and a “de-identified draft” footer):
  - **This tab** — just the tab you were on (SOAP Note, Differentials, Questions to Ask, Signs & Symptoms, Initial Workup, Referral Letter or Discharge Summary).
  - **Full chart** — every available part in order (SOAP → Differentials → Questions → Signs & Symptoms → Workup → Referral Letter → Discharge Summary), each starting on a new page when printed.
  - Buttons: **Download PDF** (saves a real PDF file), **Print** (opens the browser print dialog), and **Copy text** (copies the selected scope, formatted).
  - Escape or clicking the backdrop closes the dialogs.
- Printing uses a dedicated print stylesheet, so only the formatted document is printed — not the app interface.

## Attachments (images, PDFs, text files)

Next to the rough-notes box, **Add image or file** (or drag & drop, or paste a photo/screenshot) attaches up to 6 images or PDFs per note — handwritten or printed notes, referral letters, discharge summaries, lab/imaging reports, prescriptions.

- When you press **Generate notes**, Gemini first transcribes the attachments into plain-text rough notes (shown in the notes box so you can check/edit them), then structures them into SOAP and builds the guide as usual. Typed notes, if any, are kept above the transcription and used as context.
- Photos are downscaled to max 1600 px JPEG in the browser before upload; HEIC/HEIF and PDFs are sent as-is. Limits: about 12 MB per file, 6 attachments, ~18 MB total request.
- `.txt`, `.md` and `.csv` files are appended straight to the notes box without using Gemini. Other file types are rejected with a message.
- Attachments are held in memory only for the current note (never saved to history or localStorage) and are cleared once read. A failed read keeps them so you can retry.
- Attachments require Gemini (server key or browser key); without it the app asks you to connect Gemini or type the notes. In server mode, `/api/extract` validates the file types and size limits before calling Gemini with inline base64 `image` / `document` parts and `store: false`.

## Differential & Workup guide (one tab per heading)

For medical students and doctors who want a systematic bedside checklist, each Gemini-generated note also builds a clinical reasoning guide tailored to that case. Its four parts are **separate tabs beside SOAP Note, Referral Letter and Discharge Summary**, in this order:

**SOAP Note → Differentials → Questions to Ask → Signs & Symptoms → Initial Workup → Referral Letter → Discharge Summary**

| Tab | What it gives you |
|---|---|
| **Differentials** | 4–6 ranked diagnoses with a *Most likely / Likely / Possible / Can't-miss* tag, why each fits the notes, and the features that would confirm or exclude it — with the **Rule out first** red-flag strip at the top. When a patient location (city/country) is entered, a **Local context** note explains how local epidemiology shaped the differential. |
| **Questions to Ask** | 12+ specific history questions grouped by topic (onset, radiation, associated symptoms, risk factors, meds…), each with what a positive answer suggests. Tick them off as you ask. |
| **Signs & Symptoms** | 15+ examination signs and symptoms grouped by body system, each labelled *Sign* or *Symptom* with its clinical relevance. |
| **Initial Workup** | 4–8 suggested bedside tests, labs and imaging with a one-line reason. |

The guide is generated in the background right after the SOAP note (so the note appears first), can be refreshed with **Refresh guide** after you edit the SOAP sections, is saved with the note in history, and **Copy** / **Print** act on whichever tab is open. It requires Gemini; if Gemini fails the notes fall back to built-in rules and the guide tabs offer a retry.

**Patient location (city, country) — optional, guide-aware.** Entering a city and country (never a street address) adds location context to the guide prompt: Gemini is asked to weigh infections endemic to that area, environmental/occupational/seasonal exposures and locally common conditions when ranking differentials, suggesting questions/checks and choosing initial workup — and to fill a short **Local context** note shown at the top of the Differentials tab (also included in print, PDF and copy output). The location is saved with history, included as "Location" in printed/PDF document headers, and scrubbed like other free text on the server. It only changes the Gemini reasoning guide; the built-in rule engine ignores it. The three demo cases pre-fill Bengaluru (India), Manila (Philippines) and Cape Town (South Africa) to show the effect.

**Note language — optional (English by default).** The *Note language* selector in the form offers 16 Latin-script languages (Deutsch, Română, Español, Français, Italiano, Português, Nederlands, Polski, Türkçe, Čeština, Magyar, Svenska, Dansk, Norsk, Suomi, English). When a non-English language is chosen, the structure prompt asks Gemini to write every SOAP item in that language and the guide prompt asks for all guide prose (red flags, differentials, questions, checks, workup, local context) in that language, while keeping the JSON field names and likelihood enum values in English so parsing still works. The referral letter and discharge summary are local templates and stay in English, with the translated SOAP content slotted in. The language is saved with history and restored when you reopen a note. Print output handles any language via the browser; the built-in PDF generator uses Helvetica/WinAnsi, so accented Latin letters stay readable (with ASCII fallback for letters WinAnsi lacks, e.g. ș, ț, ğ, ł) while non-Latin scripts would print as `?` in downloaded PDFs. The server only accepts languages from the built-in list, which also stops arbitrary text being injected through the language field. The built-in rule fallback (no Gemini) always produces English.

**Interface language — English (default) or Română.** The globe selector in the top bar switches the app's own interface instantly, without reload: hero copy, form labels and hints, demo chips, tabs, empty states, buttons, toasts, errors, history drawer, AI/print/copy modals, privacy note, footer, and the generated print/PDF preview headings and document footer. The choice is stored in `localStorage` (`chartcadet.uiLang`) and restored on the next visit. `i18n.js` holds the Romanian dictionary keyed by the English source strings; dynamic strings go through `ChartI18n.t('English source', {placeholders})` and static markup is translated by `ChartI18n.applyStatic(lang)`. It is independent of **Note language** (what Gemini writes into the note) — for example, you can read the interface in Romanian while generating notes in English or German. Adding another language later means adding its dictionary, an option in the `#uiLang` select and (optionally) HTML blocks in `i18n.js`. The referral and discharge letter templates, plus built-in-rule SOAP text exports, remain English for now. AI error messages returned from Gemini are shown verbatim in English.

## How the AI works

- Rough notes are sent to Gemini (`POST /v1beta/interactions`) with a medical scribe prompt and a strict JSON schema for Subjective / Objective / Assessment / Plan. The notes pass through the identifier filter first and the prompt tells Gemini the case is de-identified and never to output names or identifiers.
- `store: false` is set so Google does not retain the request; the key never goes to the browser in server mode, and `.env` is never served by `server.js`.
- The guide is decision support for learning only: it is generated from the notes and can miss things or be wrong. Always correlate clinically and verify before acting.
- If Gemini fails (bad key, quota, timeout, offline) the app saves the note anyway using the built-in rules and labels the output "Gemini unavailable — structured with built-in rules".
- Default model is `gemini-helium`; models can be switched in AI settings or via `GEMINI_MODEL` in `.env`. On Google's free tier some frontier models (e.g. `gemini-4-neon`) have zero quota — `gemini-3.5-flash-lite` is the fastest tested on free tier.
- Patient notes and attachments leave your machine only when Gemini is enabled and you press Generate notes; for real patient data, check your local privacy rules (HIPAA/GDPR etc.) before use.

## How the built-in parser works

- Splits notes into sentences and comma-separated items.
- Understands labels: `Subjective:`, `O:`, `Impression:`, `Assessment:`, `Plan:`, `Rx:`, etc.
- Keyword rules for vitals/labs and exam findings (→ Objective), plan cues such as doses, `start`, `continue`, `review in`, `refer` (→ Plan), and diagnostic wording such as `likely`, `impression`, `suspected` (→ Assessment).
- Everything else defaults to Subjective.
- Pulls age/sex from a leading `34F` / `52M` when the Age field is empty.

## Demo vs. real product

- **Demo:** 5 free notes per visitor, enforced server-side per IP, then generation stops with a "trial complete" notice; there is no payment flow. History is per-browser and private to each visitor; outputs are editable and should always be reviewed.
- **To make it a sellable product:** add real payments (e.g. Stripe), pricing/upgrade UI, user accounts with login and encrypted cloud sync for history across devices, server-side trial/usage limits tied to accounts, clinic letterhead/doctor details, audit logs, and a signed data-processing agreement with your AI provider before handling real records.
- **Before handling identifiable patient data:** de-identification is the intended mode of use. If you ever want to support real patient records, you need a formal risk assessment, a signed business-associate/data-processing agreement with your AI host, encryption at rest and in transit, access controls, audit trails, retention/deletion policies, breach procedures, and legal review for your jurisdiction (HIPAA/GDPR/medical-device rules). The identifier filter is a safety net, not a guarantee.
