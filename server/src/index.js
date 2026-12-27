import http from "node:http";
import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { connectDB } from "./db.js";
import { hashPassword, requireAdmin, requireAuth, signToken, verifyPassword } from "./auth.js";
import * as engine from "./engine.js";
import * as ai from "./ai.js";
import { hub } from "./hub.js";
import { Ball, ChatMessage, Match, Prediction, User } from "./models.js";
import { SlidingWindowRateLimiter } from "./rateLimit.js";
import { simulateNextBall, startDemoSimulator, stopDemoSimulator } from "./simulator.js";

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const MATCH_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
function assertValidMatchId(req, res, next) {
  if (!MATCH_ID_RE.test(req.params.id || "")) {
    return res.status(400).json({ detail: "Invalid match ID" });
  }
  next();
}

// Atomic sliding-window rate limiter: 5 chat messages per 10 seconds per user
const chatRateLimiter = new SlidingWindowRateLimiter({
  limit: config.chatRateLimitCount,
  windowMs: config.chatRateLimitWindowMs,
  getRedis: () => hub.redisPub,
});

// ---------- Health ----------
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// ---------- Auth ----------
app.post("/api/auth/signup", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const name = String(req.body?.name || "").trim();

    if (!email.includes("@") || !name || password.length < 6) {
      return res.status(400).json({ detail: "Valid name, email, and password (6+ chars) are required" });
    }
    const existing = await User.findOne({ email }).lean();
    if (existing) {
      return res.status(409).json({ detail: "An account with this email already exists" });
    }
    const passwordHash = await hashPassword(password);
    // Role is always forced to 'fan' on public signup
    const user = await User.create({ email, name, passwordHash, role: "fan" });
    const token = signToken(user);
    return res.status(201).json({
      token,
      user: { id: String(user._id), email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    return res.status(500).json({ detail: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const user = await User.findOne({ email });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ detail: "Invalid email or password" });
    }
    const token = signToken(user);
    return res.json({
      token,
      user: { id: String(user._id), email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    return res.status(500).json({ detail: err.message });
  }
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------- Matches & Replay ----------
app.get("/api/matches", asyncHandler(async (_req, res) => {
  const docs = await Match.find().sort({ updatedAt: -1 }).lean();
  const matches = await Promise.all(docs.map((m) => engine.computeScorecard(m.matchId)));
  res.json({ matches: matches.filter(Boolean) });
}));

app.get("/api/matches/:id", assertValidMatchId, asyncHandler(async (req, res) => {
  const sc = await engine.computeScorecard(req.params.id);
  if (!sc) return res.status(404).json({ detail: "Match not found" });
  res.json(sc);
}));

app.get("/api/matches/:id/balls", assertValidMatchId, asyncHandler(async (req, res) => {
  const exists = await Match.exists({ matchId: req.params.id });
  if (!exists) return res.status(404).json({ detail: "Match not found" });
  const since = Math.max(0, Number(req.query.since || 0));
  const rows = await Ball.find({ matchId: req.params.id, seq: { $gt: since } })
    .sort({ seq: 1 })
    .lean();
  res.json({ balls: rows.map(engine.serializeBall) });
}));

// ---------- Predictions & Leaderboard ----------
app.post("/api/matches/:id/predictions", assertValidMatchId, requireAuth, asyncHandler(async (req, res) => {
  const prediction = await engine.submitPrediction({
    matchId: req.params.id,
    userId: req.user.id,
    userName: req.user.name,
    innings: Number(req.body?.innings),
    over: Number(req.body?.over),
    bucket: String(req.body?.bucket || ""),
  });
  return res.status(201).json({ prediction });
}));

app.get("/api/matches/:id/predictions/me", assertValidMatchId, requireAuth, asyncHandler(async (req, res) => {
  const rows = await Prediction.find({ matchId: req.params.id, userId: req.user.id })
    .sort({ innings: -1, over: -1 })
    .limit(30)
    .lean();
  res.json({
    predictions: rows.map((p) => ({
      id: String(p._id),
      innings: p.innings,
      over: p.over,
      bucket: p.bucket,
      status: p.status,
      actualRuns: p.actualRuns,
      pointsAwarded: p.pointsAwarded,
    })),
  });
}));

app.get("/api/matches/:id/leaderboard", assertValidMatchId, asyncHandler(async (req, res) => {
  const exists = await Match.exists({ matchId: req.params.id });
  if (!exists) return res.status(404).json({ detail: "Match not found" });
  res.json({ leaderboard: await engine.getLeaderboard(req.params.id) });
}));

// ---------- Fan Chat ----------
app.get("/api/matches/:id/chat", assertValidMatchId, asyncHandler(async (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 40)));
  const rows = await ChatMessage.find({ matchId: req.params.id })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  res.json({
    messages: rows.reverse().map((r) => ({
      type: "chat",
      id: String(r._id),
      matchId: r.matchId,
      userId: String(r.userId),
      userName: r.userName,
      text: r.text,
      timestamp: new Date(r.createdAt).getTime() / 1000,
    })),
  });
}));

app.post("/api/matches/:id/chat", assertValidMatchId, requireAuth, asyncHandler(async (req, res) => {
  const matchId = req.params.id;
  const text = String(req.body?.text || "").trim().slice(0, 400);
  if (!text) {
    return res.status(400).json({ detail: "Message cannot be empty." });
  }

  const exists = await Match.exists({ matchId });
  if (!exists) return res.status(404).json({ detail: "Match not found" });

  // Atomic rate limit: 5 messages / 10 seconds
  const allowedByLimit = await chatRateLimiter.consume(req.user.id);
  if (!allowedByLimit) {
    return res.status(429).json({ detail: "Rate limit exceeded: max 5 messages per 10 seconds." });
  }

  const { allowed, reason } = await ai.moderateChatMessage(text);
  if (!allowed) {
    return res.status(422).json({ detail: reason });
  }

  const now = Date.now();
  const doc = await ChatMessage.create({
    matchId,
    userId: req.user.id,
    userName: req.user.name,
    text,
  });

  const payload = {
    type: "chat",
    id: String(doc._id),
    matchId,
    userId: req.user.id,
    userName: req.user.name,
    text,
    timestamp: now / 1000,
  };
  await hub.publish(matchId, "chat", payload);
  return res.status(201).json({ message: payload });
}));

// ---------- Ask the Match ----------
app.post("/api/matches/:id/ask", assertValidMatchId, asyncHandler(async (req, res) => {
  const question = String(req.body?.question || "").trim();
  if (!question) {
    return res.status(400).json({ detail: "Question cannot be empty." });
  }
  const sc = await engine.computeScorecard(req.params.id);
  if (!sc) return res.status(404).json({ detail: "Match not found" });
  const answer = await ai.answerMatchQuestion(question, sc);
  res.json({ answer });
}));

// ---------- Admin Simulate ----------
app.post("/api/matches/:id/simulate", assertValidMatchId, requireAdmin, async (req, res) => {
  try {
    const result = await simulateNextBall(req.params.id, req.body || null);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ detail: err.message });
  }
});

app.use((err, _req, res, _next) => {
  console.error("Unhandled route error:", err);
  res.status(err.status || 500).json({ detail: err.message || "Internal server error" });
});

// ---------- Boot ----------
const httpServer = http.createServer(app);

async function start() {
  await connectDB();
  await hub.attach(httpServer);
  startDemoSimulator();
  httpServer.listen(config.port, () => {
    console.log(`Krikbuzz server running on http://localhost:${config.port}`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

process.on("SIGTERM", () => {
  stopDemoSimulator();
  httpServer.close(() => process.exit(0));
});
