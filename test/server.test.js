'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('node:vm');
const { randomBytes, webcrypto } = require('node:crypto');

// Point the store at a throwaway folder before the server loads it.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hisaab-test-'));
const { handle } = require('../server');

let server;
let base;
test.before(async () => {
  server = http.createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const post = (url, body) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const state = () => fetch(base + '/api/state').then((r) => r.json());

test('voice judge sessions isolate wages, audio, corrections, and reset', async () => {
  const before = await state();
  const response = await post('/api/judge/session', {});
  assert.equal(response.status, 201);
  const { id } = await response.json();
  const { id: another } = await (await post('/api/judge/session', {})).json();
  const scoped = (url, session = id) => url + '?judgeSession=' + session;
  const sampleState = async (session) => (await fetch(base + scoped('/api/state', session))).json();
  const sample = await sampleState(id);
  assert.equal(sample.entries.length, 0);
  const clip = Buffer.from('walkthrough sample audio');
  const saved = await post(scoped('/api/entries'), {
    contractorId: 'c_ramesh', ratePaise: 65000, advancePaise: 20000, otHours: 2,
    audioBase64: clip.toString('base64'), audioMime: 'audio/webm',
  });
  assert.equal(saved.status, 201);
  const { entry, summary } = await saved.json();
  assert.equal(summary.balance, 61250);
  const revised = await post(scoped('/api/entries/revise'), { entryId: entry.id, field: 'wage', value: 700 });
  assert.equal((await revised.json()).summary.balance, 67500);
  const paid = await post(scoped('/api/payments'), { contractorId: 'c_ramesh', amountPaise: 30000 });
  const { payment } = await paid.json();
  const record = { kind: 'payment', id: payment.id };
  assert.equal((await (await post(scoped('/api/remove'), record)).json()).summary.balance, 67500);
  assert.equal((await (await post(scoped('/api/restore'), record)).json()).summary.balance, 37500);
  const statement = await fetch(base + scoped('/claim/c_ramesh'));
  assert.equal(statement.status, 200);
  const html = await statement.text();
  assert.match(html, /Daily rate: ₹650 → ₹700/);
  assert.match(html, /₹300 received/);
  assert.ok(html.includes(scoped('/api/audio/' + entry.audioFile)));
  const playback = await fetch(base + scoped('/api/audio/' + entry.audioFile));
  assert.deepEqual(Buffer.from(await playback.arrayBuffer()), clip);
  assert.equal((await fetch(base + '/api/audio/' + entry.audioFile)).status, 404);
  assert.equal((await fetch(base + scoped('/api/audio/' + entry.audioFile, another))).status, 404);
  assert.equal((await sampleState(another)).entries.length, 0);
  assert.equal((await fetch(base + scoped('/api/state', 'expired'))).status, 410);
  assert.equal((await post(scoped('/api/reset'), {})).status, 200);
  assert.equal((await sampleState(id)).entries.length, 0);
  assert.equal((await fetch(base + scoped('/api/audio/' + entry.audioFile))).status, 404);
  assert.deepEqual(await state(), before);
});

test('payment to an unknown contractor is refused, not auto-created', async () => {
  const before = (await state()).contractors.length;
  const r = await post('/api/payments', { contractorName: 'Mahesh', amountPaise: 100000 });
  assert.equal(r.status, 404);
  assert.equal((await state()).contractors.length, before);
});

test('payment to a known contractor by id or name is recorded', async () => {
  const byId = await post('/api/payments', { contractorId: 'c_suresh', amountPaise: 50000 });
  assert.equal(byId.status, 201);
  const byName = await post('/api/payments', { contractorName: 'ramesh', amountPaise: 10000 });
  assert.equal(byName.status, 201);
  assert.equal((await byName.json()).summary.contractorId, 'c_ramesh');
});

test('a rejected entry for a new contractor leaves no contractor behind', async () => {
  const before = (await state()).contractors.length;
  const bad = await post('/api/entries', { contractorName: 'Kishor', attendance: 1, ratePaise: 70000, otHours: 20 });
  assert.equal(bad.status, 400);
  assert.equal((await state()).contractors.length, before);
  const good = await post('/api/entries', { contractorName: 'Kishor', attendance: 0.5, ratePaise: 70000 });
  assert.equal(good.status, 201);
  assert.equal((await state()).contractors.length, before + 1);
});

test('an out-of-range correction is refused and the entry is unchanged', async () => {
  const entry = (await state()).entries.find((e) => e.contractorId === 'c_ramesh');
  const r = await post('/api/entries/revise', { entryId: entry.id, field: 'otHours', value: 20 });
  assert.equal(r.status, 400);
  const after = (await state()).entries.find((e) => e.id === entry.id);
  assert.equal(after.otHours, entry.otHours);
  assert.equal(after.revisions.length, entry.revisions.length);
});

test('remove and restore an entry: totals, 409s and a hidden contractor', async () => {
  // A new contractor with one entry; removing it hides the contractor.
  const made = await (await post('/api/entries', { contractorName: 'Mahesh', attendance: 1, ratePaise: 70000 })).json();
  const id = made.entry.id;
  const rm = await post('/api/remove', { kind: 'entry', id, transcript: 'galat hai, hata do' });
  assert.equal(rm.status, 200);
  assert.equal((await rm.json()).summary.earned, 0);
  let s = await state();
  assert.equal(s.contractors.find((c) => c.name === 'Mahesh').hidden, true);
  assert.equal((await post('/api/remove', { kind: 'entry', id })).status, 409);
  assert.equal((await post('/api/entries/revise', { entryId: id, field: 'wage', value: 600 })).status, 409);
  const back = await post('/api/restore', { kind: 'entry', id, transcript: 'wapas lao' });
  assert.equal(back.status, 200);
  assert.equal((await back.json()).summary.earned, 70000);
  s = await state();
  assert.equal(s.contractors.find((c) => c.name === 'Mahesh').hidden, false);
  assert.deepEqual(s.entries.find((e) => e.id === id).removalLog.map((x) => x.action), ['removed', 'restored']);
  assert.equal((await post('/api/restore', { kind: 'entry', id })).status, 409);
});

test('remove and restore a payment; bad requests are refused', async () => {
  const pay = await (await post('/api/payments', { contractorId: 'c_suresh', amountPaise: 30000 })).json();
  const paidBefore = pay.summary.paid;
  const rm = await (await post('/api/remove', { kind: 'payment', id: pay.payment.id })).json();
  assert.equal(rm.summary.paid, paidBefore - 30000);
  const back = await (await post('/api/restore', { kind: 'payment', id: pay.payment.id })).json();
  assert.equal(back.summary.paid, paidBefore);
  assert.equal((await post('/api/remove', { kind: 'nope', id: 'x' })).status, 400);
  assert.equal((await post('/api/remove', { kind: 'payment', id: 'missing' })).status, 404);
});

async function openClient(fetchRequest = fetch, { Recognition, mediaDevices, MediaRecorder, userAgent } = {}) {
  // Drive the same transcript handler used by the microphone and test chips.
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) {
      const classes = new Set();
      const events = {};
      elements.set(id, {
        events,
        addEventListener(type, fn) { events[type] = fn; },
        setAttribute() {},
        classList: {
          add: (name) => classes.add(name),
          remove: (name) => classes.delete(name),
          contains: (name) => classes.has(name),
          toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
        },
        set textContent(value) { this.text = value; if (id === 'who') markReady(); },
        get textContent() { return this.text; },
      });
    }
    return elements.get(id);
  };
  const window = { HisaabParser: require('../public/parser'), SpeechRecognition: Recognition, addEventListener() {} };
  const storage = new Map();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8'), {
    window,
    document: { getElementById: element, addEventListener() {} },
    navigator: { onLine: true, mediaDevices, userAgent },
    MediaRecorder,
    Blob,
    btoa,
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    crypto: webcrypto,
    setTimeout, clearTimeout,
    fetch: (url, options) => fetchRequest(base + url, options),
  });
  await ready;
  return { speak: (text) => window.Hisaab.handleUtterance(text, 1), element, storage };
}

