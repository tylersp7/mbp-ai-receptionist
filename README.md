# MyBookkeepingPro — AI Receptionist (Gmail + SMS)

This version switches email delivery to **Gmail (OAuth2 or App Password)**, adds **SMS with your booking link**, and includes **expanded FAQs** from your site.

## What you need
- Twilio number (voice + SMS capable) → webhook to `POST ${process.env.PUBLIC_BASE_URL}/twilio/voice`
- Deepgram, OpenAI keys
- Gmail: either **OAuth2** (client id/secret + refresh token) or a **Gmail App Password**
- Public URL (Render or ngrok)

## Setup
```bash
npm i
cp .env.example .env
# Fill envs (see below)
npm run dev
```

## Gmail setup (two options)

### A) OAuth2 (recommended)
1. Go to Google Cloud Console → Create Project.
2. Enable **Gmail API**.
3. Create **OAuth Client ID** (Desktop App is fine for getting a refresh token).
4. Use a tool like `googleapis` quickstart or an OAuth playground to obtain a **refresh token** for your Gmail account with scope `https://mail.google.com/`.
5. Put values in `.env`: `GMAIL_USER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.

### B) App Password (fastest)
1. Turn on 2-Step Verification on your Google account.
2. Create an **App Password** for “Mail” → copy the 16-char code.
3. In `.env`, set `GMAIL_USER` and `GMAIL_APP_PASSWORD`, leave OAuth vars blank.

## SMS booking link
- Set `TWILIO_MESSAGING_FROM` (SMS-capable number).
- The LLM can call the tool `send_booking_sms` when the caller asks to receive the link by text.

## Render — zero-to-prod
1. Push this folder to GitHub (or use Render’s “Deploy from a public repo”).
2. In Render:
   - **New → Web Service** → Select repo
   - Runtime: Node
   - Build Command: `npm i`
   - Start Command: `npm run start`
   - Instance Type: starter
3. Add **Environment Variables** from `.env` (Render → Settings → Environment).
4. Deploy → copy the Render URL, like `https://your-app.onrender.com`.
5. Set in `.env` (or in Render envs):
   - `PUBLIC_BASE_URL=https://your-app.onrender.com`
   - `PUBLIC_WS_URL=wss://your-app.onrender.com/stream`
6. In Twilio Phone Number → Voice → A Call Comes In: `POST https://your-app.onrender.com/twilio/voice`
7. Test a call. You should hear the greeting; after the call ends you’ll receive a Gmail email. Ask Morgan to “text me the booking link” to test SMS.

## Notes
- Render supports WebSockets; no extra config needed.
- If Gmail blocks sending, confirm the OAuth scope or that the App Password is correct.
- If SMS fails, ensure the **to** number is E.164 format (`+1...`) and your Twilio messaging geo permissions allow it.
