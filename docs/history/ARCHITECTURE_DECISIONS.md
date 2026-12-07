# Architecture Decision Records (ADRs)

This document captures key architectural decisions made for the My Bookkeeping Pro AI Receptionist system, including context, alternatives considered, and rationale.

## ADR-001: Real-time Audio Processing Architecture

### Status
**Accepted** - Implemented in production

### Context
We needed to process incoming phone calls in real-time, transcribe speech, generate AI responses, and convert them back to speech with minimal latency.

### Decision
Use WebSocket-based streaming architecture with:
- Twilio Media Streams for bidirectional audio
- Deepgram for real-time speech-to-text
- OpenAI GPT for conversation processing
- Twilio's built-in TTS for response generation

### Alternatives Considered
1. **Batch Processing**: Record entire utterances before processing
   - ❌ High latency, unnatural conversation flow
2. **Alternative STT**: Google Speech-to-Text, AWS Transcribe
   - ❌ Deepgram offered better real-time performance
3. **Self-hosted TTS**: Run our own TTS model
   - ❌ Complexity and latency concerns

### Consequences
- ✅ Low latency (<2 second response time)
- ✅ Natural conversation flow
- ✅ Scalable with cloud services
- ⚠️ Dependency on multiple third-party services
- ⚠️ Cost scales with usage

---

## ADR-002: Session Management Strategy

### Status
**Accepted** - In production, with future migration path identified

### Context
Need to maintain conversation state across WebSocket connections and handle session cleanup for abandoned calls.

### Decision
Implement in-memory session storage with automatic TTL cleanup:
```javascript
// Simple in-memory store with 30-minute TTL
sessions[sessionId] = {
  data: {},
  ttl: setTimeout(() => delete sessions[sessionId], 30 * 60 * 1000)
}
```

### Alternatives Considered
1. **Redis**: Distributed session storage
   - ✅ Better for scaling, persistent
   - ❌ Additional infrastructure complexity for MVP
2. **Database**: PostgreSQL/MongoDB sessions
   - ❌ Overkill for ephemeral session data
3. **Stateless**: No session storage
   - ❌ Can't maintain conversation context

### Consequences
- ✅ Simple implementation for MVP
- ✅ No additional infrastructure
- ✅ Automatic cleanup prevents memory leaks
- ⚠️ Sessions lost on server restart
- ⚠️ Can't scale horizontally without Redis migration

### Future Migration Path
When scaling beyond single instance:
1. Replace in-memory store with Redis
2. Maintain same session interface
3. Add Redis connection pooling

---

## ADR-003: Email Delivery Method

### Status
**Accepted** - Both OAuth2 and App Password supported

### Context
Need reliable email delivery for call summaries without running our own SMTP server.

### Decision
Support dual Gmail authentication methods:
1. **OAuth2**: Production-recommended, secure
2. **App Password**: Quick setup for development

### Implementation
```javascript
// Flexible authentication based on environment
if (process.env.GMAIL_REFRESH_TOKEN) {
  // OAuth2 flow
} else if (process.env.GMAIL_APP_PASSWORD) {
  // App Password flow
}
```

### Alternatives Considered
1. **SendGrid/Mailgun**: Third-party email services
   - ✅ Better deliverability at scale
   - ❌ Additional service dependency and cost
2. **SMTP Server**: Self-hosted email
   - ❌ Deliverability and maintenance concerns
3. **Twilio SendGrid**: Integrated with Twilio
   - ⚠️ Consider for future if email volume increases

### Consequences
- ✅ No additional email service costs
- ✅ Flexible authentication options
- ✅ Direct Gmail integration
- ⚠️ Gmail sending limits (500/day for regular accounts)
- ⚠️ OAuth2 token refresh complexity

---

## ADR-004: AI Model and Function Calling

### Status
**Accepted** - Using OpenAI GPT-4 Turbo

### Context
Need intelligent conversation handling with ability to execute specific actions (capture leads, send SMS, end calls).

### Decision
Use OpenAI's function calling feature with GPT-4 Turbo:
```javascript
tools: [
  {
    type: "function",
    function: {
      name: "capture_lead_info",
      parameters: { /* schema */ }
    }
  }
]
```

### Alternatives Considered
1. **Claude API**: Anthropic's Claude
   - ✅ Comparable performance
   - ❌ Less mature function calling at decision time
2. **Fine-tuned Model**: Custom trained model
   - ❌ Significant training effort required
3. **Prompt Engineering Only**: No function calling
   - ❌ Less reliable action execution

### Consequences
- ✅ Reliable function execution
- ✅ Clear separation of conversation and actions
- ✅ Easy to add new functions
- ⚠️ Vendor lock-in to OpenAI's format
- ⚠️ Cost considerations at scale

---

## ADR-005: Deployment Platform

### Status
**Accepted** - Deployed on Render.com

### Context
Need a platform supporting WebSockets, easy deployment, and reasonable pricing for a production MVP.

### Decision
Deploy on Render.com with:
- Web service with WebSocket support
- Auto-deploy from GitHub master branch
- Environment variable management
- Built-in SSL/TLS

### Alternatives Considered
1. **Heroku**: Similar PaaS
   - ❌ More expensive for comparable features
2. **AWS EC2/ECS**: Full control
   - ❌ More operational overhead
3. **Vercel/Netlify**: Serverless
   - ❌ WebSocket support limitations
4. **Railway**: Modern PaaS
   - ⚠️ Similar to Render, chose Render for stability

