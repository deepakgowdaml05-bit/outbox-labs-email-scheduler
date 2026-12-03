# Outbox Labs (ONB) — Email Job Scheduler Service & Dashboard

Full-stack **Email Job Scheduler Service + Dashboard** built for the ReachInbox Software Development Intern assignment, matching the **Outbox Labs (`ONB`)** Figma design.

- **No Cron Jobs / No Polling:** Every scheduled email is enqueued as a persistent **BullMQ** delayed job (`delay = max(0, targetUtcMs - Date.now())`) backed by **Redis (AOF enabled)**.
- **Fake SMTP via Ethereal Email:** Uses `nodemailer` with either `.env` credentials or an auto-created Ethereal test account persisted in SQLite, capturing `nodemailer.getTestMessageUrl(info)` preview links and `Message-ID`s.
- **Restart Resilient:** The Express REST API (`backend/src/server.ts`), BullMQ Worker (`backend/src/worker.ts`), Redis (`appendonly yes`), and SQLite WAL database (`backend/data/outbox.db`) run as cleanly decoupled processes.

---

## Architecture Overview

```text
┌─────────────────────────┐        HTTP / JSON         ┌──────────────────────────┐
│  React + Tailwind UI    │ ─────────────────────────▶ │   Express REST API       │
│  (frontend/)            │                            │   (backend/src/server.ts)│
└─────────────────────────┘                            └────────────┬─────────────┘
                                                                    │
                                      ┌─────────────────────────────┼─────────────────────────────┐
                                      │                             │                             │
                                      ▼                             ▼                             ▼
                          ┌───────────────────────┐     ┌───────────────────────┐     ┌───────────────────────┐
                          │ SQLite (WAL mode)     │     │ BullMQ Queue          │     │ Redis 7 (AOF enabled) │
                          │ campaigns, emails,    │     │ email-send-queue      │ ◀──▶│ Delayed ZSET +        │
                          │ email_events, users   │     │ (jobId: email-<id>)   │     │ Rate-Limit Counters   │
                          └───────────────────────┘     └───────────┬───────────┘     └───────────────────────┘
                                      ▲                             │
                                      │                             ▼
                                      │                 ┌───────────────────────┐     ┌───────────────────────┐
                                      └─────────────────│ BullMQ Worker Process │ ───▶│ Ethereal SMTP         │
                                        Updates status, │ (backend/src/worker.ts)│     │ nodemailer +          │
                                        previewUrl,     │ Retries + MoveToDelayed│     │ getTestMessageUrl()   │
                                        audit timeline  └───────────────────────┘     └───────────────────────┘
```

### Pacing, Timezones & Hourly Limit Guarantees
1. **UTC Conversion:** All browser-selected dates/times and quick presets (`Tomorrow`, `Tomorrow, 10:00 AM`, `Tomorrow, 11:00 AM`, `Tomorrow, 3:00 PM`) are converted to UTC ISO-8601 timestamps before calling `POST /api/emails/schedule`.
2. **Batch Spacing & Hourly Spillover (`backend/src/pacing.ts`):**
   - `delayBetweenEmailsSec` spaces consecutive recipients deterministically.
   - `hourlyLimit` checks already-scheduled/sent emails for that sender in each UTC hour bucket (`Math.floor(ms / 3_600_000)`) and automatically spills excess recipients into the next UTC hour boundary (`(bucket + 1) * 3_600_000`).
3. **Worker-Level Protection (`backend/src/worker.ts`):**
   - Configured with BullMQ `concurrency`, `limiter`, and `attempts: 5` exponential backoff (`5s` base delay).
   - Enforces atomic Redis per-sender UTC hour counters (`outbox:hourly:<sender>:<hourBucket>`). If a burst or retry exceeds the sender's hourly limit at runtime, the worker calls `job.moveToDelayed(nextHourMs, token)` and throws `DelayedError` — keeping everything inside BullMQ's delayed queue with zero polling.

---

## Project Structure

```text
.
├── docker-compose.yml            # Redis 7 with appendonly yes (AOF) & persistent volume
├── package.json                  # Root convenience scripts
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── app.ts                # Express app factory & health/API routes
│       ├── config.ts             # Environment config
│       ├── db.ts                 # Node built-in SQLite (WAL) schema & queries
│       ├── mailer.ts             # Nodemailer + auto-provisioned Ethereal transport
│       ├── pacing.ts             # UTC delay calculation, hourly bucket spillover, CSV/TXT/JSON parser
│       ├── queue.ts              # BullMQ Queue & idempotent job enqueue/cancel helpers
│       ├── redis.ts              # ioredis connection factory
│       ├── sanitize.ts           # Server-side HTML sanitization & plain-text snippet generator
│       ├── server.ts             # Standalone HTTP API process with graceful shutdown
│       ├── worker.ts             # Standalone BullMQ Worker process with SIGTERM/SIGINT handling
│       ├── routes/
│       │   ├── auth.ts           # Google & Email/Password sign-in + persistent sessions
│       │   └── emails.ts         # /api/emails & /api/jobs endpoints
│       └── tests/
│           └── scheduler.test.ts # Unit & integration tests (pacing, parsers, API, worker)
└── frontend/
    ├── .env.example
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx
        ├── api.ts
        ├── types.ts
        ├── utils/
        │   ├── date.ts
        │   └── sanitize.ts       # Native Sanitizer API + DOMPurify fallback
        └── components/
            ├── LoginScreen.tsx
            ├── Sidebar.tsx
            ├── EmailList.tsx
            ├── EmailDetail.tsx
            ├── ComposeModal.tsx
            └── SendLaterPopover.tsx
```

---

## Quick Start

