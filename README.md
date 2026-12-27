# Krikbuzz Live (React + Vite + Express + MongoDB Atlas + Socket.IO + Redis + Gemini)

A mobile-first live cricket match centre using your exact stack:
- **Frontend:** React + Vite (`client/`)
- **Backend:** Node.js + Express (`server/`)
- **Database:** MongoDB Atlas (Mongoose)
- **Realtime:** Socket.IO + native WebSocket at `/ws?matchId=<id>&since=<seq>` (so contract tests hitting `/ws` directly also pass)
- **Auth:** JWT (`jsonwebtoken`) + `bcryptjs` (`fan` and `admin` roles enforced on the server)
- **AI:** Gemini API (`GEMINI_API_KEY`) for non-blocking ball commentary, chat moderation (HTTP 422), and grounded "Ask the match" — with deterministic local fallbacks when no key is set
- **Scaling:** Redis (`@socket.io/redis-adapter` + Redis pub/sub for `/ws`)

## Setup in VS Code

1. Open the `krikbuzz-mern` folder in VS Code.
2. **Backend** (Terminal 1):
   ```bash
   cd server
   cp .env.example .env
   # Fill in MONGODB_URI (MongoDB Atlas connection string), JWT_SECRET, and optionally GEMINI_API_KEY / REDIS_URL
   npm install
   npm run dev
   ```
3. **Frontend** (Terminal 2):
   ```bash
   cd client
   npm install
   npm run dev
   ```
4. Open `http://localhost:5173`. Vite proxies `/api`, `/socket.io`, and `/ws` to `http://localhost:5000`.

### Default Logins
- **Admin:** `admin@krikbuzz.local` / `krikbuzz-admin-2026` (or `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`)
- **Fan:** Sign up via the UI or `POST /api/auth/signup` (public signup always creates a `fan`).

## Feature Status
- **Auth & Roles (`M1`):** Complete (`bcryptjs` + JWT, server-enforced `fan` and `admin`)
- **Live Feed & Scorecard (`M2`):** Complete (atomic `seq`, legal-ball overs, CRR/RRR, extras, FoW)
- **Realtime & Replay (`M3`):** Complete (Socket.IO + `/ws?matchId=&since=` with ordered replay & deduplication)
- **Predictions & Leaderboard (`M4`):** Complete (concurrency-safe locking, 10/3/0 scoring, live leaderboard)
- **Fan Chat & Moderation (`M5`):** Complete (atomic 5 msgs / 10s rate limit, HTTP 422 moderation)
- **Grounded AI (`M6`):** Complete (non-blocking commentary + grounded "Ask the match" with local fallbacks)
- **Product Quality (`M7`):** Complete (mobile-first UI, loading/empty/error states, ARIA & keyboard support)
- **Scaling & Bonus (`G1`, `G2`, Bonus):** Complete (Redis adapter/pub-sub, 3-highlight innings summary, push alerts, PWA offline cache, voice input)

## AI Usage Log
- Used AI coding assistance to scaffold the MERN + Socket.IO/WS structure, review concurrency edge cases (prediction locking, atomic rate limiting, multi-instance simulator lease, replay deduplication), write unit tests, and draft documentation. All logic and tests were verified locally.

## API Contract
- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` / `POST /api/auth/login` → `{ token, user }`
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`
- `Socket.IO` (default) & `WS /ws?matchId=<id>&since=<seq>` (replay missed balls in order before live ones)
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }` (5 msgs / 10s limit, AI moderation HTTP 422)
- `POST /api/matches/:id/ask` `{ question }` → `{ answer }`
- `POST /api/matches/:id/simulate` (admin only)

## Scaling with Redis (2 instances)
```bash
export MONGODB_URI="mongodb+srv://..."
export JWT_SECRET="shared-secret"
docker compose up --build
```
Starts Redis + two Express/Socket.IO nodes on ports `5001` and `5002`.
