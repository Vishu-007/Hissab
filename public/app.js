/* Hisaab client: voice flow, slot filling, confirmations, offline queue. */
(function () {
  'use strict';
  const P = window.HisaabParser;
  const $ = (id) => document.getElementById(id);
  const S = {
    data: null,
    pending: null,        // { kind: 'slot'|'confirm', ... }
    noiseFails: 0,
    lastAudio: null,      // { base64, mime } of the most recent utterance
    tap: { contractorId: null, attendance: 1 },
  };
  const QUEUE_KEY = 'hisaab_offline_queue';
  const judge = window.HisaabWalkthrough;
  let judgeId = null;
  let judgeQueue = [];

  // ---------- money + words ----------
  const rupees = (p) => p / 100;
  const paise = (r) => Math.round(r * 100);
  const inr = (p) => '₹' + rupees(p).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const hiName = (c) => (c && (c.nameHi || c.name)) || '';
  const contractorById = (id) => S.data.contractors.find((c) => c.id === id);
  const visibleContractors = () => S.data.contractors.filter((c) => !c.hidden);
  const activeEntries = () => S.data.entries.filter((e) => !e.removedAt);
  const attWord = (a) => (a === 0.5 ? 'आधा दिन' : a === 1.5 ? 'डेढ़ हाज़िरी' : a === 2 ? 'दो हाज़िरी' : 'पूरी हाज़िरी');
  function dayWord(date) {
    if (date === S.data.today) return 'आज';
    if (date === isoOffset(-1)) return 'कल';
    return date.slice(8, 10) + '/' + date.slice(5, 7);
  }
  function isoOffset(days) {
    const d = new Date(S.data.today + 'T12:00:00');
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  // ---------- speaking ----------
  let hindiVoice = null;
  function pickVoice() {
    const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    hindiVoice = voices.find((v) => v.lang === 'hi-IN') || voices.find((v) => /^hi/.test(v.lang)) || null;
  }
  if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

  function say(text, tone) {
    $('say').textContent = text;
    $('reply').className = 'reply' + (tone ? ' ' + tone : '');
    $('answers').classList.toggle('hidden', !(S.pending && S.pending.kind === 'confirm'));
    $('statementLink').classList.add('hidden');
    if (!window.speechSynthesis) return Promise.resolve();
    return new Promise((resolve) => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/₹/g, '').replace(/,(?=\d)/g, ''));
      u.lang = 'hi-IN';
      if (hindiVoice) u.voice = hindiVoice;
      u.rate = 0.95;
      u.onend = resolve; u.onerror = resolve;
      speechSynthesis.speak(u);
      setTimeout(resolve, 12000);
    });
  }
  const ask = (text) => say(text, 'ask');
  function confirmChange(prompt, approve, decline = () => say('ठीक है, हिसाब नहीं बदला।')) {
    S.pending = { kind: 'confirm', what: 'change', prompt, approve, decline };
    return ask(prompt);
  }

  // ---------- server ----------
  function ledgerUrl(url) {
    return judgeId ? url + '?judgeSession=' + encodeURIComponent(judgeId) : url;
  }

  async function api(method, url, body) {
    if (judge && !judgeId && url !== '/api/judge/session') throw new Error('Walkthrough is still loading');
    const r = await fetch(ledgerUrl(url), { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 410) judge?.unavailable(data.error);
      const e = new Error(data.error || 'Request failed');
      e.status = r.status;
      throw e;
    }
    return data;
  }
  async function refresh() { S.data = await api('GET', '/api/state'); render(); }

  const readQueue = () => judge ? judgeQueue : JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  const writeQueue = (queue) => {
    if (judge) judgeQueue = queue;
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  };
  function newClientEntryId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function queueOffline(entry) {
    const q = readQueue();
    q.push(entry);
    writeQueue(q);
    render();
  }

  let flushingQueue = false;
  async function flushQueue() {
    if (!S.data || flushingQueue || !navigator.onLine) return;
    const q = readQueue();
    if (!q.length) return;
    flushingQueue = true;
    let saved = 0;
    try {
      if (q.some((item) => !item.clientEntryId)) {
        for (const item of q) item.clientEntryId ||= newClientEntryId();
        writeQueue(q);
      }
      for (const item of q) {
        try { await api('POST', '/api/entries', item); }
        catch (e) { if (!e.status || e.status >= 500) break; else continue; }
        writeQueue(readQueue().filter((queued) => queued.clientEntryId !== item.clientEntryId));
        saved += 1;
      }
      await refresh().catch(() => render());
      const left = q.length - saved;
      return left
        ? say(`${saved} हिसाब जुड़ गए। ${left} अभी बाकी हैं। बाद में फिर कोशिश कीजिए।`, 'err')
        : say(`${saved} पुराना हिसाब जुड़ गया।`, 'ok');
    } finally {
      flushingQueue = false;
    }
  }
  const retryQueue = () => flushQueue().catch(() => say('फ़ोन में रखा हिसाब अभी नहीं जुड़ सका। फिर कोशिश कीजिए।', 'err'));
  $('retryQueue').addEventListener('click', retryQueue);
  window.addEventListener('online', () => { $('offline').classList.add('hidden'); retryQueue(); });
  window.addEventListener('offline', () => $('offline').classList.remove('hidden'));

  // ---------- understanding one utterance ----------
  async function handleUtterance(text, confidence) {
    if (!S.data) return say('हिसाब लोड हो रहा है। थोड़ी देर में फिर कोशिश कीजिए।', 'err');
    text = (text || '').trim();
    $('heard').textContent = text ? `आपने कहा: “${text}”` : '';
    if (!text || (confidence > 0 && confidence < 0.4)) return noise();
    S.noiseFails = 0;

    if (S.pending) return continuePending(text);

    const r = P.parse(text, { contractors: S.data.contractors });
    switch (r.intent) {
      case 'LOG_WORK': return startLog(r.fields, text);
      case 'EDIT_ENTRY': return askEdit(r.fields, text);
      case 'QUERY_BALANCE': return tellBalance(r.fields.contractor);
      case 'PAYMENT': return askPayment(r.fields, text);
      case 'EXPORT_COMPLAINT': return exportClaim(r.fields.contractor);
      case 'EXPORT_SHARE': return shareSummary(r.fields.contractor);
      case 'REMOVE': return askRemove(r.fields, text);
      case 'RESTORE': return askRestore(r.fields, text);
      case 'CLARIFY_NEGATION':
        return say('कोई हिसाब नहीं बदला। जो काम किया या जो पैसे मिले, वही फिर से बोलिए।', 'err');
      default:
        return say('मैं हिसाब लिखता हूँ। आज का काम बताइए, जैसे: आज रमेश की साइट पे पूरी हाज़िरी, 650 तय हुआ।', 'err');
    }
  }

  function noise() {
    S.noiseFails += 1;
    if (S.noiseFails >= 2) {
      showTapPanel();
      return say('आवाज़ साफ़ नहीं आई। नीचे बटन दबाकर भी लिख सकते हैं।', 'err');
    }
    return say('आवाज़ साफ़ नहीं आई, फिर से बोलिए।', 'err');
  }

  // LOG_WORK: fill missing slots one question at a time, sanity-check, save.
  function startLog(f, transcript) {
    const draft = {
      contractor: f.contractor, day: f.day, attendance: f.attendance, otHours: f.otHours,
      wage: f.wage, advance: f.advance, transcript, audio: S.lastAudio, overtimeMentioned: f.overtimeMentioned,
    };
    return nextStep(draft);
  }

  function nextStep(d) {
    if (!d.contractor) { S.pending = { kind: 'slot', slot: 'contractor', draft: d }; return ask('किस ठेकेदार के साथ काम किया?'); }
    const known = d.contractor.id ? contractorById(d.contractor.id) : null;
    if (d.wage === null && !known) { S.pending = { kind: 'slot', slot: 'wage', draft: d }; return ask(`${d.contractor.name} के साथ रोज़ का कितना तय हुआ?`); }
    if (d.wage !== null && paise(d.wage) <= 0) { S.pending = { kind: 'slot', slot: 'wage', draft: d }; return ask('सही रकम बोलिए।'); }
    if (d.overtimeMentioned && d.otHours === null) { S.pending = { kind: 'slot', slot: 'otHours', draft: d }; return ask('कितने घंटे ओवरटाइम किया?'); }
    const date = d.day === 'yesterday' ? isoOffset(-1) : S.data.today;
    if (known && !d.dupChecked && activeEntries().some((e) => e.contractorId === known.id && e.date === date)) {
      S.pending = { kind: 'confirm', what: 'duplicate', draft: d };
      return ask(`${dayWord(date)} का ${hiName(known)} का हिसाब पहले से है। फिर भी जोड़ूँ?`);
    }
    const usualRate = known ? rupees(known.ratePaise) : null;
    const unusualRate = usualRate !== null && d.wage !== null && Math.abs(d.wage - usualRate) / usualRate > 0.3;
    if (!known || d.contractor.fuzzy || d.advance > 0 || (d.otHours !== null && !Number.isInteger(d.otHours)) || unusualRate) {
      let summary = `${dayWord(date)} ${hiName(known || d.contractor)} के यहाँ ${attWord(d.attendance)}, रेट ${d.wage ?? usualRate} रुपये`;
      if (d.otHours) summary += `, ओवरटाइम ${d.otHours} घंटे`;
      if (d.advance) summary += `, खर्ची ${d.advance} रुपये`;
      if (unusualRate) summary += `। आम रेट ${usualRate} रुपये है`;
      return confirmChange(`${summary}। सही है, लिख दूँ?`, (answer) => {
        d.transcript += ` → ${answer}`;
        return saveLog(d, date, known);
      }, () => {
        if (!unusualRate) return say('ठीक है, नहीं लिखा। सही हिसाब फिर से बोलिए।');
        S.pending = { kind: 'slot', slot: 'wage', draft: d };
        return ask('सही रकम बोलिए।');
      });
    }
    return saveLog(d, date, known);
  }

  async function saveLog(d, date, known) {
    S.pending = null;
    const payload = {
      clientEntryId: newClientEntryId(),
      contractorId: known ? known.id : null,
      contractorName: known ? known.name : d.contractor.name,
      date, attendance: d.attendance, otHours: d.otHours || 0,
      ratePaise: d.wage !== null ? paise(d.wage) : undefined,
      advancePaise: paise(d.advance || 0),
      transcript: d.transcript,
      audioBase64: d.audio && d.audio.base64, audioMime: d.audio && d.audio.mime,
      recordedAt: new Date().toISOString(),
    };
    let res;
    try {
      res = await api('POST', '/api/entries', payload);
    } catch (e) {
      if (!e.status || e.status >= 500) {
        try { queueOffline(payload); }
        catch (_) { return say('हिसाब फ़ोन में नहीं रखा जा सका। कनेक्शन आने पर दोबारा बोलिए।', 'err'); }
        return say('हिसाब फ़ोन में रखा है। कनेक्शन आने पर फिर कोशिश होगी।', 'ok');
      }
      return say('सेव नहीं हुआ: ' + e.message, 'err');
    }
    const refreshed = await refresh().then(() => true, () => false);
    const c = contractorById(res.entry.contractorId) || d.contractor;
    let line = `ठीक है। ${dayWord(date)} ${hiName(c)} के यहाँ ${attWord(d.attendance)}, ${rupees(res.entry.ratePaise)} रुपये`;
    if (d.otHours) line += `, ओवरटाइम ${d.otHours} घंटे`;
    if (d.advance) line += `, खर्ची ${d.advance}`;
    line += `। ${hiName(c)} पर अब ${rupees(res.summary.balance)} रुपये बाकी।`;
    if (!refreshed) line += ' हिसाब सेव है। सूची देखने के लिए पेज फिर खोलिए।';
    return say(line, 'ok');
  }

  function continuePending(text) {
    const p = S.pending;
    if (p.what === 'change') {
      const answer = P.parseYesNo(text);
      if (!answer) return ask(`${p.prompt} हाँ या ना बोलिए।`);
      S.pending = null;
      return answer === 'yes' ? p.approve(text) : p.decline();
    }
    if (p.kind === 'confirm' && (p.what === 'remove' || p.what === 'restore')) {
      const yn = P.parseYesNo(text);
      if (!yn) return ask('हाँ या ना बोलिए।');
      S.pending = null;
      if (yn === 'no') return say(p.what === 'remove' ? 'ठीक है, नहीं हटाया।' : 'ठीक है, वापस नहीं जोड़ा।');
      return p.what === 'remove' ? doRemove(p.ref, `${p.transcript} → ${text}`) : doRestore(p.ref, `${p.transcript} → ${text}`);
    }
    // "galat hai, hata do" while a question is open: drop the half-told entry.
    if (p.kind === 'slot' && P.parse(text, { contractors: S.data.contractors }).intent === 'REMOVE') {
      S.pending = null;
      return say('ठीक है, यह हिसाब नहीं लिखा।');
    }
    const d = p.draft;
    if (p.kind === 'confirm') {
      const yn = P.parseYesNo(text);
      if (!yn) return ask('हाँ या ना बोलिए।');
      S.pending = null;
      if (yn === 'no') return say('ठीक है, नहीं जोड़ा।');
      d.transcript += ` → ${text}`;
      d.dupChecked = true;
      return nextStep(d);
    }
    if (p.kind === 'slot') {
      const tokens = P.tokenize(text);
      const nums = tokens.filter((t) => /^\d+(\.\d+)?$/.test(t)).map(Number);
      if (p.slot === 'contractor') {
        if (P.isNegated(tokens)) return ask('सही ठेकेदार का नाम बोलिए।');
        const found = P.findContractor(tokens, S.data.contractors);
        if (found) d.contractor = found;
        else {
          const word = tokens.find((t) => !/^\d/.test(t) && !['ke', 'के', 'saath', 'साथ', 'thekedar', 'ठेकेदार', 'ji', 'जी'].includes(t));
          if (!word) return ask('ठेकेदार का नाम बोलिए।');
          d.contractor = { id: null, name: /^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word, known: false };
        }
      } else if (p.slot === 'wage') {
        if (P.isNegated(tokens) || nums.length !== 1 || nums[0] <= 0) return ask('एक सही रकम बोलिए। जैसे: 650।');
        d.wage = nums[0];
      } else if (p.slot === 'otHours') {
        if (P.isNegated(tokens) || nums.length !== 1 || nums[0] > 12) return ask('कितने घंटे? जैसे: 2 घंटे।');
        d.otHours = nums[0];
      }
      d.transcript += ` → ${text}`;
      S.pending = null;
      return nextStep(d);
    }
  }

  function askEdit(f, transcript) {
    const date = f.day === 'yesterday' ? isoOffset(-1) : S.data.today;
    const fields = { advance: ['advancePaise', 'खर्ची'], otHours: ['otHours', 'ओवरटाइम'], wage: ['ratePaise', 'रेट'] };
    const [key, label] = fields[f.field];
    const expected = key.endsWith('Paise') ? paise(f.from) : f.from;
    const matches = activeEntries().filter((e) => e.date === date && e[key] === expected && (!f.contractor || e.contractorId === f.contractor.id));
    if (!matches.length) return say(`${dayWord(date)} का ${label} ${f.from} वाला हिसाब नहीं मिला।`, 'err');
    if (matches.length > 1) return say('इस रकम के एक से ज़्यादा हिसाब हैं। ठेकेदार का नाम लेकर फिर से बोलिए, या नीचे हिसाब देखिए।', 'err');
    const [target] = matches;
    const c = contractorById(target.contractorId);
    return confirmChange(`${dayWord(date)} ${hiName(c)} का ${label} ${f.from} से ${f.to} कर दूँ?`,
      (answer) => editEntry(target, f, label, `${transcript} → ${answer}`));
  }

  async function editEntry(target, f, label, transcript) {
    let res;
    try {
      res = await api('POST', '/api/entries/revise', { entryId: target.id, field: f.field, value: f.to, transcript });
    } catch (e) {
      if (!e.status) return say('सर्वर से नहीं जुड़ पाया। थोड़ी देर बाद फिर बोलिए।', 'err');
      const hint = f.field === 'otHours' ? ' ओवरटाइम 0 से 12 घंटे तक ही हो सकता है।' : '';
      return say(`${label} ${f.to} नहीं बदल सका, पुराना हिसाब वैसा ही है।${hint} फिर से बोलिए।`, 'err');
    }
    await refresh();
    const c = contractorById(target.contractorId);
    return say(`${dayWord(target.date)} का ${label} ${f.to} कर दिया। पुराना हिसाब भी रखा है। ${hiName(c)} पर अब ${rupees(res.summary.balance)} रुपये बाकी।`, 'ok');
  }

  function tellBalance(fc) {
    if (fc && fc.id) {
      const c = contractorById(fc.id);
      const s = c.summary;
      judge?.update(S.data, { type: 'balance', contractorId: c.id });
      return say(`${hiName(c)} ने ${s.days} दिन का ${rupees(s.earned)} रुपये देना है। ${rupees(s.advances + s.paid)} मिल चुके, ${rupees(s.balance)} बाकी।`, 'ok');
    }
    const parts = visibleContractors().map((c) => `${hiName(c)} पर ${rupees(c.summary.balance)}`);
    const total = visibleContractors().reduce((s, c) => s + c.summary.balance, 0);
    return say(`${parts.join(', ')}। कुल ${rupees(total)} रुपये बाकी।`, 'ok');
  }

  function askPayment(f, transcript) {
    if (!f.contractor || !f.contractor.id) return ask('किस ठेकेदार ने पैसे दिए? नाम के साथ बोलिए।');
    if (paise(f.amount) <= 0) return say('मिली हुई रकम फिर से बोलिए।', 'err');
    const c = contractorById(f.contractor.id);
    const date = f.day === 'yesterday' ? isoOffset(-1) : S.data.today;
    return confirmChange(`${dayWord(date)} ${hiName(c)} से ${f.amount} रुपये मिले। सही है, लिख दूँ?`,
      (answer) => recordPayment(f, date, `${transcript} → ${answer}`));
  }

  async function recordPayment(f, date, transcript) {
    let res;
    try {
      res = await api('POST', '/api/payments', { contractorId: f.contractor.id, amountPaise: paise(f.amount), date, transcript });
    } catch (e) {
      return say(e.status ? 'पैसे नहीं लिख सका। ठेकेदार का नाम और रकम फिर से बोलिए।' : 'सर्वर से नहीं जुड़ पाया। थोड़ी देर बाद फिर बोलिए।', 'err');
    }
    await refresh();
    const c = contractorById(f.contractor.id);
    return say(`${hiName(c)} से ${f.amount} रुपये मिले, लिख लिया। अब ${rupees(res.summary.balance)} बाकी।`, 'ok');
  }

  function pickContractor(fc) {
    if (fc && fc.id) return contractorById(fc.id);
    return [...visibleContractors()].sort((a, b) => b.summary.balance - a.summary.balance)[0];
  }

  function exportClaim(fc) {
    const c = pickContractor(fc);
    if (!c) return say('मज़दूरी का हिसाब बनाने के लिए पहले काम लिखिए।', 'err');
    const message = say(`${hiName(c)} का मज़दूरी का हिसाब तैयार है। ${rupees(c.summary.balance)} रुपये बाकी हैं। नीचे दिए बटन से खोलिए।`, 'ok');
    const url = ledgerUrl('/claim/' + encodeURIComponent(c.id));
    $('statementLink').href = url;
    $('statementLink').classList.remove('hidden');
    judge?.update(S.data, { type: 'statement', contractorId: c.id, url });
    return message;
  }

  async function shareSummary(fc) {
    const c = pickContractor(fc);
    const s = c.summary;
    const text = `हिसाब (${S.data.worker.nameHi || S.data.worker.name}): ${hiName(c)} — ${s.days} दिन, कुल ${inr(s.earned)}, मिले ${inr(s.advances + s.paid)}, बाकी ${inr(s.balance)}।`;
    const url = location.origin + ledgerUrl('/claim/' + encodeURIComponent(c.id));
    try {
      if (navigator.share) await navigator.share({ title: 'Hisaab', text, url });
      else { await navigator.clipboard.writeText(text + ' ' + url); }
    } catch (_) { /* user cancelled share */ }
    return say(`${hiName(c)} का हिसाब भेजने के लिए तैयार है। ${rupees(s.balance)} रुपये बाकी।`, 'ok');
  }

  // ---------- removing and restoring (nothing is ever erased) ----------
  // Entries and payments as one list: { kind, rec }, newest first.
  function records() {
    const all = [...S.data.entries.map((rec) => ({ kind: 'entry', rec })), ...S.data.payments.map((rec) => ({ kind: 'payment', rec }))];
    return all.sort((a, b) => (b.rec.createdAt || '').localeCompare(a.rec.createdAt || '') || b.rec.date.localeCompare(a.rec.date));
  }
  const findRecord = (kind, id) => records().find((r) => r.kind === kind && r.rec.id === id);

  function describe({ kind, rec }) {
    const c = contractorById(rec.contractorId);
    if (kind === 'payment') return `${dayWord(rec.date)} ${hiName(c)} से मिले ${rupees(rec.amountPaise)} रुपये`;
    return `${dayWord(rec.date)} का ${hiName(c)} का हिसाब, ${attWord(rec.attendance)}, ${rupees(rec.ratePaise)} रुपये`;
  }

  // Narrow by what was said (day, contractor, entry or payment), then take the
  // most recent: "galat hai, hata do" right after a mistake removes that one.
  function pickRecord(f, removed) {
    const date = f.day === 'yesterday' ? isoOffset(-1) : f.day === 'today' ? S.data.today : null;
    const list = records().filter(({ kind, rec }) => Boolean(rec.removedAt) === removed
      && (!f.target || f.target === kind)
      && (!date || rec.date === date)
      && (!f.contractor || !f.contractor.id || rec.contractorId === f.contractor.id));
    if (removed) list.sort((a, b) => b.rec.removedAt.localeCompare(a.rec.removedAt));
    return list[0] || null;
  }

  function askRemove(f, transcript) {
    const r = pickRecord(f, false);
    if (!r) return say('हटाने के लिए ऐसा कोई हिसाब नहीं मिला।', 'err');
    S.pending = { kind: 'confirm', what: 'remove', ref: { kind: r.kind, id: r.rec.id }, transcript };
    return ask(`${describe(r)}। यह हटाऊँ?`);
  }

  function askRestore(f, transcript) {
    const r = pickRecord(f, true);
    if (!r) return say('वापस लाने के लिए कुछ नहीं मिला।', 'err');
    S.pending = { kind: 'confirm', what: 'restore', ref: { kind: r.kind, id: r.rec.id }, transcript };
    return ask(`${describe(r)}। ${duplicateNote(r)}वापस जोड़ूँ?`);
  }

  // Restoring a day that has since been logged again would count it twice.
  function duplicateNote({ kind, rec }) {
    if (kind !== 'entry' || !activeEntries().some((e) => e.contractorId === rec.contractorId && e.date === rec.date)) return '';
    return `इस दिन का ${hiName(contractorById(rec.contractorId))} का दूसरा हिसाब पहले से है। फिर भी `;
  }

  async function doRemove(ref, transcript) {
    const r = findRecord(ref.kind, ref.id);
    let res;
    try { res = await api('POST', '/api/remove', { kind: ref.kind, id: ref.id, transcript }); }
    catch (e) { return say(e.status ? 'हटा नहीं सका।' : 'सर्वर से नहीं जुड़ पाया। थोड़ी देर बाद फिर बोलिए।', 'err'); }
    await refresh();
    showUndo(ref);
    const c = contractorById(res.record.contractorId);
    return say(`${describe(r)}, हटा दिया। ${hiName(c)} पर अब ${rupees(res.summary.balance)} रुपये बाकी। गलती से हटाया? "वापस लाओ" बोलिए।`, 'ok');
  }

  async function doRestore(ref, transcript) {
    hideUndo();
    let res;
    try { res = await api('POST', '/api/restore', { kind: ref.kind, id: ref.id, transcript }); }
    catch (e) { return say(e.status ? 'वापस नहीं जोड़ सका।' : 'सर्वर से नहीं जुड़ पाया। थोड़ी देर बाद फिर बोलिए।', 'err'); }
    await refresh();
    const c = contractorById(res.record.contractorId);
    return say(`${describe(findRecord(ref.kind, ref.id))}, वापस जोड़ दिया। ${hiName(c)} पर अब ${rupees(res.summary.balance)} रुपये बाकी।`, 'ok');
  }

  // A ↩ button for a few seconds after each removal: one tap undoes it.
  let undoTimer = null;
  function showUndo(ref) {
    clearTimeout(undoTimer);
    $('undoBtn').dataset.ref = ref.kind + ':' + ref.id;
    $('undoBtn').classList.remove('hidden');
    undoTimer = setTimeout(hideUndo, 10000);
  }
  function hideUndo() { clearTimeout(undoTimer); $('undoBtn').classList.add('hidden'); }
  $('undoBtn').addEventListener('click', () => {
    const [kind, id] = $('undoBtn').dataset.ref.split(':');
    const r = findRecord(kind, id);
    if (!r) return hideUndo();
    if (duplicateNote(r)) { hideUndo(); S.pending = { kind: 'confirm', what: 'restore', ref: { kind, id }, transcript: '(tap undo)' }; return ask(`${describe(r)}। ${duplicateNote(r)}वापस जोड़ूँ?`); }
    doRestore({ kind, id }, '(tap undo)');
  });

  // Diary row buttons need a second tap to confirm, like a spoken "हाँ".
  function rowAction(btn) {
    const [kind, id] = btn.dataset.ref.split(':');
    const r = findRecord(kind, id);
    if (!r) return;
    const removing = !r.rec.removedAt;
    if (!btn.dataset.armed) {
      document.querySelectorAll('[data-armed]').forEach((b) => { delete b.dataset.armed; b.textContent = b.dataset.label; });
      btn.dataset.armed = '1';
      btn.textContent = removing ? 'पक्का हटाएँ? ✔' : 'पक्का वापस? ✔';
      setTimeout(() => { if (btn.isConnected && btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label; } }, 8000);
      return ask(`${describe(r)}। ${removing ? 'हटाने' : duplicateNote(r) + 'वापस जोड़ने'} के लिए फिर से दबाइए।`);
    }
    S.pending = null;
    return removing ? doRemove({ kind, id }, '(tap)') : doRestore({ kind, id }, '(tap)');
  }

  // ---------- tap fallback (after repeated noise) ----------
  // The button opens and closes the panel; noise and mic errors only ever open it.
  $('tapToggle').addEventListener('click', () => ($('tapPanel').classList.contains('hidden') ? showTapPanel() : hideTapPanel()));
  function hideTapPanel() {
    $('tapPanel').classList.add('hidden');
    $('tapToggle').setAttribute('aria-expanded', 'false');
  }
  function showTapPanel() {
    if (!S.data) return;
    $('tapPanel').classList.remove('hidden');
    $('tapToggle').setAttribute('aria-expanded', 'true');
    S.tap = { contractorId: null, attendance: 1 };
    $('tapContractors').innerHTML = visibleContractors().map((c) => `<button class="btn" data-c="${c.id}">${hiName(c)} · ${inr(c.ratePaise)}</button>`).join('');
    $('tapAttendance').innerHTML = [[1, 'पूरा दिन'], [0.5, 'आधा दिन'], [1.5, 'डेढ़']].map(([a, l]) => `<button class="btn ${a === 1 ? 'sel' : ''}" data-a="${a}">${l}</button>`).join('');
    $('tapSave').disabled = true;
  }
  $('tapContractors').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-c]'); if (!b) return;
    S.tap.contractorId = b.dataset.c;
    [...$('tapContractors').children].forEach((x) => x.classList.toggle('sel', x === b));
    const c = contractorById(b.dataset.c);
    say(`${hiName(c)}, रेट ${rupees(c.ratePaise)} रुपये।`);
    $('tapSave').disabled = false;
  });
  $('tapAttendance').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-a]'); if (!b) return;
    S.tap.attendance = Number(b.dataset.a);
    [...$('tapAttendance').children].forEach((x) => x.classList.toggle('sel', x === b));
  });
  $('tapSave').addEventListener('click', () => {
    const c = contractorById(S.tap.contractorId);
    hideTapPanel();
    S.noiseFails = 0;
    if (!c) return;
    nextStep({ contractor: { id: c.id, name: c.name }, attendance: S.tap.attendance, otHours: 0, wage: null, advance: 0, transcript: '(tap entry)' });
  });

  // ---------- microphone: browser speech recognition + evidence recording ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mobileSpeech = Boolean(navigator.userAgentData?.mobile
    || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ''));
  const MAX_VOICE_MS = 30000;
  const MAX_RECONNECTS = 2;
  let voice = null;
  let lockingRate = false;

  // public/mic-level.js listens for these to draw the live voice-level rings.
  // Purely visual, so a failure here must never stop the recording.
  function announceMic(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch (_) {}
  }

  async function openCapture() {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    let recorder;
    if (typeof MediaRecorder !== 'undefined') {
      try {
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.start();
      } catch (_) { recorder = null; }
    }
    announceMic('hisaab:mic-open', { stream });
    const release = () => {
      stream.getTracks().forEach((track) => track.stop());
      announceMic('hisaab:mic-close');
    };
    return {
      track: stream.getAudioTracks()[0],
      canRecord: Boolean(recorder),
      stop() {
        if (!recorder || recorder.state === 'inactive') { release(); return Promise.resolve(null); }
        return new Promise((resolve) => {
          recorder.onstop = async () => {
            release();
            try {
              const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
              if (!blob.size) return resolve(null);
              const bytes = new Uint8Array(await blob.arrayBuffer());
              let binary = '';
              for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              resolve({ base64: btoa(binary), mime: blob.type });
            } catch (_) { resolve(null); }
          };
          try { recorder.stop(); }
          catch (_) { release(); resolve(null); }
        });
      },
    };
  }

  const MIC_ERRORS = {
    'not-allowed': 'माइक की अनुमति बंद है। ब्राउज़र में इस साइट के लिए Microphone की अनुमति दें, या बटन से लिखिए।',
    'service-not-allowed': 'इस ब्राउज़र में आवाज़ पहचान उपलब्ध नहीं है। Chrome में खोलिए या बटन से लिखिए।',
    'audio-capture': 'माइक से आवाज़ नहीं मिल रही। डिवाइस में माइक जाँचिए या नीचे लिखिए।',
    'no-speech': 'कोई शब्द नहीं सुना। माइक दबाएँ, सुनने का संकेत आने पर एक पूरा वाक्य बोलें।',
    'review': 'सुने हुए शब्द नीचे जाँचकर भेजें, या माइक दबाकर फिर बोलें।',
    'network': 'ब्राउज़र की आवाज़ पहचान सेवा नहीं जुड़ी। यही पेज Google Chrome में खोलें। Browser speech service unavailable. Open this page in Google Chrome.',
    'language-not-supported': 'इस ब्राउज़र में हिंदी आवाज़ पहचान उपलब्ध नहीं है। Chrome में खोलिए या नीचे लिखिए।',
    'interrupted': 'आवाज़ पहचान बीच में रुक गई। फिर बोलिए या नीचे सुने हुए शब्द जाँचिए।',
    'timeout': '30 सेकंड पूरे हुए। फिर बोलिए या नीचे सुने हुए शब्द जाँचिए।',
    'provider': 'Sarvam से आवाज़ का जवाब नहीं मिला। फिर बोलिए या नीचे लिखिए। Server transcription failed. Try the mic again.',
  };

  function microphoneError(reason, transcript = '') {
    if (reason !== 'network') showTapPanel();
    showTypeForm(true);
    if (transcript) $('typeInput').value = transcript;
    return say(MIC_ERRORS[reason] || MIC_ERRORS.interrupted, 'err');
  }

  function setMic(mode = 'ready') {
    const labels = {
      ready: ['बोलना शुरू करें · Start listening', 'तैयार · Ready'],
      opening: ['माइक खुल रहा है · Opening mic', 'माइक चालू हो रहा है · Connecting'],
      listening: ['रोकें और देखें · Stop & review', 'सुन रहे हैं · Listening'],
      reconnecting: ['रोकें और देखें · Stop & review', 'आवाज़ फिर जुड़ रही है · Reconnecting'],
      busy: ['समझ रहे हैं · Processing', 'आवाज़ समझ रहे हैं · Processing'],
      agreement: ['रेट रिकॉर्ड हो रहा है · Recording rate', 'रेट रिकॉर्डिंग · Recording agreement'],
    };
    const [button, status] = labels[mode];
    $('mic').className = 'mic ' + mode;
    $('mic').disabled = ['opening', 'busy', 'agreement'].includes(mode);
    $('voiceStatus').className = 'voice-status ' + mode;
    $('micLabel').textContent = button;
    $('voiceStatus').textContent = status;
  }

  async function finishVoice(attempt, failure) {
    if (voice !== attempt || attempt.finishing) return;
    attempt.finishing = true;
    clearTimeout(attempt.deadline);
    clearTimeout(attempt.stopDeadline);
    if (attempt.recognition) {
      const recognition = attempt.recognition;
      attempt.recognition = null;
      try { recognition.abort(); } catch (_) { /* Already closed. */ }
    }
    setMic('busy');
    const transcript = attempt.parts.join(' ').trim();
    try {
      S.lastAudio = (await attempt.capture?.stop()) || null;
      if (failure) return microphoneError(failure, transcript || attempt.partial);
      if (!attempt.useServer) {
        if (attempt.singleUtterance) {
          if (!transcript && !attempt.partial) return microphoneError('no-speech');
          if (!transcript || (attempt.confidence > 0 && attempt.confidence < 0.4)) {
            return microphoneError('review', transcript || attempt.partial);
          }
        }
        return transcript ? handleUtterance(transcript, attempt.confidence) : noise();
      }
      if (!S.lastAudio) return microphoneError('audio-capture');
      const result = await api('POST', '/api/stt', { audioBase64: S.lastAudio.base64, audioMime: S.lastAudio.mime });
      return handleUtterance(result.transcript, 1);
    } catch (_) {
      return microphoneError('provider', transcript);
    } finally {
      voice = null;
      setMic();
    }
  }

  function startRecognition(attempt) {
    let recognition;
    try { recognition = new Recognition(); }
    catch (_) { return finishVoice(attempt, 'service-not-allowed'); }
    attempt.recognition = recognition;
    recognition.lang = 'hi-IN';
    recognition.continuous = !attempt.singleUtterance;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalized = [];
    let confidence = 0;
    let reason;
    recognition.onstart = () => {
      if (attempt.recognition === recognition && !attempt.stopping) setMic('listening');
    };
    recognition.onresult = (event) => {
      if (attempt.recognition !== recognition) return;
      const results = Array.from(event.results);
      finalized = results.filter((result) => result.isFinal).map((result) => result[0].transcript);
      confidence = results.find((result) => result.isFinal && result[0].confidence > 0)?.[0].confidence || 0;
      const heard = [...attempt.parts, ...results.map((result) => result[0].transcript)].join(' ').trim();
      if (attempt.singleUtterance && heard) attempt.partial = heard;
      $('heard').textContent = heard;
    };
    recognition.onerror = (event) => {
      if (attempt.recognition !== recognition) return;
      reason = event.error;
      if (reason !== 'no-speech' && reason !== 'aborted') {
        attempt.parts.push(...finalized);
        return finishVoice(attempt, reason);
      }
    };
    recognition.onend = () => {
      if (attempt.recognition !== recognition) return;
      attempt.recognition = null;
      attempt.parts.push(...finalized);
      attempt.confidence ||= confidence;
      if (attempt.stopping) return finishVoice(attempt, attempt.timedOut ? 'timeout' : undefined);
      // Android ends a single utterance when the speaker pauses. Process it
      // once instead of reopening the mic and waiting for another sentence.
      if (attempt.singleUtterance) return finishVoice(attempt, reason === 'aborted' ? 'interrupted' : undefined);
      if ((!reason || reason === 'no-speech') && attempt.reconnects < MAX_RECONNECTS) {
        attempt.reconnects += 1;
        setMic('reconnecting');
        return startRecognition(attempt);
      }
      return finishVoice(attempt, reason === 'no-speech' || !reason ? 'interrupted' : reason);
    };
    try {
      const track = attempt.capture?.track;
      if (track?.readyState === 'live') {
        try { recognition.start(track); return; } catch (_) { /* Try the browser's default input. */ }
      }
      recognition.start();
    } catch (_) {
      return finishVoice(attempt, 'audio-capture');
    }
  }

  async function startListening() {
    if (!S.data || voice || lockingRate) return;
    if (!Recognition && !S.data.keys.sarvam) {
      showTapPanel();
      showTypeForm(true);
      return say('इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome खोलिए, या बटन से लिखिए।', 'err');
    }
    window.speechSynthesis?.cancel();
    S.lastAudio = null;
    $('heard').textContent = '';
    const attempt = { capture: null, parts: [], confidence: 0, reconnects: 0 };
    voice = attempt;
    setMic('opening');
    // Mobile browser STT owns the mic. MediaRecorder is used separately only
    // when transcription is handled by the server.
    attempt.singleUtterance = mobileSpeech && Boolean(Recognition);
    try {
      if (!attempt.singleUtterance || (S.data.keys.sarvam && typeof MediaRecorder !== 'undefined')) {
        attempt.capture = await openCapture();
      }
      attempt.useServer = Boolean(S.data.keys.sarvam && attempt.capture?.canRecord);
      if (attempt.singleUtterance && !attempt.useServer && attempt.capture) {
        // Release the recorder's stream before falling back to the native mic.
        await attempt.capture.stop();
        attempt.capture = null;
      }
    } catch (error) {
      const reason = ['NotAllowedError', 'SecurityError'].includes(error.name) ? 'not-allowed' : 'audio-capture';
      return finishVoice(attempt, reason);
    }
    if (!attempt.useServer && !Recognition) return finishVoice(attempt, 'audio-capture');
    attempt.deadline = setTimeout(() => {
      attempt.timedOut = true;
      stopListening(attempt);
    }, MAX_VOICE_MS);
    if (!attempt.useServer) return startRecognition(attempt);
    setMic('listening');
  }

  function stopListening(attempt) {
    if (voice !== attempt || attempt.stopping || attempt.finishing) return;
    attempt.stopping = true;
    setMic('busy');
    if (!attempt.recognition) return finishVoice(attempt, attempt.timedOut ? 'timeout' : undefined);
    attempt.stopDeadline = setTimeout(() => finishVoice(attempt, attempt.timedOut ? 'timeout' : 'interrupted'), 1800);
    try { attempt.recognition.stop(); }
    catch (_) { return finishVoice(attempt, 'interrupted'); }
  }

  $('mic').addEventListener('click', () => voice ? stopListening(voice) : startListening());

  // ---------- rate lock: 5-second recorded agreement with the contractor ----------
  async function rateLock(contractorId) {
    if (voice || lockingRate) return;
    const contractor = contractorById(contractorId);
    if (!contractor) return;
    lockingRate = true;
    setMic('opening');
    let capture;
    try {
      await say(`${hiName(contractor)} से रेट बोलवाइए। पाँच सेकंड रिकॉर्डिंग।`, 'ask');
      capture = await openCapture();
      if (!capture?.canRecord) return microphoneError('audio-capture');
      setMic('agreement');
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const audio = await capture.stop();
      capture = null;
      if (!audio) return microphoneError('audio-capture');
      await api('POST', '/api/ratelock', { contractorId, audioBase64: audio.base64, audioMime: audio.mime });
      await refresh();
      return say(`${hiName(contractor)} का रेट ${rupees(contractor.ratePaise)} रोज़ाना सेव हो गया, रिकॉर्डिंग के साथ।`, 'ok');
    } catch (error) {
      return microphoneError(error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture');
    } finally {
      await capture?.stop();
      lockingRate = false;
      setMic();
    }
  }


  // ---------- rendering ----------
  function render() {
    const d = S.data; if (!d) return;
    judge?.update(d);
    const queued = readQueue();
    $('retryQueue').classList.toggle('hidden', !queued.length);
    $('who').textContent = `${d.worker.nameHi || ''} ${d.worker.name} · ${d.worker.city}`;
    $('totalDue').textContent = inr(visibleContractors().reduce((s, c) => s + c.summary.balance, 0));
    $('mode').textContent = d.keys.sarvam
      ? 'हिंदी और Hinglish · Sarvam voice'
      : Recognition ? 'हिंदी और Hinglish · Browser voice' : 'बटन या टाइप करके भी लिख सकते हैं · Tap or type';
    $('tiles').innerHTML = visibleContractors().map((c) => `
      <div class="tile" style="--c:${c.color || '#888'}">
        <div class="name">${c.nameHi || c.name} <small>${c.name}${c.rateLock ? ' · 🔒' : ''}</small></div>
        <div class="bal">${inr(c.summary.balance)}</div>
        <div class="meta">${c.summary.days} दिन · रेट ${inr(c.ratePaise)}/दिन${c.ratePaise < d.minWageDailyPaise ? ' · ⚠ उदाहरण के रेट से कम' : ''}</div>
        <div class="actions">
          ${c.rateLock && c.rateLock.audioFile ? `<button class="btn" data-play="${c.rateLock.audioFile}">▶ रेट</button>` : ''}
          <button class="btn" data-lock="${c.id}">🔒 रेट लॉक</button>
          <a class="btn" href="${ledgerUrl('/claim/' + encodeURIComponent(c.id))}">📄 मज़दूरी का हिसाब</a>
        </div>
      </div>`).join('');
    const pending = queued.map((q) => `<div class="entry pending"><div class="bar"></div><div><div class="line1">${q.contractorName || ''} · ${attWord(q.attendance)}</div><div class="line2">बाद में जुड़ेगा · waiting for internet</div></div><div class="amt">…</div></div>`).join('');
    const byDate = (a, b) => b.rec.date.localeCompare(a.rec.date) || (b.rec.createdAt || '').localeCompare(a.rec.createdAt || '');
    $('entries').innerHTML = pending + [...records()].sort(byDate).map(({ kind, rec: e }) => {
      const c = contractorById(e.contractorId) || {};
      const removed = Boolean(e.removedAt);
      const label = removed ? '↩ वापस लाएँ' : '✕ हटाएँ';
      const btn = `<button class="rm" data-ref="${kind}:${e.id}" data-label="${label}">${label}</button>`;
      const note = removed ? ' · <b class="gone">हटाया · not counted</b>' : '';
      if (kind === 'payment') {
        return `<div class="entry pay${removed ? ' removed' : ''}" style="--c:${c.color || '#888'}">
          <div class="bar"></div>
          <div>
            <div class="line1">${dayWord(e.date)} · ${hiName(c)} · पैसे मिले</div>
            <div class="line2">payment${note}</div>
            ${e.transcript ? `<div class="line2">“${escapeHtml(e.transcript)}”</div>` : ''}
          </div>
          <div class="amt"><span class="val">−${inr(e.amountPaise)}</span>${btn}</div>
        </div>`;
      }
      return `<div class="entry${removed ? ' removed' : ''}" style="--c:${c.color || '#888'}">
        <div class="bar"></div>
        <div>
          <div class="line1">${dayWord(e.date)} · ${hiName(c)} · ${attWord(e.attendance)}</div>
          <div class="line2">रेट ${inr(e.ratePaise)}${e.otHours ? ` · OT ${e.otHours} घं` : ''}${e.advancePaise ? ` · खर्ची ${inr(e.advancePaise)}` : ''}${e.revisions && e.revisions.length ? ` · ✎ सुधारा ${e.revisions.length}×` : ''}${note}</div>
          <div class="line2">“${escapeHtml(e.transcript)}”</div>
        </div>
        <div class="amt"><span class="val">${inr(e.earnedPaise)}</span>${e.audioFile ? `<button class="play" data-play="${e.audioFile}" title="Play original">▶</button>` : '<small>demo</small>'}${btn}</div>
      </div>`;
    }).join('');
    $('chips').innerHTML = EXAMPLES.map(([label, utterance]) => `<button class="chip" data-say="${escapeHtml(utterance)}"><strong>${label}</strong>${escapeHtml(utterance)}</button>`).join('');
  }

  const EXAMPLES = [
    ['काम लिखें · Log a shift', 'आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2.5 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली'],
    ['दर सुधारें · Correct a rate', 'कल 650 नहीं 600 था'],
    ['बाकी पूछें · Check balance', 'रमेश पे कितना बाकी है?'],
    ['हिसाब खोलें · Wage statement', 'Ramesh ka complaint ke liye hisaab bhejo'],
    ['भुगतान लिखें · Log payment', 'Suresh ne 1000 diye'],
    ['नया ठेकेदार · New contractor', 'आज किशोर ठेकेदार के यहाँ आधा दिन'],
    ['गलती हटाएँ · Remove mistake', 'galat hai, hata do'],
    ['वापस जोड़ें · Restore', 'वापस लाओ'],
  ];

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  document.addEventListener('click', async (ev) => {
    const rm = ev.target.closest('.rm[data-ref]');
    if (rm) return rowAction(rm);
    const t = ev.target.closest('[data-play],[data-lock],[data-say]');
    if (!t) return;
    if (t.dataset.play) new Audio(ledgerUrl('/api/audio/' + encodeURIComponent(t.dataset.play))).play();
    if (t.dataset.lock) rateLock(t.dataset.lock);
    if (t.dataset.say) { S.lastAudio = null; handleUtterance(t.dataset.say, 1); }
  });
  function showTypeForm(show) {
    $('typeForm').classList.toggle('hidden', !show);
    $('typeToggle').setAttribute('aria-expanded', String(show));
  }
  $('typeToggle').addEventListener('click', () => showTypeForm($('typeForm').classList.contains('hidden')));
  $('typeForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('typeInput').value; $('typeInput').value = ''; S.lastAudio = null; handleUtterance(v, 1); });
  async function resetDemo() {
    if (!S.data) return;
    try {
      S.data = await api('POST', '/api/reset');
      writeQueue([]);
      S.pending = null;
      S.lastAudio = null;
      judge?.reset();
      render();
      return say('डेमो डेटा फिर से लोड हो गया।');
    } catch (_) {
      return say('डेमो फिर से शुरू नहीं हो पाया। पेज दोबारा खोलिए।', 'err');
    }
  }
  $('resetDemo').addEventListener('click', resetDemo);
  if (judge) $('judgeRestart').addEventListener('click', resetDemo);

  // Exposed for automated checks.
  window.Hisaab = { handleUtterance, state: S };

  async function start() {
    if (judge) {
      const session = await api('POST', '/api/judge/session');
      if (!session.id) throw new Error('The walkthrough could not start.');
      judgeId = session.id;
    }
    await refresh();
  }

  const initialPrompt = $('say').textContent;
  start().then(() => {
    if (!navigator.onLine) $('offline').classList.remove('hidden');
    retryQueue();
    if (S.listening || $('say').textContent !== initialPrompt) return;
    const hour = new Date().getHours();
    if (hour >= 18) $('say').textContent = `${S.data.worker.nameHi} भाई, आज का हिसाब बोलिए।`;
  }).catch((error) => {
    judge?.unavailable(error.message);
    return say('सर्वर से नहीं जुड़ पाया।', 'err');
  });
})();
