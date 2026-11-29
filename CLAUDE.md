# CLAUDE.md

This repo is **Hisaab**, a hackathon prototype (Build for Bharat, Round 2, due **30 Nov 2026 11:59 pm IST, single submission**).

**Start by reading `HANDOFF.md`** — it has the deadline, deliverables, what's verified, what isn't, and the prioritized next steps.

Quick facts:
- Zero-dependency Node 20. Run `node server.js` (port 3000) or `docker compose up --build`. Use Chrome for voice.
- Tests: `npm test` (must stay green; also runs during Docker build).
- Hard rule from the judges: the app must **start and show its main screen with no API keys and no `.env`**.
- Money maths lives only in `lib/ledger.js` (integer paise). The parser (`public/parser.js`) only proposes fields.
- Keep the README "Try it" table accurate; keep the story consistent with `docs/round1/`.
