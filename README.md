# हिसाब Hisaab: a voice-first wage diary for migrant construction workers

**Build for Bharat · Theme: Livelihoods and small business**

Migrant construction workers in Indian cities agree wages verbally with a *thekedar* (labour contractor) and often have no record of their own. On payday it is the contractor's notebook against the worker's memory. Hisaab lets a worker like Raju (26, from Gaya, working in Whitefield, Bengaluru, Class 5 education) **speak one sentence each evening in Hindi or Hinglish**. The app keeps a running balance per contractor, reads it back aloud, and turns his dated records into a **worker-maintained wage statement with English and Kannada labels** for a builder or labour helpline.

## Run it (one command, no keys)

Run this in the checkout that contains `docker-compose.yml`. To check out the hackathon build directly:

```bash
git clone --branch Vishwas https://github.com/Vishu-007/Scaler-x-wispr-.git
cd Scaler-x-wispr-
```

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Google Chrome on the machine running Docker**. The app starts with demo data for Raju. You can start it with no `.env` or API keys. Check `http://localhost:3000/healthz` for `{"ok":true}`.

If Brave reports a speech service connection error, open the same URL in Google Chrome and allow the microphone. To use Brave's microphone with server transcription, copy `.env.example` to `.env`, set `SARVAM_API_KEY`, and run `docker compose up -d` to apply the setting. Hisaab sends the clip to Sarvam when you stop recording.

Without Docker: `node server.js` (Node 20+, no `npm install` needed, zero dependencies).

Tests: `npm test` (also run during the Docker build).

## Try it

Tap the round **🎙 mic button** once and wait for **Listening**. Say one sentence in Hindi or Hinglish. Mobile browser speech finishes when you pause. If the mic is still listening when you finish, tap again to stop. The button stays on screen as you scroll and remembers where you drag it. Select a **Try saying** example to simulate speech:

For a quick demo, use **Log a shift → Correct a rate → Check balance → Wage statement**. Approve the first two prompts, then use the link shown in the response to open the printable statement and see the correction.

| Say | What happens |
|---|---|
| आज रमेश ठेकेदार की साइट पे फुल हाज़िरी और 2.5 घंटे ओवरटाइम किया, 650 तय हुआ, 200 खर्ची मिली | Reads back the overtime and advance. Say “हाँ” to log the day and hear Ramesh's new balance. |
| कल 650 नहीं 600 था | Reads back yesterday's correction. Say “हाँ” to apply it and keep the previous value in the entry history. |
| रमेश पे कितना बाकी है? | Speaks days worked, total earned, received and balance |
| आज किशोर ठेकेदार के यहाँ आधा दिन | Asks for the daily rate, then reads back the draft for confirmation. |
| Ramesh ke yahan full din 1200 tay | Reads the draft and compares ₹1,200 with Ramesh's usual ₹650 before saving. If you already logged Ramesh today, it also asks about the duplicate. |
| Suresh ne 1000 diye | Reads back the contractor and payment amount. Say “हाँ” to save, or “नहीं” to cancel. |
| Ramesh ne aaj 1000 nahi diye | Leaves the ledger as it is and asks you to restate the work done or money received. |
| Ramesh ka complaint ke liye hisaab bhejo | Prepares a wage statement link (printable / Save as PDF). |
| galat hai, hata do | Reads back the most recent entry or payment and asks "यह हटाऊँ?"; on "हाँ" it stops counting it (kept in history, shown struck through). Narrow it with a day or name: "कल का रमेश वाला हटाओ" |
| वापस लाओ | Brings back the most recent removal after confirming; warns first if that day has since been logged again |

When the app asks a yes/no question, **✔ हाँ / ✕ नहीं** buttons appear so you can answer without speaking. Each diary row also has **✕ हटाएँ** (or **↩ वापस लाएँ** once removed), which needs a second tap to confirm, and a **↩ Undo** button stays up for 10 seconds after any removal.

The **🔒 रेट लॉक** button on a contractor tile records a 5-second spoken rate agreement as evidence. **▶** plays any entry's original recording.

## When things go wrong

