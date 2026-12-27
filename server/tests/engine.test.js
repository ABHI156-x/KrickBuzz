import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  ballLabel,
  calcRunRate,
  computeScorecard,
  formatOvers,
  getLeaderboard,
  runsToBucket,
  scoreCompletedOver,
  scorePrediction,
  serializeBall,
  shouldRotateStrike,
  submitPrediction,
} from "../src/engine.js";
import { Ball, InningsSummary, Match, Prediction } from "../src/models.js";

describe("engine helpers", () => {
  it("maps runs to prediction buckets", () => {
    assert.equal(runsToBucket(0), "0-5");
    assert.equal(runsToBucket(5), "0-5");
    assert.equal(runsToBucket(6), "6-10");
    assert.equal(runsToBucket(10), "6-10");
    assert.equal(runsToBucket(11), "11+");
    assert.equal(runsToBucket(24), "11+");
  });

  it("scores predictions with 10 exact, 3 adjacent, 0 otherwise", () => {
    assert.equal(scorePrediction("0-5", 3), 10);
    assert.equal(scorePrediction("0-5", 8), 3);
    assert.equal(scorePrediction("0-5", 15), 0);
    assert.equal(scorePrediction("6-10", 2), 3);
    assert.equal(scorePrediction("6-10", 12), 3);
    assert.equal(scorePrediction("11+", 14), 10);
  });

  it("formats overs and run rate", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(6), "1.0");
    assert.equal(formatOvers(14), "2.2");
    assert.equal(calcRunRate(0, 0), 0);
    assert.equal(calcRunRate(36, 24), 9);
  });

  it("computes strike rotation accurately including extras", () => {
    assert.equal(shouldRotateStrike({ runsBatter: 1, extras: 0, extraType: null }), true);
    assert.equal(shouldRotateStrike({ runsBatter: 4, extras: 0, extraType: null }), false);
    assert.equal(shouldRotateStrike({ runsBatter: 0, extras: 1, extraType: null }), true); // 1 bye/leg-bye
    assert.equal(shouldRotateStrike({ runsBatter: 0, extras: 1, extraType: "wide" }), false); // 1 wide, 0 running
    assert.equal(shouldRotateStrike({ runsBatter: 0, extras: 2, extraType: "wide" }), true); // 1 wide + 1 bye
    assert.equal(shouldRotateStrike({ runsBatter: 0, extras: 1, extraType: "noball" }), false); // 1 nb, 0 running
    assert.equal(shouldRotateStrike({ runsBatter: 1, extras: 1, extraType: "noball" }), true); // 1 nb + 1 batter run
    assert.equal(shouldRotateStrike({ runsBatter: 2, extras: 1, extraType: "noball" }), false);
  });

  it("formats ball labels for wickets, extras, and runs", () => {
    assert.equal(ballLabel({ isWicket: true, runsBatter: 0, extras: 0 }), "W");
    assert.equal(ballLabel({ isWicket: false, extraType: "wide", extras: 1, runsBatter: 0 }), "Wd");
    assert.equal(ballLabel({ isWicket: false, extraType: "wide", extras: 2, runsBatter: 0 }), "2Wd");
    assert.equal(ballLabel({ isWicket: false, extraType: "noball", extras: 1, runsBatter: 0 }), "Nb");
    assert.equal(ballLabel({ isWicket: false, extraType: "noball", extras: 1, runsBatter: 4 }), "5Nb");
    assert.equal(ballLabel({ isWicket: false, extraType: null, extras: 0, runsBatter: 6 }), "6");
  });

  it("serializes ball documents cleanly", () => {
    const out = serializeBall({
      _id: "abc123",
      matchId: "demo",
      seq: 1,
      innings: 1,
      over: 1,
      ball: 1,
      isLegal: true,
      battingTeam: "Mumbai Strikers",
      bowlingTeam: "Bengaluru Royals",
      batsman: "R. Sharma",
      nonStriker: "I. Kishan",
      bowler: "J. Hazlewood",
      runsBatter: 4,
      extras: 0,
      isWicket: false,
    });
    assert.equal(out.type, "ball");
    assert.equal(out.id, "abc123");
    assert.equal(out.totalRuns, 4);
    assert.equal(out.extraType, null);
  });
});

