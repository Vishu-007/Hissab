'use strict';
/*
 * Deterministic wage ledger. Every amount is an integer number of paise.
 * The parser and any AI model only *suggest* fields; this module is the
 * only place where money is computed.
 */

const rupeesToPaise = (r) => Math.round(Number(r) * 100);
const paiseToRupees = (p) => p / 100;

function formatINR(paise) {
  const sign = paise < 0 ? '-' : '';
  const r = Math.abs(paise) / 100;
  return sign + '₹' + r.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

// Overtime defaults to the daily rate / 8 per hour unless the contractor has
// an agreed overtime rate.
function otRatePaise(contractor, dailyRatePaise = contractor.ratePaise) {
  if (contractor.otRatePaise) return contractor.otRatePaise;
  return Math.round(dailyRatePaise / 8);
}

function entryEarnedPaise(entry, contractor) {
  const otRate = entry.otRatePaise || otRatePaise(contractor, entry.ratePaise);
  return Math.round(entry.ratePaise * entry.attendance) + Math.round(entry.otHours * otRate);
}

// Removed entries and payments stay in the data (with their history) but
// never count towards any total.
const isActive = (record) => !record.removedAt;

function contractorSummary(db, contractorId) {
  const contractor = db.contractors.find((c) => c.id === contractorId);
  const entries = db.entries.filter((e) => e.contractorId === contractorId && isActive(e));
  const payments = db.payments.filter((p) => p.contractorId === contractorId && isActive(p));
  const earned = entries.reduce((s, e) => s + entryEarnedPaise(e, contractor), 0);
  const advances = entries.reduce((s, e) => s + e.advancePaise, 0);
  const paid = payments.reduce((s, p) => s + p.amountPaise, 0);
  const days = entries.reduce((s, e) => s + e.attendance, 0);
  return { contractorId, earned, advances, paid, days, balance: earned - advances - paid };
}

function allSummaries(db) {
  return db.contractors.map((c) => ({ ...contractorSummary(db, c.id), name: c.name, nameHi: c.nameHi }));
}

// Days whose effective daily rate is below the configured reference rate.
function belowMinimum(db, contractorId, minDailyPaise) {
  return db.entries
    .filter((e) => e.contractorId === contractorId && isActive(e) && e.ratePaise < minDailyPaise)
    .map((e) => ({ date: e.date, ratePaise: e.ratePaise, shortfallPerDay: minDailyPaise - e.ratePaise }));
}

// One rule per editable field, shared by new entries and corrections so a
// spoken correction can never store something a new entry could not.
const FIELD_RULES = {
  attendance: (v) => [0.5, 1, 1.5, 2].includes(v) || 'attendance must be 0.5, 1, 1.5 or 2',
  ratePaise: (v) => (Number.isFinite(v) && v > 0) || 'ratePaise must be positive',
  otHours: (v) => (Number.isFinite(v) && v >= 0 && v <= 12) || 'otHours must be 0-12',
  advancePaise: (v) => (Number.isFinite(v) && v >= 0) || 'advancePaise must be >= 0',
};

function fieldError(key, value) {
  const ok = FIELD_RULES[key](value);
  return ok === true ? null : ok;
}

// Corrections never overwrite silently: the old value goes into revisions.
function reviseEntry(entry, field, newValue, transcript) {
  const map = { wage: 'ratePaise', advance: 'advancePaise', otHours: 'otHours', attendance: 'attendance' };
  const key = map[field];
  if (!key) throw new Error('Unknown field ' + field);
  const value = key.endsWith('Paise') ? rupeesToPaise(newValue) : Number(newValue);
  const err = fieldError(key, value);
  if (err) throw new Error(err);
  entry.revisions = entry.revisions || [];
  entry.revisions.push({ at: new Date().toISOString(), field: key, from: entry[key], to: value, transcript: transcript || '' });
  entry[key] = value;
  return entry;
}

// Remove or restore an entry or payment. Nothing is erased: each change is
// added to removalLog with its time and the sentence that asked for it.
function setRemoved(record, removed, transcript) {
  if (Boolean(record.removedAt) === removed) throw new Error(removed ? 'already removed' : 'not removed');
  const at = new Date().toISOString();
  record.removalLog = record.removalLog || [];
  record.removalLog.push({ at, action: removed ? 'removed' : 'restored', transcript: transcript || '' });
  record.removedAt = removed ? at : null;
  return record;
}

function validateEntry(input) {
  const errors = Object.keys(FIELD_RULES).map((k) => fieldError(k, Number(input[k]))).filter(Boolean);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) errors.push('date must be YYYY-MM-DD');
  return errors;
}

module.exports = {
  rupeesToPaise, paiseToRupees, formatINR, otRatePaise, entryEarnedPaise,
  contractorSummary, allSummaries, belowMinimum, reviseEntry, validateEntry, isActive, setRemoved,
};
