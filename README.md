# Voice AI intake assistant (mbp-ai-receptionist)

A phone receptionist for a small service business. It answers inbound calls,
holds a short spoken conversation, collects the caller's details one question at
a time, texts a booking link, and emails a call summary.

| | |
|---|---|
| **Problem it solves** | A small practice cannot answer every call while doing client work. This assistant answers the call, finds out who is calling and what they need, and gives the caller a clear next step (a booking link), so the owner gets a usable summary instead of a voicemail. |
| **What I built** | I (Tyler Sparks) designed and built it for my own bookkeeping practice: the Express server, the Twilio media-stream and call-control flow, real-time transcription with Deepgram, the Claude conversation loop with tool calls, turn-taking and call-ending logic, the email and SMS follow-up, and the optional Postgres, HubSpot and notification hooks. |
| **Status** | In use for my own business (not a client project). First version August 2025; moved to Anthropic Claude, Postgres and Docker in March 2026; dependency updates since. No call volume, success rate or revenue figures are claimed. |
| **See it working** | Case study: <https://sparkssolutions.co/case-study-voice-ai-intake/> · Recorded demo call: _[DEMO LINK — to be added]_ |
| **Run a demo** | [Boot it locally with placeholder keys](#1-boot-check-no-accounts-needed) (no accounts needed), or [place a real call](#2-real-call-demo-your-own-accounts) with your own Twilio, Deepgram and Anthropic keys. |
| **Usage** | Source shared for review; no licence granted. See [Usage](#usage). |

---

## How a call works

```
Caller ──► Twilio number ──POST /twilio/voice──► Express server
                                                    │  picks tenant by dialled number,
                                                    │  checks business hours, starts recording
                                                    ▼
                                      Twilio Media Stream (WebSocket /stream)
                                                    │  8 kHz μ-law audio
                                                    ▼
                                      Deepgram live speech-to-text (nova-3)
                                                    │  interim + final transcripts,
                                                    │  end-of-speech detection
                                                    ▼
                                      Anthropic Claude (messages API + tools)
                                        tools: lead_capture · send_booking_sms · hang_up
                                                    │
                                                    ▼
                         reply spoken through Twilio <Say> (POST /twilio/say)
                                                    │
                    after the call ─────────────────┼────────────────────────┐
                                                    ▼                        ▼
                                     Gmail summary email (nodemailer)   Postgres call + lead rows
                                     SMS booking link (Twilio)          optional HubSpot contact/deal
                                                                        optional lead notification webhook
```

What the code handles beyond "send audio to a model":

- **Turn-taking.** Interim transcripts, speech-end delays tuned by content (a name or an
  email address is treated as a complete answer), and guards so the assistant does not
  talk over the caller or repeat itself.
- **Call ending.** The closing line is sent with a pause before the hang-up, and timers
  check that the call is still live before acting.
- **Resilience.** Retries with backoff and a circuit breaker around outbound API calls,
  rate limiting on the inbound call webhook, Twilio signature validation on every Twilio
  webhook, and a voicemail route
  (`/twilio/fallback`) to set as Twilio's fallback URL when the main voice webhook fails.
- **Multi-tenant routing.** The dialled number selects the business name, booking link,
  business hours and FAQ set (`src/tenants.js`).
- **Prompt red-teaming.** `tests/adversarial_tester.py` probes a copy of the system prompt
  with social-engineering attacks and can iteratively harden it (it uses Google Gemini as the
  evaluator).

## Stack

Taken from `package.json` and `src/`:

| Part | Used for |
|---|---|
| Node.js 22, Express 4, `ws` | HTTP webhooks and the Twilio media-stream WebSocket |
| `twilio` | Voice webhooks, TwiML, call control, SMS, call recording |
| `@deepgram/sdk` | Real-time speech-to-text |
| `@anthropic-ai/sdk` | Conversation and tool calls (default model `claude-sonnet-4-6`, set by `ANTHROPIC_MODEL`) |
| `nodemailer` | Call-summary email through Gmail (OAuth2 or app password) |
| `pg` | Call and lead history in Postgres; falls back to memory when `DATABASE_URL` is unset |
| HubSpot v3 API (plain `fetch`) | Optional contact and deal creation |
| Docker, docker-compose | App container plus Postgres 17 |

**History.** The first version (August 2025) used OpenAI (`openai` ^4.53.0 in
`package.json`) and was deployed on Render. Commit `4b165a8` (March 2026) moved the
conversation to Anthropic Claude and added HubSpot, Postgres and Docker. Notes written
during the August 2025 work are kept in [`docs/history/`](docs/history/); they describe
that earlier version.

## Run a demo

### 1. Boot check (no accounts needed)

This starts the real server with placeholder keys. No call can be placed, but you can
see it start, answer the health check, and reject an unsigned Twilio webhook.

```bash
git clone https://github.com/tylersp7/mbp-ai-receptionist.git
cd mbp-ai-receptionist
npm ci

PORT=8080 \
TWILIO_ACCOUNT_SID=ACtest00000000000000000000000000000 TWILIO_AUTH_TOKEN=demo \
TWILIO_VOICE_NUMBER=+15555555555 TWILIO_MESSAGING_FROM=+15555555555 \
DEEPGRAM_API_KEY=demo ANTHROPIC_API_KEY=demo \
GMAIL_USER=demo@example.com GMAIL_APP_PASSWORD=demo EMAIL_TO=demo@example.com \
PUBLIC_BASE_URL=https://example.invalid PUBLIC_WS_URL=wss://example.invalid/stream \
node src/server.js
```

In a second terminal:

```bash
curl -s localhost:8080/health
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:8080/twilio/voice
```

The first returns `{"status":"healthy", ...}`. The second returns `403`, because the
request has no Twilio signature. CI runs a similar boot check on pushes and pull
requests (`.github/workflows/ci.yml`).

### 2. Real call demo (your own accounts)

You need a Twilio number with voice and SMS, a Deepgram key, an Anthropic key, a Gmail
account for sending, and a public HTTPS URL (for example from `ngrok http 8080`).

```bash
cp .env.example .env      # fill in your own values
npm run dev               # or: docker compose up --build
```

Set `PUBLIC_BASE_URL` and `PUBLIC_WS_URL` (`wss://<your-host>/stream`) to your public
URL. In the Twilio console, set the number's voice webhook to
`POST https://<your-host>/twilio/voice`, then call the number. The assistant greets
you, asks for your name, contact details and what you need, can text you the booking
link, and emails a summary to `EMAIL_TO` after the call.

To route a second number to a second business profile, set `SBS_TWILIO_NUMBER` (see
`src/tenants.js`).

**Recording.** Calls are recorded (dual channel) by default. Set `ENABLE_RECORDING=false`
to turn this off, and check the recording-consent rules that apply to your callers before
leaving it on.

### 3. Prompt red-team harness (optional)

```bash
pip install google-genai
GEMINI_API_KEY=... python tests/adversarial_tester.py test --attacks standard
```

## Configuration

All settings are environment variables; `.env.example` lists them with placeholder
values. The server exits at start-up if any of these are missing: `PUBLIC_BASE_URL`,
`PUBLIC_WS_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `DEEPGRAM_API_KEY`,
`ANTHROPIC_API_KEY`, `GMAIL_USER`, `EMAIL_TO`.

Commonly changed optional settings: `ANTHROPIC_MODEL`, `ANTHROPIC_MAX_TOKENS`,
`TTS_VOICE`, `GMAIL_APP_PASSWORD` (or the three `GMAIL_` OAuth2 values), `DATABASE_URL`,
`HUBSPOT_ACCESS_TOKEN`, `NOTIFICATION_WEBHOOK_URL`, `BOOKING_URL`, `ENABLE_RECORDING` and
`SBS_TWILIO_NUMBER`. Turn-taking timers (`SPEECH_END_DELAY_MS`, `REPLY_IDLE_MS` and
others) are read in `src/mediaSocket.js` and `src/session.js`.

The business name, receptionist name, business hours and FAQ set come from the tenant
entry in `src/tenants.js`, not from an environment variable. Edit that file to change
what callers hear.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/twilio/voice` | Inbound call webhook; starts the media stream |
| WS | `/stream` | Twilio media stream (audio in) |
| POST | `/twilio/say` | TwiML for the next spoken reply |
| POST | `/twilio/hangup` | TwiML to end the call |
| POST | `/twilio/fallback`, `/twilio/fallback-complete` | Voicemail fallback (set as Twilio's fallback URL) |
| POST | `/twilio/recording-status` | Saves the recording URL when Twilio finishes it |
| GET | `/api/analytics` | Call stats and recent calls with caller details (Postgres, or memory without it). The app has no auth on it: block it at the proxy or keep it on a private network |
| GET | `/health` | Health and memory stats |

All `/twilio/*` routes check the `X-Twilio-Signature` header.

## Repository layout

```
src/server.js           Express app, routes, WebSocket upgrade, graceful shutdown
src/twilioWebhook.js    Inbound call: tenant, business hours, recording, stream start
src/mediaSocket.js      Per-call orchestration: Deepgram, turn-taking, Claude, follow-up
src/llm.js              Claude messages + tool calls (lead_capture, send_booking_sms, hang_up)
src/prompts.js          System prompt and conversation rules
src/session.js          In-memory call state with TTL cleanup
src/tenants.js          Number-to-business routing and business hours
src/sendEmailGmail.js   Summary email
src/sms.js              Booking-link SMS
src/db.js               Postgres persistence (memory fallback)
src/hubspot.js          Optional CRM sync
src/utils/              Retry, circuit breaker, rate limiter, sanitizer, Twilio signature check
tests/                  Prompt red-team harness (Python)
docs/history/           Notes from the August 2025 (OpenAI) version
```

## Known limits

- No unit test suite. CI checks syntax, `npm audit`, and that the server boots.
- Speech is synthesised with Twilio `<Say>`; there is no streaming text-to-speech yet.
- Call state is in memory, so one instance handles a call from start to finish.

## Usage

Source shared for review; no licence granted. You may read the code to evaluate the
work. Copying, redistribution or use in other projects needs written permission.
