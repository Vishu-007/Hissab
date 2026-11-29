# हिसाब Hisaab: a voice-first wage diary for migrant construction workers

**Build for Bharat · Theme: Livelihoods and small business**

Migrant construction workers in Indian cities agree wages verbally with a *thekedar* (labour contractor) and have no record of their own. On payday it is the contractor's notebook against the worker's memory. Hisaab lets a worker like Raju (26, from Gaya, working in Whitefield, Bengaluru, Class 5 education) **speak one sentence each evening in Hindi or Hinglish**. The app keeps an exact running balance per contractor, reads it back aloud, and turns his own dated records into an **English + Kannada wage-claim sheet** for a builder or labour helpline.

## Run it (one command, no keys)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Google Chrome** (desktop or Android). The app starts with demo data for Raju and **needs no API keys**.

Without Docker: `node server.js` (Node 20+, no `npm install` needed, zero dependencies).

Tests: `npm test` (also run during the Docker build).

## Try it

Hold the big mic button and speak, or tap a "Try saying" chip to simulate speech:

| Say | What happens |
|---|---|
| आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली | Logs the day, reads back the entry and Ramesh's new balance |
| कल 650 नहीं 600 था | Corrects yesterday's rate; the old value is kept in the entry's history |
| रमेश पे कितना बाकी है? | Speaks days worked, total earned, received and balance |
| आज किशोर ठेकेदार के यहाँ आधा दिन | New contractor, so it asks one question: "रोज़ का कितना तय हुआ?" |
| Ramesh ke yahan full din 1200 tay | Rate is far from Ramesh's usual ₹650, so it asks "1200 सही है?" before saving |
| Suresh ne 1000 diye | Records a payment received |
| complaint ke liye hisaab bhejo | Opens the English + Kannada claim sheet (printable / Save as PDF) |
| galat hai, hata do | Reads back the most recent entry or payment and asks "यह हटाऊँ?"; on "हाँ" it stops counting it (kept in history, shown struck through). Narrow it with a day or name: "कल का रमेश वाला हटाओ" |
| वापस लाओ | Brings back the most recent removal after confirming; warns first if that day has since been logged again |

When the app asks a yes/no question, **✔ हाँ / ✕ नहीं** buttons appear so you can answer without speaking. Each diary row also has **✕ हटाएँ** (or **↩ वापस लाएँ** once removed), which needs a second tap to confirm, and a **↩ Undo** button stays up for 10 seconds after any removal.

The **🔒 रेट लॉक** button on a contractor tile records a 5-second spoken rate agreement as evidence. **▶** plays any entry's original recording.

## When things go wrong

- **Noise / nothing heard:** "आवाज़ साफ़ नहीं आई, फिर से बोलिए". After two failures a **tap fallback** appears (contractor, then attendance, then save).
- **Misheard numbers:** every amount is read back; a rate more than 30% off the contractor's usual rate needs a spoken "हाँ".
- **Misheard names:** contractor names are fuzzy-matched ("Rames", "रमेश जी" → Ramesh).
- **Same day logged twice:** asks before adding a duplicate.
- **Wrong entry saved anyway:** "galat hai, hata do" removes it after confirming; "वापस लाओ" undoes that. Nothing is erased: removed entries and payments stay in the record, are left out of every total, and are listed separately on the claim sheet.
- **Unclear request:** "मैं हिसाब लिखता हूँ। आज का काम बताइए…"
- **No internet:** the entry is queued on the phone (grey "बाद में जुड़ेगा" card) and synced automatically when back online.
- **Browser without speech recognition:** explains that Chrome is needed; a small "टाइप करें (testing)" box exists for judges.

## How it works

```
Mic ──► Speech-to-text ──► Parser (rule-based Hindi/Hinglish) ──► Slot filling & checks ──► Ledger (integer paise) ──► Hindi voice readback
        browser hi-IN                 public/parser.js                public/app.js              lib/ledger.js           speechSynthesis hi-IN
        or Sarvam (optional key)
```

- **No AI does maths.** The parser only proposes fields; `lib/ledger.js` computes every rupee in integer paise. Overtime = agreed OT rate, or daily rate ÷ 8 per hour.
- **Corrections are revisions**, never silent overwrites (`entry.revisions`). **Removals are reversible:** `removedAt` plus a `removalLog` of every remove/restore with its time and sentence.
- **Evidence:** each spoken entry stores its original audio clip (MediaRecorder), with the server time and the client time.
- **Minimum wage check:** days below `MIN_WAGE_DAILY_INR` (default ₹899/day, from Karnataka's May 2026 notification for unskilled work in Bengaluru: ₹23,376/month ÷ 26) are flagged on the claim sheet.

| Path | What it is |
|---|---|
| `server.js` | Zero-dependency Node HTTP server and JSON API |
| `public/parser.js` | Hindi/Hinglish parser: intents, numbers (digits, Devanagari digits, number words), contractor fuzzy match |
| `public/app.js` | Voice flow, slot filling, confirmations, tap fallback, offline queue, rendering |
| `lib/ledger.js` | Deterministic money maths, revisions, validation |
| `lib/claim.js` | English + Kannada claim sheet |
| `lib/seed.js` | Demo data: 10 days, two contractors, one underpaid week |
| `test/` | 32 tests for the parser, ledger, claim sheet and API (`npm test`) |

## Optional keys (`.env.example`)

| Variable | Effect if set | If not set |
|---|---|---|
| `SARVAM_API_KEY` | `/api/stt` uses Sarvam AI speech-to-text (22 Indian languages, code-mixing) | Browser's built-in Hindi recognition; `/api/stt` returns "key not set" |
| `MIN_WAGE_DAILY_INR` | Minimum-wage threshold for the claim sheet | 899 |

## API

`GET /api/state` · `POST /api/entries` · `POST /api/entries/revise` · `POST /api/payments` · `POST /api/remove` · `POST /api/restore` · `POST /api/ratelock` · `POST /api/stt` · `POST /api/reset` · `GET /claim/:contractorId` · `GET /healthz`

## Limits of this prototype

Single worker, JSON-file storage, Hindi/Hinglish rule-based parsing (Bhojpuri-accented Hindi works through Chrome's Hindi recognition; full Bhojpuri is future work), Kannada labels are fixed translations that should be reviewed by a native speaker. A voice log is supporting evidence, not a legal contract.
