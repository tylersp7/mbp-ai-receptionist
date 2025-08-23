# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

- `npm run dev` - Start development server with file watching on port 8080
- `npm run start` - Start production server
- `npm i` - Install dependencies

## Architecture Overview

This is an AI-powered phone receptionist for My Bookkeeping Pro that handles voice calls via Twilio, transcribes speech with Deepgram, processes conversations with OpenAI, and sends summaries via Gmail.

### Core Components

- **src/server.js** - Express server with WebSocket support for Twilio media streams
- **src/mediaSocket.js** - Main orchestrator handling Twilio WebSocket connections, Deepgram transcription, and LLM interactions
- **src/llm.js** - OpenAI integration with function calling for lead capture, SMS sending, and call termination
- **src/prompts.js** - System prompts and conversation evaluation logic
- **src/session.js** - In-memory session management with automatic TTL cleanup
- **src/sendEmailGmail.js** - Gmail integration supporting both OAuth2 and App Password authentication
- **src/sms.js** - Twilio SMS functionality for sending booking links
- **src/faqs.js** - Business FAQ data injected into the AI assistant

### Key Flows

1. **Call Initiation**: Twilio webhook → Express endpoint → WebSocket connection established
2. **Conversation**: Twilio audio → Deepgram transcription → OpenAI processing → Twilio TTS response
3. **Lead Capture**: AI extracts name, email, company, phone, intent using function calling
4. **Call Summary**: Post-call email sent via Gmail with transcript and lead info

### Environment Configuration

The system requires extensive environment configuration including Twilio credentials, Deepgram API key, OpenAI API key, and Gmail authentication (either OAuth2 or App Password). See `.env.example` for full configuration details.

### Deployment Notes

- Designed for Render deployment with WebSocket support
- Includes graceful shutdown handling for PaaS environments
- Session data stored in memory with TTL cleanup
- All external service integrations are error-resilient
Use git push origin master to use web auth pushing to git which will auto deploy to Render