### Option 1: Full-Stack Docker Deployment (Recommended)
Builds and starts **Redis (AOF)**, **Backend API**, **BullMQ Worker**, and **Frontend (Nginx)** together with shared persistent volumes (`redis_data` + `backend_data`):

```bash
docker compose up -d --build
```
- **Dashboard:** `http://localhost:8080` (set `FRONTEND_PORT=80` in `.env` or environment for port 80)
- **API:** `http://localhost:4000/api/health`
- **Redis:** `localhost:6379` (with `appendonly yes`)

To stop or inspect logs:
```bash
docker compose logs -f api worker
docker compose down
```

### Option 2: Local Development (Redis in Docker + Node Dev Servers)

#### 1. Start Redis with AOF Persistence
```bash
docker compose up -d redis
```

#### 2. Configure & Start Backend (API + Worker)
```bash
cp backend/.env.example backend/.env
npm --prefix backend install

# Run API and Worker in separate terminals (recommended to test independent restarts):
npm run dev:api
npm run dev:worker

# Or run both together:
npm run dev:backend
```

### 3. Start Frontend
```bash
cp frontend/.env.example frontend/.env
npm --prefix frontend install
npm run dev:frontend
```
Open `http://localhost:5173`.
- **Google Login:** Click **Login with Google** to sign in directly via Google OAuth 2.0 (`GET /api/auth/google/start` → `accounts.google.com` → `/api/auth/google/callback`). Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `backend/.env` with Authorized Redirect URI `http://localhost:4000/api/auth/google/callback` (or `http://localhost:8080/api/auth/google/callback` in Docker).
- **Email + Password Login:** Use `oliver.brown@domain.io` / `outbox123` (or any email/password to auto-register a demo sender).

---

## API Examples

### Schedule Emails (`POST /api/emails/schedule` or `/api/jobs/schedule`)
```bash
curl -X POST http://localhost:4000/api/emails/schedule \
  -H "Content-Type: application/json" \
  -d '{
    "fromName": "Oliver Brown",
    "fromEmail": "oliver.brown@domain.io",
    "to": ["lead1@example.com", "lead2@example.com"],
    "subject": "Product Demo Follow-up",
    "bodyHtml": "<p>Hi there, thanks for connecting with <strong>Outbox Labs</strong>!</p>",
    "scheduledAtUtc": "2026-12-03T10:00:00.000Z",
    "delayBetweenEmailsSec": 5,
    "hourlyLimit": 50
  }'
```

### List Emails (`GET /api/emails?status=scheduled|sent|failed&q=...`)
```bash
curl "http://localhost:4000/api/emails?status=scheduled&q=example.com&page=1&limit=25"
```

### Get Email Detail & Delivery Timeline (`GET /api/emails/:id`)
```bash
curl "http://localhost:4000/api/emails/<email-id>"
```

### Cancel a Delayed Email (`DELETE /api/emails/:id`) & Retry a Failed Email (`POST /api/emails/:id/retry`)
```bash
curl -X DELETE "http://localhost:4000/api/emails/<email-id>"
curl -X POST "http://localhost:4000/api/emails/<email-id>/retry"
```

---

## BullMQ & Redis Restart-Survival Verification

1. Start Redis (`docker compose up -d`), API (`npm run dev:api`), Worker (`npm run dev:worker`), and Frontend (`npm run dev:frontend`).
2. In the Dashboard, click **Compose**, add a recipient, click **Send Later**, pick a time ~2 minutes in the future, and click **Schedule**.
3. Verify the email appears under **Scheduled** with a warm orange timestamp badge.
4. **Stop the Worker (`Ctrl+C`)** and **Restart Redis (`docker compose restart redis`)** while the job is still delayed.
5. Verify the dashboard still shows the scheduled record (loaded from SQLite) and Redis AOF restores the BullMQ delayed ZSET.
6. Start the Worker again (`npm run dev:worker`). Once the target UTC timestamp arrives, the Worker automatically delivers the email via Ethereal SMTP, updates status to **Sent**, and saves the clickable **Ethereal Preview URL** in the Email Detail view.

---

## Figma Design Mapping

| Outbox Labs Figma Screen | Implementation |
| --- | --- |
| **Login Screen** | `frontend/src/components/LoginScreen.tsx` — Google sign-in CTA, `or sign up through email` divider, Email ID & Password fields with visibility toggle and post-interaction validation. |
| **Sidebar (`ONB` + Profile + Compose + CORE)** | `frontend/src/components/Sidebar.tsx` — `ONB` wordmark, `Oliver Brown` profile switcher/sign-out menu, green `Compose` CTA, and `CORE` tabs (`Scheduled`, `Sent`, `Failed / Retrying`, `Starred`) with live counts. |
| **Dashboard List Pane** | `frontend/src/components/EmailList.tsx` — Search bar, status filter dropdown, refresh button, recipient (`To: ...`), status pill badges (`Scheduled` timestamp pill / `Sent` / `Retrying` / `Failed`), subject + snippet, attachment count, and star toggle. |
| **Email Detail View** | `frontend/src/components/EmailDetail.tsx` — Back navigation, subject + status badge, sender/recipient metadata, pacing summary, sanitized HTML body, attachment cards with file sizes & download, Ethereal preview banner link, and BullMQ event timeline. |
| **Compose Modal + Send Later** | `frontend/src/components/ComposeModal.tsx` & `SendLaterPopover.tsx` — Native `<dialog>` compose modal with `From`, `To` multi-chip input + `+N` overflow badge + CSV/TXT/JSON `Upload List`, `Subject`, `Delay between 2 emails`, `Hourly Limit`, rich-text toolbar, attachment picker, and `Send Later` popover with custom date/time + `Tomorrow` presets. |