describe("prediction locking & concurrency", () => {
  it("rejects simultaneous duplicate predictions with 409", async () => {
    const created = new Set();
    const m1 = mock.method(Match, "findOne", () => ({
      select: () => ({ lean: async () => ({ innings: 1, status: "live" }) }),
      lean: async () => ({ matchId: "demo", status: "live", innings: 1, oversLimit: 20 }),
    }));
    const m2 = mock.method(Ball, "exists", async () => null);
    const m3 = mock.method(Prediction, "create", async (doc) => {
      const key = `${doc.matchId}:${doc.userId}:${doc.innings}:${doc.over}`;
      if (created.has(key)) {
        const err = new Error("dup");
        err.code = 11000;
        throw err;
      }
      created.add(key);
      return { _id: "pred1", ...doc };
    });

    try {
      const results = await Promise.allSettled([
        submitPrediction({ matchId: "demo", userId: "u1", userName: "Fan", innings: 1, over: 2, bucket: "6-10" }),
        submitPrediction({ matchId: "demo", userId: "u1", userName: "Fan", innings: 1, over: 2, bucket: "11+" }),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      assert.equal(ok.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(rejected[0].reason.status, 409);
    } finally {
      m1.mock.restore();
      m2.mock.restore();
      m3.mock.restore();
    }
  });

  it("rolls back prediction if over starts concurrently during insert", async () => {
    let overStarted = false;
    let deletedId = null;

    const m1 = mock.method(Match, "findOne", () => ({
      select: () => ({ lean: async () => ({ innings: 1, status: "live" }) }),
      lean: async () => ({ matchId: "demo", status: "live", innings: 1, oversLimit: 20 }),
    }));
    const m2 = mock.method(Ball, "exists", async () => (overStarted ? { _id: "b1" } : null));
    const m3 = mock.method(Prediction, "create", async (doc) => {
      // Simulate a ball being bowled for this over right as insert happens
      overStarted = true;
      return { _id: "pred-race", ...doc };
    });
    const m4 = mock.method(Prediction, "deleteOne", async (q) => {
      deletedId = q._id;
      return { deletedCount: 1 };
    });

    try {
      await assert.rejects(
        () => submitPrediction({ matchId: "demo", userId: "u2", userName: "Fan2", innings: 1, over: 3, bucket: "0-5" }),
        (err) => err.status === 409
      );
      assert.equal(deletedId, "pred-race");
    } finally {
      m1.mock.restore();
      m2.mock.restore();
      m3.mock.restore();
      m4.mock.restore();
    }
  });

  it("rejects past innings and invalid inputs", async () => {
    const m1 = mock.method(Match, "findOne", () => ({
      lean: async () => ({ matchId: "demo", status: "live", innings: 2, oversLimit: 20 }),
    }));
    try {
      await assert.rejects(
        () => submitPrediction({ matchId: "demo", userId: "u1", userName: "Fan", innings: 1, over: 5, bucket: "0-5" }),
        (err) => err.status === 409
      );
      await assert.rejects(
        () => submitPrediction({ matchId: "demo", userId: "u1", userName: "Fan", innings: 2, over: 21, bucket: "0-5" }),
        (err) => err.status === 400
      );
      await assert.rejects(
        () => submitPrediction({ matchId: "demo", userId: "u1", userName: "Fan", innings: 2, over: 1, bucket: "bad" }),
        (err) => err.status === 400
      );
    } finally {
      m1.mock.restore();
    }
  });
});

describe("scorecard & leaderboard calculations", () => {
  it("computes batter, bowler, extras, and fall-of-wickets accurately", async () => {
    const sampleBalls = [
      { _id: "1", matchId: "demo", seq: 1, innings: 1, over: 1, ball: 1, isLegal: true, battingTeam: "A", bowlingTeam: "B", batsman: "Bat1", nonStriker: "Bat2", bowler: "Bowl1", runsBatter: 4, extras: 0, extraType: null, isWicket: false },
      { _id: "2", matchId: "demo", seq: 2, innings: 1, over: 1, ball: 2, isLegal: false, battingTeam: "A", bowlingTeam: "B", batsman: "Bat1", nonStriker: "Bat2", bowler: "Bowl1", runsBatter: 0, extras: 1, extraType: "wide", isWicket: false },
      { _id: "3", matchId: "demo", seq: 3, innings: 1, over: 1, ball: 2, isLegal: true, battingTeam: "A", bowlingTeam: "B", batsman: "Bat1", nonStriker: "Bat2", bowler: "Bowl1", runsBatter: 0, extras: 0, extraType: null, isWicket: true, wicketType: "run out", dismissedBatter: "Bat2" },
    ];
    const m1 = mock.method(Match, "findOne", () => ({
      lean: async () => ({ matchId: "demo", title: "A vs B", format: "T20", venue: "V", teamA: "A", teamAShort: "A", teamB: "B", teamBShort: "B", oversLimit: 20, status: "live", innings: 1, target: null, resultText: null, tossText: "" }),
    }));
    const m2 = mock.method(Ball, "find", () => ({
      sort: () => ({ lean: async () => sampleBalls }),
    }));
    const m3 = mock.method(InningsSummary, "find", () => ({
      sort: () => ({ lean: async () => [] }),
    }));

    try {
      const sc = await computeScorecard("demo");
      assert.equal(sc.current.runs, 5);
      assert.equal(sc.current.wickets, 1);
      assert.equal(sc.current.legalBalls, 2);
      assert.equal(sc.current.extras, 1);
      assert.equal(sc.current.fallOfWickets.length, 1);
      assert.equal(sc.current.fallOfWickets[0].batter, "Bat2");

      const bat1 = sc.current.batters.find((b) => b.name === "Bat1");
      assert.equal(bat1.runs, 4);
      assert.equal(bat1.balls, 2); // wide does not count as ball faced
      assert.equal(bat1.strikeRate, 200);

      const bowl1 = sc.current.bowlers.find((b) => b.name === "Bowl1");
      assert.equal(bowl1.wickets, 0); // run out does not credit bowler
      assert.equal(bowl1.wides, 1);
      assert.equal(bowl1.runs, 5);
    } finally {
      m1.mock.restore();
      m2.mock.restore();
      m3.mock.restore();
    }
  });

  it("scores completed overs once and ranks leaderboard ties", async () => {
    const pendingDocs = [
      { _id: "p1", userId: "u1", bucket: "6-10", status: "pending", async save() { this.saved = true; } },
      { _id: "p2", userId: "u2", bucket: "0-5", status: "pending", async save() { this.saved = true; } },
    ];
    pendingDocs[0].save = async function () {};
    pendingDocs[1].save = async function () {};

    const m1 = mock.method(Prediction, "find", async (q) => {
      assert.equal(q.status, "pending");
      return pendingDocs;
    });
    const m2 = mock.method(Ball, "aggregate", async () => [{ _id: null, total: 8 }]);
    const m3 = mock.method(Prediction, "aggregate", async () => [
      { _id: "u1", name: "Alice", points: 10, predictions: 2, scored: 1, exactHits: 1 },
      { _id: "u2", name: "Bob", points: 10, predictions: 2, scored: 1, exactHits: 0 },
    ]);

    try {
      const scored = await scoreCompletedOver("demo", 1, 1);
      assert.equal(scored.length, 2);
      assert.equal(scored[0].points, 10);
      assert.equal(scored[1].points, 3);
      assert.equal(pendingDocs[0].status, "scored");

      const lb = await getLeaderboard("demo");
      assert.equal(lb[0].rank, 1);
      assert.equal(lb[0].name, "Alice");
      assert.equal(lb[1].rank, 2);
    } finally {
      m1.mock.restore();
      m2.mock.restore();
      m3.mock.restore();
    }
  });
});
