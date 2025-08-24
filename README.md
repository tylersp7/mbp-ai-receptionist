# My Bookkeeping Pro — AI Receptionist System

An intelligent AI-powered phone receptionist that handles incoming calls, captures leads, and provides automated follow-up for My Bookkeeping Pro through voice, SMS, and email channels.

## 🎯 Overview

This system provides a 24/7 virtual receptionist capable of:
- **Intelligent Call Handling**: Natural conversation using OpenAI GPT
- **Real-time Transcription**: Speech-to-text via Deepgram
- **Lead Capture**: Automatic extraction of caller information
- **Multi-channel Follow-up**: SMS booking links and email summaries
- **Business Knowledge**: FAQ handling with company-specific information

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ and npm
- Twilio account with voice + SMS capable number
- Deepgram API key
- OpenAI API key
- Gmail account (OAuth2 or App Password)
- Public URL (production) or ngrok (development)

### Installation

```bash
# Clone and install
npm i
cp .env.example .env
# Configure environment variables (see below)
npm run dev  # Development mode with hot-reload
```

## 📋 Environment Configuration

### Core Services
```env
# Server Configuration
PORT=8080
PUBLIC_BASE_URL=https://your-app.onrender.com
PUBLIC_WS_URL=wss://your-app.onrender.com/stream

# Twilio Configuration
TWILIO_ACCOUNT_SID=your_account_sid
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_PHONE_NUMBER=+1234567890  # For voice
TWILIO_MESSAGING_FROM=+1234567890  # For SMS

# AI Services
DEEPGRAM_API_KEY=your_deepgram_key
OPENAI_API_KEY=your_openai_key
OPENAI_MODEL=gpt-4-turbo-preview

# Business Settings
TO_EMAIL=recipient@example.com
BOOKING_LINK=https://calendly.com/your-link
```

### Gmail Configuration (Choose One Method)

#### Option A: OAuth2 (Recommended for Production)
1. Go to Google Cloud Console → Create Project
2. Enable **Gmail API**
3. Create **OAuth Client ID** (Desktop App)
4. Obtain refresh token with scope `https://mail.google.com/`
5. Configure in `.env`:
```env
GMAIL_USER=your_email@gmail.com
GMAIL_CLIENT_ID=your_client_id
GMAIL_CLIENT_SECRET=your_client_secret
GMAIL_REFRESH_TOKEN=your_refresh_token
```

#### Option B: App Password (Quick Setup)
1. Enable 2-Step Verification on Google account
2. Generate App Password for "Mail"
3. Configure in `.env`:
```env
GMAIL_USER=your_email@gmail.com
GMAIL_APP_PASSWORD=your_16_char_password
```

## 🏗️ Architecture

### System Flow Diagram

```
┌──────────────────────────────────────────────────────────────┐
│                        Incoming Call                          │
└────────────────────────────┬─────────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────────┐
│          Twilio Phone Number (Voice Webhook)                 │
│                  POST /twilio/voice                          │
└────────────────────────────┬─────────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────────┐
│               Express Server (src/server.js)                 │
│                    WebSocket Upgrade                         │
└────────────────────────────┬─────────────────────────────────┘
                             ▼
┌──────────────────────────────────────────────────────────────┐
│           Media Socket Handler (src/mediaSocket.js)          │
│         Orchestrates Real-time Audio Processing              │
└────────────┬───────────────┴───────────────┬─────────────────┘
             ▼                               ▼
┌─────────────────────────┐      ┌─────────────────────────────┐
│   Deepgram (STT)        │      │    OpenAI GPT (LLM)         │
│   Audio → Text          │─────▶│    Process & Respond        │
└─────────────────────────┘      └──────────┬──────────────────┘
                                            ▼
                          ┌─────────────────────────────────────┐
                          │     Function Calling Tools          │
                          ├─────────────────────────────────────┤
                          │ • capture_lead_info()               │
                          │ • send_booking_sms()                │
                          │ • end_call()                        │
                          └──────────┬──────────────────────────┘
                                     ▼
              ┌──────────────────────┴──────────────────────┐
              ▼                      ▼                      ▼
    ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
    │   Session Store  │  │   Twilio SMS     │  │   Gmail Email    │
    │   (In-Memory)    │  │   Service        │  │   Service        │
    └──────────────────┘  └──────────────────┘  └──────────────────┘
```

### Core Components

| File | Purpose | Key Responsibilities |
|------|---------|---------------------|
| `src/server.js` | Express Server | HTTP endpoints, WebSocket upgrades, health checks |
| `src/mediaSocket.js` | WebSocket Handler | Audio streaming, transcription coordination, response generation |
| `src/llm.js` | AI Integration | OpenAI API, function calling, conversation management |
| `src/prompts.js` | System Prompts | AI behavior, evaluation logic, response templates |
| `src/session.js` | Session Manager | Call state, TTL cleanup, lead information storage |
| `src/sendEmailGmail.js` | Email Service | Gmail API integration, summary formatting |
| `src/sms.js` | SMS Service | Twilio messaging, booking link delivery |
| `src/faqs.js` | Knowledge Base | Business-specific Q&A data |

## 🔧 Development

### Local Testing with ngrok

```bash
# Terminal 1: Start server
npm run dev

# Terminal 2: Create tunnel
ngrok http 8080

# Configure Twilio webhook:
# Voice URL: https://xyz.ngrok.io/twilio/voice (POST)
```

### Available Commands

| Command | Description |
|---------|-------------|
| `npm run dev` | Development server with hot-reload on port 8080 |
| `npm run start` | Production server |
| `npm install` | Install dependencies |

