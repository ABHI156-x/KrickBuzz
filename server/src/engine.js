import { Ball, InningsSummary, Match, Prediction } from "./models.js";

const BUCKET_INDEX = { "0-5": 0, "6-10": 1, "11+": 2 };

export function runsToBucket(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(predictedBucket, actualRuns) {
  const diff = Math.abs(
    BUCKET_INDEX[predictedBucket] - BUCKET_INDEX[runsToBucket(actualRuns)]
  );
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function shouldRotateStrike(ball) {
  if (!ball) return false;
  const runsBatter = Number(ball.runsBatter || 0);
  const extras = Number(ball.extras || 0);
  if (ball.extraType === "wide") {
    const runningRuns = Math.max(0, extras - 1);
    return runningRuns % 2 === 1;
  }
  if (ball.extraType === "noball") {
    const runningRuns = runsBatter + Math.max(0, extras - 1);
    return runningRuns % 2 === 1;
  }
  return (runsBatter + extras) % 2 === 1;
}

export function calcRunRate(runs, legalBalls) {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function serializeBall(b) {
  return {
    type: "ball",
    id: String(b._id),
    matchId: b.matchId,
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ball: b.ball,
    isLegal: Boolean(b.isLegal),
    battingTeam: b.battingTeam,
    bowlingTeam: b.bowlingTeam,
    batsman: b.batsman,
    nonStriker: b.nonStriker,
    bowler: b.bowler,
    runsBatter: b.runsBatter,
    extras: b.extras,
    totalRuns: b.runsBatter + b.extras,
    extraType: b.extraType || null,
    isWicket: Boolean(b.isWicket),
    wicketType: b.wicketType || null,
    dismissedBatter: b.dismissedBatter || null,
    commentary: b.commentary || "",
    timestamp: b.createdAt ? new Date(b.createdAt).getTime() / 1000 : Date.now() / 1000,
  };
}

export function ballLabel(b) {
  if (b.isWicket) return "W";
  if (b.extraType === "wide") return b.extras > 1 ? `${b.extras}Wd` : "Wd";
  if (b.extraType === "noball") {
    const t = b.runsBatter + b.extras;
    return t > 1 ? `${t}Nb` : "Nb";
  }
  return String(b.runsBatter + b.extras);
}

export async function computeScorecard(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) return null;

  const balls = await Ball.find({ matchId }).sort({ seq: 1 }).lean();
  const inningsMap = new Map();
  const fowMap = { 1: [], 2: [] };

  for (const r of balls) {
    if (!inningsMap.has(r.innings)) {
      inningsMap.set(r.innings, {
        innings: r.innings,
        battingTeam: r.battingTeam,
        bowlingTeam: r.bowlingTeam,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        extras: 0,
        fours: 0,
        sixes: 0,
        batters: new Map(),
        bowlers: new Map(),
        recentBalls: [],
        lastBatter: r.batsman,
        lastNonStriker: r.nonStriker,
        lastBowler: r.bowler,
      });
    }
    const d = inningsMap.get(r.innings);
    const total = r.runsBatter + r.extras;
    d.runs += total;
    d.extras += r.extras;
    if (r.isLegal) d.legalBalls += 1;
    if (r.runsBatter === 4) d.fours += 1;
    if (r.runsBatter === 6) d.sixes += 1;

    if (!d.batters.has(r.batsman)) {
      d.batters.set(r.batsman, { name: r.batsman, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "not out" });
    }
    if (!d.batters.has(r.nonStriker)) {
      d.batters.set(r.nonStriker, { name: r.nonStriker, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "not out" });
    }
    const striker = d.batters.get(r.batsman);
    if (r.extraType !== "wide") striker.balls += 1;
    striker.runs += r.runsBatter;
    if (r.runsBatter === 4) striker.fours += 1;
    if (r.runsBatter === 6) striker.sixes += 1;

    if (!d.bowlers.has(r.bowler)) {
      d.bowlers.set(r.bowler, { name: r.bowler, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noballs: 0 });
    }
    const bw = d.bowlers.get(r.bowler);
    if (r.isLegal) bw.legalBalls += 1;
    bw.runs += total;
    if (r.extraType === "wide") bw.wides += 1;
    if (r.extraType === "noball") bw.noballs += 1;

    if (r.isWicket) {
      d.wickets += 1;
      const dismissed = r.dismissedBatter || r.batsman;
      if (!d.batters.has(dismissed)) {
        d.batters.set(dismissed, { name: dismissed, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: "not out" });
      }
      const db = d.batters.get(dismissed);
      db.out = true;
      const wt = r.wicketType || "out";
      if (wt === "run out") db.dismissal = "run out";
      else if (wt === "lbw") db.dismissal = `lbw b ${r.bowler}`;
      else if (wt === "bowled") db.dismissal = `b ${r.bowler}`;
      else if (wt === "stumped") db.dismissal = `st b ${r.bowler}`;
      else db.dismissal = `c sub b ${r.bowler}`;
      if (wt !== "run out") bw.wickets += 1;
      fowMap[r.innings]?.push({
        wicket: d.wickets,
        runs: d.runs,
        overs: formatOvers(d.legalBalls),
        batter: dismissed,
      });
    }

    const sb = serializeBall(r);
    d.recentBalls.push({
      seq: sb.seq,
      over: sb.over,
      ball: sb.ball,
      label: ballLabel(sb),
      isWicket: sb.isWicket,
      runsBatter: sb.runsBatter,
      extraType: sb.extraType,
    });
    d.lastBatter = r.batsman;
    d.lastNonStriker = r.nonStriker;
    d.lastBowler = r.bowler;
  }

  const inningsList = [...inningsMap.values()]
    .sort((a, b) => a.innings - b.innings)
    .map((d) => ({
      innings: d.innings,
      battingTeam: d.battingTeam,
      bowlingTeam: d.bowlingTeam,
      runs: d.runs,
      wickets: d.wickets,
      legalBalls: d.legalBalls,
      overs: formatOvers(d.legalBalls),
      runRate: calcRunRate(d.runs, d.legalBalls),
      extras: d.extras,
      fours: d.fours,
      sixes: d.sixes,
      batters: [...d.batters.values()].map((b) => ({
        ...b,
        strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0,
      })),
      bowlers: [...d.bowlers.values()].map((bw) => ({
        ...bw,
        overs: formatOvers(bw.legalBalls),
        economy: calcRunRate(bw.runs, bw.legalBalls),
      })),
      recentBalls: d.recentBalls.slice(-12),
      fallOfWickets: fowMap[d.innings] || [],
      currentStriker: d.lastBatter,
      currentNonStriker: d.lastNonStriker,
      currentBowler: d.lastBowler,
    }));

  const current =
    inningsList.find((x) => x.innings === match.innings) || {
      innings: match.innings,
      battingTeam: match.innings === 1 ? match.teamA : match.teamB,
      bowlingTeam: match.innings === 1 ? match.teamB : match.teamA,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: "0.0",
      runRate: 0,
      extras: 0,
      fours: 0,
      sixes: 0,
      batters: [],
      bowlers: [],
      recentBalls: [],
      fallOfWickets: [],
      currentStriker: null,
      currentNonStriker: null,
      currentBowler: null,
    };

  const innBalls = balls.filter((b) => b.innings === match.innings);
  const maxOver = innBalls.reduce((m, b) => Math.max(m, b.over), 0);
  const nextOverToPredict = maxOver + 1 <= match.oversLimit ? maxOver + 1 : null;

  let requiredRunRate = null;
  let runsNeeded = null;
  let ballsRemaining = null;
  if (match.innings === 2 && match.target !== null) {
    runsNeeded = Math.max(0, match.target - current.runs);
    ballsRemaining = Math.max(0, match.oversLimit * 6 - current.legalBalls);
    requiredRunRate = ballsRemaining > 0 ? calcRunRate(runsNeeded, ballsRemaining) : 0;
  }

  const summaries = await InningsSummary.find({ matchId }).sort({ innings: 1 }).lean();

  return {
    id: match.matchId,
    title: match.title,
    format: match.format,
    venue: match.venue,
    teamA: match.teamA,
    teamAShort: match.teamAShort,
    teamB: match.teamB,
    teamBShort: match.teamBShort,
    oversLimit: match.oversLimit,
    status: match.status,
    innings: match.innings,
    target: match.target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    resultText: match.resultText,
    tossText: match.tossText,
    lastSeq: balls.length ? balls[balls.length - 1].seq : 0,
    nextOverToPredict,
    current,
    inningsList,
    inningsSummaries: summaries.map((s) => ({
      innings: s.innings,
      summary: s.summary,
      highlights: s.highlights,
    })),
  };
}

export async function isOverLocked(matchId, innings, over) {
  const found = await Ball.exists({ matchId, innings, over: { $gte: over } });
  return Boolean(found);
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export async function submitPrediction({ matchId, userId, userName, innings, over, bucket }) {
  if (!Object.hasOwn(BUCKET_INDEX, bucket)) {
    throw httpError(400, "Bucket must be '0-5', '6-10', or '11+'");
  }
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw httpError(404, "Match not found");
  }
  if (match.status === "completed") {
    throw httpError(400, "Match is completed; wait for next match");
  }
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > match.oversLimit) {
    throw httpError(400, "Invalid innings or over number");
  }
  if (innings < match.innings || (await isOverLocked(matchId, innings, over))) {
    throw httpError(
      409,
      `Predictions for innings ${innings}, over ${over} are locked because the over has started.`
    );
  }

  let pred;
  try {
    pred = await Prediction.create({
      matchId,
      userId,
      userName,
      innings,
      over,
      bucket,
      status: "pending",
    });
  } catch (err) {
    if (err.code === 11000) {
      throw httpError(409, "You have already submitted a prediction for this over.");
    }
    throw err;
  }

  // Post-insert verification: if an over started concurrently during insert, roll back
  const latestMatch = await Match.findOne({ matchId }).select("innings status").lean();
  const lockedAfter =
    !latestMatch ||
    latestMatch.status === "completed" ||
    innings < latestMatch.innings ||
    (await isOverLocked(matchId, innings, over));
  if (lockedAfter) {
    await Prediction.deleteOne({ _id: pred._id }).catch(() => {});
    throw httpError(
      409,
      `Predictions for innings ${innings}, over ${over} are locked because the over has started.`
    );
  }

  return {
    id: String(pred._id),
    matchId,
    userId: String(userId),
    innings,
    over,
    bucket,
    status: "pending",
    pointsAwarded: null,
  };
}

export async function scoreCompletedOver(matchId, innings, over) {
  const pending = await Prediction.find({ matchId, innings, over, status: "pending" });
  if (!pending.length) return [];

  const agg = await Ball.aggregate([
    { $match: { matchId, innings, over } },
    { $group: { _id: null, total: { $sum: { $add: ["$runsBatter", "$extras"] } } } },
  ]);
  const actualRuns = agg[0]?.total || 0;
  const scored = [];

  for (const p of pending) {
    const pts = scorePrediction(p.bucket, actualRuns);
    p.status = "scored";
    p.actualRuns = actualRuns;
    p.pointsAwarded = pts;
    await p.save();
    scored.push({
      predictionId: String(p._id),
      userId: String(p.userId),
      innings,
      over,
      predictedBucket: p.bucket,
      actualRuns,
      actualBucket: runsToBucket(actualRuns),
      points: pts,
    });
  }
  return scored;
}

export async function getLeaderboard(matchId) {
  const rows = await Prediction.aggregate([
    { $match: { matchId } },
    {
      $group: {
        _id: "$userId",
        name: { $first: "$userName" },
        points: {
          $sum: { $cond: [{ $eq: ["$status", "scored"] }, "$pointsAwarded", 0] },
        },
        predictions: { $sum: 1 },
        scored: { $sum: { $cond: [{ $eq: ["$status", "scored"] }, 1, 0] } },
        exactHits: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$status", "scored"] }, { $eq: ["$pointsAwarded", 10] }] },
              1,
              0,
            ],
          },
        },
      },
    },
    { $sort: { points: -1, exactHits: -1, predictions: -1, name: 1 } },
    { $limit: 50 },
  ]);

  return rows.map((r, idx) => ({
    rank: idx + 1,
    userId: String(r._id),
    name: r.name,
    points: r.points,
    predictions: r.predictions,
    scored: r.scored,
    exactHits: r.exactHits,
  }));
}
