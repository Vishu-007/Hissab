(() => {
  'use strict';

  if (new URLSearchParams(window.location.search).get('judge') !== '1') return;

  const get = (id) => document.getElementById(id);
  const contractorId = 'c_ramesh';
  const steps = [
    {
      title: 'Speak your shift',
      instruction: 'You worked a full shift for Ramesh, put in overtime, and took a cash advance.',
      phrase: 'Aaj Ramesh ke yahan poora din, 2 ghante overtime, 650 tay, 200 advance mila.',
      hindi: 'आज रमेश के यहाँ पूरा दिन, दो घंटे ओवरटाइम, छह सौ पचास तय, दो सौ एडवांस मिला।',
      confirm: true,
    },
    {
      title: 'Correct the rate',
      instruction: 'You remember the agreed daily rate was ₹700. Correct the recorded rate by voice.',
      phrase: 'Aaj Ramesh ka 650 nahi 700 tha.',
      hindi: 'आज रमेश का छह सौ पचास नहीं, सात सौ था।',
      confirm: true,
    },
    {
      title: 'Record a payment',
      instruction: 'Ramesh pays part of what he owes you. Record the ₹300 payment.',
      phrase: 'Ramesh ne 300 diye.',
      hindi: 'रमेश ने तीन सौ दिए।',
      confirm: true,
    },
    {
      title: 'Ask what’s owed',
      instruction: 'Ask Hisaab to read back your balance with Ramesh.',
      phrase: 'Ramesh pe kitna baaki hai?',
      hindi: 'रमेश पे कितना बाकी है?',
    },
    {
      title: 'Remove a mistaken payment',
      instruction: 'Suppose that payment was entered in error. Remove it and watch the balance change.',
      phrase: 'Ramesh ka payment hata do.',
      hindi: 'रमेश का पेमेंट हटा दो।',
      confirm: true,
    },
    {
      title: 'Restore the payment',
      instruction: 'The payment did happen. Restore it by speaking.',
      phrase: 'Wapas lao.',
      hindi: 'वापस लाओ।',
      confirm: true,
    },
    {
      title: 'Ask for a wage statement',
      instruction: 'Ask for a printable statement of the shift, wage correction and payment.',
      phrase: 'Complaint ke liye Ramesh ka hisaab bhejo.',
      hindi: 'शिकायत के लिए रमेश का हिसाब भेजो।',
    },
  ];

  let stepIndex = 0;
  let shiftId = null;
  let paymentId = null;
  let unavailable = false;

  function showStep(data) {
    const step = steps[stepIndex];
    get('judgeRestart').disabled = false;
    get('judgeProgress').textContent = step ? 'You’re Raju · Step ' + (stepIndex + 1) + ' of ' + steps.length : 'Walkthrough complete';
    get('judgeTitle').textContent = step?.title || 'Your wage statement is ready';
    get('judgeInstruction').textContent = step?.instruction
      || 'Open your statement to review the correction and payment. In the ledger below, you can also replay your shift recording or record a rate agreement with Rate lock.';
    get('judgePhrase').hidden = !step;
    get('judgePhrase').textContent = step?.phrase || '';
    get('judgePhraseHi').hidden = !step;
    get('judgePhraseHi').textContent = step?.hindi || '';
    get('judgeConfirmation').hidden = !step;
    get('judgeConfirmation').textContent = step?.confirm
      ? 'Select Start listening, say the phrase, then select Stop & review. When asked to confirm, start listening again and say “Haan”.'
      : 'Select Start listening, say the phrase, then select Stop & review.';

    const balance = data.contractors.find((contractor) => contractor.id === contractorId)?.summary.balance;
    get('judgeBalance').hidden = balance === undefined || stepIndex === 0;
    if (balance !== undefined) {
      get('judgeBalance').textContent = 'Ramesh owes you ₹' + (balance / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    }
  }

  function update(data, action) {
    if (!data || unavailable) return;
    const shift = data.entries.find((entry) => entry.id === shiftId);
    const payment = data.payments.find((entry) => entry.id === paymentId);
    switch (stepIndex) {
      case 0: {
        const saved = data.entries.find((entry) => entry.contractorId === contractorId
          && !entry.removedAt && entry.attendance === 1 && entry.ratePaise === 65000
          && entry.advancePaise === 20000 && entry.otHours === 2);
        if (saved) { shiftId = saved.id; stepIndex += 1; }
        break;
      }
      case 1:
        if (shift?.ratePaise === 70000 && shift.revisions.length) stepIndex += 1;
        break;
      case 2: {
        const saved = data.payments.find((entry) => entry.contractorId === contractorId
          && entry.amountPaise === 30000 && !entry.removedAt);
        if (saved) { paymentId = saved.id; stepIndex += 1; }
        break;
      }
      case 3:
        if (action?.type === 'balance' && action.contractorId === contractorId) stepIndex += 1;
        break;
      case 4:
        if (payment?.removedAt) stepIndex += 1;
        break;
      case 5:
        if (payment && !payment.removedAt) stepIndex += 1;
        break;
      case 6:
        if (action?.type === 'statement' && action.contractorId === contractorId) {
          get('judgeStatement').href = action.url;
          get('judgeStatement').hidden = false;
          stepIndex += 1;
        }
        break;
    }
    showStep(data);
  }

  function reset() {
    stepIndex = 0;
    shiftId = paymentId = null;
    get('judgeStatement').hidden = true;
    get('judgeStatement').removeAttribute('href');
  }

  get('judgeVoice').hidden = false;
  document.body.classList.add('judge-mode');
  const profile = document.querySelector('.profile-label');
  if (profile) profile.textContent = 'Judge session · Sample ledger';

  window.HisaabWalkthrough = {
    update,
    reset,
    unavailable(message) {
      unavailable = true;
      get('judgeProgress').textContent = 'Walkthrough unavailable';
      get('judgeInstruction').textContent = message || 'Reload the page to start a fresh sample ledger.';
      get('judgePhrase').hidden = get('judgePhraseHi').hidden = true;
      get('judgeConfirmation').hidden = get('judgeBalance').hidden = true;
      get('judgeStatement').hidden = true;
      get('judgeRestart').disabled = true;
    },
  };
})();
