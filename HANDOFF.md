# Hisaab — Handoff for Claude Code

Written 29 Nov 2026, 00:35 IST. Read this whole file before doing anything.

## 1. The situation in one paragraph

Team **"Vishwas's team"** (lead: Vishwas Kalra, who alone can submit; members include Chandrashekhar Gouda, csg4786@gmail.com) is in the **Build for Bharat** hackathon (Scaler × Wispr Flow, dashboard: https://hackos.scaler.com/wispr/dashboard.html). **Round 1 is complete** (all three activities passed). **Round 2 is open and due 30 Nov 2026, 11:59 pm IST, single submission, no resubmits.** The product is **Hisaab**, a voice-first wage diary for migrant construction workers. A working prototype exists in this repo and was tested; the remaining work is verification, publishing, the demo video and the pitch deck. Finale on campus is 13 Dec; Round 2 results / finale shortlist on 2 Dec.

## 2. Round 2 deliverables (from the official rules page)

| # | Deliverable | Hard requirements | Status |
|---|---|---|---|
| 1 | **Code on GitHub** | Public repo · `docker-compose.yml` starts app with one command · app served on a port in compose (we use 3000) showing the app, not a default page · **starts and shows main screen with NO secret keys** (features needing keys show "key not set") · `.env.example` with placeholders, must start without `.env` · **~300+ lines of own code written during the hackathon** (a lightly modified template fails) | Code done (≈1,600 lines, 32 tests pass). Docker build verified 29 Nov (fresh clone, no `.env`). **Not yet pushed to GitHub.** |
| 2 | **Demo video on YouTube** | Public or unlisted, **≤ 3 minutes**, shows the product working | Not done. Script in §8. |
| 3 | **Pitch deck (PDF)** | Judges read the **words, not pictures** — key points as text. Must cover: (1) problem & solution, (2) who it's for & how many users, (3) what it depends on (voice tools, AI models, services) **and what happens if they get costly or stop working**, (4) launch plan (first users, growth) | Not done. Outline + facts in §9. |
| 4 | Live link (optional) | Anyone can try it; small bonus if it works; never counts against you; self-hosted | Not done. Phones need **https** for the mic → needs real hosting (Render / Railway / Fly). |

Official tips: one narrow use case done mainly by speaking; a few real users should finish the task unaided; before submitting, have a friend clone from GitHub and run it.

## 3. The product (keep the story consistent with Round 1)

- **User:** Raju, 26, from Gaya (Bihar), Class 5 education, basic Android phone, works on construction sites in Whitefield, Bengaluru for 2–3 thekedars (contractors) a month. Speaks Hindi / Bhojpuri-accented Hindi, not Kannada or English. (Representative persona, not a real person.)
- **Problem:** wages agreed verbally, advances (kharchi/peshgi) deducted from memory, payday = contractor's notebook vs worker's memory → lost half-days, overtime, disputed advances.
- **Product:** one big hold-to-talk button. Raju speaks one sentence each evening; app logs it, reads back the entry and balance in Hindi; asks one question if something is missing; handles spoken corrections; answers "kitna baaki hai?"; generates an English + Kannada wage-claim sheet flagging days below minimum wage, with links to his original recordings.
- **Why voice:** he can't type a ledger; one spoken sentence after a 10-hour shift is the only record-keeping he'll do; his dated voice is both interface and evidence.
- The submitted Round 1 texts are in `docs/round1/` — the deck and video must match them.

## 4. What exists in this repo

Zero-dependency Node 20 app (no `npm install`). Run: `node server.js` or `docker compose up --build`, open http://localhost:3000 **in Chrome**.

| Path | Purpose |
|---|---|
| `server.js` | HTTP server + JSON API (`/api/state`, `/api/entries`, `/api/entries/revise`, `/api/payments`, `/api/ratelock`, `/api/stt`, `/api/reset`, `/claim/:id`, `/api/audio/:file`, `/healthz`) |
| `public/parser.js` | Rule-based Hindi/Hinglish parser (UMD: browser + Node). Intents: LOG_WORK, EDIT_ENTRY, QUERY_BALANCE, PAYMENT, EXPORT_COMPLAINT, EXPORT_SHARE, UNKNOWN. Handles Devanagari/Roman, Devanagari digits, Hindi number words, nukta folding, fuzzy contractor names |
| `public/app.js` | Voice flow: Web Speech API (`hi-IN`) + MediaRecorder evidence clips, slot filling, confirmations (wage >30% off usual rate, duplicate day), tap fallback after 2 noise failures, offline queue (localStorage), rate-lock 5-sec recording, rendering, "Try saying" chips that simulate speech. Exposes `window.Hisaab.handleUtterance(text, confidence)` for automated tests |
| `public/index.html`, `styles.css`, `manifest.webmanifest` | Mobile-first UI (dark, big numbers, giant mic) |
| `lib/ledger.js` | **All money maths, integer paise.** Earned = rate × attendance + OT hours × (agreed OT rate or rate/8). Balance = earned − advances − payments. Revisions append history, never overwrite |
| `lib/claim.js` | English + Kannada claim sheet (fixed label translations — **should be reviewed by a native Kannada speaker**) |
| `lib/store.js` | JSON-file store at `$DATA_DIR/db.json`, audio in `$DATA_DIR/audio/` |
| `lib/seed.js` | Demo data relative to today: Suresh week (underpaid: paid ₹2,000) + Ramesh week; 10 entries |
| `test/*.test.js` | 20 `node:test` tests; run `npm test`. Also run inside the Docker build |
| `docs/round1/` | The three submitted Round 1 texts |
| `docs/reference-walkthrough-silent.mp4` | 53-sec silent screen recording of the flow (reference only, not the submission video) |

Env (all optional, see `.env.example`): `SARVAM_API_KEY` (enables `/api/stt` via Sarvam `saaras:v3`; without it, browser speech is used and `/api/stt` returns 503 "key not set"), `SARVAM_STT_MODEL`, `MIN_WAGE_DAILY_INR` (default 899 = Karnataka May 2026 notification, unskilled Bengaluru ₹23,376/month ÷ 26), `PORT`, `DATA_DIR`, `TZ` (compose sets Asia/Kolkata).

### Verified so far
- `npm test`: 20/20 pass.
- Server started with Node; API exercised with curl (logging, validation errors, key-not-set, claim sheet, path traversal blocked, bad JSON → 400).
- Full voice flow driven in headless Chrome via `window.Hisaab.handleUtterance`: log, duplicate check, correction, new-contractor slot fill (Hindi number words "सात सौ" → 700), suspicious wage confirm, missing contractor, balance, total balance, payment, unknown intent, tap fallback. No console errors.
- **Docker (29 Nov):** fresh `git clone`, no `.env`, `docker compose up --build` → tests pass in build, container healthy, main screen renders at :3000 with seeded demo data, no console errors; entries + audio write to the `hisaab-data` volume as the `node` user and survive a restart; container clock is IST; `/api/stt` says "key not set". Fixed: healthcheck used `localhost`, which Alpine's wget resolves to IPv6 `::1` while the server listens on IPv4, so the container was always "unhealthy" — now `127.0.0.1`.
- **Fixes (29 Nov), checked in Chrome on fresh data by running the README "Try it" table in order:** (a) seed had no entry for *yesterday*, so the README/video correction "कल 650 नहीं 600 था" failed with "कल का कोई हिसाब नहीं मिला" — Ramesh's seeded week now ends yesterday (totals unchanged); (b) corrections now obey the same limits as new entries (e.g. OT 0–12 h) and a rejected correction is spoken back in Hindi instead of failing silently; (c) `POST /api/payments` never creates a contractor (404 for unknown names); (d) a rejected new entry no longer leaves a half-created contractor or an orphan audio file. `test/server.test.js` covers (c) and (d).
- **Remove / restore (29 Nov):** "galat hai, hata do" (optionally narrowed: "कल का रमेश वाला हटाओ", "paise wala hatao") picks the most recent matching entry or payment, reads it back and asks "यह हटाऊँ?"; "वापस लाओ" / "undo" restores the most recent removal after confirming, warning if that day has since been logged again. Soft delete only (`removedAt` + `removalLog`); removed records are excluded from every total and listed separately on the claim sheet; a contractor left with nothing active is hidden. Diary now also shows payments; each row has a two-tap ✕ हटाएँ / ↩ वापस लाएँ; ↩ Undo shows for 10 s after a removal; ✔ हाँ / ✕ नहीं buttons appear for every yes/no question (also makes the "1200 सही है?" step clickable for judges). API: `POST /api/remove`, `POST /api/restore` with `{ kind: "entry"|"payment", id, transcript }`.

### NOT verified
- Real microphone input / real Hindi TTS on a physical device (only simulated).
- The Sarvam path (`/api/stt`) with a real key — request format follows Sarvam docs (multipart `file`, `model`, `language_code`, header `api-subscription-key`) but was never called.
- Rate-lock recording and audio playback with a real mic.

## 5. Next steps, in priority order

1. ~~**Verify Docker**~~ (done 29 Nov, see §4) exactly as judges will: from a fresh clone, `docker compose up --build`, open http://localhost:3000, confirm main screen with no `.env`. Fix anything that breaks (Dockerfile uses `node:20-alpine`, runs tests during build, runs as `node` user, data volume `hisaab-data`).
2. **Manual mic test in Chrome** on the laptop: hold button, speak the README examples, confirm Hindi voice readback and that ▶ plays recordings. Fix any issues found (watch: Chrome `hi-IN` often returns confidence 0 — code treats 0 as "unknown", not low).
3. **Push to a public GitHub repo** (suggest name `hisaab`). Repo already has git history on `main`. Ask the user for the repo URL / to create it; do not make it private.
4. **Ask a teammate to clone + run** (official tip).
5. **(Optional, bonus) Live link:** deploy the Docker image to Render/Railway/Fly with a persistent disk or accept ephemeral demo data; confirm https + mic works on an Android phone. Note `POST /api/reset` exists — consider disabling or rate-limiting it on the public instance.
6. **Pitch deck PDF** (§9). Text-heavy. Export to PDF.
7. **Demo video ≤ 3 min** (§8), sound on so Hindi replies are audible. Upload to YouTube as unlisted.
8. **Final checklist** (§10), then Vishwas submits — target by 9 pm on 30 Nov to keep buffer.

### Nice-to-have improvements (only if time allows, never risk the build)
- Optional LLM path for parsing (the Round 1 prompt promised "LLM with JSON-schema output"): add an optional `LLM_API_KEY` that, when set, sends the transcript to an LLM for intent/slots, falling back to `parser.js` otherwise. Must still start without a key.
- Service worker for true offline loading of the app shell.
- Speak OT rate question ("Overtime ka rate kya tay hua tha?") when OT is logged for a contractor without an agreed OT rate.
- Read balance with "साढ़े सात दिन" instead of "7.5 दिन".
- More parser coverage for Bhojpuri phrasing (e.g. "kaile", "rahal", "ba") and more number words.

## 6. Design decisions already made (don't undo without reason)

- **No keys required** — judges won't add keys. Browser Web Speech API (`hi-IN`) + `speechSynthesis` give free STT/TTS in Chrome; Sarvam is an optional upgrade.
- **Rule-based parser, deterministic ledger** — no AI ever computes money. This is a deck talking point.
- **Zero npm dependencies** — removes install/network risk in the judges' Docker build.
- **JSON file store, single worker** — prototype scope. Postgres/multi-user is the "production plan".
- **Narrow scope:** log → clarify → readback → correct → balance → claim sheet. GPS, hashing, WhatsApp integration, login were deliberately left out.
- Chrome is required for voice; a small "टाइप करें (testing)" box and "Try saying" chips exist so judges can test without a mic.

## 7. Rules for whoever continues

- The rules say code must be **written by the team during the hackathon**. The team should read, understand and adjust the code; they must be able to explain it at the finale.
- Don't add secrets to the repo. Keep `.env` gitignored.
- Keep `npm test` green; add tests for any parser change.
- Keep the README "Try it" table accurate — judges will follow it.
- Commit messages may end with the Co-Authored-By line used in the first commit.

## 8. Demo video script (≤ 3:00, record laptop Chrome at phone width, sound ON)

| Time | Show |
|---|---|
| 0:00–0:20 | Problem: Raju, verbal wages, payday disputes. One line on screen: "87% of construction labourers in 6 cities paid below minimum wage (Projecthero data)". |
| 0:20–0:50 | Hold mic, say: "आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली". Let the Hindi readback play. Point at the updated tile. |
| 0:50–1:10 | Correction: "कल 650 नहीं 600 था" → readback, "✎ सुधारा" on entry. |
| 1:10–1:35 | New contractor: "आज किशोर ठेकेदार के यहाँ आधा दिन" → app asks rate → answer "सात सौ". |
| 1:35–1:55 | Misheard number guard: "Suresh ke yahan aaj full din 1200 tay" → "1200 सही है?" → "नहीं" → "600". (Don't use Ramesh + "kal"/"aaj" here: those days already have entries, so a duplicate-day question is added.) |
| 1:55–2:15 | "रमेश पे कितना बाकी है?" → spoken balance. Play an entry's ▶ recording (evidence). |
| 2:15–2:40 | "complaint ke liye hisaab bhejo" → English + Kannada claim sheet, minimum-wage flags. |
| 2:40–3:00 | Noise → tap fallback; works with no API keys; offline queue; close on impact line. |

## 9. Pitch deck — outline and facts

Slides (text-heavy, ~8–10 slides): Title · Problem · Solution & voice flow · Why voice first · Who it's for & how many · What it depends on & risks · Launch plan · Measuring impact · Team/ask.

**Facts (with sources) — use these, don't invent new numbers:**
- PLFS 2025 (MoSPI): ~61.6 crore employed; construction 12.0% of workforce (≈7.4 crore). Casual labour (other than public works) average daily earnings ₹455 men, ₹315 women. Sources: Tribune India report on PLFS 2025; Vision IAS PLFS 2025 summary; MoSPI PLFS 2025 press note.
- Projecthero data, 6 cities (Delhi, Mumbai, Bengaluru, Hyderabad, Chennai, Pune): on average 87% of construction labourers paid below minimum wage. Source: theconstructionindex.co.uk.
- Bengaluru Metro workers reported 5 months of unpaid wages (The News Minute).
- Delhi migrant construction workers often not paid full wages until work completes (SOAS CDPR Development Viewpoint 80, 2014).
- Karnataka minimum wage notification 22 May 2026: ₹23,376/month minimum for unskilled workers in Bengaluru (The South First; DLA Piper).
- Sarvam AI speech-to-text supports 22 Indian languages with code-mixing (sarvam.ai).

**Dependencies & risks slide must say:** browser speech (free, Chrome-only, accuracy varies with noise/accent) → mitigations: readback + confirmation, tap fallback, optional Sarvam; Sarvam (paid per minute; if costly or down → fall back to browser STT, app keeps working); no LLM required for core flow; data stored by us (privacy, private by default). Main product risk: contractor retaliation → private by default, disputes routed via NGOs/helplines. Voice log = supporting evidence, not a legal contract.

**Launch plan (consistent with Activity 3):** 3-month pilot with a labour NGO / migrant helpline in Whitefield, 1,000 workers; onboarding at labour nakas and site camps via a 30-second demo; WhatsApp share drives word of mouth; then builders/EPC firms (principal employers are liable under the Contract Labour Act when contractors default) and state migrant resource centres; free for workers. Pilot targets: ≥60% log 4+ days/week by week 4; median log time <15 s; ≥90% amounts correct at readback; ≥₹800 recovered per active worker per month; ≥50% of claim-sheet disputes resolved within 30 days.

## 10. Final submission checklist (30 Nov)

- [ ] Fresh clone from GitHub → `docker compose up --build` → app at :3000 with no `.env`
- [ ] Repo is **public**; README explains run + demo
- [ ] YouTube video ≤ 3:00, unlisted/public, plays logged-out
- [ ] Deck exported as **PDF**, all four required sections present as text
- [ ] (Optional) live link works on a phone over https
- [ ] Vishwas submits on the dashboard **once**, before 11:59 pm IST
