'use strict';
/*
 * Demo data for Raju so judges can try every feature immediately:
 * 10 working days across two contractors, advances, one payment, and one
 * underpaid week (Suresh paid less than was earned).
 */

function isoDay(base, offset) {
  const d = new Date(base);
  d.setDate(d.getDate() + offset);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildSeed(now) {
  const contractors = [
    { id: 'c_ramesh', name: 'Ramesh', nameHi: 'रमेश', site: 'Whitefield tower B', ratePaise: 65000, otRatePaise: 0, rateLock: null, color: '#f59e0b' },
    { id: 'c_suresh', name: 'Suresh', nameHi: 'सुरेश', site: 'ITPL road villa', ratePaise: 60000, otRatePaise: 0, rateLock: null, color: '#0ea5e9' },
  ];

  const e = (id, offset, contractorId, attendance, otHours, rateRupees, advanceRupees, transcript) => ({
    id, contractorId, date: isoDay(now, offset), attendance, otHours,
    ratePaise: rateRupees * 100, advancePaise: advanceRupees * 100,
    transcript, audioFile: null, createdAt: new Date(now).toISOString(), revisions: [], seeded: true,
  });

  const entries = [
    // Week 1: Suresh (later underpaid)
    e('e1', -13, 'c_suresh', 1, 0, 600, 0, 'Suresh thekedar ki site pe full haziri, 600 tay hua'),
    e('e2', -12, 'c_suresh', 1, 2, 600, 200, 'Aaj Suresh ke yahan full din, 2 ghante overtime, 200 kharchi mili'),
    e('e3', -11, 'c_suresh', 0.5, 0, 600, 0, 'Suresh ke site pe aadha din'),
    e('e4', -10, 'c_suresh', 1, 0, 600, 0, 'Suresh thekedar full haziri 600'),
    e('e5', -9, 'c_suresh', 1, 1, 600, 0, 'Suresh ke yahan full din aur 1 ghanta overtime'),
    // Week 2: Ramesh
    e('e6', -5, 'c_ramesh', 1, 0, 650, 0, 'Aaj Ramesh thekedar ki site pe full haziri, 650 tay hua'),
    e('e7', -4, 'c_ramesh', 1, 2, 650, 200, 'Ramesh ke yahan full haziri aur 2 ghante overtime, 200 kharchi mili'),
    e('e8', -3, 'c_ramesh', 1.5, 0, 650, 0, 'Ramesh thekedar dedh haziri'),
    e('e9', -2, 'c_ramesh', 1, 0, 650, 300, 'Ramesh ki site pe full din, 300 kharchi'),
    e('e10', -1, 'c_ramesh', 1, 0, 650, 0, 'Aaj Ramesh ke yahan full haziri'),
  ];

  const payments = [
    // Suresh earned more than this for week 1 but paid only ₹2,000.
    { id: 'p1', contractorId: 'c_suresh', date: isoDay(now, -8), amountPaise: 200000, transcript: 'Suresh ne 2000 diye', seeded: true },
  ];

  return {
    version: 1,
    worker: { name: 'Raju', nameHi: 'राजू', from: 'Gaya, Bihar', city: 'Whitefield, Bengaluru', phone: null },
    contractors,
    entries,
    payments,
  };
}

module.exports = { buildSeed, isoDay };