- **Noise or microphone trouble:** use **Tap to log** or **Type**. If Hisaab reports that the microphone is blocked, check Chrome's site microphone permission. If it reports no audio, check the selected input in Windows Sound settings.
- **Misheard numbers or names:** Hisaab confirms payments, corrections, advances, fractional overtime, new contractor names, approximate name matches, and rates more than 30% from a contractor's usual rate before saving.
- **Misheard names:** contractor names are fuzzy-matched ("Rames", "रमेश जी" → Ramesh).
- **Same day logged twice:** asks before adding a duplicate.
- **Wrong entry saved anyway:** "galat hai, hata do" removes it after confirming; "वापस लाओ" undoes that. Nothing is erased: removed entries and payments stay in the record, are left out of every total, and are listed separately on the claim sheet.
- **Unclear request:** "मैं हिसाब लिखता हूँ। आज का काम बताइए…"
- **Connection drops after transcription:** the phone queues the parsed work entry. It retries when the connection returns, or when you tap **Retry sync**. Retrying the same entry counts it once. Browser speech recognition may require internet to transcribe a new recording.
- **Browser without speech recognition:** explains that Chrome is needed; a small "टाइप करें (testing)" box exists for judges.

## How it works

```
Mic ──► Speech-to-text ──► Parser (rule-based Hindi/Hinglish) ──► Slot filling & checks ──► Ledger (integer paise) ──► Hindi voice readback
        browser hi-IN                 public/parser.js                public/app.js              lib/ledger.js           speechSynthesis hi-IN
        or Sarvam (optional key)
```

- The parser proposes fields and `lib/ledger.js` calculates in integer paise. Overtime uses the agreed overtime rate or the recorded shift's daily rate ÷ 8 per hour.
- The wage statement shows each correction with the previous value, new value and date. Removed entries can be restored, and the ledger records when each removal or restoration happened.
- **Evidence:** when MediaRecorder is active, a spoken entry can store its original audio clip with the server time and client time. Mobile browser speech stores the transcript. Configure Sarvam to attach audio clips to mobile voice entries.
- **Illustrative wage comparison:** the statement flags entries with a daily rate below `MIN_WAGE_DAILY_INR` (demo default ₹899/day). The applicable rate depends on the worker's category, location, and work date.

| Path | What it is |
|---|---|
| `server.js` | Zero-dependency Node HTTP server and JSON API |
| `public/parser.js` | Hindi/Hinglish parser: intents, numbers (digits, Devanagari digits, number words), contractor fuzzy match |
| `public/app.js` | Voice flow, slot filling, confirmations, tap fallback, offline queue, rendering |
| `lib/ledger.js` | Deterministic money maths, revisions, validation |
| `lib/claim.js` | English + Kannada claim sheet |
| `lib/seed.js` | Demo data: 10 days, two contractors, one underpaid week |
| `test/` | Parser, ledger, wage statement, and API tests (`npm test`) |

## Optional keys (`.env.example`)

| Variable | Effect if set | If not set |
|---|---|---|
| `SARVAM_API_KEY` | Enables the optional Sarvam Hindi transcription endpoint | Browser's built-in Hindi recognition; `/api/stt` returns "key not set" |
| `SARVAM_STT_MODEL` | Model used by the optional Sarvam endpoint | `saaras:v3` |
| `MIN_WAGE_DAILY_INR` | Illustrative daily rate for comparison on the wage statement | 899 |
| `PORT` | HTTP port for a direct Node run | 3000 |
| `DATA_DIR` | Ledger and audio storage directory for a direct Node run | `./data`; Compose uses its named volume at `/app/data` |

## API

`GET /api/state` · `POST /api/entries` · `POST /api/entries/revise` · `POST /api/payments` · `POST /api/remove` · `POST /api/restore` · `POST /api/ratelock` · `POST /api/stt` · `POST /api/reset` · `GET /claim/:contractorId` · `GET /healthz`

## Limits of this prototype

The prototype uses a single shared worker ledger and JSON-file storage. Use synthetic records and sample audio on a public demo. Speech parsing covers Hindi and Hinglish, with performance on Bhojpuri-accented speech still to be tested. The fixed Kannada labels need review by a native speaker.
