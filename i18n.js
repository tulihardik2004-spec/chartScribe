/* ChartCadet interface translations (English default, Romanian).
   - Dynamic strings: call ChartI18n.t('English source', {placeholders}) from app.js.
   - Static DOM: ChartI18n.applyStatic(lang) translates text nodes, placeholders/aria-labels/titles
     and elements marked with data-i18n-html (first run caches the English originals).
   To add a language later: add its code to LANGS, add a dictionary and html blocks, and an option
   in the top-bar language select. */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'chartcadet.uiLang';
  var LANGS = { en: 'English', ro: 'Română' };

  var RO = {
    /* brand + top bar */
    "The med student's charting sidekick": 'Asistentul de documentație al studentului la medicină',
    "History": 'Istoric',
    "Built for all clinicians, residents & students": 'Creat pentru toți clinicienii, rezidenții și studenții',
    "Jot it the way you already think — typed, snapped or pasted. ChartCadet shapes it into a clean SOAP note, a bedside differential & workup guide, a referral letter and a discharge summary.": 'Notează așa cum gândești deja — tastat, fotografiat sau lipit. ChartCadet le transformă într-o fișă SOAP clară, un ghid de diagnostic diferențial și investigații, o scrisoare de trimitere și un rezumat de externare.',
    "What you get": 'Ce primești',
    "SOAP note": 'Fișă SOAP',
    "Reasoning guide": 'Ghid de raționament',
    "Letters + PDF": 'Scrisori + PDF',
    "SOAP Note": 'Fișă SOAP',
    "Referral Letter": 'Scrisoare de trimitere',
    "Discharge Summary": 'Rezumat de externare',

    /* form */
    "Age": 'Vârstă',
    "Visit type": 'Tip de consultație',
    "New visit": 'Consultație nouă',
    "Follow-up": 'Control',
    "Urgent care": 'Urgențe',
    "Annual physical": 'Control anual',
    "Patient location": 'Localizare pacient',
    "optional": 'opțional',
    "City, country": 'Oraș, țară',
    "Adds local epidemiology to the differential & workup. City/country only — never a home address.": 'Adaugă epidemiologia locală la diagnosticul diferențial și investigații. Doar oraș/țară — niciodată adresa de domiciliu.',
    "Note language": 'Limba notei',
    "Note language (UI)": 'Limba interfeței',
    "SOAP note & reasoning guide (Gemini) are written in this language.": 'Fișa SOAP și ghidul de raționament (Gemini) sunt scrise în această limbă.',
    "Rough notes — no patient identifiers": 'Note brute — fără date care identifică pacientul',
    "e.g. 34F sore throat 3 days, fever 38.4, no cough. BP 118/76 HR 88 temp 38.4. throat red, no exudate. likely viral pharyngitis. paracetamol 500mg prn, fluids, review if fever >3 days": 'ex. 34F durere în gât de 3 zile, febră 38,4, fără tuse. TA 118/76 FC 88 temp 38,4. faringe roșie, fără exudat. probabil faringită virală. paracetamol 500mg la nevoie, lichide, reevaluare dacă febra >3 zile',
    "Add image or file": 'Adaugă imagine sau fișier',
    "or drag & drop, or paste a photo — Gemini reads handwriting, letters, labs & PDFs. Photos/PDFs may contain names: they are sent to Gemini with instructions to leave identifiers out of the transcription. Attached files are saved in this browser with the visit.": 'sau trage și plasează, ori lipește o fotografie — Gemini citește scrisul de mână, scrisori, analize și PDF-uri. Fotografiile/PDF-urile pot conține nume: sunt trimise către Gemini cu instrucțiuni de a omite identificatorii din transcriere. Fișierele atașate sunt salvate în acest browser împreună cu vizita.',
    "Drop to attach": 'Plasează pentru a atașa',
    "Load a demo:": 'Încarcă o demonstrație:',
    "Sore throat": 'Durere în gât',
    "Diabetes follow-up": 'Control diabet',
    "Chest pain": 'Durere toracică',
    "Generate notes": 'Generează nota',

    /* output shell */
    "Your chart": 'Fișa ta',
    "Edit any line — outputs are drafts until you verify them.": 'Editează orice rând — rezultatele sunt ciorne până când le verifici.',
    "The note": 'Nota',
    "Clinical reasoning": 'Raționament clinic',
    "Differentials": 'Diagnostice diferențiale',
    "Questions to Ask": 'Întrebări de adresat',
    "Signs & Symptoms": 'Semne și simptome',
    "Signs & symptoms": 'Semne și simptome',
    "Initial Workup": 'Investigații inițiale',
    "Chart and letters": 'Fișa și scrisorile',
    "Clinical reasoning guide": 'Ghid de raționament clinic',
    "Your rounds-ready chart will appear here.": 'Fișa ta gata de vizită va apărea aici.',
    "Subjective, objective, assessment, plan": 'Subiectiv, obiectiv, evaluare, plan',
    "Differentials, questions, signs, workup": 'Diagnostice diferențiale, întrebări, semne, investigații',
    "Export ready": 'Pregătit pentru export',
    "Referral, discharge summary, PDF": 'Trimitere, rezumat de externare, PDF',
    "Subjective": 'Subiectiv',
    "Objective": 'Obiectiv',
    "Assessment": 'Evaluare',
    "Plan": 'Plan',
    "Referral letter": 'Scrisoare de trimitere',
    "Discharge summary": 'Rezumat de externare',
    "Copy the active tab as formatted text (or plain text)": 'Copiază fila activă ca text formatat (sau text simplu)',
    "Download the active tab as a real PDF file": 'Descarcă fila activă ca fișier PDF real',
    "Preview, print, or copy the active tab or the full chart": 'Previzualizează, tipărește sau copiază fila activă ori fișa completă',
    "Copy": 'Copiază',
    "Download PDF": 'Descarcă PDF',
    "Print / Export…": 'Tipărește / Exportă…',
    "Save to history": 'Salvează în istoric',
    "Draft only — review and verify every line before saving to a patient record. Do not add patient identifiers. Not a substitute for clinical judgment.": 'Doar ciornă — verifică fiecare rând înainte de a-l salva în dosarul pacientului. Nu adăuga date care identifică pacientul. Nu înlocuiește judecata clinică.',

    /* history drawer */
    "Note history": 'Istoric note',
    "Saved notes": 'Note salvate',
    "Close history": 'Închide istoricul',
    "Private to this browser — saved notes stay on this device and are never uploaded or shown to anyone else.": 'Privat în acest browser — notele salvate rămân pe acest dispozitiv și nu sunt încărcate sau arătate altcuiva.',
    "No saved notes yet.<br>Generate a note and press <b>Save to history</b>.": 'Încă nu există note salvate.<br>Generează o notă și apasă <b>Salvează în istoric</b>.',
    "Saved note": 'Notă salvată',
    "No content": 'Fără conținut',
    "Visit": 'Consultație',
    "Open": 'Deschide',
    "Delete": 'Șterge',

    /* AI settings modal */
    "Close AI settings": 'Închide setările AI',
    "AI settings": 'Setări AI',
    "Connect Google Gemini for smarter note structuring. The built-in rule engine stays available as a fallback.": 'Conectează Google Gemini pentru o structurare mai inteligentă a notelor. Motorul de reguli integrat rămâne disponibil ca rezervă.',
    "Gemini API key": 'Cheie API Gemini',
    "Model": 'Model',
    "Custom model ID": 'ID model personalizat',
    "(optional — overrides the list)": '(opțional — suprascrie lista)',
    "Use Gemini when generating notes (falls back to built-in rules if a request fails)": 'Folosește Gemini la generarea notelor (revine la regulile integrate dacă o cerere eșuează)',
    "Test connection": 'Testează conexiunea',
    "Remove key": 'Elimină cheia',
    "Save settings": 'Salvează setările',

    /* print/export modal */
    "Close print preview": 'Închide previzualizarea de tipărire',
    "Print & export": 'Tipărește și exportă',
    "A clean, formatted document — download a PDF or Word file, print it, or copy the text. Excel saves the whole chart as a workbook.": 'Un document curat și formatat — descarcă un PDF sau un fișier Word, tipărește-l sau copiază textul. Excel salvează toată fișa ca registru de lucru.',
    "What to print": 'Ce să tipărești',
    "This tab": 'Această filă',
    "Full chart": 'Fișa completă',
    "Full Chart": 'Fișa completă',
    "Print": 'Tipărește',
    "Copy text": 'Copiază textul',

    /* copy fallback modal */
    "Close copy dialog": 'Închide dialogul de copiere',
    "Copy manually": 'Copiază manual',
    "Text to copy": 'Text de copiat',
    "Select all": 'Selectează tot',
    "Close": 'Închide',

    /* dynamic: trial + generate button */
    "Have a code?": 'Ai un cod?',
    "Enter your access code:": 'Introdu codul de acces:',
    "Apply": 'Aplică',
    "Cancel": 'Anulează',
    "Unlimited notes": 'Note nelimitate',
    "Code expired": 'Cod expirat',
    "Code not active": 'Cod inactiv',
    "Checking…": 'Se verifică…',
    "{used} of {limit} notes used this month": '{used} din {limit} note folosite luna aceasta',
    "Code valid until {date}": 'Cod valabil până la {date}',
    "Type the code you were given.": 'Scrie codul primit.',
    "That code is not valid. Check it for typos, or message me.": 'Codul nu este valid. Verifică dacă l-ai scris corect sau scrie-mi.',
    "This code has expired — message me to renew it.": 'Codul a expirat — scrie-mi ca să-l reînnoiesc.',
    "This code is already active on 2 devices — message me for a reset.": 'Codul este deja activ pe 2 dispozitive — scrie-mi pentru resetare.',
    "Monthly fair-use limit reached — message me to raise it.": 'Limita lunară de utilizare rezonabilă a fost atinsă — scrie-mi ca să o măresc.',
    "Too many notes from this code in the last hour — wait a bit and try again.": 'Prea multe note generate cu acest cod în ultima oră — așteaptă puțin și încearcă din nou.',
    "ChartCadet is at capacity today — try again tomorrow.": 'ChartCadet este la capacitate maximă astăzi — încearcă din nou mâine.',
    "Access codes are not available right now — try again in a minute.": 'Codurile de acces nu sunt disponibile acum — încearcă din nou într-un minut.',
    "Unlimited notes on — saved to your account": 'Note nelimitate activate — se salvează în contul tău',
    "For {name}": 'Pentru {name}',
    "Demo trial complete": 'Demonstrația s-a încheiat',
    'Generate notes <span class="kbd">Ctrl + Enter</span>': 'Generează nota <span class="kbd">Ctrl + Enter</span>',
    "Free trial used up": 'Demonstrația gratuită s-a încheiat',
    "{n} free note left": '{n} notă gratuită rămasă',
    "{n} free notes left": '{n} note gratuite rămase',
    "You have used all {n} free notes in this demo trial. New notes are turned off, but your saved notes stay in History.": 'Ai folosit toate cele {n} note gratuite din această demonstrație. Notele noi sunt dezactivate, dar notele salvate rămân în Istoric.',
    "You have used all {n} free notes — this demo trial is complete.": 'Ai folosit toate cele {n} note gratuite — această demonstrație s-a încheiat.',
    "Working…": 'Se lucrează…',

    /* dynamic: longitudinal cases + ask */
    "{n} visit": '{n} vizită',
    "{n} visits": '{n} vizite',
    "Timeline & Ask": 'Cronologie și întrebări',
    "Visit": 'Vizită',
    "Asking…": 'Se întreabă…',
    "Type a question about this case first": 'Scrie mai întâi o întrebare despre acest caz',
    "Not stated in the notes. Connect Gemini (AI settings / server key) to ask about this case, or check the timeline above.": 'Nu este menționat în notițe. Conectează Gemini (setări AI / cheie server) pentru a întreba despre acest caz sau verifică cronologia de mai sus.',
    "From the notes (built-in search — connect Gemini for a fuller answer):": 'Din notițe (căutare integrată — conectează Gemini pentru un răspuns mai complet):',
    "Demo trial complete — asking is turned off, but your saved case timeline stays here.": 'Demonstrația s-a încheiat — întrebările sunt dezactivate, dar cronologia cazului rămâne salvată aici.',
    "Could not answer right now — try again.": 'Nu s-a putut răspunde acum — încearcă din nou.',
    "Case: ": 'Caz: ',
    "Visit {n} of {m}": 'Vizita {n} din {m}',
    "Case Timeline": 'Cronologia cazului',
    "Structured with Gemini using previous visits of this case — check each line before saving": 'Structurat cu Gemini folosind vizitele anterioare ale acestui caz — verifică fiecare rând înainte de salvare',
    "Open latest": 'Deschide ultima vizită',
    "Delete case": 'Șterge cazul',
    "Case deleted": 'Caz șters',
    "Saved as a new visit under {code} — next time, type only what changed.": 'Salvat ca vizită nouă în {code} — data viitoare scrie doar ce s-a schimbat.',
    "Saved — your case code is {code}. Reuse it next visit and type only what changed.": 'Salvat — codul cazului este {code}. Refolosește-l la vizita următoare și scrie doar ce s-a schimbat.',
    "Type only what changed for {code} — previous visits are included automatically.": 'Scrie doar ce s-a schimbat pentru {code} — vizitele anterioare sunt incluse automat.',
    "Add follow-up": 'Adaugă urmărire',
    "Sample Visit 1 saved under CASE-DEMO — edit the follow-up notes and press Generate": 'Vizita demonstrativă 1 salvată sub CASE-DEMO — editează notițele de urmărire și apasă Generează',
    "PDF download failed: {err}": 'Descărcarea PDF a eșuat: {err}',

    /* dynamic: engine + ai settings */
    "Structured with Gemini · {model}": 'Structurat cu Gemini · {model}',
    "Gemini unavailable — structured with built-in rules": 'Gemini indisponibil — structurat cu regulile integrate',
    "Structured with built-in rules": 'Structurat cu regulile integrate',
    "AI: Gemini": 'AI: Gemini',
    "AI: Unavailable": 'AI: Indisponibil',
    "AI: Built-in": 'AI: Integrat',
    "AI is provided by this site and cannot be changed": 'AI este asigurat de acest site și nu poate fi schimbat',
    "⚡ <b>Gemini</b> ({model}) will structure your notes — text is sent to Google.": '⚡ <b>Gemini</b> ({model}) va structura notele — textul este trimis la Google.',
    " AI is provided by this site.": ' AI este asigurat de acest site.',
    ' <button type="button" class="link-btn" data-open-ai>Settings</button>': ' <button type="button" class="link-btn" data-open-ai>Setări</button>',
    "AI isn't available on this site right now — the built-in rule engine will structure your typed notes.": 'AI nu este disponibil pe acest site acum — motorul de reguli integrat va structura notele tastate.',
    'Built-in rule engine is active — <button type="button" class="link-btn" data-open-ai>connect Gemini</button> for smarter structuring.': 'Motorul de reguli integrat este activ — <button type="button" class="link-btn" data-open-ai>conectează Gemini</button> pentru o structurare mai inteligentă.',
    "The Gemini module did not load": 'Modulul Gemini nu s-a încărcat',
    "✓ Connected through the local server — your key stays on the server (model: <b>{model}</b>). The fields below are optional.": '✓ Conectat prin serverul local — cheia rămâne pe server (model: <b>{model}</b>). Câmpurile de mai jos sunt opționale.',
    "Local server detected, but no <code>GEMINI_API_KEY</code> is set on it. Add one to <code>.env</code> and restart, or use the key field below.": 'Server local detectat, dar nu este setată nicio <code>GEMINI_API_KEY</code>. Adaugă una în <code>.env</code> și repornește, sau folosește câmpul pentru cheie de mai jos.',
    "Saved — no key entered, using built-in rules": 'Salvat — nu ai introdus o cheie, se folosesc regulile integrate',
    "Saved — using Gemini via the local server": 'Salvat — se folosește Gemini prin serverul local',
    "Saved — Gemini will structure your notes": 'Salvat — Gemini va structura notele',
    "Browser key removed — the local server key is still active": 'Cheia din browser a fost eliminată — cheia serverului local este încă activă',
    "Gemini key removed from this browser": 'Cheia Gemini a fost eliminată din acest browser',
    "Enter a Gemini API key first (or set GEMINI_API_KEY on the local server).": 'Introdu mai întâi o cheie API Gemini (sau setează GEMINI_API_KEY pe serverul local).',
    "Testing…": 'Se testează…',
    "Contacting Gemini…": 'Se contactează Gemini…',
    "✓ Connected — {model} responded in {secs}s. Press Save settings to keep this.": '✓ Conectat — {model} a răspuns în {secs}s. Apasă Salvează setările pentru a păstra.',
    "Connection failed.": 'Conexiunea a eșuat.',

    /* dynamic: attachments */
    " · read by Gemini": ' · citit de Gemini',
    "Remove {name}": 'Elimină {name}',
    "Attachments removed": 'Atașamentele au fost eliminate',
    "That text file is empty": 'Fișierul text este gol',
    "Attachment added — press Generate notes and Gemini will read it": 'Atașament adăugat — apasă Generează nota și Gemini îl va citi',
    "Text file added to your notes": 'Fișierul text a fost adăugat în note',
    "Added, but some files were skipped: {list}": 'Adăugat, dar unele fișiere au fost ignorate: {list}',
    "unsupported type": 'tip neacceptat',
    "text file is too large": 'fișierul text este prea mare',
    "larger than 12 MB": 'mai mare de 12 MB',
    "maximum {n} image/PDF attachments at once": 'maximum {n} atașamente imagine/PDF deodată',
    "could not read file": 'fișierul nu a putut fi citit',

    /* dynamic: per-visit attachment vault */
    " · kept with this visit": ' · păstrat cu această vizită',
    "Attachment": 'Atașament',
    "Image": 'Imagine',
    "View attachment": 'Vezi atașamentul',
    "Remove attachment": 'Elimină atașamentul',
    "Attachment removed": 'Atașament eliminat',
    "Close attachment": 'Închide atașamentul',
    "Open in new tab": 'Deschide într-un tab nou',
    "Download": 'Descarcă',
    "stored in this browser with this visit": 'stocat în acest browser cu această vizită',
    "No preview here — open or download this file to view it.": 'Fără previzualizare aici — deschide sau descarcă fișierul pentru a-l vedea.',
    "Kept with this visit": 'Păstrate cu această vizită',
    "Read by Gemini — kept when you save": 'Citite de Gemini — păstrate când salvezi',

    /* dynamic: generate */
    "Type some rough notes first, or attach an image or file": 'Scrie mai întâi câteva note brute sau atașează o imagine ori un fișier',
    "Reading images or PDFs needs Gemini, which isn't available on this site right now — type the notes instead.": 'Citirea imaginilor sau PDF-urilor necesită Gemini, care nu este disponibil pe acest site acum — tastează notele în schimb.',
    "Connect Gemini to read image or PDF attachments — or type the notes yourself.": 'Conectează Gemini pentru a citi atașamente imagine sau PDF — sau tastează notele singur.',
    "Reading attachment…": 'Se citește atașamentul…',
    "Reading attachments…": 'Se citesc atașamentele…',
    "Structuring with Gemini…": 'Se structurează cu Gemini…',
    "Gemini could not read any clinical text from the attachment.": 'Gemini nu a putut citi text clinic din atașament.',
    "Gemini found no clinical content in those notes": 'Gemini nu a găsit conținut clinic în acele note',
    "Could not read the attachment: {err}": 'Atașamentul nu a putut fi citit: {err}',
    "Could not find clinical content in those notes": 'Nu s-a găsit conținut clinic în acele note',
    "Gemini failed, so built-in rules were used. {err}": 'Gemini a eșuat, așa că s-au folosit regulile integrate. {err}',
    "Attachment read and structured with Gemini — check the notes & each line": 'Atașamentul a fost citit și structurat cu Gemini — verifică notele și fiecare rând',
    "Structured with Gemini — check each line before saving": 'Structurat cu Gemini — verifică fiecare rând înainte de salvare',
    "Notes generated — check each line before saving": 'Note generate — verifică fiecare rând înainte de salvare',
    "Gemini request failed.": 'Cererea către Gemini a eșuat.',

    /* dynamic: guide */
    "Building your clinical reasoning guide…": 'Se construiește ghidul de raționament clinic…',
    "Ranked differentials, questions to ask, signs to check and initial workup for this case.": 'Diagnostice diferențiale ordonate, întrebări de adresat, semne de verificat și investigații inițiale pentru acest caz.',
    "The differential &amp; workup guide needs Gemini.": 'Ghidul de diagnostic diferențial și investigații necesită Gemini.',
    "AI isn't available on this site right now, so the guide can't be built. Typed notes can still be structured with the built-in rules.": 'AI nu este disponibil pe acest site acum, așa că ghidul nu poate fi construit. Notele tastate pot fi totuși structurate cu regulile integrate.',
    "Connect Gemini to get ranked differentials, questions to ask the patient, essential signs to check and initial investigations for each note.": 'Conectează Gemini pentru a primi diagnostice diferențiale ordonate, întrebări de adresat pacientului, semne esențiale de verificat și investigații inițiale pentru fiecare notă.',
    "Connect Gemini": 'Conectează Gemini',
    "No note yet.": 'Încă nu există nicio notă.',
    "Type rough notes on the left — or attach a photo/PDF — then press <b>Generate notes</b>. The clinical guide is built alongside your SOAP note.": 'Scrie note brute în stânga — sau atașează o fotografie/PDF — apoi apasă <b>Generează nota</b>. Ghidul clinic este construit împreună cu fișa SOAP.',
    "Ranked differentials, questions to ask the patient, essential signs to check and initial workup — tailored to these notes.": 'Diagnostice diferențiale ordonate, întrebări de adresat pacientului, semne esențiale de verificat și investigații inițiale — adaptate acestor note.',
    "Build clinical guide": 'Construiește ghidul clinic',
    "Generated by Gemini": 'Generat de Gemini',
    " — for learning and decision support. Verify with clinical judgment.": ' — pentru învățare și sprijin decizional. Verifică cu judecata clinică.',
    "Refreshing…": 'Se reîmprospătează…',
    "Refresh guide": 'Reîmprospătează ghidul',
    "Refreshing the guide…": 'Se reîmprospătează ghidul…',
    "Refresh failed: {err}": 'Reîmprospătarea a eșuat: {err}',
    "Local context": 'Context local',
    "⚑ Rule out first": '⚑ Exclude mai întâi',
    "Rule out first": 'Exclude mai întâi',
    "Differential diagnosis": 'Diagnostic diferențial',
    "Fits:": 'Se potrivește:',
    "Distinguish:": 'Lămurire:',
    "Questions to ask": 'Întrebări de adresat',
    "Signs &amp; symptoms to check": 'Semne și simptome de verificat',
    "Signs & symptoms to check": 'Semne și simptome de verificat',
    "Symptom": 'Simptom',
    "Sign": 'Semn',
    "Initial workup": 'Investigații inițiale',
    "Suggested investigations": 'Investigații sugerate',
    "Nothing in this section yet.": 'Încă nimic în această secțiune.',
    "Gemini didn't return this part — press <b>Refresh guide</b> to try again.": 'Gemini nu a returnat această parte — apasă <b>Reîmprospătează ghidul</b> pentru a încerca din nou.',
    "Type some rough notes first": 'Scrie mai întâi câteva note brute',
    "Clinical guide ready — differentials, questions, signs & workup": 'Ghidul clinic este gata — diagnostice diferențiale, întrebări, semne și investigații',
    "Could not build the guide: {err}": 'Ghidul nu a putut fi construit: {err}',
    "Could not build the guide: ": 'Ghidul nu a putut fi construit: ',
    "Can't-miss": 'Nu trebuie ratat',
    "Most likely": 'Cel mai probabil',
    "Likely": 'Probabil',
    "Possible": 'Posibil',

    /* dynamic: export / print / copy */
    "Generated with ChartCadet — de-identified draft. Verify every line before use. Not a substitute for clinical judgment.": 'Generat cu ChartCadet — ciornă anonimizată. Verifică fiecare rând înainte de utilizare. Nu înlocuiește judecata clinică.',
    "Patient: ": 'Pacient: ',
    "Visit: ": 'Consultație: ',
    "Date: ": 'Data: ',
    "Location: ": 'Localizare: ',
    "Note": 'Notă',
    "Not documented": 'Nedocumentat',
    "Noted": 'Notat',
    "Nothing to preview yet.": 'Încă nimic de previzualizat.',
    "Copied {label} — paste into Word, Docs, email or any notes app": 'S-a copiat: {label} — lipește în Word, Docs, e-mail sau orice aplicație de note',
    "Generate a note first": 'Generează mai întâi o notă',
    "PDF download is unavailable. Use Print instead.": 'Descărcarea PDF nu este disponibilă. Folosește Tipărește.',
    "Nothing to download yet": 'Încă nimic de descărcat',
    "PDF downloaded": 'PDF descărcat',
    "Nothing to print yet": 'Încă nimic de tipărit',
    "Could not open the print dialog": 'Dialogul de tipărire nu a putut fi deschis',
    "Nothing to copy yet": 'Încă nimic de copiat',
    "Selected — press Ctrl+C (or ⌘C) to copy": 'Selectat — apasă Ctrl+C (sau ⌘C) pentru a copia',

    /* dynamic: history + examples */
    "Note loaded from history": 'Notă încărcată din istoric',
    "Note deleted": 'Notă ștearsă',
    "Nothing to save yet": 'Încă nimic de salvat',
    "Note updated in history": 'Notă actualizată în istoric',
    "Saved to history": 'Salvat în istoric',
    "Example loaded — press Generate notes": 'Exemplu încărcat — apasă Generează nota',
    "Example loaded — press Generează nota": 'Exemplu încărcat — apasă Generează nota',
    " years": ' de ani',
    " y": ' ani',

    /* time / misc */
    "Email is never sent; everything happens in this browser.": 'Nu se trimite niciun e-mail; totul se întâmplă în acest browser.',
    "Interface language": 'Limba interfeței',
    "Privacy filter removed {n} possible identifier before sending or saving. Please check the notes for anything it may have missed.": 'Filtrul de confidențialitate a eliminat {n} posibil identificator înainte de trimitere sau salvare. Verifică notele pentru ceva ce ar fi putut omite.',
    "Privacy filter removed {n} possible identifiers before sending or saving. Please check the notes for anything it may have missed.": 'Filtrul de confidențialitate a eliminat {n} posibili identificatori înainte de trimitere sau salvare. Verifică notele pentru ceva ce ar fi putut omite.',
    "Could not read the attachment.": 'Atașamentul nu a putut fi citit.',
    "Could not read the file.": 'Fișierul nu a putut fi citit.',
    "Gemini returned no guide content. Try again.": 'Gemini nu a returnat conținut pentru ghid. Încearcă din nou.',
    "De-identified draft": 'Ciornă anonimizată',
    "DIFFERENTIAL DIAGNOSIS": 'DIAGNOSTIC DIFERENȚIAL',
    "Generated with Gemini for learning and decision support — verify before use.": 'Generat cu Gemini pentru învățare și sprijin decizional — verifică înainte de utilizare.',
    "LOCAL CONTEXT": 'CONTEXT LOCAL',
    "RULE OUT FIRST": 'EXCLUDE MAI ÎNTÂI',
    "QUESTIONS TO ASK": 'ÎNTREBĂRI DE ADRESAT',
    "SIGNS & SYMPTOMS TO CHECK": 'SEMNE ȘI SIMPTOME DE VERIFICAT',
    "INITIAL WORKUP": 'INVESTIGAȚII INIȚIALE',
    "CLINICAL REASONING GUIDE": 'GHID DE RAȚIONAMENT CLINIC',
    "symptom": 'simptom',
    "sign": 'semn',
    "female": 'sex feminin',
    "male": 'sex masculin',
    "De-identified patient": 'Pacient anonimizat',
    "Frequently asked questions": 'Întrebări frecvente',
    "Back to app": 'Înapoi la aplicație',
    "What is ChartCadet?": 'Ce este ChartCadet?',
    "How many free notes do I get?": 'Câte note gratuite primesc?',
    "What are case codes?": 'Ce sunt codurile de caz?',
    "How do I add a follow-up visit?": 'Cum adaug o vizitare de urmărire?',
    "Can I ask the AI about a case?": 'Pot să întreab despre un caz?',
    "Can I attach an ECG, report or photo to a visit?": 'Pot atașa un ECG, un rezultat de analiză sau o poză la o vizită?',
    "How do I get a PDF?": 'Cum obții un fișier PDF?',
    "ChartCadet turns de-identified rough clinical notes into clean SOAP notes, a differential and workup guide, referral letters and discharge summaries.": 'ChartCadet transformă notițele brute, anonimizate, în note SOAP clare, un ghid de diferențial și planificare, scrisuri de referal și rezumate de încădere.',
    "15 free notes, then the demo trial is complete. Access codes give unlimited notes.": '15 note gratuite, apoi demonstrația este completată. Codurile de acces oferă note nelimitate.',
    "A case code like CASE-7F3K groups all visits for the same patient. Reuse the code and type only what changed; previous visits are included automatically.": 'Un cod de caz precum CASE-7F3K grupează toate vizitele pentru același pacient. Reutilizează codul și scrie doar ce s-a schimbat; vizitele anterioare sunt incluse automat.',
    "Save a note under a case code, then in History open the case and press Add follow-up, or keep the code and generate a new visit for the same patient.": 'Salvează o notă sub un cod de caz, apoi în Istoric deschide cazul și apasă Adaugă urmărire, sau reține codul și generează o nouă vizitare pentru același pacient.',
    "Yes — open Timeline & Ask in History to see all visits together and ask questions about the case.": 'Da — deschide Cronologie și întrebări (Timeline & Ask) în Istoric pentru a vedea toate vizitele împreună și a întreba despre caz.',
    "Yes — attach the file (up to 6 files, 12 MB each) and press Generate: Gemini reads it for that note, and the file is kept with that visit. Tap or click its thumbnail in the result, in History, or in Timeline & Ask to open, view or download it again. Attachments are free for everyone and saved only in this browser — never uploaded to our server.": 'Da — atașează fișierul (până la 6 fișiere, 12 MB fiecare) și apasă Generează: Gemini îl citește pentru acea notă, iar fișierul rămâne păstrat cu acea vizită. Atinge sau apasă pe miniatură în rezultat, în Istoric sau în Cronologie și întrebări (Timeline & Ask) ca să-l deschizi, să-l vezi sau să-l descarci din nou. Atașamentele sunt gratuite pentru toți și salvate doar în acest browser — nu sunt încărcate niciodată pe serverul nostru.',
    "Press Download PDF to save a PDF of the current output. For case visits, each visit's SOAP parts are included.": 'Apasă Descarcă PDF pentru a salva un fișier PDF al output-ului curent. Pentru vizitele de caz, fiecare partea SOAP este inclusă.',
    "How are the free notes used?": 'Câte note gratuite folosesc?',
    "Each generated note uses one free note, and asking a question about a case with Gemini uses one too. Saving to history does not use a note.": 'Fiecare notă generată consumă o notă gratuită, iar întrebarea unei întrebări despre un caz cu Gemini consumă și una. Salvarea în istoric nu consumă nicio notă.',
    "What happens with an access code?": 'Ce se întâmplă cu un cod de acces?',
    "With an access code you get unlimited notes — the free trial is bypassed.": 'Cu un cod de acces notele sunt nelimitate — demo trial-ul este dezactivat.',
    /* Word / Excel export */
    "Download Word": 'Descarcă Word',
    "Download Excel": 'Descarcă Excel',
    "Word document downloaded": 'Document Word descărcat',
    "Excel workbook downloaded": 'Foaie de calcul Excel descărcată',
    "Word download failed: {err}": 'Descărcarea Word a eșuat: {err}',
    "Excel download failed: {err}": 'Descărcarea Excel a eșuat: {err}',
    "Word export is unavailable right now.": 'Exportul Word nu este disponibil acum.',
    "Excel export is unavailable right now.": 'Exportul Excel nu este disponibil acum.',
    "Section": 'Secțiune',
    "Item": 'Element',
    "Diagnosis": 'Diagnostic',
    "Likelihood": 'Probabilitate',
    "Distinguishing": 'Element distinctiv',
    "Category": 'Categorie',
    "Question": 'Întrebare',
    "What to look for": 'Ce să urmărești',
    "System": 'Sistem',
    "Type": 'Tip',
    "Why": 'De ce',
    "Finding": 'Constatare',
    "Concern": 'Îngrijorare',
    "Date": 'Data',
    "Test": 'Analiză / test',
    "Visits": 'Vizite'
  };

  /* Markup-heavy static blocks, keyed by data-i18n-html attribute. */
  var HTML_RO = {
    heroTitle: 'De la notițe brute la <span class="hl">fișe gata de vizită</span>.',
    privacyTitle: '<b>Anonimizat prin design — folosește doar note fără date de identificare.</b>',
    privacyBody: 'Nu introduce nume de pacienți, numere de spital/CNP sau fișă medicală, date de naștere, adrese sau numere de telefon. Identificatorii evidente precum „Dl Ion Popescu” sau „Nume: …” sunt înlocuiți automat cu <code>[name removed]</code> înainte de a fi trimiși. Notele ajung la Google Gemini doar când apeși Generează, iar notele salvate rămân în acest browser.',
    emptySub: 'Scrie note brute în stânga (sau încarcă o demonstrație) și apasă <b>Generează nota</b>.',
    footer: '<b>ChartCadet</b> este o demonstrație anonimizată pentru exersarea documentației și învățare. <b>Confidențialitate și siguranță:</b> nu introduce niciodată nume de pacienți sau detalii care îi identifică. Notele tastate, secțiunile SOAP și atașamentele sunt trimise la Google Gemini doar când apeși Generează sau Reîmprospătează ghidul; notele salvate rămân în acest browser și nu sunt încărcate pe serverul nostru. Rezultatul AI este o ciornă și poate greși — verifică totul înainte de a-l folosi clinic; nu constituie sfat medical sau diagnostic.',
    docHint: '<b>Descarcă PDF</b> salvează un fișier PDF gata de deschis direct pe dispozitiv — fără dialog de tipărire sau imprimantă. <b>Tipărește</b> deschide dialogul de tipărire al browserului (alege „Salvează ca PDF” acolo dacă preferi).',
    copySub: 'Browserul tău a blocat copierea automată. Textul de mai jos este deja selectat — apasă <b>Ctrl+C</b> (sau <b>⌘C</b> / apasă lung → Copiază) pentru a-l copia.',
    aiHint: 'Obține o cheie gratuită la <b>aistudio.google.com/apikey</b>. O cheie introdusă aici este salvată doar în acest browser. Pentru o configurație mai sigură, pune-o în <code>.env</code> și rulează <code>node server.js</code> — cheia nu ajunge niciodată în browser.'
  };

  var memoryLang = null;

  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  function getLang() {
    if (memoryLang) return memoryLang;
    var v = null;
    try { v = root.localStorage && root.localStorage.getItem(STORAGE_KEY); } catch (e) {}
    memoryLang = (v && LANGS[v]) ? v : 'en';
    return memoryLang;
  }

  function setLang(lang) {
    memoryLang = LANGS[lang] ? lang : 'en';
    try { if (root.localStorage) root.localStorage.setItem(STORAGE_KEY, memoryLang); } catch (e) {}
    return memoryLang;
  }

  function t(text, vars, lang) {
    lang = lang || getLang();
    var src = String(text == null ? '' : text);
    var out = (lang !== 'en' && RO[src] !== undefined) ? RO[src] : src;
    if (vars) {
      out = out.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m; });
    }
    return out;
  }

  /* ---------- static DOM translation (cached originals) ---------- */
  var collected = false;
  var textNodes = [];   // { node, orig }
  var attrNodes = [];   // { el, attr, orig }
  var htmlNodes = [];   // { el, key, orig }
  var titleOrig = null;

  // Containers whose text is written by app.js are skipped: they are rendered with t().
  var SKIP_IDS = ['toast', 'historyList', 'historyCount', 'guideBody', 'guideTabDot', 'outputEngine', 'printPreview', 'printArea',
    'copyFallbackText', 'trialBadge', 'engineLine', 'generateBtn', 'aiBtn', 'privacyNote', 'trialNote', 'aiStatus', 'aiServerInfo', 'attachList'];

  function isSkipped(el) {
    while (el && el.nodeType === 1) {
      if (el.hasAttribute && el.hasAttribute('data-i18n-skip')) return true;
      var tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'DATALIST') return true;
      if (el.hasAttribute && el.hasAttribute('data-i18n-html')) return true;
      if (el.id && SKIP_IDS.indexOf(el.id) !== -1) return true;
      el = el.parentElement;
    }
    return false;
  }

  function collect() {
    if (collected || !root.document || !root.document.body) return;
    collected = true;
    var doc = root.document;
    titleOrig = doc.title;

    // Markup-heavy blocks first (their inner text is skipped below).
    var blocks = doc.querySelectorAll('[data-i18n-html]');
    for (var b = 0; b < blocks.length; b++) {
      var el = blocks[b];
      var key = el.getAttribute('data-i18n-html');
      if (HTML_RO[key] !== undefined) htmlNodes.push({ el: el, key: key, orig: el.innerHTML });
    }

    // Text nodes that have a translation (others are left untouched).
    var walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */, null, false);
    var n;
    while ((n = walker.nextNode())) {
      if (!norm(n.nodeValue)) continue;
      if (isSkipped(n.parentElement)) continue;
      var k = norm(n.nodeValue);
      if (RO[k] === undefined) continue;
      textNodes.push({ node: n, orig: n.nodeValue, key: k });
    }

    // Translatable attributes.
    var attrs = ['placeholder', 'aria-label', 'title'];
    var all = doc.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (isSkipped(e)) continue;
      for (var a = 0; a < attrs.length; a++) {
        var at = attrs[a];
        if (!e.hasAttribute(at)) continue;
        var val = e.getAttribute(at);
        if (!norm(val)) continue;
        if (RO[norm(val)] === undefined) continue;
        attrNodes.push({ el: e, attr: at, orig: val });
      }
    }
  }

  /* Only re-translates nodes/attributes that still hold the value we last applied, so content
     rewritten by app.js (counts, status lines, labels in skipped containers) is never clobbered. */
  function applyStatic(lang) {
    if (!root.document || !root.document.body) return;
    lang = LANGS[lang] ? lang : 'en';
    collect();
    var doc = root.document;
    var ro = lang === 'ro';
    doc.documentElement.lang = lang;
    if (titleOrig && doc.getElementById('generateBtn')) doc.title = ro
      ? 'ChartCadet — De la notițe brute la fișe gata de vizită'
      : titleOrig;

    htmlNodes.forEach(function (h) {
      if (h.applied !== undefined && h.el.innerHTML !== h.applied) return;
      var next = (ro && HTML_RO[h.key] !== undefined) ? HTML_RO[h.key] : h.orig;
      if (h.el.innerHTML !== next) h.el.innerHTML = next;
      h.applied = next;
    });
    textNodes.forEach(function (item) {
      if (item.applied !== undefined && item.node.nodeValue !== item.applied) return;
      var tr = (ro && RO[item.key] !== undefined) ? RO[item.key] : null;
      var orig = item.orig;
      var next;
      if (tr === null) next = orig;
      else {
        var lead = (orig.match(/^\s*/) || [''])[0];
        var tail = (orig.match(/\s*$/) || [''])[0];
        next = lead + tr + tail;
      }
      if (item.node.nodeValue !== next) item.node.nodeValue = next;
      item.applied = next;
    });
    attrNodes.forEach(function (item) {
      if (item.applied !== undefined && item.el.getAttribute(item.attr) !== item.applied) return;
      var k = norm(item.orig);
      var tr = (ro && RO[k] !== undefined) ? RO[k] : null;
      var next = tr === null ? item.orig : tr;
      if (item.el.getAttribute(item.attr) !== next) item.el.setAttribute(item.attr, next);
      item.applied = next;
    });
  }

  /* Static pages without app.js (faq.html) get their language switcher wired here;
     the inline-script version was blocked by the server's script-src 'self' CSP. */
  function autoWire() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('generateBtn')) return;
    var sel = document.getElementById('uiLang');
    if (!sel) return;
    var lang = getLang();
    sel.value = lang;
    sel.addEventListener('change', function () {
      setLang(sel.value);
      applyStatic(sel.value);
    });
    applyStatic(lang);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoWire);
    else autoWire();
  }

  root.ChartI18n = {
    STORAGE_KEY: STORAGE_KEY,
    LANGS: LANGS,
    getLang: getLang,
    setLang: setLang,
    t: t,
    applyStatic: applyStatic
  };
  if (typeof module === 'object' && module.exports) module.exports = root.ChartI18n;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