test('voice commands confirm ledger changes against the real API', { timeout: 5000 }, async () => {
  const { speak, element } = await openClient();
  const before = await state();

  await speak('Ramesh ne aaj 1000 nahi diye');
  assert.equal((await state()).payments.length, before.payments.length);
  await speak('Suresh ne 1000 diye');
  assert.match(element('say').textContent, /सुरेश से 1000 रुपये/);
  await speak('haan, 1000 nahi');
  assert.equal((await state()).payments.length, before.payments.length);
  await speak('नहीं');
  assert.equal((await state()).payments.length, before.payments.length);
  await speak('Kal Suresh ne 1000.25 diye');
  await speak('हाँ');
  const afterPayment = await state();
  const payment = afterPayment.payments.find((p) => !before.payments.some((old) => old.id === p.id));
  const yesterday = before.entries.find((e) => e.contractorId === 'c_ramesh');
  assert.equal(payment.date, yesterday.date);
  assert.equal(payment.amountPaise, 100025);

  await speak('Kal 650 nahi 600 tha');
  assert.equal((await state()).entries.find((e) => e.id === yesterday.id).ratePaise, 65000);
  await speak('हाँ');
  const revised = (await state()).entries.find((e) => e.id === yesterday.id);
  assert.equal(revised.ratePaise, 60000);
  assert.equal(revised.revisions.at(-1).from, 65000);

  await speak('Aaj Ramesh ke yahan full din, 2.5 ghante overtime, 650 tay, 200 kharchi mili');
  assert.match(element('say').textContent, /रमेश.*2\.5 घंटे.*200 रुपये/);
  assert.equal((await state()).entries.length, before.entries.length);
  await speak('haan');
  const entries = (await state()).entries;
  const work = entries.find((e) => e.contractorId === 'c_ramesh' && e.date === before.today);
  assert.equal(work.otHours, 2.5);
  assert.equal(work.advancePaise, 20000);
  assert.equal(work.earnedPaise, 85313);

  await speak('Ramesh ka complaint ke liye hisaab bhejo');
  const link = element('statementLink');
  assert.equal(link.href, '/claim/c_ramesh');
  assert.equal(link.classList.contains('hidden'), false);
  const claim = await fetch(base + link.href).then((r) => r.text());
  assert.match(claim, /Corrections to active entries/);
  assert.match(claim, /Daily rate: ₹650 → ₹600/);
});