### Debugging Guide

- **Session Logs**: Look for `SESSION_*` prefixed logs
- **Transcription**: Monitor `TRANSCRIPTION:` logs
- **AI Responses**: Check `LLM RESPONSE:` entries
- **WebSocket**: Verify connection status in logs
- **Email/SMS**: Review delivery status messages

## 📦 Deployment (Render)

### Step-by-Step Render Deployment

1. **Push to GitHub**
```bash
git push origin master
```

2. **Create Render Service**
   - New → Web Service → Connect repo
   - Runtime: Node
   - Build: `npm i`
   - Start: `npm run start`
   - Instance: Starter ($7/month minimum)

3. **Configure Environment**
   - Add all `.env` variables in Render dashboard
   - Set `PUBLIC_BASE_URL` to your Render URL
   - Set `PUBLIC_WS_URL` to `wss://your-app.onrender.com/stream`

4. **Configure Twilio**
   - Voice webhook: `POST https://your-app.onrender.com/twilio/voice`
   - Status callback (optional): `POST https://your-app.onrender.com/twilio/status`

5. **Verify Deployment**
   - Check health: `https://your-app.onrender.com/health`
   - Make test call to Twilio number

### Production Checklist

- [ ] All environment variables configured
- [ ] WebSocket support verified (Render enables by default)
- [ ] Twilio webhooks properly configured
- [ ] Gmail authentication tested
- [ ] SMS delivery verified
- [ ] Error tracking configured (optional: Sentry)
- [ ] Monitoring setup (optional: DataDog, New Relic)

## 🤖 AI Configuration

### Customizing Behavior

Edit `src/prompts.js` to modify:
- Greeting messages and tone
- Business information and policies
- FAQ responses
- Call handling rules
- Lead qualification criteria

### Function Calling Capabilities

The AI can execute these functions dynamically:

```javascript
// Capture lead information
capture_lead_info({
  name: "John Doe",
  email: "john@example.com",
  company: "ABC Corp",
  phone: "+1234567890",
  intent: "Monthly bookkeeping services"
})

// Send SMS with booking link
send_booking_sms({
  to: "+1234567890"
})

// End call gracefully
end_call()
```

## 🔒 Security Best Practices

- **API Keys**: All stored as environment variables, never in code
- **Gmail**: OAuth2 preferred over App Passwords
- **Twilio**: Webhook validation should be enabled in production
- **Logging**: No sensitive data logged (emails, phone numbers masked)
- **Dependencies**: Regular updates with `npm audit`
- **HTTPS**: Always use HTTPS in production
- **Rate Limiting**: Consider implementing for API endpoints

## 📊 Monitoring & Analytics

### Key Metrics to Track

| Metric | Description | Target |
|--------|-------------|--------|
| Call Volume | Daily/weekly incoming calls | Monitor trends |
| Lead Capture Rate | % calls with successful lead capture | >60% |
| Call Duration | Average conversation length | 2-5 minutes |
| Response Time | AI response latency | <2 seconds |
| Email Delivery | Success rate for summaries | >99% |
| SMS Delivery | Success rate for booking links | >95% |

### Logging Strategy

```javascript
// Structured logging format
console.log('[COMPONENT] Event:', {
  timestamp: new Date().toISOString(),
  sessionId: session.id,
  action: 'lead_captured',
  details: { ... }
});
```

## 🛠️ Troubleshooting

### Common Issues & Solutions

| Issue | Possible Cause | Solution |
|-------|---------------|----------|
| No audio transcription | Deepgram API key invalid | Verify API key and quota |
| AI not responding | OpenAI rate limit | Check API usage and limits |
| WebSocket fails | Firewall/proxy blocking | Verify WebSocket support |
| Emails not sending | Gmail auth expired | Refresh OAuth token |
| SMS failures | Invalid phone format | Ensure E.164 format (+1...) |
| Call drops immediately | Webhook misconfigured | Check Twilio webhook URL |

### Debug Commands

```bash
# Check server health
curl https://your-app.onrender.com/health

# View Render logs
render logs --tail

# Test WebSocket locally
wscat -c ws://localhost:8080/stream
```

## 📚 API Documentation

### Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/twilio/voice` | Twilio voice webhook |
| POST | `/twilio/status` | Call status updates |
| GET | `/health` | Health check |
| WS | `/stream` | WebSocket for media |

### WebSocket Protocol

```javascript
// Client → Server
{
  "event": "media",
  "media": {
    "payload": "base64_audio_data",
    "timestamp": "123456789"
  }
}

// Server → Client
{
  "event": "media",
  "media": {
    "payload": "base64_audio_response"
  }
}
```

## 🤝 Contributing

1. Fork the repository
2. Create feature branch: `git checkout -b feature/amazing-feature`
3. Commit changes: `git commit -m 'Add amazing feature'`
4. Push branch: `git push origin feature/amazing-feature`
5. Open Pull Request

### Development Standards

- Follow JSDoc comment standards
- Write descriptive commit messages
- Add tests for new features
- Update documentation
- Follow existing code style

## 📄 License

Proprietary software for My Bookkeeping Pro. All rights reserved.

## 👥 Support

- **Documentation**: Review `ARCHITECTURE_DECISIONS.md`
- **Session History**: Check `SESSION_NOTES.md`
- **Common Issues**: See `TROUBLESHOOTING.md`
- **Contact**: Development team

---

**Version**: 1.0.0  
**Last Updated**: 2025-08-24  
**Status**: Production Ready  
**Deployment**: Render.com with auto-deploy from master branch