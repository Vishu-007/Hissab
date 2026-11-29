'use strict';
/* Tiny JSON-file store. Good enough for a single-worker prototype; the
 * production plan swaps this for Postgres without changing the ledger. */
const fs = require('fs');
const path = require('path');
const { buildSeed } = require('./seed');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');

function ensureDirs() {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

function load() {
  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    const seed = buildSeed(new Date());
    save(seed);
    return seed;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function save(db) {
  ensureDirs();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function reset() {
  const seed = buildSeed(new Date());
  save(seed);
  return seed;
}

let counter = 0;
function newId(prefix) {
  counter = (counter + 1) % 1000;
  return prefix + '_' + Date.now().toString(36) + counter.toString(36);
}

function saveAudio(base64, mime) {
  if (!base64) return null;
  ensureDirs();
  const ext = /ogg/.test(mime || '') ? 'ogg' : /mp4|m4a|aac/.test(mime || '') ? 'm4a' : 'webm';
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new Error('Audio too large');
  const name = newId('a') + '.' + ext;
  fs.writeFileSync(path.join(AUDIO_DIR, name), buf);
  return name;
}

module.exports = { load, save, reset, newId, saveAudio, AUDIO_DIR };
