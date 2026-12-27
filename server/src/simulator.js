import crypto from "node:crypto";
import { config } from "./config.js";
import * as ai from "./ai.js";
import * as engine from "./engine.js";
import { hub } from "./hub.js";
import { Ball, InningsSummary, Match, Prediction } from "./models.js";

const INSTANCE_ID = crypto.randomUUID();
const SIM_LOCK_TTL_MS = 10_000;

const SQUADS = {
  "Mumbai Strikers": [
    "R. Sharma", "I. Kishan", "S. Yadav", "T. Varma", "H. Pandya",
    "N. Dhir", "R. Jadeja", "D. Chahar", "J. Bumrah", "T. Boult", "K. Sharma",
  ],
  "Bengaluru Royals": [
    "V. Kohli", "P. Salt", "R. Patidar", "G. Maxwell", "L. Livingstone",
    "J. Sharma", "K. Pandya", "B. Kumar", "Y. Dayal", "J. Hazlewood", "S. Sharma",
  ],
};

const BOWLERS = {
  "Mumbai Strikers": ["J. Bumrah", "T. Boult", "H. Pandya", "D. Chahar", "R. Jadeja", "K. Sharma"],
  "Bengaluru Royals": ["J. Hazlewood", "B. Kumar", "Y. Dayal", "K. Pandya", "G. Maxwell", "S. Sharma"],
};

function pickRandomDelivery() {
  const r = Math.random();
  if (r < 0.28) return { runsBatter: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.6) return { runsBatter: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.72) return { runsBatter: 2, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.75) return { runsBatter: 3, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.85) return { runsBatter: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.9) return { runsBatter: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, wicketType: null };
  if (r < 0.94) return { runsBatter: 0, extras: 1, extraType: "wide", isLegal: false, isWicket: false, wicketType: null };
  if (r < 0.96) {
    const opts = [0, 1, 4];
    return { runsBatter: opts[Math.floor(Math.random() * opts.length)], extras: 1, extraType: "noball", isLegal: false, isWicket: false, wicketType: null };
  }
  const wTypes = ["caught", "bowled", "lbw", "caught", "run out"];
  return { runsBatter: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, wicketType: wTypes[Math.floor(Math.random() * wTypes.length)] };
}

function buildDeliveryFromOverride(override) {
  const isWicket = Boolean(override.isWicket);
  if (override.extraType === "wide") {
    return {
      runsBatter: 0,
      extras: Math.max(1, Number(override.extras || 1)),
      extraType: "wide",
      isLegal: false,
      isWicket,
      wicketType: override.wicketType || (isWicket ? "stumped" : null),
      dismissedBatter: override.dismissedBatter || null,
    };
  }
  if (override.extraType === "noball") {
    return {
      runsBatter: Math.max(0, Number(override.runs || 0)),
      extras: Math.max(1, Number(override.extras || 1)),
      extraType: "noball",
      isLegal: false,
      isWicket,
      wicketType: override.wicketType || (isWicket ? "run out" : null),
      dismissedBatter: override.dismissedBatter || null,
    };
  }
  return {
    runsBatter: Math.max(0, Number(override.runs || 0)),
    extras: Math.max(0, Number(override.extras || 0)),
    extraType: null,
    isLegal: true,
    isWicket,
    wicketType: override.wicketType || (isWicket ? "caught" : null),
    dismissedBatter: override.dismissedBatter || null,
  };
}

async function resetMatch(matchId) {
  await Promise.all([
    Ball.deleteMany({ matchId }),
    Prediction.deleteMany({ matchId }),
    InningsSummary.deleteMany({ matchId }),
  ]);
  await Match.updateOne(
    { matchId },
    { $set: { status: "live", innings: 1, target: null, resultText: null, seqCounter: 0 } }
  );
  await hub.publish(matchId, "match_reset", { type: "match_reset", matchId });
}

