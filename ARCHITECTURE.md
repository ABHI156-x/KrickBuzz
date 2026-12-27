# Krikbuzz Live — Architecture

## System Diagram

```mermaid
flowchart LR
  Client["React + Vite PWA (Socket.IO / REST / SW)"] -->|HTTPS + WSS| API["Express + Socket.IO + /ws Server"]
  Sim["Auto Ball Simulator (MongoDB Lease)"] -->|Atomic seq + Ball| DB[(MongoDB Atlas)]
  API -->|Read/Write| DB
  API <-->|Pub/Sub + Rate Limit| Redis[(Redis Adapter & Lua)]
  API -->|Non-blocking Commentary, Moderation, Grounded Q&A| Gemini["Gemini API (with Local Fallbacks)"]
```

## Data Model (MongoDB / Mongoose)

- **`User`**: `email` (unique), `name`, `passwordHash` (bcrypt), `role` (`fan` | `admin`).
- **`Match`**: `matchId` (unique), teams, `oversLimit`, `status` (`live` | `completed`), `innings`, `target`, `seqCounter` (atomic per-ball sequence), `simLockOwner` / `simLockUntil` (multi-instance simulation lease).
- **`Ball`**: `matchId`, `seq` (unique per match), `innings`, `over`, `ball`, `isLegal`, `batsman`, `nonStriker`, `bowler`, `runsBatter`, `extras`, `extraType` (`wide` | `noball` | `null`), `isWicket`, `wicketType`, `dismissedBatter`, `commentary`.
- **`Prediction`**: `matchId`, `userId`, `innings`, `over`, `bucket` (`0-5` | `6-10` | `11+`), `status` (`pending` | `scored`), `actualRuns`, `pointsAwarded` — unique index on `(matchId, userId, innings, over)`.
- **`ChatMessage`**: `matchId`, `userId`, `userName`, `text`, `createdAt`.
- **`InningsSummary`**: `matchId`, `innings` (unique pair), `summary`, `highlights[]`.

## Key Flows & Design Decisions

### 1. Replay-Safe Realtime Fan-Out (`/ws` & Socket.IO)
- Every ball gets an atomic increasing integer `seq` via `Match.findOneAndUpdate({ $inc: { seqCounter: 1 } })` before broadcast.
- Reconnecting clients send `?since=<lastSeq>`. The hub queries `Ball` for `seq > since` while setting `replaying = true` and buffering any live events arriving mid-replay. Once DB replay finishes, buffered events are drained with `seq <= lastSeq` deduplication, guaranteeing ordered, zero-drop, zero-duplicate delivery.

### 2. Concurrency-Safe Prediction Locking & Rate Limiting
- **Predictions**: Unique index prevents duplicate picks per user/over, and `submitPrediction` performs a post-insert `isOverLocked` verification (rolling back if a ball for that over was committed concurrently).
- **Chat rate limit**: `SlidingWindowRateLimiter` uses an atomic Redis Lua sorted-set script (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) when Redis is connected, and a synchronous in-memory window otherwise.

### 3. Grounded AI & Non-Blocking Commentary
- Ball delivery publishes immediately using deterministic commentary, then calls Gemini asynchronously (`enrichCommentaryAsync`) to refine commentary without ever blocking the <1s live feed.
- "Ask the match" filters out-of-scope queries (weather, odds, career stats) upfront, answers common stats deterministically from the computed scorecard, and passes only serialized match facts to Gemini with a strict instruction not to invent numbers.

## Trade-offs & What Breaks First at 100,000 Fans

- **Trade-off (MongoDB aggregation vs. materialized scorecard)**: Computing scorecards from `Ball` documents guarantees exact consistency with zero drift, at the cost of O(balls) work per request (fine for T20 ~240 balls/match, cacheable in Redis at higher scale).
- **What breaks first at 100k concurrent fans**: Single-node Node.js socket fan-out and MongoDB read/connection limits. Scaling requires multiple Node instances behind a sticky-session load balancer with Redis Pub/Sub (`@socket.io/redis-adapter` + `krikbuzz:ws:*`), caching `computeScorecard` in Redis, and serving static assets via CDN.
