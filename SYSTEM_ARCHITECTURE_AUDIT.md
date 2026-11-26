# SYSTEM ARCHITECTURE AUDIT & CORRECTION BLUEPRINT: WHATSAPP BUSINESS AI RECEPTIONIST

> **PROMPT FOR THE AUDITOR AI (PLEASE READ CAREFULLY):**
>
> "You are an Elite Conversational AI Architect and Principal Systems Engineer specializing in WhatsApp Business Automation and Production State Machines.
>
> Below is the complete architecture, data models, and business logic specification of our WhatsApp Business Receptionist SaaS.
>
> Your mission is two-fold:
>
> 1. **IDENTIFY EVERY FAILURE & LOOPHOLE:** Deeply analyze this architecture and identify all realistic **business logic failures, conversational traps, edge cases, customer drop-off points, and dead-ends** where a real customer's intent breaks the bot or causes a terrible user experience.
> 2. **PROVIDE THE 100% CORRECT PRODUCTION SOLUTION FOR EACH:** For every single failure you identify, provide the **100% correct, industry-standard, production-proven solution and implementation blueprint**. Do not give vague advice. Provide exact state machine transition logic, intent decomposition architectures, auto-resume policies, and conversational recovery mechanisms so that the system never breaks, never traps a user in a loop, and never goes dead."

---

### 1. PRODUCT SCOPE & CORE PHILOSOPHY

- **Product Role:** A personal WhatsApp receptionist for single-owner businesses (consultants, doctors, salons, freelancers, small agency founders).
- **Multi-Tenancy:** Multi-tenant SaaS with PostgreSQL row-level isolation. Each tenant has **exactly one** bookable owner/calendar and **one** connected WhatsApp Business Number.
- **Core Rule:** Deterministic calendar booking & transactional lead capture are strictly decoupled from AI text generation. AI handles Q&A, while database state machines handle calendar availability, slots, and bookings.
- **Dual Conversation Modes:**
  - `BOT` Mode: System automatically replies to customer messages.
  - `HUMAN` Mode: Owner has taken over the chat; automated bot replies are completely paused.

---

### 2. CORE DATA MODELS (POSTGRESQL & PRISMA)

1. **Clinic / Business (Tenant):**
   - `id`, `name`, `timezone` (IANA), `phone`, `email`.
2. **PortfolioProfile:**
   - `ownerName`, `businessType`, `description`, `address`, `website`, `publicPhone`, `publicEmail`.
3. **PortfolioCalendar:**
   - `policyJson`: Meeting types (name, duration, buffer), working hours, breaks, blocked dates/holidays.
   - `mode`: `OWNER_APPROVAL` (requires owner accept/reject), `INSTANT` (auto-confirmed in DB), or `REQUEST_ONLY` (inquiry-only mode).
4. **Patient / Customer (Contact):**
   - `whatsappE164`, `name`, `firstSeenAt`, `lastSeenAt`.
5. **Conversation:**
   - `mode`: `BOT` | `HUMAN`.
   - `botState`: String enum tracking current state machine step.
   - `botContextJson`: Active form state (selected meeting type, date, slot, pending questions, customer memory).
   - `handoffReason`: `OWNER_REQUESTED` | `AI_FALLBACK` | `INQUIRY_SUBMITTED`.
   - `handoffRequestedAt`, `takenOverAt`.
6. **Message:**
   - `direction`: `INBOUND` | `OUTBOUND`.
   - `senderType`: `PATIENT` | `BOT` | `USER` (Human Owner).
   - `status`: `RECEIVED` | `QUEUED` | `SENT` | `DELIVERED` | `READ` | `FAILED`.
   - `textBody`, `structuredPayloadJson`.
7. **Inquiry (Leads):**
   - Status: `NEW` -> `CONTACTED` -> `QUALIFIED` -> `CLOSED`.
   - Captures customer phone, name, subject, message body, and source message ID.
8. **PortfolioAssistant (AI & FAQ Config):**
   - `welcomeText`, `fallbackText`, `businessInstructions`.
   - `itemsJson`: Owner-authored Q&A pairs (FAQs).
   - `aiEnabled`: Boolean toggle for OpenRouter LLM replies.

---

### 3. MESSAGE INGESTION & PROCESSING PIPELINE

```
Customer WhatsApp Message
       │
       ▼
[Meta Cloud API Webhook]
       │ (HTTP POST with HMAC SHA-256 signature)
       ▼
[WebhookIngestionService]
       │ Check signature -> Deduplicate via PostgreSQL unique hash
       ▼
[BullMQ / Redis Webhook Queue]
       │
       ▼
[WebhookEventProcessor (Worker)]
       │
       ├─► 1. Acquire DB Advisory Locks (pg_advisory_xact_lock on tenant & conversation)
       ├─► 2. Upsert Contact & Conversation record; save Inbound Message (Status: RECEIVED)
       ├─► 3. Check Meta 24-Hour Customer Service Window (must be open)
       ├─► 4. Check Conversation Mode:
       │        ├─ If mode == 'HUMAN': SUPPRESS automated bot reply (except specific greeting resets)
       │        └─ If mode == 'BOT': Send to PortfolioAutomationService
       ▼
[PortfolioAutomationService] (State Machine & Intent Router)
       ▼
[OutboundMessageService] (Stage in DB -> Send via Meta API)
```