test('concurrent retries of a work entry return one saved row and one balance change', async () => {
  const before = await state();
  const payload = { contractorId: 'c_suresh', clientEntryId: randomBytes(16).toString('hex'), ratePaise: 80000, otHours: 2 };
  const replies = await Promise.all([post('/api/entries', payload), post('/api/entries', payload)]);
  const [first, second] = await Promise.all(replies.map((r) => r.json()));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 201]);
  assert.equal(first.entry.id, second.entry.id);
  assert.equal(first.entry.earnedPaise, 100000);
  assert.equal(first.summary.balance, second.summary.balance);
  assert.equal((await state()).entries.length, before.entries.length + 1);
});

test('retry sync preserves a work entry when the original POST response is lost', { timeout: 5000 }, async () => {
  const before = await state();
  let firstPost = true;
  const { speak, element, storage } = await openClient(async (url, options) => {
    const response = await fetch(url, options);
    if (firstPost && options.method === 'POST' && url.endsWith('/api/entries')) {
      firstPost = false;
      assert.equal(response.status, 201);
      await response.text();
      throw new TypeError('Connection dropped after save');
    }
    return response;
  });
  await speak('Aaj Gopal thekedar ke yahan full din 700 tay');
  await speak('haan');
  const queue = () => JSON.parse(storage.get('hisaab_offline_queue'));
  assert.equal(queue().length, 1);
  assert.equal(element('retryQueue').classList.contains('hidden'), false);
  await element('retryQueue').events.click();
  assert.equal(queue().length, 0);
  const after = await state();
  assert.equal(after.entries.length, before.entries.length + 1);
  assert.equal(after.contractors.filter((c) => c.name === 'Gopal').length, 1);
});

