import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { hub } from "../src/hub.js";
import { Ball, InningsSummary, Match } from "../src/models.js";
import { simulateNextBall } from "../src/simulator.js";

describe("MatchHub realtime replay & deduplication", () => {
  it("buffers live balls during replay, deduplicates by seq, and preserves order", async () => {
    const sent = [];
    const fakeWs = {
      readyState: 1,
      send(raw) {
        sent.push(JSON.parse(raw));
      },
    };
    const client = {
      ws: fakeWs,
      matchId: "demo-hub",
      replaying: true,
      buffer: [],
      lastSeq: 1,
    };

    hub.wsRooms.set("demo-hub", new Set([client]));
    try {
      // Simulate DB replay returning seq 2, and a live broadcast arriving for seq 2 (dup) and seq 3
      const missed = [
        { type: "ball", seq: 2, runsBatter: 4 },
      ];
      for (const b of missed) {
        if (b.seq > client.lastSeq) {
          hub._sendWs(client, b);
          client.lastSeq = b.seq;
        }
      }
      hub._broadcastWsLocal("demo-hub", { type: "ball", seq: 2, runsBatter: 4 });
      hub._broadcastWsLocal("demo-hub", { type: "ball", seq: 3, runsBatter: 6 });

      while (client.buffer.length) {
        const batch = client.buffer.splice(0, client.buffer.length);
        for (const payload of batch) {
          if (payload.type === "ball") {
            if (payload.seq <= client.lastSeq) continue;
            client.lastSeq = payload.seq;
          }
          hub._sendWs(client, payload);
        }
      }
      client.replaying = false;

      // Subsequent duplicate seq 3 should be dropped; seq 4 should pass
      hub._broadcastWsLocal("demo-hub", { type: "ball", seq: 3, runsBatter: 6 });
      hub._broadcastWsLocal("demo-hub", { type: "ball", seq: 4, runsBatter: 1 });

      assert.deepEqual(
        sent.map((m) => m.seq),
        [2, 3, 4]
      );
    } finally {
      hub.wsRooms.delete("demo-hub");
    }
  });
});

describe("simulator multi-instance lock & strike rotation", () => {
  it("prevents two instances from simulating the same match concurrently", async () => {
    const m1 = mock.method(Match, "exists", async () => ({ _id: "m1" }));
    const m2 = mock.method(Match, "findOneAndUpdate", async () => null);
    try {
      await assert.rejects(
        () => simulateNextBall("demo"),
        (err) => err.status === 409
      );
    } finally {
      m1.mock.restore();
      m2.mock.restore();
    }
  });

  it("rotates strike on wide with extra runs and handles stumped on wide", async () => {
    const baseMatch = {
      matchId: "demo",
      title: "MUM vs BLR",
      format: "T20",
      venue: "Wankhede",
      teamA: "Mumbai Strikers",
      teamAShort: "MUM",
      teamB: "Bengaluru Royals",
      teamBShort: "BLR",
      oversLimit: 20,
      status: "live",
      innings: 1,
      target: null,
      resultText: null,
      tossText: "",
      seqCounter: 1,
    };

    const existingBalls = [
      {
        _id: "b1",
        matchId: "demo",
        seq: 1,
        innings: 1,
        over: 1,
        ball: 1,
        isLegal: false,
        battingTeam: "Mumbai Strikers",
        bowlingTeam: "Bengaluru Royals",
        batsman: "R. Sharma",
        nonStriker: "I. Kishan",
        bowler: "J. Hazlewood",
        runsBatter: 0,
        extras: 2,
        extraType: "wide",
        isWicket: false,
      },
    ];

    let createdBall = null;
    let callCount = 0;
    const m1 = mock.method(Match, "exists", async () => ({ _id: "m1" }));
    const m2 = mock.method(Match, "findOneAndUpdate", async () => {
      callCount += 1;
      return callCount === 1 ? baseMatch : { ...baseMatch, seqCounter: 2 };
    });
    const m3 = mock.method(Match, "findOne", () => ({
      lean: async () => baseMatch,
    }));
    const m4 = mock.method(Match, "updateOne", async () => ({ modifiedCount: 1 }));
    const m5 = mock.method(Ball, "find", () => ({
      sort: () => ({
        lean: async () => (createdBall ? [...existingBalls, createdBall] : existingBalls),
      }),
    }));
    const m6 = mock.method(Ball, "create", async (doc) => {
      createdBall = { _id: "b2", ...doc };
      return createdBall;
    });
    const m7 = mock.method(InningsSummary, "find", () => ({
      sort: () => ({ lean: async () => [] }),
    }));

    try {
      const res = await simulateNextBall("demo", { extraType: "wide", extras: 1, isWicket: true, wicketType: "stumped" });
      // Previous ball was 2 wides (1 wide + 1 bye), so I. Kishan rotated onto strike
      assert.equal(res.ball.batsman, "I. Kishan");
      assert.equal(res.ball.nonStriker, "R. Sharma");
      assert.equal(res.ball.isWicket, true);
      assert.equal(res.ball.wicketType, "stumped");
      assert.equal(res.ball.dismissedBatter, "I. Kishan");
    } finally {
      m1.mock.restore();
      m2.mock.restore();
      m3.mock.restore();
      m4.mock.restore();
      m5.mock.restore();
      m6.mock.restore();
      m7.mock.restore();
    }
  });
});
