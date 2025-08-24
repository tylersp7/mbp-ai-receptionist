# AI Receptionist Project Overview

## Project Summary
This is an AI-powered phone receptionist system for My Bookkeeping Pro that provides intelligent call handling, lead capture, and automated follow-up capabilities.

## Current Architecture State

### System Flow
```
Incoming Call (Twilio) 
    ↓
Express Server (WebSocket) 
    ↓
Media Stream Handler 
    ↓
Speech Recognition (Deepgram) 
    ↓
AI Processing (OpenAI) 
    ↓
Text-to-Speech Response (Twilio) 
    ↓
Lead Capture & Email Summary (Gmail)
```

### Core Components Analysis

#### **src/server.js** - Web Server Foundation
- Express.js server with WebSocket support
- Handles Twilio webhook endpoints
- Manages incoming call routing
- Provides health check endpoints

#### **src/mediaSocket.js** - Communication Orchestrator
- Primary WebSocket handler for Twilio media streams
- Coordinates between Deepgram transcription and OpenAI processing
- Manages real-time audio streaming and response generation
- Handles session state and conversation flow

#### **src/llm.js** - AI Integration Layer
- OpenAI GPT integration with function calling capabilities
- Handles lead capture, SMS sending, and call termination functions
- Processes natural language and generates appropriate responses
- Manages conversation context and decision making

#### **src/prompts.js** - Conversation Logic
- Contains system prompts for AI behavior
- Defines conversation evaluation and flow control
- Handles business-specific response patterns

#### **src/session.js** - State Management
- In-memory session management with TTL (Time-To-Live) cleanup
- Tracks call states, conversation history, and lead information
- Provides session persistence across WebSocket connections

#### **src/sendEmailGmail.js** - Email Integration
- Gmail API integration supporting OAuth2 and App Password authentication
- Sends post-call summaries with transcripts and lead information
- Handles email formatting and delivery confirmation

#### **src/sms.js** - SMS Notifications
- Twilio SMS integration for sending booking links and follow-ups
- Supports automated message delivery based on conversation outcomes

#### **src/faqs.js** - Business Knowledge Base
- Contains business-specific FAQ data
- Provides contextual information to AI for accurate responses
- Supports domain-specific question handling

## Key Capabilities

### 1. Intelligent Call Handling
- Real-time speech recognition and natural language processing
- Context-aware conversation management
- Business-specific knowledge integration

### 2. Lead Capture System
- Automatic extraction of caller information (name, email, company, phone)
- Intent recognition for service requests
- Structured data capture with validation

### 3. Multi-Channel Follow-up
- Automated email summaries post-call
- SMS booking link distribution
- Integration with existing business workflows

### 4. Production-Ready Infrastructure
- Designed for Render.com deployment
- WebSocket support for real-time communication
- Graceful shutdown handling for PaaS environments
- Error-resilient external service integrations

## Environment Dependencies
- **Twilio**: Voice calling, WebSocket media streams, SMS
- **Deepgram**: Real-time speech recognition
- **OpenAI**: Conversational AI and function calling
- **Gmail API**: Email delivery and authentication
- **Node.js**: Runtime environment with Express.js framework

## Recent Development History
Based on recent commits, the system has undergone significant optimization:

1. **6d627aa**: Fixed AI incorrectly rejecting legitimate callers
2. **2926793**: Resolved response timing and call termination issues  
3. **3fb53e0**: Enhanced speech detection to reduce response delays
4. **2373147**: Fixed conversation pausing with improved speech detection
5. **7f5ede3**: Major optimization and production readiness improvements

## Current Status
- **Deployment**: Production-ready on Render.com
- **Functionality**: Fully operational AI receptionist
- **Stability**: Recently optimized for production use
- **Integration**: Complete multi-service integration (Twilio, Deepgram, OpenAI, Gmail)

## Technical Debt & Optimization Opportunities
- Session management currently in-memory (consider Redis for scaling)
- Error handling could be enhanced with more granular recovery mechanisms
- Monitoring and observability could be expanded
- Consider implementing conversation analytics and reporting

## Next Development Priorities
1. Enhanced error handling and recovery mechanisms
2. Conversation analytics and reporting dashboard
3. Integration testing framework
4. Performance monitoring and alerting
5. Scalability improvements for high-volume usage

---
*Generated: 2025-08-24 - This overview serves as a comprehensive reference for understanding the current state of the AI receptionist system.*