---

### 4. CONVERSATIONAL STATE MACHINES & ROUTING LOGIC

#### A. Initial Intent Classification & Regex Router

The bot classifies incoming text using normalized keywords and regex:

- `WELCOME`: `hi`, `hello`, `hey`, `namaste`, `start`, `menu`, `0`.
- `BOOK`: `book`, `appointment`, `meeting`, `meeting timings`, `slots`, `1`, or natural language phrases like `can I book a slot tomorrow`.
- `MY_BOOKINGS`: `my bookings`, `my meetings`, `cancel booking`, `reschedule`.
- `SERVICES`: `services`, `our services`, `what do you do`, `2`.
- `BUSINESS_INFO`: `info`, `where are you located`, `address`, `contact details`, `email`, `3`.
- `TALK_TO_OWNER`: `talk to owner`, `human`, `agent`, `4`.
- `UNKNOWN / CUSTOM`: Free-text business questions routed to OpenRouter AI (if enabled) or fallback.

#### B. Customer Name & Identity Parsing

- If a new customer's name is unknown, the system inspects incoming text for phrases matching `/^(?:my name is|i am|i’m|i'm|this is)\s/i`.
- If found, it extracts the name, saves it to `Patient.name`, and treats the rest of the sentence as the command.

#### C. Meeting Booking State Machine

1. `MENU`: Shows main options.
2. `SELECT_TYPE`: Lists owner's active meeting types (e.g. "1. Discovery Call (30m)").
3. `SELECT_DATE`: Asks for date (e.g. `YYYY-MM-DD` or next available day).
4. `SELECT_SLOT`: Runs slot engine in owner's timezone, shows available intervals.
5. `CONTACT_NAME`: Prompts for customer name if not previously known.
6. `CONTACT_EMAIL`: Prompts for email address with strict regex validation.
7. `CONFIRMATION`: Re-checks slot collision in an atomic database transaction. If free:
   - `OWNER_APPROVAL`: Saves appointment as `REQUESTED`, alerts owner.
   - `INSTANT`: Saves appointment as `CONFIRMED`, triggers notification.

#### D. Business Inquiry State Machine (Guided Lead Form)

1. `INQUIRY_NAME`: Collects customer full name.
2. `INQUIRY_COMPANY`: Collects business / company name (or allows "skip").
3. `INQUIRY_TOPIC`: Collects inquiry topic or requirement.
4. `INQUIRY_MESSAGE`: Collects detailed customer message.
5. `INQUIRY_CONFIRM`: Saves to PostgreSQL `Inquiries` table, alerts owner on dashboard, and acknowledges customer.

#### E. AI Q&A Engine (OpenRouter + Independent Verifier)

When user asks an unclassified free-form question (and `aiEnabled == true`):

1. **Context Window:** Gathers current message + up to 3 prior messages (redacted of phone/email, truncated to 240 chars each).
2. **LLM Generation:** Calls OpenRouter with published business profile facts, owner FAQs, and strict prompt instructions forbidding fabricated claims.
3. **Independent Fact Verification:** A second independent validator inspects the draft answer against published business facts:
   - Verifies that all claims, prices, services, and policies exist in source facts.
   - If verification passes: Answer is sent to customer.
   - If verification fails (`invalid_evidence`, missing facts, or unverified claims): The reply is discarded. System sends `fallbackText` ("I have shared your question with the business owner...") and creates an Inquiry lead in the owner's Inbox.

#### F. Human Takeover Protocol (`HUMAN` Mode)

- Triggered when:
  1. Customer explicitly chooses _"Talk to owner"_.
  2. An AI question fails verification and generates an owner-visible fallback case.
  3. The business owner replies manually from the Next.js Admin Inbox.
- Effect: Conversation mode becomes `HUMAN`.
- Strict Rule: The bot stops all automatic replies. The customer receives no further automated messages until the business owner logs into the web dashboard and manually toggles **"Resume Bot"**.

---

### 5. SENSITIVE AREAS & KNOWN FRICTION POINTS REQUIRING YOUR ARCHITECTURAL SOLUTION

Please provide concrete, production-grade solutions for at least these areas:

1. **Mid-Flow Question Interruption (Form Trap):** How should the state machine handle a user asking a side question (e.g. _"Is parking available?"_) while waiting for an Email or Date, without resetting the form or corrupting the field?
2. **Compound / Multi-Intent Handling:** How should the system handle simultaneous intents (e.g. _"What is your pricing and can we meet tomorrow at 4 PM?"_)?
3. **Human Mode Deadlock (The Ghosting Problem):** How can we allow customers to resume self-service booking or menu navigation without forcing them to wait for the owner to press "Resume Bot"?
4. **Flawed Regex Identity Extraction:** How to eliminate regex name-parsing accidents like _"I am looking for a website"_ setting the customer's name to _"looking for a website"_?
5. **Colloquial & Multilingual Date/Time Parsing:** How to reliably resolve natural expressions like _"kal sham ko"_, _"next Tuesday after 3 PM"_, or _"weekend pe koi time"_ into exact calendar engine slots?
6. **False-Positive LLM Fact Rejections:** How to make the independent verifier robust so that colloquial phrasing, Hindi/Hinglish translations, and synonyms are not falsely rejected as hallucinations?