async function enrichCommentaryAsync(matchId, ballObj) {
  if (!config.geminiApiKey) return;
  try {
    const refined = await ai.generateCommentary(ballObj, { allowRemote: true });
    if (refined && refined !== ballObj.commentary) {
      await Ball.updateOne({ matchId, seq: ballObj.seq }, { $set: { commentary: refined } });
      await hub.publish(matchId, "commentary", {
        type: "commentary",
        matchId,
        seq: ballObj.seq,
        commentary: refined,
      });
    }
  } catch {
    // Non-blocking
  }
}

export async function simulateNextBall(matchId, override = null) {
  const exists = await Match.exists({ matchId });
  if (!exists) {
    const err = new Error(`Match '${matchId}' not found`);
    err.status = 404;
    throw err;
  }

  const now = new Date();
  let match = await Match.findOneAndUpdate(
    {
      matchId,
      $or: [{ simLockUntil: null }, { simLockUntil: { $lt: now } }],
    },
    {
      $set: {
        simLockOwner: INSTANCE_ID,
        simLockUntil: new Date(now.getTime() + SIM_LOCK_TTL_MS),
      },
    },
    { new: true }
  );
  if (!match) {
    const err = new Error("Simulation already in progress on another worker");
    err.status = 409;
    throw err;
  }

  try {
    let reset = false;
    if (match.status === "completed") {
      await resetMatch(matchId);
      match = await Match.findOne({ matchId });
      reset = true;
    }

    const innings = match.innings;
    const battingTeam = innings === 1 ? match.teamA : match.teamB;
    const bowlingTeam = innings === 1 ? match.teamB : match.teamA;
    const batSquad = SQUADS[battingTeam] || SQUADS["Mumbai Strikers"];
    const bowlSquad = BOWLERS[bowlingTeam] || BOWLERS["Bengaluru Royals"];

    const balls = await Ball.find({ matchId, innings }).sort({ seq: 1 }).lean();
    const legalBalls = balls.filter((b) => b.isLegal).length;
    const runs = balls.reduce((s, b) => s + b.runsBatter + b.extras, 0);
    const wickets = balls.filter((b) => b.isWicket).length;
    const over = Math.floor(legalBalls / 6) + 1;
    const ballInOver = (legalBalls % 6) + 1;

    const dismissed = new Set(balls.filter((b) => b.isWicket).map((b) => b.dismissedBatter || b.batsman));
    let striker, nonStriker, bowler;

    if (!balls.length) {
      striker = batSquad[0];
      nonStriker = batSquad[1];
      bowler = bowlSquad[0];
    } else {
      const last = balls[balls.length - 1];
      striker = last.batsman;
      nonStriker = last.nonStriker;
      if (engine.shouldRotateStrike(last)) [striker, nonStriker] = [nonStriker, striker];
      if (last.isWicket) {
        const outBat = last.dismissedBatter || last.batsman;
        const nextBat = batSquad.find((p) => !dismissed.has(p) && p !== striker && p !== nonStriker) || batSquad[batSquad.length - 1];
        if (striker === outBat) striker = nextBat;
        else if (nonStriker === outBat) nonStriker = nextBat;
      }
      if (legalBalls > 0 && legalBalls % 6 === 0 && last.isLegal) {
        [striker, nonStriker] = [nonStriker, striker];
        bowler = bowlSquad[(over - 1) % bowlSquad.length];
      } else {
        bowler = last.bowler;
      }
    }

    const d = override && Object.keys(override).length ? buildDeliveryFromOverride(override) : pickRandomDelivery();
    let dismissedBatter = null;
    if (d.isWicket) {
      if (d.dismissedBatter === "nonStriker") dismissedBatter = nonStriker;
      else if (d.dismissedBatter && d.dismissedBatter !== "striker") dismissedBatter = d.dismissedBatter;
      else dismissedBatter = striker;
    }

    // Atomic sequence increment per match
    const updatedMatch = await Match.findOneAndUpdate(
      { matchId },
      { $inc: { seqCounter: 1 } },
      { new: true }
    );
    const seq = updatedMatch.seqCounter;

    const preview = {
      matchId, seq, innings, over, ball: ballInOver,
      isLegal: d.isLegal, battingTeam, bowlingTeam,
      batsman: striker, nonStriker, bowler,
      runsBatter: d.runsBatter, extras: d.extras, extraType: d.extraType,
      isWicket: d.isWicket, wicketType: d.wicketType, dismissedBatter,
    };
    const commentary = await ai.generateCommentary(preview, { allowRemote: false });

    const doc = await Ball.create({ ...preview, commentary });
    const ballMsg = engine.serializeBall(doc);

    // Publish ball FIRST for sub-second fan-out
    await hub.publish(matchId, "ball", ballMsg);

    const newLegal = legalBalls + (d.isLegal ? 1 : 0);
    const newRuns = runs + d.runsBatter + d.extras;
    const newWickets = wickets + (d.isWicket ? 1 : 0);

    let scoredEntries = [];
    if (d.isLegal && newLegal % 6 === 0) {
      scoredEntries = await engine.scoreCompletedOver(matchId, innings, over);
    }

    const inningsEnded =
      newWickets >= 10 ||
      newLegal >= match.oversLimit * 6 ||
      (innings === 2 && match.target !== null && newRuns >= match.target);

    let summaryPayload = null;
    if (inningsEnded) {
      const extraScored = await engine.scoreCompletedOver(matchId, innings, over);
      scoredEntries.push(...extraScored);

      const scMid = await engine.computeScorecard(matchId);
      const innData = scMid.inningsList.find((x) => x.innings === innings);
      if (innData) {
        const sObj = ai.generateInningsSummary(innData);
        await InningsSummary.findOneAndUpdate(
          { matchId, innings },
          { $set: { summary: sObj.summary, highlights: sObj.highlights } },
          { upsert: true }
        );
        summaryPayload = { type: "innings_summary", matchId, ...sObj };
      }

      if (innings === 1) {
        await Match.updateOne({ matchId }, { $set: { innings: 2, target: newRuns + 1 } });
      } else {
        let resultText = "Match tied";
        if (match.target !== null && newRuns >= match.target) {
          resultText = `${battingTeam} won by ${10 - newWickets} wickets`;
        } else if (match.target !== null && newRuns < match.target - 1) {
          resultText = `${bowlingTeam} won by ${match.target - 1 - newRuns} runs`;
        }
        await Match.updateOne({ matchId }, { $set: { status: "completed", resultText } });
      }
    }

    const scorecard = await engine.computeScorecard(matchId);
    await hub.publish(matchId, "scorecard", { type: "scorecard", matchId, scorecard });

    if (scoredEntries.length) {
      const leaderboard = await engine.getLeaderboard(matchId);
      await hub.publish(matchId, "prediction_scored", {
        type: "prediction_scored", matchId, scored: scoredEntries, leaderboard,
      });
    }
    if (summaryPayload) {
      await hub.publish(matchId, "innings_summary", summaryPayload);
    }

    // Refine commentary via Gemini asynchronously without blocking the live feed
    enrichCommentaryAsync(matchId, ballMsg);

    return { ball: ballMsg, scorecard, reset };
  } finally {
    await Match.updateOne(
      { matchId, simLockOwner: INSTANCE_ID },
      { $set: { simLockOwner: null, simLockUntil: null } }
    ).catch(() => {});
  }
}

let timer = null;
let tickInFlight = false;
export function startDemoSimulator() {
  if (!config.autoSimulate || timer) return;
  (async () => {
    try {
      const count = await Ball.countDocuments({ matchId: "demo" });
      if (count === 0) {
        for (let i = 0; i < 4; i += 1) {
          await simulateNextBall("demo").catch(() => {});
        }
      }
    } catch (err) {
      console.error("Simulator seed error:", err.message);
    }
    timer = setInterval(async () => {
      if (tickInFlight) return;
      tickInFlight = true;
      try {
        await simulateNextBall("demo");
      } catch (err) {
        console.error("Simulator tick error:", err.message);
      } finally {
        tickInFlight = false;
      }
    }, config.simulatorIntervalMs);
  })();
}

export function stopDemoSimulator() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
