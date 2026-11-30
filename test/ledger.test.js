'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../lib/ledger');
const { buildSeed } = require('../lib/seed');
const { buildClaimHtml } = require('../lib/claim');

const ramesh = { id: 'c1', ratePaise: 65000, otRatePaise: 0 };

test('earned = rate x attendance + overtime at rate/8', () => {
  assert.equal(L.entryEarnedPaise({ ratePaise: 65000, attendance: 1, otHours: 2 }, ramesh), 65000 + 2 * 8125);
  assert.equal(L.entryEarnedPaise({ ratePaise: 65000, attendance: 0.5, otHours: 0 }, ramesh), 32500);
  assert.equal(L.entryEarnedPaise({ ratePaise: 65000, attendance: 1.5, otHours: 0 }, ramesh), 97500);
});

test('agreed overtime rate overrides the default', () => {
  assert.equal(L.entryEarnedPaise({ ratePaise: 65000, attendance: 1, otHours: 2 }, { ...ramesh, otRatePaise: 10000 }), 85000);
});

test('overtime uses the recorded shift rate and an agreed rate stays fixed', () => {
  const entry = { ratePaise: 80000, attendance: 1, otHours: 2 };
  assert.equal(L.entryEarnedPaise(entry, ramesh), 100000);
  assert.equal(L.entryEarnedPaise(entry, { ...ramesh, ratePaise: 90000 }), 100000);
  L.reviseEntry(entry, 'wage', 960, '800 nahi 960 tha');
  assert.equal(L.entryEarnedPaise(entry, ramesh), 120000);
  assert.equal(L.entryEarnedPaise({ ...entry, otRatePaise: 9000 }, { ...ramesh, otRatePaise: 11000 }), 114000);
});

test('balance = earned - advances - payments (seed data)', () => {
  const db = buildSeed(new Date('2026-11-29T10:00:00Z'));
  const s = L.contractorSummary(db, 'c_suresh');
  // 4.5 days x 600 + 3 OT hrs x 75 = 2700 + 225 = 2925; advance 200; paid 2000
  assert.equal(s.earned, 292500);
  assert.equal(s.advances, 20000);
  assert.equal(s.paid, 200000);
  assert.equal(s.balance, 72500);
  const r = L.contractorSummary(db, 'c_ramesh');
  // 5.5 days x 650 + 2 OT hrs x 81.25 = 3575 + 162.5; advances 500
  assert.equal(r.earned, 357500 + 16250);
  assert.equal(r.balance, 357500 + 16250 - 50000);
});

test('revisions keep history instead of overwriting', () => {
  const e = { ratePaise: 65000, advancePaise: 0, otHours: 0, attendance: 1 };
  L.reviseEntry(e, 'wage', 600, 'kal 650 nahi 600 tha');
  assert.equal(e.ratePaise, 60000);
  assert.equal(e.revisions.length, 1);
  assert.equal(e.revisions[0].from, 65000);
  assert.throws(() => L.reviseEntry(e, 'wage', -5));
});

test('corrections obey the same limits as new entries', () => {
  const e = { date: '2026-11-29', ratePaise: 65000, advancePaise: 0, otHours: 2, attendance: 1 };
  assert.throws(() => L.reviseEntry(e, 'otHours', 20), /otHours/);
  assert.throws(() => L.reviseEntry(e, 'attendance', 3), /attendance/);
  assert.throws(() => L.reviseEntry(e, 'wage', 0), /ratePaise/);
  assert.throws(() => L.reviseEntry(e, 'advance', 'abc'), /advancePaise/);
  assert.equal(e.otHours, 2, 'rejected correction leaves the entry unchanged');
  assert.equal(e.revisions, undefined, 'rejected correction adds no history');
  L.reviseEntry(e, 'otHours', 3);
  L.reviseEntry(e, 'attendance', 0.5);
  assert.equal(e.otHours, 3);
  assert.equal(e.attendance, 0.5);
  assert.deepEqual(L.validateEntry(e), []);
});

test('validation rejects bad entries', () => {
  assert.ok(L.validateEntry({ attendance: 3, ratePaise: 0, otHours: 20, advancePaise: -1, date: 'x' }).length >= 4);
  assert.deepEqual(L.validateEntry({ attendance: 1, ratePaise: 65000, otHours: 0, advancePaise: 0, date: '2026-11-29' }), []);
});

test('formatINR uses Indian grouping', () => {
  assert.equal(L.formatINR(12345600), '₹1,23,456');
  assert.equal(L.formatINR(-12345625), '-₹1,23,456.25');
});

test('wage statement shows an illustrative comparison with Kannada labels', () => {
  const db = buildSeed(new Date('2026-11-29T10:00:00Z'));
  const html = buildClaimHtml(db, 'c_ramesh', 89900);
  assert.match(html, /Worker-Maintained Wage Statement/);
  assert.match(html, /ವೇತನ/);
  assert.match(html, /below the illustrative daily rate/);
  assert.equal(buildClaimHtml(db, 'nope', 89900), null);
});

test('removed entries and payments stop counting, and come back on restore', () => {
  const db = buildSeed(new Date('2026-11-29T10:00:00Z'));
  const before = L.contractorSummary(db, 'c_suresh');
  const entry = db.entries.find((e) => e.contractorId === 'c_suresh' && e.otHours === 2);
  const pay = db.payments.find((x) => x.contractorId === 'c_suresh');
  L.setRemoved(entry, true, 'galat hai, hata do');
  L.setRemoved(pay, true, 'paise wala hatao');
  const after = L.contractorSummary(db, 'c_suresh');
  assert.equal(after.days, before.days - 1);
  assert.equal(after.earned, before.earned - (60000 + 2 * 7500));
  assert.equal(after.advances, before.advances - entry.advancePaise);
  assert.equal(after.paid, 0);
  assert.throws(() => L.setRemoved(entry, true), /already removed/);
  L.setRemoved(entry, false, 'wapas lao');
  L.setRemoved(pay, false, 'wapas lao');
  assert.deepEqual(L.contractorSummary(db, 'c_suresh'), before);
  assert.deepEqual(entry.removalLog.map((x) => x.action), ['removed', 'restored']);
  assert.equal(entry.removedAt, null);
  assert.throws(() => L.setRemoved(entry, false), /not removed/);
});

test('claim sheet leaves removed days out of the totals but lists them', () => {
  const db = buildSeed(new Date('2026-11-29T10:00:00Z'));
  const e = db.entries.find((x) => x.contractorId === 'c_suresh' && x.attendance === 0.5);
  L.setRemoved(e, true, 'hata do');
  const html = buildClaimHtml(db, 'c_suresh', 89900);
  assert.match(html, /Removed by the worker as mistakes/);
  assert.match(html, new RegExp(`${e.date}: Half day`));
  assert.ok(!html.includes(`<td>${e.date}</td>`), 'removed day is not a table row');
});
