# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Documentation Guidelines

### Always Apply Comprehensive Documentation
Claude Code should ALWAYS follow these documentation practices:

#### Code Documentation
- **Generate detailed comments** as you work on any code
- **Document reasoning and approach** for each task or change
- **Include comprehensive comments** explaining complex logic
- **Add architectural comments** to clarify design decisions
- **Explain function purpose, parameters, and return values**

#### Session and Progress Documentation
- **Create summaries** of changes made and next steps after each task
- **Generate progress reports** that can be saved and referenced later
- **Document decision-making process** and alternatives considered
- **Provide context** for why specific approaches were chosen

#### File-Based Continuity
- **Create README files** and project summaries to capture current state
- **Generate architecture documents** and design decision files
- **Maintain project overviews** that can be referenced in future sessions
- **Use code comments as persistent memory** for complex systems

#### Documentation Prompts to Follow
- Always document your reasoning and approach as you work
- Create summaries of changes made and next steps
- Generate project overviews for future reference
- Explain the "why" behind code changes, not just the "what"

### Implementation Standards

#### Comment Structure for JavaScript Files
```javascript
/**
 * Function/Class Purpose: Clear description of what it does
 * @param {Type} paramName - Description of parameter purpose
 * @returns {Type} Description of return value
 * 
 * Implementation Notes:
 * - Key design decisions and trade-offs
 * - Complex logic explanations
 * - Performance considerations
 * - Error handling approach
 */
```

#### Session Documentation Format
At the end of each work session, generate:
1. **Changes Made**: Bullet list of all modifications
2. **Reasoning**: Why each change was necessary
3. **Testing Status**: What was tested and results
4. **Next Steps**: Priority tasks for next session
5. **Known Issues**: Any unresolved problems or considerations

#### File Creation Standards
- **README.md**: Project setup, usage, and deployment instructions
- **ARCHITECTURE_DECISIONS.md**: Document major technical choices
- **SESSION_NOTES.md**: Rolling log of development sessions
- **API_DOCUMENTATION.md**: Endpoint specifications and examples
- **TROUBLESHOOTING.md**: Common issues and solutions

## Development Commands

- `npm run dev` - Start development server with file watching on port 8080
- `npm run start` - Start production server
- `npm i` - Install dependencies

## Architecture Overview

This is an AI-powered phone receptionist for My Bookkeeping Pro that handles voice calls via Twilio, transcribes speech with Deepgram, processes conversations with Anthropic Claude (OpenAI before March 2026), and sends summaries via Gmail. See README.md for the current architecture.

### Core Components

- **src/server.js** - Express server with WebSocket support for Twilio media streams
- **src/mediaSocket.js** - Main orchestrator handling Twilio WebSocket connections, Deepgram transcription, and LLM interactions
- **src/llm.js** - Anthropic Claude integration with tool calls for lead capture, SMS sending, and call termination
- **src/prompts.js** - System prompts and conversation evaluation logic
- **src/session.js** - In-memory session management with automatic TTL cleanup
- **src/sendEmailGmail.js** - Gmail integration supporting both OAuth2 and App Password authentication
- **src/sms.js** - Twilio SMS functionality for sending booking links
- **src/faqs.js** - Business FAQ data injected into the AI assistant

### Key Flows

1. **Call Initiation**: Twilio webhook → Express endpoint → WebSocket connection established
2. **Conversation**: Twilio audio → Deepgram transcription → Claude processing → Twilio TTS response
3. **Lead Capture**: AI extracts name, email, company, phone, intent using function calling
4. **Call Summary**: Post-call email sent via Gmail with transcript and lead info

### Environment Configuration

The system requires extensive environment configuration including Twilio credentials, Deepgram API key, Anthropic API key, and Gmail authentication (either OAuth2 or App Password). See `.env.example` for full configuration details.

### Deployment Notes

- Runs in Docker with Postgres (docker-compose.yml); the August 2025 version ran on Render
- Includes graceful shutdown handling for PaaS environments
- Live call state stored in memory with TTL cleanup; call and lead history in Postgres
- All external service integrations are error-resilient