test('a failed refresh after a confirmed save does not queue it again', { timeout: 5000 }, async () => {
  const before = await state();
  let saved = false;
  const { speak, element, storage } = await openClient(async (url, options) => {
    if (saved && url.endsWith('/api/state')) throw new TypeError('Connection dropped during refresh');
    const response = await fetch(url, options);
    if (options.method === 'POST' && url.endsWith('/api/entries')) saved = response.ok;
    return response;
  });
  await speak('Aaj Vijay thekedar ke yahan full din 700 tay');
  await speak('haan');
  assert.equal(storage.has('hisaab_offline_queue'), false);
  assert.match(element('say').textContent, /हिसाब सेव है/);
  assert.equal((await state()).entries.length, before.entries.length + 1);
});

test('a browser without speech recognition can open the tap fallback immediately', { timeout: 5000 }, async () => {
  const { element } = await openClient();
  await element('mic').events.click();
  assert.match(element('say').textContent, /इस ब्राउज़र में आवाज़ पहचान नहीं है/);
  assert.match(element('tapContractors').innerHTML, /c_ramesh/);
  assert.match(element('tapAttendance').innerHTML, /आधा दिन/);
});

function simulatedRecognition() {
  const attempts = [];
  class Recognition {
    constructor() { attempts.push(this); }
    start(track) { this.track = track; this.onstart(); }
    stop() { this.finished = this.onend(); }
    abort() {}
    result(transcript, isFinal = true, confidence = 0.9) {
      this.onresult({ results: [Object.assign([{ transcript, confidence }], { isFinal })] });
    }
  }
  return { Recognition, attempts };
}

test('mobile Chrome uses the native mic and processes the first completed utterance', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  let recordingRequests = 0;
  const { element } = await openClient(fetch, {
    Recognition,
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/129.0 Mobile Safari/537.36',
    mediaDevices: { getUserMedia() { recordingRequests += 1; } },
  });

  await element('mic').events.click();
  assert.equal(recordingRequests, 0);
  assert.equal(attempts[0].track, undefined);
  assert.equal(attempts[0].continuous, false);
  attempts[0].result('Ramesh pe kitna baaki hai?');
  await attempts[0].onend();
  assert.equal(attempts.length, 1);
  assert.match(element('heard').textContent, /Ramesh pe kitna baaki hai/);
  assert.match(element('say').textContent, /बाकी/);
  assert.match(element('voiceStatus').textContent, /Ready/);
});

test('mobile Chrome keeps an unconfirmed transcript editable when recognition ends', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  const { element } = await openClient(fetch, { Recognition, userAgent: 'Android Chrome' });
  const before = await state();
  for (const [isFinal, confidence] of [[false, 0.9], [true, 0.2]]) {
    await element('mic').events.click();
    const recognition = attempts.at(-1);
    recognition.result('Aaj Ramesh ke yahan full din', isFinal, confidence);
    await recognition.onend();
    assert.equal(element('typeInput').value, 'Aaj Ramesh ke yahan full din');
    assert.match(element('say').textContent, /जाँचकर भेजें/);
    assert.match(element('voiceStatus').textContent, /Ready/);
  }
  await element('mic').events.click();
  await attempts.at(-1).onerror({ error: 'no-speech' });
  await attempts.at(-1).onend();
  assert.match(element('say').textContent, /कोई शब्द नहीं सुना/);
  assert.equal(attempts.length, 3);
  assert.equal((await state()).entries.length, before.entries.length);
});

test('configured Sarvam records and transcribes even when the browser exposes speech recognition', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  const clip = new Blob(['sample'], { type: 'audio/webm' });
  class MediaRecorder {
    start() { this.ondataavailable({ data: clip }); }
    stop() { return this.onstop(); }
  }
  let releases = 0;
  const track = { readyState: 'live', stop() { releases += 1; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const requests = [];
  const { element } = await openClient(async (url, options) => {
    if (url.endsWith('/api/state')) {
      const data = await state();
      return Response.json({ ...data, entries: [], keys: { sarvam: true } });
    }
    if (url.endsWith('/api/stt')) {
      requests.push(JSON.parse(options.body));
      return Response.json({ transcript: 'Aaj Ramesh ke yahan full din 650 tay, 200 advance mila' });
    }
    return fetch(url, options);
  }, { Recognition, MediaRecorder, userAgent: 'Android Chrome', mediaDevices: { getUserMedia: async () => stream } });

  await element('mic').events.click();
  assert.match(element('voiceStatus').textContent, /Listening/);
  assert.equal(attempts.length, 0);
  assert.equal(requests.length, 0);
  await element('mic').events.click();
  assert.deepEqual(requests, [{ audioBase64: 'c2FtcGxl', audioMime: 'audio/webm' }]);
  assert.match(element('heard').textContent, /Ramesh/);
  assert.match(element('say').textContent, /200 रुपये/);
  assert.match(element('voiceStatus').textContent, /Ready/);
  assert.equal(releases, 1);
});

test('browser speech network errors offer Chrome and keep the transcript editable', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  const { element } = await openClient(fetch, { Recognition });
  await element('mic').events.click();
  attempts[0].result('Aaj Ramesh ke yahan full din');
  await attempts[0].onerror({ error: 'network' });
  assert.equal(attempts.length, 1);
  assert.match(element('say').textContent, /Browser speech service unavailable.*Google Chrome/);
  assert.equal(element('typeInput').value, 'Aaj Ramesh ke yahan full din');
  assert.match(element('voiceStatus').textContent, /Ready/);
});