### Consequences
- ✅ Simple deployment via git push
- ✅ Zero-downtime deploys
- ✅ Built-in logging and monitoring
- ✅ Automatic SSL certificates
- ⚠️ Vendor lock-in to Render
- ⚠️ Cold starts after inactivity on free tier

---

## ADR-006: Error Handling Strategy

### Status
**Accepted** - Graceful degradation implemented

### Context
Multiple external services can fail; system should remain resilient and provide meaningful feedback.

### Decision
Implement graceful degradation with service-specific error handling:
```javascript
try {
  // Primary operation
} catch (error) {
  console.error(`[SERVICE] Error:`, error);
  // Fallback behavior
  // Continue conversation if possible
}
```

### Error Handling Priorities
1. **Keep call active** if possible
2. **Log all errors** for debugging
3. **Graceful fallbacks** for each service
4. **User-friendly error messages**

### Consequences
- ✅ System remains operational during partial failures
- ✅ Better user experience
- ✅ Easier debugging with comprehensive logs
- ⚠️ Complex error handling logic
- ⚠️ May hide critical issues if not monitored

---

## ADR-007: Voice Activity Detection

### Status
**Revised** - Multiple iterations to optimize

### Context
Need to detect when caller stops speaking to trigger AI response, balancing responsiveness with avoiding interruptions.

### Decision
Implement sophisticated VAD with:
- 1.5 second pause detection
- Minimum speech duration (300ms)
- Utterance length consideration
- Prevention of response during active speech

### Evolution
1. **v1**: Simple pause detection → Too many interruptions
2. **v2**: Increased pause threshold → Too slow
3. **v3**: Current adaptive approach → Balanced

### Consequences
- ✅ Natural conversation flow
- ✅ Reduced interruptions
- ✅ Appropriate response timing
- ⚠️ Requires fine-tuning for different scenarios

---

## ADR-008: Monitoring and Observability

### Status
**Planned** - Basic logging implemented, enhancement needed

### Context
Need visibility into system performance, errors, and usage patterns for production operations.

### Current Implementation
- Console logging with structured format
- Component-based log prefixes
- Session ID tracking

### Future Enhancements
1. **APM**: DataDog or New Relic integration
2. **Error Tracking**: Sentry for error aggregation
3. **Metrics**: Prometheus + Grafana for metrics
4. **Distributed Tracing**: For multi-service debugging

### Consequences
- ✅ Current: Basic debugging capability
- ⚠️ Current: No aggregated metrics
- 🎯 Future: Full observability stack

---

## ADR-009: Security Model

### Status
**Accepted** - Security best practices implemented

### Context
Handling sensitive customer data (phone numbers, emails, business inquiries) requires appropriate security measures.

### Decision
Implement defense-in-depth security:
1. **Secrets Management**: Environment variables only
2. **Authentication**: OAuth2 for Gmail, API keys for services
3. **Data Handling**: No persistent storage of sensitive data
4. **Logging**: Sanitize sensitive information
5. **Transport**: HTTPS/WSS only in production

### Security Checklist
- ✅ No hardcoded secrets
- ✅ HTTPS enforcement
- ✅ Input validation on all endpoints
- ✅ Webhook signature validation (Twilio)
- ⚠️ Rate limiting (planned)
- ⚠️ DDoS protection (Render provides basic)

### Consequences
- ✅ Reduced attack surface
- ✅ Compliance-ready architecture
- ✅ Secure by default
- ⚠️ Additional complexity in configuration

---

## ADR-010: Testing Strategy

### Status
**Proposed** - Not yet implemented

### Context
Need automated testing to ensure reliability and ease maintenance as system grows.

### Proposed Approach
1. **Unit Tests**: Core business logic
2. **Integration Tests**: Service interactions
3. **End-to-End Tests**: Call flow simulation
4. **Load Tests**: Performance validation

### Testing Stack (Proposed)
```javascript
// Jest for unit/integration tests
// Supertest for API testing
// WebSocket client for WS testing
// K6 or Artillery for load testing
```

### Implementation Priority
1. Critical path tests (call flow)
2. Function calling logic
3. Service integration tests
4. Performance benchmarks

---

## Decision Log Summary

| ADR | Decision | Status | Risk Level |
|-----|----------|--------|------------|
| 001 | WebSocket streaming | Accepted | Low |
| 002 | In-memory sessions | Accepted | Medium |
| 003 | Gmail integration | Accepted | Low |
| 004 | OpenAI GPT-4 | Accepted | Low |
| 005 | Render.com deployment | Accepted | Low |
| 006 | Graceful error handling | Accepted | Low |
| 007 | Adaptive VAD | Revised | Low |
| 008 | Observability | Planned | Medium |
| 009 | Security model | Accepted | Low |
| 010 | Testing strategy | Proposed | High |

---

## Next Architecture Decisions

### Near-term (1-3 months)
1. **Scaling Strategy**: Horizontal scaling approach
2. **Data Persistence**: Call history and analytics storage
3. **Multi-tenant**: Support multiple businesses

### Medium-term (3-6 months)
1. **Voice Customization**: Multiple voice options
2. **Language Support**: Multi-language capability
3. **Advanced Analytics**: Business intelligence features

### Long-term (6+ months)
1. **AI Model Options**: Support multiple LLM providers
2. **Self-Service Portal**: Customer configuration UI
3. **White-Label**: Reseller architecture

---

*Last Updated: 2025-08-24*  
*Next Review: 2025-09-24*