'use strict';
/*
 * Hisaab server: zero npm dependencies, starts with no API keys.
 * Optional: SARVAM_API_KEY enables server-side Indian-language speech-to-text.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const L = require('./lib/ledger');
const { buildClaimHtml } = require('./lib/claim');
const { createJudgeSession, getJudgeSession } = require('./lib/judge-session');
const { isoDay } = require('./lib/seed');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MIN_WAGE_DAILY_PAISE = L.rupeesToPaise(process.env.MIN_WAGE_DAILY_INR || 899);
const SARVAM_KEY = process.env.SARVAM_API_KEY || '';
const SARVAM_MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v3';

const live = {
  db: store.load(),
  save(db) { store.save(db); this.db = db; },
  reset() { this.db = store.reset(); },
  saveAudio: store.saveAudio,
  readAudio(name) {
    const file = path.join(store.AUDIO_DIR, name);
    return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : null;
  },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.webmanifest': 'application/manifest+json' };

function send(res, status, body, type) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': type || (isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'), 'Cache-Control': 'no-store' });
  res.end(isJson ? JSON.stringify(body) : body);
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function today() { return isoDay(new Date(), 0); }

function stateView(db) {
  const entries = [...db.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).map((e) => {
    const c = db.contractors.find((x) => x.id === e.contractorId);
    return { ...e, earnedPaise: L.entryEarnedPaise(e, c) };
  });
  return {
    today: today(),
    worker: db.worker,
    // A contractor whose every entry and payment was removed (e.g. a misheard
    // name) is hidden from the tiles until something of theirs comes back.
    contractors: db.contractors.map((c) => ({
      ...c,
      summary: L.contractorSummary(db, c.id),
      hidden: !db.entries.some((e) => e.contractorId === c.id && L.isActive(e)) && !db.payments.some((p) => p.contractorId === c.id && L.isActive(p)),
    })),
    entries,
    payments: db.payments,
    minWageDailyPaise: MIN_WAGE_DAILY_PAISE,
    keys: { sarvam: Boolean(SARVAM_KEY) },
  };
}

function findContractor(db, { contractorId, contractorName }) {
  if (contractorId) {
    const c = db.contractors.find((x) => x.id === contractorId);
    if (c) return c;
  }
  if (!contractorName) return null;
  const lower = contractorName.toLowerCase();
  return db.contractors.find((x) => x.name.toLowerCase() === lower || (x.nameHi || '') === contractorName) || null;
}

// Builds a contractor but does not store it; the caller adds it to the db
// only once the entry that introduces it has passed validation.
function newContractor(db, contractorName, ratePaise) {
  if (!contractorName) throw new Error('contractor required');
  if (!(ratePaise > 0)) throw new Error('rate required for a new contractor');
  const isDev = /[ऀ-ॿ]/.test(contractorName);
  const palette = ['#22c55e', '#a855f7', '#ef4444', '#14b8a6'];
  return { id: store.newId('c'), name: contractorName, nameHi: isDev ? contractorName : '', site: '', ratePaise, otRatePaise: 0, rateLock: null, color: palette[db.contractors.length % palette.length] };
}

// Soft removal for entries and payments: { kind: 'entry'|'payment', id, transcript }.
async function setRemovedRoute(req, scope, removed) {
  const b = await readJson(req);
  const { db } = scope;
  const list = b.kind === 'entry' ? db.entries : b.kind === 'payment' ? db.payments : null;
  if (!list) return [400, { error: 'kind must be entry or payment' }];
  const record = list.find((r) => r.id === b.id);
  if (!record) return [404, { error: b.kind + ' not found' }];
  if (Boolean(record.removedAt) === removed) return [409, { error: removed ? 'already removed' : 'not removed' }];
  L.setRemoved(record, removed, String(b.transcript || '').slice(0, 500));
  scope.save(db);
  return [200, { record, summary: L.contractorSummary(db, record.contractorId) }];
}

const routes = {
  'GET /api/state': async (_req, scope) => [200, stateView(scope.db)],
  'POST /api/judge/session': async () => {
    const id = createJudgeSession();
    return id ? [201, { id }] : [503, { error: 'Walkthrough sessions are currently full. Please try again later.' }];
  },

  'POST /api/entries': async (req, scope) => {
    const b = await readJson(req);
    const { db } = scope;
    const clientEntryId = b.clientEntryId;
    if (clientEntryId !== undefined) {
      if (typeof clientEntryId !== 'string' || !/^[a-f0-9]{32}$/.test(clientEntryId)) {
        return [400, { error: 'invalid clientEntryId' }];
      }
      const existing = db.entries.find((entry) => entry.clientEntryId === clientEntryId);
      if (existing) {
        const contractor = db.contractors.find((c) => c.id === existing.contractorId);
        return [200, entryResult(db, existing, contractor)];
      }
    }
    const known = findContractor(db, { contractorId: b.contractorId, contractorName: b.contractorName });
    const contractor = known || newContractor(db, b.contractorName, Number(b.ratePaise));
    const entry = {
      id: store.newId('e'),
      contractorId: contractor.id,
      date: b.date || today(),
      attendance: Number(b.attendance ?? 1),
      otHours: Number(b.otHours || 0),
      ratePaise: Number(b.ratePaise) > 0 ? Number(b.ratePaise) : contractor.ratePaise,
      advancePaise: Number(b.advancePaise || 0),
      transcript: String(b.transcript || '').slice(0, 500),
      audioFile: null,
      recordedAt: b.recordedAt || null,           // client time (may be offline)
      createdAt: new Date().toISOString(),         // server time
      revisions: [],
      clientEntryId,
      otRatePaise: contractor.otRatePaise || undefined,
    };
    const errors = L.validateEntry(entry);
    if (errors.length) return [400, { error: errors.join('; ') }];
    if (b.audioBase64) entry.audioFile = scope.saveAudio(b.audioBase64, b.audioMime);
    const updated = {
      ...db,
      contractors: known ? db.contractors : [...db.contractors, contractor],
      entries: [...db.entries, entry],
    };
    scope.save(updated);
    return [201, entryResult(scope.db, entry, contractor)];
  },

  'POST /api/entries/revise': async (req, scope) => {
    const b = await readJson(req);
    const { db } = scope;
    const entry = db.entries.find((e) => e.id === b.entryId);
    if (!entry) return [404, { error: 'entry not found' }];
    if (entry.removedAt) return [409, { error: 'entry is removed; restore it first' }];
    L.reviseEntry(entry, b.field, b.value, b.transcript);
    scope.save(db);
    const c = db.contractors.find((x) => x.id === entry.contractorId);
    return [200, { entry: { ...entry, earnedPaise: L.entryEarnedPaise(entry, c) }, summary: L.contractorSummary(db, c.id) }];
  },

  'POST /api/payments': async (req, scope) => {
    const b = await readJson(req);
    const { db } = scope;
    // A payment must name a contractor we already know: a misheard name should
    // never quietly create a new one.
    const contractor = findContractor(db, { contractorId: b.contractorId, contractorName: b.contractorName });
    if (!contractor) return [404, { error: 'contractor not found' }];
    const amountPaise = Number(b.amountPaise);
    if (!(amountPaise > 0)) return [400, { error: 'amountPaise must be positive' }];
    const p = { id: store.newId('p'), contractorId: contractor.id, date: b.date || today(), amountPaise, transcript: String(b.transcript || '').slice(0, 500), createdAt: new Date().toISOString() };
    db.payments.push(p);
    scope.save(db);
    return [201, { payment: p, summary: L.contractorSummary(db, contractor.id) }];
  },

  'POST /api/remove': async (req, scope) => setRemovedRoute(req, scope, true),
  'POST /api/restore': async (req, scope) => setRemovedRoute(req, scope, false),

  'POST /api/ratelock': async (req, scope) => {
    const b = await readJson(req);
    const { db } = scope;
    const c = db.contractors.find((x) => x.id === b.contractorId);
    if (!c) return [404, { error: 'contractor not found' }];
    const audioFile = scope.saveAudio(b.audioBase64, b.audioMime);
    if (Number(b.ratePaise) > 0) c.ratePaise = Number(b.ratePaise);
    c.rateLock = { audioFile, at: new Date().toISOString(), ratePaise: c.ratePaise };
    scope.save(db);
    return [200, { contractor: c }];
  },

  // Optional higher-accuracy STT. Without a key the app uses the browser's
  // built-in Hindi recognition and this endpoint just says so.
  'POST /api/stt': async (req) => {
    if (!SARVAM_KEY) return [503, { error: 'key not set', detail: 'SARVAM_API_KEY is not configured; using browser speech recognition instead.' }];
    const b = await readJson(req);
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(b.audioBase64 || '', 'base64')], { type: b.audioMime || 'audio/webm' }), 'clip.webm');
    form.append('model', SARVAM_MODEL);
    form.append('language_code', 'hi-IN');
    const r = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': SARVAM_KEY },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return [502, { error: 'sarvam error', detail: data }];
    return [200, { transcript: data.transcript || '', provider: 'sarvam' }];
  },

  'POST /api/reset': async (_req, scope) => { scope.reset(); return [200, stateView(scope.db)]; },
};

function entryResult(db, entry, contractor) {
  return {
    entry: { ...entry, earnedPaise: L.entryEarnedPaise(entry, contractor) },
    summary: L.contractorSummary(db, contractor.id),
  };
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const key = `${req.method} ${url.pathname}`;
  try {
    if (key === 'GET /walkthrough.html' || key === 'GET /walkthrough/statement') {
      res.writeHead(302, { Location: '/?judge=1', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const judgeId = url.searchParams.get('judgeSession');
    const scope = judgeId === null ? live : getJudgeSession(judgeId);
    if (!scope) return send(res, 410, { error: 'Walkthrough session expired. Reload to start a new sample ledger.' });
    if (routes[key]) {
      const [status, body] = await routes[key](req, scope);
      return send(res, status, body);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/claim/')) {
      const audioUrl = (name) => '/api/audio/' + encodeURIComponent(name) + (scope.id ? '?judgeSession=' + scope.id : '');
      const html = buildClaimHtml(scope.db, decodeURIComponent(url.pathname.slice(7)), MIN_WAGE_DAILY_PAISE, audioUrl);
      return html ? send(res, 200, html, MIME['.html']) : send(res, 404, 'Not found');
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/audio/')) {
      const name = path.basename(url.pathname);
      const audio = scope.readAudio(name);
      if (!audio) return send(res, 404, 'Not found');
      return send(res, 200, audio, MIME[path.extname(name)] || 'application/octet-stream');
    }
    if (req.method === 'GET' && url.pathname === '/healthz') return send(res, 200, { ok: true });
    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const file = path.normalize(path.join(PUBLIC, rel));
      if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found');
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    send(res, 400, { error: err.message });
  }
}

if (require.main === module) {
  http.createServer(handle).listen(PORT, '0.0.0.0', () => {
    console.log(`Hisaab running on http://localhost:${PORT}  (Sarvam STT: ${SARVAM_KEY ? 'on' : 'key not set, using browser speech'})`);
  });
}

module.exports = { handle };
