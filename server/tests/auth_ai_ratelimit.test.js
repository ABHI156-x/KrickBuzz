import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { config } from "../src/config.js";
import { requireAdmin, requireAuth, signToken } from "../src/auth.js";
import { User } from "../src/models.js";
import * as ai from "../src/ai.js";
import { SlidingWindowRateLimiter } from "../src/rateLimit.js";

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
}

describe("auth middleware", () => {
  it("rejects missing, invalid, and expired JWTs", async () => {
    const res1 = mockRes();
    let called = false;
    await requireAuth({ headers: {} }, res1, () => { called = true; });
    assert.equal(res1.statusCode, 401);
    assert.equal(called, false);

    const res2 = mockRes();
    await requireAuth({ headers: { authorization: "Bearer not-a-jwt" } }, res2, () => { called = true; });
    assert.equal(res2.statusCode, 401);
    assert.equal(called, false);

    const expired = jwt.sign({ sub: "u1" }, config.jwtSecret, { expiresIn: -10 });
    const res3 = mockRes();
    await requireAuth({ headers: { authorization: `Bearer ${expired}` } }, res3, () => { called = true; });
    assert.equal(res3.statusCode, 401);
    assert.equal(called, false);
  });

  it("enforces admin role on requireAdmin", async () => {
    const fanUser = { _id: "u1", email: "fan@test.com", name: "Fan", role: "fan" };
    const adminUser = { _id: "u2", email: "admin@test.com", name: "Admin", role: "admin" };
    const m = mock.method(User, "findById", (id) => ({
      select: () => ({
        lean: async () => (id === "u2" ? adminUser : fanUser),
      }),
    }));

    try {
      const fanToken = signToken(fanUser);
      const resFan = mockRes();
      let adminNext = false;
      await requireAdmin({ headers: { authorization: `Bearer ${fanToken}` } }, resFan, () => {
        adminNext = true;
      });
      assert.equal(resFan.statusCode, 403);
      assert.equal(adminNext, false);

      const adminToken = signToken(adminUser);
      const resAdmin = mockRes();
      await requireAdmin({ headers: { authorization: `Bearer ${adminToken}` } }, resAdmin, () => {
        adminNext = true;
      });
      assert.equal(adminNext, true);
    } finally {
      m.mock.restore();
    }
  });
});

describe("AI commentary, moderation & Ask the Match", () => {
  it("falls back to local commentary when Gemini fails", async () => {
    const prevKey = config.geminiApiKey;
    config.geminiApiKey = "fake-key";
    const m = mock.method(globalThis, "fetch", async () => {
      throw new Error("network down");
    });
    try {
      const line = await ai.generateCommentary(
        { bowler: "J. Bumrah", batsman: "V. Kohli", over: 1, ball: 1, runsBatter: 6, extras: 0, extraType: null, isWicket: false },
        { allowRemote: true }
      );
      assert.equal(line, "SIX! V. Kohli clears the rope off J. Bumrah.");
    } finally {
      config.geminiApiKey = prevKey;
      m.mock.restore();
    }
  });

  it("refuses out-of-scope questions and answers grounded stats", async () => {
    const scorecard = {
      title: "MUM vs BLR",
      innings: 1,
      target: null,
      runsNeeded: null,
      ballsRemaining: null,
      requiredRunRate: null,
      current: { battingTeam: "MUM", runs: 42, wickets: 1, legalBalls: 24, overs: "4.0", runRate: 10.5, extras: 2 },
      inningsList: [
        {
          battingTeam: "MUM",
          bowlingTeam: "BLR",
          fours: 5,
          sixes: 2,
          extras: 2,
          batters: [{ name: "R. Sharma", runs: 28, balls: 15, fours: 3, sixes: 2, strikeRate: 186.7, dismissal: "not out" }],
          bowlers: [{ name: "J. Hazlewood", overs: "2.0", runs: 18, wickets: 1, economy: 9.0, wides: 1, noballs: 0 }],
        },
      ],
    };

    const oos = await ai.answerMatchQuestion("What is the weather forecast?", scorecard);
    assert.match(oos, /can't answer that from the stored match data/i);

    const topScorer = await ai.answerMatchQuestion("Who is the top scorer?", scorecard);
    assert.match(topScorer, /R\. Sharma.*28 runs/);

    const unknown = await ai.answerMatchQuestion("Tell me a joke about cricket", scorecard);
    assert.match(unknown, /can't answer that from the stored match data/i);
  });

  it("blocks abusive chat and empty messages", async () => {
    assert.equal((await ai.moderateChatMessage("   ")).allowed, false);
    assert.equal((await ai.moderateChatMessage("you idiot")).allowed, false);
    assert.equal((await ai.moderateChatMessage("What a six!")).allowed, true);
  });
});

describe("atomic chat rate limiter", () => {
  it("enforces limit atomically under concurrent bursts", async () => {
    const limiter = new SlidingWindowRateLimiter({ limit: 5, windowMs: 10_000 });
    const now = 1_000_000;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => limiter.consume("user-1", now))
    );
    const allowedCount = results.filter(Boolean).length;
    assert.equal(allowedCount, 5);
  });

  it("uses Redis Lua script when Redis client is open", async () => {
    let evalCalls = 0;
    const fakeRedis = {
      isOpen: true,
      async eval(_script, _opts) {
        evalCalls += 1;
        return evalCalls <= 5 ? 1 : 0;
      },
    };
    const limiter = new SlidingWindowRateLimiter({
      limit: 5,
      windowMs: 10_000,
      getRedis: () => fakeRedis,
    });
    const results = await Promise.all(
      Array.from({ length: 7 }, () => limiter.consume("user-redis", 2_000_000))
    );
    assert.equal(evalCalls, 7);
    assert.equal(results.filter(Boolean).length, 5);
  });
});
