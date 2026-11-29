'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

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
