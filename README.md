# 🏏 Krikbuzz Live — Real-Time Cricket Platform

A full-stack, horizontally scalable real-time cricket match center built with **Next.js 16**, **Fastify**, **PostgreSQL**, **Redis Pub/Sub**, **Nginx**, and **Google Gemini 3.5 Flash-Lite**.

Designed for low-latency live sports broadcasting, Krikbuzz Live streams ball-by-ball updates over WebSockets with sequence-based replay, supports multi-match switching, provides an RBAC-protected Admin Live Scorer panel, runs over-by-over fan predictions with automated leaderboards, moderates fan chat with a two-stage regex + AI filter, and answers match questions with zero-hallucination grounded AI.

---

## Live Demo

* **Live Match Center:** https://krikbuzz-web-wlbw.onrender.com
* **Admin Live Scorer:** https://krikbuzz-web-wlbw.onrender.com/admin
* **Backend API Health:** https://krikbuzz-api-hu3w.onrender.com/api/health

> *Hosted on Render Free Tier ? the first load after 15 minutes of inactivity may take ~30?50 seconds while the backend and frontend wake up.*

---

## Table of Contents

- [System Architecture](#system-architecture)
- [Real-Time Data Flow](#real-time-data-flow)
- [Core Features](#core-features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Installation & Local Setup](#installation--local-setup)
- [Multi-Instance Scaling Setup (Nginx + Redis Pub/Sub)](#multi-instance-scaling-setup-nginx--redis-pubsub)
- [API & WebSocket Reference](#api--websocket-reference)
- [Automated Testing](#automated-testing)
- [Troubleshooting](#troubleshooting)

---

## System Architecture

```text
                       +-----------------------------+
                       |     Next.js 16 Frontend     |
                       |  Live Viewer (/) & /admin   |
                       +--------------+--------------+
                                      |
                             HTTP & WebSocket (/ws)
                                      |
                                      v
                       +-----------------------------+
                       |     Nginx Reverse Proxy     |
                       |   Round-Robin + WS Upgrade  |
                       +------+---------------+------+
                              |               |
                 +------------+               +------------+
                 v                                         v
     +-----------------------+                 +-----------------------+
     |  Fastify API (api-1)  |                 |  Fastify API (api-2)  |
     |  Port 4001            |                 |  Port 4002            |
     |  WS Hub + Simulator   |                 |  Stateless WS Hub     |
     +---+-------+-------+---+                 +---+-------+-------+---+
         |       |       |                         |       |       |
         +-------+-------+------------+------------+-------+-------+
                 |                    |                    |
                 v                    v                    v
        +----------------+   +-----------------+   +--------------------+
        |   PostgreSQL   |   |      Redis      |   |  Gemini 3.5        |
        |  - matches     |   |  - Pub/Sub      |   |  Flash-Lite API    |
        |  - balls       |   |    (match:*)    |   |  - Ball Commentary |
        |  - users       |   |  - Chat Rate    |   |  - Innings Summary |
        |  - predictions |   |    Limiting     |   |  - Grounded Q&A    |
        |  - chat_msgs   |   |    (5 / 10s)    |   |  - Chat Moderation |
        +----------------+   +-----------------+   +--------------------+
```

---

## Real-Time Data Flow

1. **Event Ingestion:** A ball delivery is generated either by the automated T5 Demo Simulator (`api-1`) or manually by an Admin via `POST /api/admin/matches/:id/balls`.
2. **ACID Persistence:** The delivery is committed to PostgreSQL inside a row-locked transaction (`SELECT ... FOR UPDATE`) with a monotonically increasing `seq` number per match.
3. **Cross-Instance Fan-Out:** The scorecard is recomputed and published to Redis Pub/Sub (`match:<matchId>`). Every Fastify instance subscribed to `match:*` broadcasts the event to its locally connected WebSocket clients.
4. **Async Enrichment (Non-Blocking):** Ball commentary, over-completion prediction scoring, and innings summaries run asynchronously after the ball is broadcast—updating clients in real time via `commentary_update`, `leaderboard_update`, and `innings_summary` WebSocket events.
5. **Gapless Reconnect:** Clients track `lastSeq` and reconnect to `/ws?matchId=<id>&since=<seq>` to replay any missed balls without duplicates.

---

## Core Features

- **Live WebSocket Match Center:** Auto-reconnecting WebSockets with sequence replay, live runs/wickets/overs/CRR/extras scoreboard, and a recent-12-balls strip.
- **Multi-Match Switching:** Viewers can switch seamlessly between the always-live automated demo match and any newly created admin matches via the top match bar.
- **RBAC Admin Live Scorer (`/admin`):** JWT + role-protected dashboard (`role: "admin"`) to create new matches and score legal runs (`0, 1, 2, 3, 4, 6`), extras (`Wide`, `No Ball`), and wickets (`Caught`, `Bowled`, `LBW`, `Run Out`, `Stumped`).
- **Over Predictions & Live Leaderboard:** Authenticated fans predict upcoming over run buckets (`0-5`, `6-10`, `11+`). Completing an over automatically scores predictions (`+10 pts` exact, `+3 pts` adjacent) and pushes leaderboard updates.
- **Two-Stage Moderated Fan Chat:** Redis sliding-window rate limiting (`5 messages / 10s`) combined with a local regex profanity/Hinglish filter and Gemini AI moderation.
- **Grounded AI ("Ask the Match"):** Answers natural-language questions strictly from live match state and refuses out-of-scope trivia to prevent hallucinations.
- **Horizontal Scaling Ready:** Verified round-robin load balancing and WebSocket proxying across multiple Fastify instances behind Nginx.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Next.js 16.5 (App Router, Turbopack), React, TypeScript, Tailwind CSS |
| **Backend** | Node.js 20+, Fastify, `ws` (WebSockets), Zod, JWT (`jsonwebtoken`), `bcryptjs` |
| **Database & Cache** | PostgreSQL 16 (`pg`), Redis 7 (`ioredis`) |
| **AI Integration** | Google Gemini API (`gemini-3.5-flash-lite`) |
| **Infrastructure** | Docker Compose, Nginx (`nginx:alpine`) |
| **Testing** | Vitest |

---

## Project Structure

```text
krikbuzz-live-cricket/
├── apps/
│   ├── api/
│   │   ├── scripts/
│   │   │   ├── test-gemini.mjs          # Gemini API connectivity diagnostic
│   │   │   └── test-scaling.mjs         # Automated Nginx + Redis Pub/Sub scaling test
│   │   └── src/
│   │       ├── db/                      # PostgreSQL pool & schema initialization/seeding
│   │       ├── middleware/              # JWT auth & RBAC guards
│   │       ├── routes/                  # auth, matches, predictions, chat, ai, admin
│   │       ├── services/
│   │       │   ├── __tests__/           # Vitest unit tests (scorecard, moderation)
│   │       │   ├── ai.ts                # Commentary, innings summaries, grounded Q&A
│   │       │   ├── moderation.ts        # Local regex + Gemini chat moderation
│   │       │   ├── predictions.ts       # Over-locking & automated scoring
│   │       │   ├── redis.ts             # Pub/Sub & rate limiter
│   │       │   ├── scorecard.ts         # Cricket scorecard math engine
│   │       │   └── simulator.ts         # Always-live T5 demo simulator
│   │       ├── ws/hub.ts                # WebSocket server & Redis subscriber
│   │       └── index.ts                 # Fastify bootstrap (PORT, INSTANCE_ID, ENABLE_SIMULATOR)
│   └── web/
│       └── src/
│           ├── app/
│           │   ├── page.tsx             # Live Match Center viewer
│           │   └── admin/page.tsx       # RBAC Admin Live Scorer panel
│           ├── components/
│           │   └── MatchCenter.tsx      # Scoreboard, match switcher, chat, predictions, AI Q&A
│           └── lib/api.ts               # Typed API client & interfaces
├── nginx/
│   └── nginx.conf                       # Round-robin upstream & WebSocket proxy config
├── docker-compose.yml                   # PostgreSQL & Redis services
├── docker-compose.scale.yml             # Nginx load balancer container
└── .env                                 # Root backend environment variables
```

---

## Prerequisites

- **Node.js** `v20+` and **npm**
- **Docker Desktop** (running)
- **Google AI Studio API Key** for `gemini-3.5-flash-lite`

---

## Installation & Local Setup

### 1. Clone the Repository

```bash
git clone <your-repo-url>
cd krikbuzz-live-cricket
```

### 2. Configure Environment Variables

Create a root `.env` file (no spaces around `=`):

```env
DATABASE_URL=postgres://postgres:postgres@localhost:5432/krikbuzz
REDIS_URL=redis://localhost:6379
JWT_SECRET=replace-with-a-strong-random-secret
GEMINI_API_KEY=your-google-ai-studio-key
PORT=4000
```

Create `apps/web/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_WS_URL=ws://localhost:4000/ws
```

### 3. Start PostgreSQL and Redis

```bash
docker compose up -d postgres redis
docker compose ps
```

Ensure both `postgres` and `redis` report **`Up (healthy)`**.

### 4. Install Dependencies & Start Both Servers

Open **two terminals**:

**Terminal 1 — Backend API (`http://localhost:4000`):**
```bash
cd apps/api
npm install
npm run dev
```

**Terminal 2 — Next.js Frontend (`http://localhost:3000`):**
```bash
cd apps/web
npm install
npm run dev
```

### 5. Access the Application

- **Live Match Viewer:** `http://localhost:3000`
- **Admin Live Scorer:** `http://localhost:3000/admin` *(sign in with the seeded `admin@krikbuzz.live` credentials defined in `apps/api/src/db/init.ts`)*

---

## Multi-Instance Scaling Setup (Nginx + Redis Pub/Sub)

Verify horizontal scaling with two Fastify instances behind Nginx (port `8080`), where only `api-1` runs the simulator and `api-2` stays stateless:

### 1. Start Two API Instances

Stop any single instance on port `4000`, then run:

**Terminal A (`api-1` on port `4001`, simulator ON):**
```powershell
cd apps/api
$env:PORT="4001"; $env:INSTANCE_ID="api-1"; $env:ENABLE_SIMULATOR="true"
npm run dev
```

**Terminal B (`api-2` on port `4002`, simulator OFF):**
```powershell
cd apps/api
$env:PORT="4002"; $env:INSTANCE_ID="api-2"; $env:ENABLE_SIMULATOR="false"
npm run dev
```

### 2. Start Nginx & Run the Automated Verification Script

**Terminal C:**
```powershell
docker compose -f docker-compose.scale.yml up -d
cd apps/api
node scripts/test-scaling.mjs
```

**Expected Output:**
```text
1. Nginx Load Balancing: PASS api-1(hdr=api-1) -> ... -> api-2(hdr=api-2)
2. Cross-Instance Redis Pub/Sub (api-1 -> api-2): PASS (received seq #... at ...)
3. WebSocket via Nginx Proxy (:8080): PASS (received seq #... at ...)
```

*(Optional: To route the Next.js frontend through Nginx, update `apps/web/.env.local` to `http://localhost:8080` and `ws://localhost:8080/ws` and restart `npm run dev`.)*

To stop Nginx when returning to single-instance dev:
```bash
docker compose -f docker-compose.scale.yml down
```

---

## API & WebSocket Reference

### System & Auth

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Health check returning `{ status, instance, simulator }` + `X-Instance-Id` header |
| `POST` | `/api/auth/signup` | Public | Register a new fan account (`{ name, email, password }`) |
| `POST` | `/api/auth/login` | Public | Authenticate fan or admin (`{ email, password }`) and receive JWT |

### Matches, Predictions, Chat & AI

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/matches/live` | Public | List all active live matches for the frontend match switcher |
| `GET` | `/api/matches/:id/scorecard` | Public | Current match metadata and computed scorecard (runs, wickets, overs, CRR, extras) |
| `GET` | `/api/matches/:id/balls?since=0` | Public | Ordered ball-by-ball history for initial hydration or replay |
| `GET` | `/api/matches/:id/summaries` | Public | Recent AI-generated innings summaries |
| `GET` | `/api/matches/:id/leaderboard` | Public | Top prediction leaderboard for the match |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | Lock an upcoming over prediction (`{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }`) |
| `GET` | `/api/matches/:id/chat` | Public | Fetch recent moderated chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | Send a chat message (`{ text }`) — rate-limited (`5/10s`) and AI-moderated |
| `POST` | `/api/matches/:id/ask` | Public | Grounded AI match Q&A (`{ question }`) — returns `{ answer, grounded }` |

### Admin Live Scorer (RBAC)

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/matches` | Admin JWT | List all matches for the admin scoring dropdown |
| `POST` | `/api/admin/matches` | Admin JWT | Create a new live match (`{ team_a, team_b, id? }`) |
| `POST` | `/api/admin/matches/:id/balls` | Admin JWT | Score a ball manually (`{ batsman, bowler, runs_off_bat, extras_runs, extra_type, is_wicket, wicket_type }`) and broadcast live |

### WebSocket Stream

Connect to:
```text
ws://localhost:4000/ws?matchId=demo&since=0
```
*(Or `ws://localhost:8080/ws?matchId=demo&since=0` when running behind Nginx.)*

**Server-to-Client Event Types:**
- `ball` — New delivery payload + updated `scorecard`
- `commentary_update` — Async Gemini commentary for a previously broadcast `seq`
- `chat` — Approved fan chat message
- `leaderboard_update` — Recalculated standings after an over completes
- `innings_summary` — AI summary generated at the end of an innings

---

## Automated Testing

Run the **Vitest** unit test suite (covers cricket scorecard calculations, illegal deliveries, multi-innings isolation, and local chat moderation):

```bash
cd apps/api
npm test
```

Run the Gemini API diagnostic script (verifies `.env` loading and `gemini-3.5-flash-lite` connectivity):

```bash
cd apps/api
node scripts/test-gemini.mjs
```

---

## Troubleshooting

- **`ECONNREFUSED` on `5432` or `6379`:** Start Docker Desktop and run `docker compose up -d postgres redis` before starting `apps/api`.
- **`TypeError: Failed to fetch` on `localhost:3000`:** Ensure `apps/api` is running on the same port configured in `apps/web/.env.local`.
- **Nginx container exits immediately on Windows:** Ensure `nginx/nginx.conf` is saved as **UTF-8 without BOM** (PowerShell `Set-Content -Encoding UTF8` adds a BOM that breaks Nginx config parsing).
- **Gemini returns `404` or hits local fallback:** Verify `GEMINI_API_KEY` in the root `.env` file has no spaces around `=`, uses `gemini-3.5-flash-lite`, and restart `npm run dev` in `apps/api` after editing `.env`.