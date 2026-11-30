/*
 * Hisaab rule-based Hinglish / Hindi parser.
 * Turns one spoken sentence (Devanagari or Roman script, or a mix) into a
 * structured action. Runs in the browser and in Node (tests, server).
 * No API keys needed: this is the "works anywhere" path. All money maths
 * happens later in the ledger, never here.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HisaabParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WORDS = {
    wage: ['tay', 'tai', 'तय', 'rozana', 'rojana', 'roz', 'रोज़ाना', 'रोजाना', 'रोज', 'rate', 'रेट', 'mazdoori', 'majdoori', 'मजदूरी', 'मज़दूरी', 'dihadi', 'दिहाड़ी', 'दिहाडी', 'wage', 'pakka', 'पक्का'],
    advance: ['kharchi', 'kharcha', 'खर्ची', 'खर्चा', 'advance', 'एडवांस', 'एडवान्स', 'peshgi', 'पेशगी', 'udhaar', 'उधार'],
    hours: ['ghante', 'ghanta', 'ghanton', 'घंटे', 'घंटा', 'घण्टे', 'hour', 'hours', 'hrs'],
    overtime: ['overtime', 'ओवरटाइम', 'ot'],
    contractor: ['thekedar', 'thekedaar', 'ठेकेदार', 'ठेकेदारों', 'contractor', 'ji', 'जी', 'seth', 'सेठ'],
    balance: ['baaki', 'baki', 'बाकी', 'बाक़ी', 'kitna', 'kitne', 'कितना', 'कितने', 'balance', 'बैलेंस', 'dena', 'देना', 'lena', 'लेना'],
    complaint: ['complaint', 'कंप्लेंट', 'शिकायत', 'shikayat', 'shikaayat', 'helpline'],
    share: ['bhejo', 'भेजो', 'bhej', 'भेज', 'share', 'शेयर'],
    yes: ['haan', 'han', 'haa', 'ha', 'हाँ', 'हां', 'हा', 'ji haan', 'sahi', 'सही', 'theek', 'ठीक', 'yes', 'bilkul', 'बिल्कुल'],
    no: ['nahi', 'nahin', 'nai', 'नहीं', 'नही', 'na', 'ना', 'no', 'galat', 'गलत', 'ग़लत'],
    was: ['tha', 'thi', 'the', 'था', 'थी', 'थे'],
    // Said by the contractor ("Ramesh ne 1000 diye") or the worker ("Ramesh se 1000 mile").
    // "200 kharchi mili" stays an advance: advance words are checked first.
    paid: ['diya', 'diye', 'दिया', 'दिए', 'दिये', 'payment', 'पेमेंट', 'chukaya', 'चुकाया',
      'mile', 'mila', 'mili', 'mil', 'मिले', 'मिला', 'मिली', 'मिल'],
    yesterday: ['kal', 'कल'],
    today: ['aaj', 'आज'],
    half: ['aadha', 'adha', 'aadhi', 'आधा', 'आधी', 'half'],
    oneAndHalf: ['dedh', 'derh', 'डेढ़', 'डेढ', 'deढ़'],
    // "kaat" (cut) is left out on purpose: "Ramesh ne 200 kaat liye" is a deduction, not an undo.
    remove: ['hatao', 'hataao', 'hata', 'hatado', 'हटाओ', 'हटा', 'हटादो', 'हटाना', 'हटाइए', 'mitao', 'mita', 'मिटाओ', 'मिटा', 'delete', 'cancel', 'कैंसल', 'remove'],
    back: ['wapas', 'vapas', 'waapas', 'वापस'],
    restoreVerb: ['lao', 'laao', 'la', 'लाओ', 'ला', 'लाइए', 'jodo', 'jod', 'जोड़ो', 'जोड़', 'karo', 'करो'],
    undo: ['undo', 'अनडू'],
    money: ['paise', 'paisa', 'पैसे', 'पैसा'],
    full: ['full', 'फुल', 'poori', 'puri', 'पूरी', 'पूरा', 'haziri', 'hazri', 'हाजिरी', 'हाज़िरी', 'kaam', 'काम', 'din', 'दिन'],
  };

  // Hindi / Hinglish number words. Chrome usually returns digits, but some
  // users say "chhe sau pachaas"; we handle the common ones.
  const NUM = {
    // "do" (give) and "saath" (with) are left out on purpose: too ambiguous in Roman script.
    ek: 1, एक: 1, दो: 2, teen: 3, तीन: 3, char: 4, chaar: 4, चार: 4, paanch: 5, panch: 5, पांच: 5, पाँच: 5,
    chhe: 6, chah: 6, chhah: 6, छह: 6, छः: 6, saat: 7, सात: 7, aath: 8, आठ: 8, nau: 9, नौ: 9, das: 10, दस: 10,
    gyarah: 11, ग्यारह: 11, barah: 12, बारह: 12, pandrah: 15, पंद्रह: 15, bees: 20, बीस: 20, pachees: 25, पच्चीस: 25,
    tees: 30, तीस: 30, chalees: 40, chalis: 40, चालीस: 40, pachaas: 50, pachas: 50, पचास: 50, साठ: 60,
    sattar: 70, सत्तर: 70, assi: 80, अस्सी: 80, nabbe: 90, नब्बे: 90,
  };
  const MULT = { sau: 100, सौ: 100, hazaar: 1000, hazar: 1000, हज़ार: 1000, हजार: 1000 };
  const CORRECTION_NEGATION = ['nahi', 'nahin', 'nai', 'nhi', 'नहीं', 'नही'];
  const NEGATION = [...CORRECTION_NEGATION, 'mat', 'मत', 'not', 'no', 'never'];
  const SPOKEN_HOURS = { do: 2, dhai: 2.5, 'ढाई': 2.5, dedh: 1.5, derh: 1.5, 'डेढ': 1.5, aadha: 0.5, adha: 0.5, 'आधा': 0.5 };

  const DEVANAGARI_DIGITS = '०१२३४५६७८९';

  // "हाज़िरी" and "हाजिरी" must match: drop the nukta, in every form.
  const fold = (s) => String(s).normalize('NFD').replace(/़/g, '').normalize('NFC');
  for (const k of Object.keys(WORDS)) WORDS[k] = WORDS[k].map(fold);
  for (const k of Object.keys(NUM)) { const f = fold(k); if (f !== k) NUM[f] = NUM[k]; }
  for (const k of Object.keys(MULT)) { const f = fold(k); if (f !== k) MULT[f] = MULT[k]; }

  function normalize(text) {
    let t = fold(String(text || '').toLowerCase());
    t = t.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
    t = t.replace(/\b\d{1,3}(?:,\d{2})*,\d{3}\b/g, (n) => n.replace(/,/g, ''));
    t = t.replace(/(\d),(?=\d)/g, '$1.');         // 2,5 -> 2.5
    t = t.replace(/₹\s*/g, ' ').replace(/\brs\.?(?=\s|\d)/g, ' ').replace(/रुपये|रुपए|rupaye|rupees?/g, ' ');
    t = t.replace(/[।|,!?;:"“”'()]/g, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  // Replace runs of number words with digits: "chhe sau pachaas" -> "650"
  function wordsToDigits(tokens) {
    const out = [];
    let total = 0, current = 0, inNumber = false;
    const flush = () => { if (inNumber) out.push(String(total + current)); total = 0; current = 0; inNumber = false; };
    for (const tok of tokens) {
      if (NUM[tok] !== undefined) { current += NUM[tok]; inNumber = true; }
      else if (MULT[tok] && inNumber) {
        if (MULT[tok] === 100) current = (current || 1) * 100;
        else { total += (current || 1) * MULT[tok]; current = 0; }
      } else if (/^\d+(\.\d+)?$/.test(tok) && !inNumber) { out.push(tok); }
      else { flush(); out.push(tok); }
    }
    flush();
    return out;
  }

  function tokenize(text) {
    const tokens = normalize(text).split(' ').filter(Boolean);
    return wordsToDigits(tokens.map((token, i) => (
      Object.hasOwn(SPOKEN_HOURS, token) && WORDS.hours.includes(tokens[i + 1])
        ? String(SPOKEN_HOURS[token]) : token
    )));
  }

  const has = (tokens, list) => tokens.some((t) => list.includes(t));
  const isNum = (t) => /^\d+(\.\d+)?$/.test(t);
  const isNegated = (tokens) => has(tokens, NEGATION);

  function levenshtein(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[a.length][b.length];
  }

  // Find a known contractor ("Rames", "रमेश जी" -> Ramesh) or a new name
  // that sits right before a contractor word ("Kishore thekedar").
  function findContractor(tokens, contractors) {
    const names = (contractors || []).map((c) => ({
      contractor: { id: c.id, name: c.name, known: true },
      aliases: [fold(c.name.toLowerCase()), fold((c.nameHi || '').toLowerCase())].filter(Boolean),
    }));
    const exact = names.filter(({ aliases }) => aliases.some((n) => tokens.includes(n)));
    if (exact.length) return exact.length === 1 ? exact[0].contractor : null;
    const fuzzy = names.filter(({ aliases }) => aliases.some((n) => n.length >= 4
      && tokens.some((t) => t.length >= 3 && levenshtein(t, n) === 1)));
    if (fuzzy.length) return fuzzy.length === 1 ? { ...fuzzy[0].contractor, fuzzy: true } : null;
    for (let i = 1; i < tokens.length; i++) {
      if (WORDS.contractor.includes(tokens[i]) && !isNum(tokens[i - 1]) && !Object.values(WORDS).flat().includes(tokens[i - 1])) {
        const raw = tokens[i - 1];
        const name = /^[a-z]/.test(raw) ? raw[0].toUpperCase() + raw.slice(1) : raw;
        return { id: null, name, known: false };
      }
    }
    return null;
  }

  // Decide what each number means by looking at the words around it.
  function classifyNumbers(tokens) {
    const result = { wage: null, advance: null, otHours: null, payment: null, numbers: [] };
    const near = (i, list, dir, span) => {
      for (let k = 1; k <= span; k++) {
        const t = tokens[i + dir * k];
        if (t === undefined || isNum(t)) break;
        if (list.includes(t)) return true;
      }
      return false;
    };
    tokens.forEach((t, i) => {
      if (!isNum(t)) return;
      const n = Number(t);
      result.numbers.push(n);
      if (near(i, WORDS.hours, 1, 1)) { result.otHours = n; return; }
      if (near(i, WORDS.advance, 1, 2) || near(i, WORDS.advance, -1, 2)) { if (result.advance === null) result.advance = n; return; }
      if (near(i, WORDS.wage, 1, 2) || near(i, WORDS.wage, -1, 2)) { if (result.wage === null) result.wage = n; return; }
      if (near(i, WORDS.paid, 1, 2)) { if (result.payment === null) result.payment = n; return; }
      if (result.wage === null && n >= 50) result.wage = n;   // bare amount: assume daily wage
    });
    return result;
  }

  function attendanceOf(tokens) {
    if (has(tokens, WORDS.oneAndHalf)) return 1.5;
    if (has(tokens, WORDS.half)) return 0.5;
    if (has(tokens, WORDS.full)) return 1;
    return null;
  }

  function parseYesNo(text) {
    const t = normalize(text);
    if (!t) return null;
    const first = t.split(' ').slice(0, 2).join(' ');
    if (WORDS.no.some((w) => first === w || first.startsWith(w + ' '))) return 'no';
    if (!isNegated(t.split(' ')) && WORDS.yes.some((w) => first === w || first.startsWith(w + ' '))) return 'yes';
    return null;
  }

  /**
   * parse(text, { contractors }) -> { intent, fields, missing, tokens }
   * intents: LOG_WORK, EDIT_ENTRY, QUERY_BALANCE, PAYMENT, EXPORT_COMPLAINT,
   *          EXPORT_SHARE, REMOVE, RESTORE, CLARIFY_NEGATION, UNKNOWN
   */
  function parse(text, ctx) {
    const contractors = (ctx && ctx.contractors) || [];
    const tokens = tokenize(text);
    const nums = classifyNumbers(tokens);
    const contractor = findContractor(tokens, contractors);
    const day = has(tokens, WORDS.yesterday) ? 'yesterday' : 'today';
    const base = { intent: 'UNKNOWN', fields: {}, missing: [], tokens };

    if (!tokens.length) return base;

    if (has(tokens, WORDS.complaint)) {
      return { ...base, intent: 'EXPORT_COMPLAINT', fields: { contractor } };
    }
    if (has(tokens, WORDS.share) && (tokens.includes('hisaab') || tokens.includes('hisab') || tokens.includes('हिसाब') || contractor)) {
      return { ...base, intent: 'EXPORT_SHARE', fields: { contractor } };
    }

    // "galat hai, hata do" / "wapas lao": remove or restore a record. Which one
    // is narrowed by day, contractor and entry-vs-payment; the app picks the
    // most recent match and always confirms first.
    const isRestore = has(tokens, WORDS.undo) || (has(tokens, WORDS.back) && has(tokens, WORDS.restoreVerb));
    if (isRestore || has(tokens, WORDS.remove)) {
      if (isNegated(tokens)) return { ...base, intent: 'CLARIFY_NEGATION' };
      const target = has(tokens, WORDS.paid) || has(tokens, WORDS.money) ? 'payment' : (attendanceOf(tokens) !== null || has(tokens, WORDS.wage) ? 'entry' : null);
      const which = { day: has(tokens, WORDS.yesterday) ? 'yesterday' : has(tokens, WORDS.today) ? 'today' : null, contractor, target };
      return { ...base, intent: isRestore ? 'RESTORE' : 'REMOVE', fields: which };
    }

    // "Kal 650 nahi 600 tha" -> correction from 650 to 600
    const negation = tokens.findIndex((t) => CORRECTION_NEGATION.includes(t));
    if (negation > 0 && tokens.filter((t) => NEGATION.includes(t)).length === 1
      && nums.numbers.length === 2 && tokens.slice(0, negation).some(isNum)
      && isNum(tokens[negation + 1]) && has(tokens.slice(negation + 2), WORDS.was)
      && !has(tokens, WORDS.paid)) {
      const [from, to] = nums.numbers;
      const field = has(tokens, WORDS.advance) ? 'advance' : has(tokens, WORDS.hours) ? 'otHours' : 'wage';
      return { ...base, intent: 'EDIT_ENTRY', fields: { day: has(tokens, WORDS.today) ? 'today' : day, field, from, to, contractor } };
    }

    if (has(tokens, WORDS.balance) && !attendanceOf(tokens.filter((t) => t !== 'dena' && t !== 'देना'))) {
      return { ...base, intent: 'QUERY_BALANCE', fields: { contractor } };
    }

    if (isNegated(tokens)) return { ...base, intent: 'CLARIFY_NEGATION' };

    if (nums.payment !== null && !has(tokens, WORDS.advance) && attendanceOf(tokens) === null) {
      const missing = contractor ? [] : ['contractor'];
      return { ...base, intent: 'PAYMENT', fields: { contractor, amount: nums.payment, day }, missing };
    }

    const attendance = attendanceOf(tokens);
    if (attendance !== null || nums.wage !== null || nums.otHours !== null || nums.advance !== null) {
      const overtimeMentioned = has(tokens, WORDS.overtime);
      const fields = {
        contractor,
        day,
        attendance: attendance === null ? 1 : attendance,
        otHours: nums.otHours ?? (overtimeMentioned ? null : 0),
        wage: nums.wage,
        advance: nums.advance || 0,
        overtimeMentioned,
      };
      const missing = [];
      if (!contractor) missing.push('contractor');
      if (fields.wage === null && !(contractor && contractor.known)) missing.push('wage');
      return { ...base, intent: 'LOG_WORK', fields, missing };
    }

    return base;
  }

  return { parse, parseYesNo, normalize, tokenize, isNegated, levenshtein, findContractor, classifyNumbers };
});