test('mic keeps a click-to-listen session across a pause and processes the full transcript on stop', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  let releases = 0;
  const track = { readyState: 'live', stop() { releases += 1; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const { element } = await openClient(fetch, { Recognition, mediaDevices: { getUserMedia: async () => stream } });
  await element('mic').events.click();
  assert.match(element('voiceStatus').textContent, /Listening/);
  assert.equal(attempts[0].continuous, true);
  assert.equal(attempts[0].track, track);
  assert.equal(element('mic').events.pointerleave, undefined);
  attempts[0].result('Aaj Anil thekedar ke yahan full din');
  await attempts[0].onend();
  assert.equal(attempts.length, 2);
  assert.equal(releases, 0);
  assert.match(element('voiceStatus').textContent, /Listening/);
  attempts[1].result('650 tay, 200 kharchi mili');
  const before = await state();
  await element('mic').events.click();
  await attempts[1].finished;
  assert.match(element('heard').textContent, /full din 650 tay, 200 kharchi mili/);
  assert.match(element('say').textContent, /200 रुपये/);
  assert.equal((await state()).entries.length, before.entries.length);
  assert.equal(releases, 1);
});

test('blocked mic permissions show specific recovery without restarting the recognizer', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  const error = new Error('Microphone blocked');
  error.name = 'NotAllowedError';
  const { element } = await openClient(fetch, { Recognition, mediaDevices: { getUserMedia: async () => { throw error; } } });
  await element('mic').events.click();
  assert.equal(attempts.length, 0);
  assert.match(element('say').textContent, /माइक की अनुमति बंद है/);
  assert.match(element('voiceStatus').textContent, /Ready/);
  assert.match(element('tapContractors').innerHTML, /c_ramesh/);
});

test('an interrupted transcript remains editable after the reconnect limit', { timeout: 5000 }, async () => {
  const { Recognition, attempts } = simulatedRecognition();
  const { element } = await openClient(fetch, { Recognition });
  const before = await state();
  await element('mic').events.click();
  attempts[0].result('Aaj Ramesh ke yahan full din 650 tay');
  await attempts[0].onend();
  await attempts[1].onend();
  await attempts[2].onend();
  assert.equal(attempts.length, 3);
  assert.equal(element('typeInput').value, 'Aaj Ramesh ke yahan full din 650 tay');
  assert.match(element('say').textContent, /बीच में रुक गई/);
  assert.equal((await state()).entries.length, before.entries.length);
});

test('Tap to log opens and closes the tap panel; saving an entry closes it', { timeout: 5000 }, async () => {
  const { element } = await openClient();
  const panel = element('tapPanel');
  panel.classList.add('hidden'); // as in index.html
  element('tapToggle').events.click();
  assert.equal(panel.classList.contains('hidden'), false, 'first tap opens the panel');
  element('tapToggle').events.click();
  assert.equal(panel.classList.contains('hidden'), true, 'second tap closes it');
  element('tapToggle').events.click();
  assert.equal(panel.classList.contains('hidden'), false, 'third tap opens it again');
  element('tapSave').events.click();
  assert.equal(panel.classList.contains('hidden'), true, 'saving closes the panel');
});
