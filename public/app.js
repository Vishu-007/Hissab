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
    listening: false,
    tap: { contractorId: null, attendance: 1 },
  };
  const QUEUE_KEY = 'hisaab_offline_queue';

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
  async function api(method, url, body) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Request failed'); e.status = r.status; throw e; }
    return data;
  }
  async function refresh() { S.data = await api('GET', '/api/state'); render(); }

  function queueOffline(entry) {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    q.push(entry);
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
    render();
  }
  async function flushQueue() {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (!q.length || !navigator.onLine) return;
    const left = [];
    for (const item of q) {
      try { await api('POST', '/api/entries', item); } catch (e) { if (!e.status) left.push(item); }
    }
    localStorage.setItem(QUEUE_KEY, JSON.stringify(left));
    await refresh();
    if (q.length > left.length) say(`${q.length - left.length} पुराना हिसाब जुड़ गया।`, 'ok');
  }
  window.addEventListener('online', () => { $('offline').classList.add('hidden'); flushQueue(); });
  window.addEventListener('offline', () => $('offline').classList.remove('hidden'));

  // ---------- understanding one utterance ----------
  async function handleUtterance(text, confidence) {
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
      contractorId: known ? known.id : null,
      contractorName: known ? known.name : d.contractor.name,
      date, attendance: d.attendance, otHours: d.otHours || 0,
      ratePaise: d.wage !== null ? paise(d.wage) : undefined,
      advancePaise: paise(d.advance || 0),
      transcript: d.transcript,
      audioBase64: d.audio && d.audio.base64, audioMime: d.audio && d.audio.mime,
      recordedAt: new Date().toISOString(),
    };
    try {
      const res = await api('POST', '/api/entries', payload);
      await refresh();
      const c = contractorById(res.entry.contractorId);
      let line = `ठीक है। ${dayWord(date)} ${hiName(c)} के यहाँ ${attWord(d.attendance)}, ${rupees(res.entry.ratePaise)} रुपये`;
      if (d.otHours) line += `, ओवरटाइम ${d.otHours} घंटे`;
      if (d.advance) line += `, खर्ची ${d.advance}`;
      line += `। ${hiName(c)} पर अब ${rupees(res.summary.balance)} रुपये बाकी।`;
      return say(line, 'ok');
    } catch (e) {
      if (!e.status) { queueOffline(payload); return say('इंटरनेट नहीं है। हिसाब फ़ोन में सेव कर लिया, बाद में जुड़ जाएगा।', 'ok'); }
      return say('सेव नहीं हुआ: ' + e.message, 'err');
    }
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
    window.open('/claim/' + encodeURIComponent(c.id), '_blank');
    return say(`${hiName(c)} के साथ काम और मज़दूरी का हिसाब कन्नड़ और अंग्रेज़ी में तैयार है। ${rupees(c.summary.balance)} रुपये बाकी।`, 'ok');
  }

  async function shareSummary(fc) {
    const c = pickContractor(fc);
    const s = c.summary;
    const text = `हिसाब (${S.data.worker.nameHi || S.data.worker.name}): ${hiName(c)} — ${s.days} दिन, कुल ${inr(s.earned)}, मिले ${inr(s.advances + s.paid)}, बाकी ${inr(s.balance)}।`;
    const url = location.origin + '/claim/' + encodeURIComponent(c.id);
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
  function showTapPanel() {
    $('tapPanel').classList.remove('hidden');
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
    $('tapPanel').classList.add('hidden');
    S.noiseFails = 0;
    saveLog({ contractor: { id: c.id, name: c.name }, attendance: S.tap.attendance, otHours: 0, wage: null, advance: 0, transcript: '(tap entry)', audio: S.lastAudio }, S.data.today, c);
  });

  // ---------- microphone: browser speech recognition + evidence recording ----------
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognizer = null, mediaRecorder = null, chunks = [], stream = null, pressStart = 0;

  async function startRecorder() {
    try {
      stream = stream || await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mediaRecorder.start();
    } catch (_) { mediaRecorder = null; }
  }
  function stopRecorder() {
    return new Promise((resolve) => {
      if (!mediaRecorder || mediaRecorder.state === 'inactive') return resolve(null);
      mediaRecorder.onstop = async () => {
        const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        if (!blob.size) return resolve(null);
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        resolve({ base64: btoa(bin), mime: blob.type });
      };
      mediaRecorder.stop();
    });
  }

  async function startListening() {
    if (S.listening) return;
    speechSynthesis && speechSynthesis.cancel();
    S.listening = true; setMic('listening');
    await startRecorder();
    if (!Recognition) {
      if (S.data.keys.sarvam) { setTimeout(stopListening, 8000); return; }   // transcribed on stop via server
      S.listening = false; setMic();
      $('typeForm').classList.remove('hidden');
      return say('इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome खोलिए, या नीचे लिखिए।', 'err');
    }
    let finalText = '', confidence = 0;
    recognizer = new Recognition();
    recognizer.lang = 'hi-IN';
    recognizer.interimResults = true;
    recognizer.maxAlternatives = 1;
    recognizer.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) { finalText += r[0].transcript + ' '; confidence = r[0].confidence; } else interim += r[0].transcript;
      }
      $('heard').textContent = '… ' + (finalText + interim).trim();
    };
    recognizer.onerror = (ev) => {
      if (ev.error === 'not-allowed') say('माइक की अनुमति दीजिए (browser mic permission)।', 'err');
    };
    recognizer.onend = async () => {
      S.listening = false; setMic();
      S.lastAudio = await stopRecorder();
      if (finalText.trim()) handleUtterance(finalText, confidence);
      else noise();
    };
    recognizer.start();
  }

  async function stopListening() {
    if (!S.listening) return;
    if (recognizer) { recognizer.stop(); return; }
    // Sarvam path (no browser recognition): send the clip to the server.
    S.listening = false; setMic('busy');
    S.lastAudio = await stopRecorder();
    try {
      const r = await api('POST', '/api/stt', { audioBase64: S.lastAudio && S.lastAudio.base64, audioMime: S.lastAudio && S.lastAudio.mime });
      setMic(); handleUtterance(r.transcript, 1);
    } catch (e) { setMic(); say('आवाज़ पहचान नहीं हुई: ' + e.message, 'err'); }
  }

  function setMic(mode) {
    $('mic').className = 'mic' + (mode ? ' ' + mode : '');
    $('micLabel').textContent = mode === 'listening' ? 'बोलिए… छोड़ें' : mode === 'busy' ? 'समझ रहा हूँ…' : 'दबाकर बोलिए';
  }

  // Hold to talk; a quick tap also works (listens until you pause).
  $('mic').addEventListener('pointerdown', (e) => { e.preventDefault(); pressStart = Date.now(); startListening(); });
  $('mic').addEventListener('pointerup', () => { if (Date.now() - pressStart > 500) stopListening(); });
  $('mic').addEventListener('pointerleave', () => { if (S.listening && Date.now() - pressStart > 500) stopListening(); });

  // ---------- rate lock: 5-second recorded agreement with the contractor ----------
  async function rateLock(contractorId) {
    const c = contractorById(contractorId);
    await say(`${hiName(c)} से रेट बोलवाइए। पाँच सेकंड रिकॉर्डिंग।`, 'ask');
    await startRecorder();
    if (!mediaRecorder) return say('माइक नहीं मिला।', 'err');
    setMic('listening');
    setTimeout(async () => {
      const audio = await stopRecorder();
      setMic();
      await api('POST', '/api/ratelock', { contractorId, audioBase64: audio && audio.base64, audioMime: audio && audio.mime });
      await refresh();
      say(`${hiName(c)} का रेट ${rupees(c.ratePaise)} रोज़ाना सेव हो गया, रिकॉर्डिंग के साथ।`, 'ok');
    }, 5000);
  }

  // ---------- rendering ----------
  function render() {
    const d = S.data; if (!d) return;
    const queued = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    $('who').textContent = `${d.worker.nameHi || ''} ${d.worker.name} · ${d.worker.city}`;
    $('totalDue').textContent = inr(visibleContractors().reduce((s, c) => s + c.summary.balance, 0));
    $('mode').textContent = d.keys.sarvam
      ? 'आवाज़: Sarvam AI (server key set)'
      : 'आवाज़: ब्राउज़र की हिंदी पहचान (no API key needed) · Sarvam key not set';
    $('tiles').innerHTML = visibleContractors().map((c) => `
      <div class="tile" style="--c:${c.color || '#888'}">
        <div class="name">${c.nameHi || c.name} <small>${c.name}${c.rateLock ? ' · 🔒' : ''}</small></div>
        <div class="bal">${inr(c.summary.balance)}</div>
        <div class="meta">${c.summary.days} दिन · रेट ${inr(c.ratePaise)}/दिन${c.ratePaise < d.minWageDailyPaise ? ' · ⚠ उदाहरण के रेट से कम' : ''}</div>
        <div class="actions">
          ${c.rateLock && c.rateLock.audioFile ? `<button class="btn" data-play="${c.rateLock.audioFile}">▶ रेट</button>` : ''}
          <button class="btn" data-lock="${c.id}">🔒 रेट लॉक</button>
          <button class="btn" data-claim="${c.id}">📄 मज़दूरी का हिसाब</button>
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
    $('chips').innerHTML = EXAMPLES.map((t) => `<button class="chip" data-say="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
  }

  const EXAMPLES = [
    'आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2.5 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली',
    'कल 650 नहीं 600 था',
    'रमेश पे कितना बाकी है?',
    'Suresh ne 1000 diye',
    'आज किशोर ठेकेदार के यहाँ आधा दिन',
    'complaint ke liye hisaab bhejo',
    'galat hai, hata do',
    'वापस लाओ',
  ];

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  document.addEventListener('click', async (ev) => {
    const rm = ev.target.closest('.rm[data-ref]');
    if (rm) return rowAction(rm);
    const t = ev.target.closest('[data-play],[data-lock],[data-claim],[data-say]');
    if (!t) return;
    if (t.dataset.play) new Audio('/api/audio/' + t.dataset.play).play();
    if (t.dataset.lock) rateLock(t.dataset.lock);
    if (t.dataset.claim) window.open('/claim/' + encodeURIComponent(t.dataset.claim), '_blank');
    if (t.dataset.say) { S.lastAudio = null; handleUtterance(t.dataset.say, 1); }
  });
  $('typeToggle').addEventListener('click', () => $('typeForm').classList.toggle('hidden'));
  $('typeForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('typeInput').value; $('typeInput').value = ''; S.lastAudio = null; handleUtterance(v, 1); });
  $('resetDemo').addEventListener('click', async () => { localStorage.removeItem(QUEUE_KEY); S.pending = null; S.data = await api('POST', '/api/reset'); render(); say('डेमो डेटा फिर से लोड हो गया।'); });

  // Exposed for automated checks.
  window.Hisaab = { handleUtterance, state: S };

  refresh().then(() => {
    if (!navigator.onLine) $('offline').classList.remove('hidden');
    flushQueue();
    const hour = new Date().getHours();
    if (hour >= 18) $('say').textContent = `${S.data.worker.nameHi} भाई, आज का हिसाब बोलो। बटन दबाकर बोलिए।`;
  }).catch(() => say('सर्वर से नहीं जुड़ पाया।', 'err'));
})();
