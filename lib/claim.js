'use strict';
/*
 * Builds the printable English + Kannada wage-claim sheet from the ledger.
 * Labels are fixed translations (no AI needed), so this works without keys.
 * Kannada labels should be reviewed by a native speaker before real use.
 */
const L = require('./ledger');

const KN = {
  title: 'ವೇತನ ಬಾಕಿ ಹಕ್ಕು ಪತ್ರ',
  worker: 'ಕಾರ್ಮಿಕ',
  contractor: 'ಗುತ್ತಿಗೆದಾರ',
  site: 'ಕೆಲಸದ ಸ್ಥಳ',
  date: 'ದಿನಾಂಕ',
  attendance: 'ಹಾಜರಿ',
  overtime: 'ಹೆಚ್ಚುವರಿ ಗಂಟೆ',
  rate: 'ದಿನದ ದರ',
  earned: 'ಗಳಿಸಿದ ಮೊತ್ತ',
  advance: 'ಮುಂಗಡ',
  paid: 'ಪಾವತಿಸಿದ ಮೊತ್ತ',
  due: 'ಬಾಕಿ ಮೊತ್ತ',
  belowMin: 'ಕನಿಷ್ಠ ವೇತನಕ್ಕಿಂತ ಕಡಿಮೆ',
  recording: 'ಧ್ವನಿ ದಾಖಲೆ',
  summary: 'ಸಾರಾಂಶ',
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function attendanceLabel(a) {
  return a === 0.5 ? 'Half day' : a === 1.5 ? '1.5 days' : a === 2 ? '2 days' : 'Full day';
}

function buildClaimHtml(db, contractorId, minDailyPaise) {
  const c = db.contractors.find((x) => x.id === contractorId);
  if (!c) return null;
  const s = L.contractorSummary(db, contractorId);
  const mine = (r) => r.contractorId === contractorId;
  const entries = db.entries.filter((e) => mine(e) && L.isActive(e)).sort((a, b) => a.date.localeCompare(b.date));
  const payments = db.payments.filter((p) => mine(p) && L.isActive(p));
  const removed = [...db.entries.filter((e) => mine(e) && !L.isActive(e)).map((e) => `${esc(e.date)}: ${attendanceLabel(e.attendance)} at ${L.formatINR(e.ratePaise)}/day`),
    ...db.payments.filter((p) => mine(p) && !L.isActive(p)).map((p) => `${esc(p.date)}: payment of ${L.formatINR(p.amountPaise)}`)];
  const below = L.belowMinimum(db, contractorId, minDailyPaise);
  const minShortfall = entries.reduce((sum, e) => sum + Math.max(0, minDailyPaise - e.ratePaise) * e.attendance, 0);

  const rows = entries.map((e) => {
    const flag = e.ratePaise < minDailyPaise;
    const audio = e.audioFile ? `<a href="/api/audio/${esc(e.audioFile)}">▶ play</a>` : (e.seeded ? '<span class="muted">demo</span>' : '—');
    return `<tr class="${flag ? 'flag' : ''}">
      <td>${esc(e.date)}</td><td>${attendanceLabel(e.attendance)}</td><td>${e.otHours || 0}</td>
      <td>${L.formatINR(e.ratePaise)}${flag ? ' ⚠' : ''}</td><td>${L.formatINR(L.entryEarnedPaise(e, c))}</td>
      <td>${L.formatINR(e.advancePaise)}</td><td>${audio}</td>
      <td class="said">“${esc(e.transcript)}”${e.revisions && e.revisions.length ? ` <em>(corrected ${e.revisions.length}×)</em>` : ''}</td></tr>`;
  }).join('');

  const payRows = payments.map((p) => `<li>${esc(p.date)}: ${L.formatINR(p.amountPaise)} received</li>`).join('') || '<li>None recorded</li>';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wage claim — ${esc(db.worker.name)} vs ${esc(c.name)}</title>
<style>
body{font-family:system-ui,'Noto Sans Kannada','Noto Sans',sans-serif;margin:24px;color:#111;max-width:1000px}
h1{font-size:22px;margin:0}.kn{color:#444;font-size:.92em}.muted{color:#888}
table{border-collapse:collapse;width:100%;margin:16px 0;font-size:14px}th,td{border:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}
th{background:#f3f4f6}tr.flag td{background:#fff7ed}.said{font-size:12px;color:#555}
.box{border:2px solid #111;padding:12px;margin:12px 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px}
.big{font-size:22px;font-weight:700}.note{font-size:12px;color:#555}button{padding:8px 14px;font-size:14px}
@media print{button{display:none}}
</style></head><body>
<button onclick="window.print()">Print / Save as PDF</button>
<h1>Wage Claim Sheet <span class="kn">/ ${KN.title}</span></h1>
<p><b>Worker <span class="kn">/ ${KN.worker}</span>:</b> ${esc(db.worker.name)} (${esc(db.worker.from)}), working in ${esc(db.worker.city)}<br>
<b>Contractor <span class="kn">/ ${KN.contractor}</span>:</b> ${esc(c.name)} &nbsp; <b>Site <span class="kn">/ ${KN.site}</span>:</b> ${esc(c.site || '—')}<br>
<b>Generated:</b> ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST from the worker's own dated voice records.</p>
<div class="box">
  <div>Days worked<br><span class="big">${s.days}</span></div>
  <div>Earned <span class="kn">/ ${KN.earned}</span><br><span class="big">${L.formatINR(s.earned)}</span></div>
  <div>Advances <span class="kn">/ ${KN.advance}</span><br><span class="big">${L.formatINR(s.advances)}</span></div>
  <div>Paid <span class="kn">/ ${KN.paid}</span><br><span class="big">${L.formatINR(s.paid)}</span></div>
  <div>Amount due <span class="kn">/ ${KN.due}</span><br><span class="big">${L.formatINR(s.balance)}</span></div>
</div>
${below.length ? `<p><b>⚠ ${below.length} day(s) paid below the configured minimum wage of ${L.formatINR(minDailyPaise)}/day <span class="kn">/ ${KN.belowMin}</span>.</b> Shortfall against minimum wage: <b>${L.formatINR(minShortfall)}</b> (in addition to the amount due).</p>` : ''}
<table><thead><tr><th>Date<br><span class="kn">${KN.date}</span></th><th>Attendance<br><span class="kn">${KN.attendance}</span></th><th>OT hrs<br><span class="kn">${KN.overtime}</span></th><th>Daily rate<br><span class="kn">${KN.rate}</span></th><th>Earned<br><span class="kn">${KN.earned}</span></th><th>Advance<br><span class="kn">${KN.advance}</span></th><th>Recording<br><span class="kn">${KN.recording}</span></th><th>What the worker said (Hindi)</th></tr></thead>
<tbody>${rows}</tbody></table>
<p><b>Payments received <span class="kn">/ ${KN.paid}</span>:</b></p><ul>${payRows}</ul>
${removed.length ? `<p class="note"><b>Removed by the worker as mistakes (not counted above):</b> ${removed.join('; ')}. Each removal is kept with its time and the sentence spoken.</p>` : ''}
<p class="note">Overtime is valued at the agreed overtime rate or, if none was agreed, daily rate ÷ 8 per hour. Minimum wage reference: ${L.formatINR(minDailyPaise)}/day (set via MIN_WAGE_DAILY_INR; default derived from Karnataka's May 2026 notification for unskilled work in Bengaluru, ₹23,376/month ÷ 26 days). This sheet is a record kept by the worker and is supporting evidence, not a legal finding.</p>
</body></html>`;
}

module.exports = { buildClaimHtml, KN };
