'use strict';

const { randomBytes } = require('node:crypto');
const { buildSeed } = require('./seed');
const { prepareAudio } = require('./store');

const sessions = new Map();
const SESSION_IDLE_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 16;
const MAX_AUDIO_BYTES = 6 * 1024 * 1024;

function sampleLedger() {
  const { worker, contractors: [ramesh] } = buildSeed(new Date());
  return { worker, contractors: [ramesh], entries: [], payments: [] };
}

function removeExpired(now) {
  for (const [id, session] of sessions) {
    if (now - session.touched >= SESSION_IDLE_MS) sessions.delete(id);
  }
}

function createJudgeSession() {
  const now = Date.now();
  removeExpired(now);
  if (sessions.size >= MAX_SESSIONS) return null;
  const id = randomBytes(16).toString('hex');
  const clips = new Map();
  let audioBytes = 0;

  sessions.set(id, {
    id, touched: now, db: sampleLedger(),
    save(db) { this.db = db; },
    reset() { this.db = sampleLedger(); clips.clear(); audioBytes = 0; },
    saveAudio(base64, mime) {
      const clip = prepareAudio(base64, mime);
      if (!clip) return null;
      if (audioBytes + clip.buf.length > MAX_AUDIO_BYTES) {
        throw new Error('This walkthrough has reached its sample audio limit. Restart it to record again.');
      }
      clips.set(clip.name, clip.buf);
      audioBytes += clip.buf.length;
      return clip.name;
    },
    readAudio(name) { return clips.get(name); },
  });
  return id;
}

function getJudgeSession(id) {
  const now = Date.now();
  removeExpired(now);
  const session = sessions.get(id);
  if (session) session.touched = now;
  return session;
}

module.exports = { createJudgeSession, getJudgeSession };
