import { config } from "./config.js";

const ABUSIVE_RE =
  /\b(f+u+c+k+\w*|s+h+i+t+\w*|b+i+t+c+h+\w*|a+s+s+h+o+l+e+\w*|b+a+s+t+a+r+d+\w*|d+i+c+k+\w*|c+u+n+t+\w*|kill yourself|go die|kys|idiot|moron|bhenchod|madarchod|chutiya|harami|gaandu|randi)\b/i;

const OUT_OF_SCOPE_TRIGGERS = [
  "weather", "rain", "temperature", "pitch report", "humidity", "wind",
  "ticket", "tv channel", "broadcast", "umpire", "referee",
  "career", "last year", "world cup", "ipl history", "ranking",
  "bet", "odds", "who will win", "predict who", "injury", "salary",
  "coach", "net worth", "wife", "age", "height", "birthday",
  "president", "prime minister", "stock", "bitcoin", "recipe",
];

async function callGemini(prompt, system = "", timeoutMs = 3500) {
  if (!config.geminiApiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          { parts: [{ text: system ? `${system}\n\n${prompt}` : prompt }] },
        ],
        generationConfig: { temperature: 0.2, maxOutputTokens: 120 },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateCommentary(ball, { allowRemote = false } = {}) {
  if (allowRemote && config.geminiApiKey) {
    const prompt = [
      "Write one crisp cricket commentary line (max 18 words) using ONLY these facts.",
      "Do not invent shot types, crowd reactions, or extra numbers.",
      `Bowler: ${ball.bowler}, Batter: ${ball.batsman}, Over: ${ball.over}.${ball.ball},`,
      `Batter runs: ${ball.runsBatter}, Extras: ${ball.extras} (${ball.extraType || "none"}),`,
      `Wicket: ${ball.isWicket} (${ball.wicketType || "none"}).`,
    ].join(" ");
    const line = await callGemini(
      prompt,
      "You are a concise cricket radio commentator. Stick strictly to the provided ball facts.",
      2500
    );
    if (line && line.length >= 5 && line.length <= 180) {
      return line.replace(/\s+/g, " ").trim().replace(/^"|"$/g, "");
    }
  }

  const { bowler: bw, batsman: bt, runsBatter: rb, extras: ext, extraType: et } = ball;
  if (ball.isWicket) {
    const wt = ball.wicketType || "out";
    const dismissed = ball.dismissedBatter || bt;
    if (wt === "run out") return `OUT! ${dismissed} is run out off ${bw}'s delivery.`;
    if (wt === "bowled") return `OUT! ${bw} bowls ${dismissed} — timber!`;
    if (wt === "lbw") return `OUT! ${bw} traps ${dismissed} lbw.`;
    if (wt === "stumped") return `OUT! ${dismissed} stumped off ${bw}.`;
    return `OUT! ${dismissed} caught off ${bw}.`;
  }
  if (et === "wide") return `${bw} to ${bt}, wide called, ${ext} extra run added.`;
  if (et === "noball") {
    const total = rb + ext;
    return `No ball from ${bw} to ${bt}, ${total} run${total === 1 ? "" : "s"} off the delivery.`;
  }
  if (rb === 6) return `SIX! ${bt} clears the rope off ${bw}.`;
  if (rb === 4) return `FOUR! ${bt} finds the boundary off ${bw}.`;
  if (rb === 0) return `${bw} to ${bt}, no run.`;
  if (rb === 1) return `${bw} to ${bt}, 1 run, rotates the strike.`;
  return `${bw} to ${bt}, ${rb} runs.`;
}

export async function moderateChatMessage(text) {
  if (!text || !text.trim()) {
    return { allowed: false, reason: "Message cannot be empty." };
  }
  if (ABUSIVE_RE.test(text)) {
    return {
      allowed: false,
      reason: "Message blocked by moderation: abusive or disrespectful language is not allowed.",
    };
  }
  if (config.geminiApiKey) {
    const verdict = await callGemini(
      `Classify this cricket fan chat message as ALLOW or BLOCK. Block abuse, slurs, threats, harassment, or spam. Reply with one word only.\nMessage: "${text}"`,
      "You are a strict chat moderator. Output only ALLOW or BLOCK.",
      2500
    );
    if (verdict && verdict.toUpperCase().includes("BLOCK")) {
      return { allowed: false, reason: "Message blocked by AI moderation policy." };
    }
  }
  return { allowed: true, reason: "" };
}

export function generateInningsSummary(inn) {
  const batters = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const topBat = batters[0];
  const topBowl = bowlers[0];

  const h1 = topBat
    ? `${topBat.name} top-scored with ${topBat.runs} (${topBat.balls} balls, ${topBat.fours} fours, ${topBat.sixes} sixes).`
    : `${inn.battingTeam} finished on ${inn.runs}/${inn.wickets}.`;
  const h2 = topBowl
    ? `${topBowl.name} led the bowling with ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs.`
    : `Total extras conceded: ${inn.extras}.`;
  const h3 = `${inn.battingTeam} struck ${inn.fours} fours and ${inn.sixes} sixes at a run rate of ${inn.runRate.toFixed(2)} over ${inn.overs} overs.`;

  return {
    innings: inn.innings,
    summary: `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate.toFixed(2)}).`,
    highlights: [h1, h2, h3],
  };
}

export async function answerMatchQuestion(question, scorecard) {
  const q = (question || "").trim();
  if (!q) {
    return "Ask about the current score, top scorer, best bowler, run rate, or a player in this match.";
  }
  const ql = q.toLowerCase();

  if (OUT_OF_SCOPE_TRIGGERS.some((t) => ql.includes(t))) {
    return "I can't answer that from the stored match data — I only have live ball-by-ball scores, batting and bowling stats for this match.";
  }

  const curr = scorecard.current;
  const allBatters = scorecard.inningsList.flatMap((inn) =>
    inn.batters.map((b) => ({ ...b, team: inn.battingTeam }))
  );
  const allBowlers = scorecard.inningsList.flatMap((inn) =>
    inn.bowlers.map((bw) => ({ ...bw, team: inn.bowlingTeam }))
  );

  if (curr.legalBalls === 0 && !scorecard.inningsList.length) {
    return "No deliveries have been recorded in this match yet, so there are no stats to report.";
  }

  if (/(top scorer|highest scorer|most runs|leading run|best batter|best batsman)/.test(ql)) {
    if (!allBatters.length) return "No batting stats are recorded yet.";
    const top = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    return `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`;
  }
  if (/(most wickets|best bowler|top bowler|leading wicket|highest wicket)/.test(ql)) {
    if (!allBowlers.length) return "No bowling stats are recorded yet.";
    const top = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    if (top.wickets === 0) {
      return `No wickets have fallen yet. ${top.name} has bowled ${top.overs} overs for ${top.runs} runs.`;
    }
    return `${top.name} (${top.team}) leads the wicket-takers with ${top.wickets}/${top.runs} in ${top.overs} overs (economy ${top.economy}).`;
  }
  if (/(run rate|crr|rrr|required)/.test(ql)) {
    let msg = `${curr.battingTeam} run rate is ${curr.runRate.toFixed(2)} (${curr.runs}/${curr.wickets} in ${curr.overs} overs).`;
    if (scorecard.requiredRunRate !== null) {
      msg += ` Required run rate is ${scorecard.requiredRunRate.toFixed(2)} (${scorecard.runsNeeded} needed from ${scorecard.ballsRemaining} balls).`;
    }
    return msg;
  }
  if (/(target|need to win|runs needed)/.test(ql)) {
    if (scorecard.target === null) {
      return "A target has not been set yet — the first innings is still in progress.";
    }
    return `The target is ${scorecard.target}. ${curr.battingTeam} need ${scorecard.runsNeeded} runs from ${scorecard.ballsRemaining} balls.`;
  }
  if (/(score|status|how many runs|wickets|what over)/.test(ql)) {
    let msg = `${curr.battingTeam} are ${curr.runs}/${curr.wickets} in ${curr.overs} overs (CRR ${curr.runRate.toFixed(2)}).`;
    if (scorecard.target !== null) {
      msg += ` Target: ${scorecard.target} (${scorecard.runsNeeded} needed off ${scorecard.ballsRemaining} balls).`;
    }
    return msg;
  }
  if (/(sixes|most sixes|6s)/.test(ql)) {
    const total = scorecard.inningsList.reduce((s, i) => s + i.sixes, 0);
    if (!total) return "No sixes have been hit in this match yet.";
    const top = [...allBatters].sort((a, b) => b.sixes - a.sixes)[0];
    return `There have been ${total} sixes so far. ${top.name} has the most with ${top.sixes}.`;
  }
  if (/(fours|most fours|boundaries|4s)/.test(ql)) {
    const f = scorecard.inningsList.reduce((s, i) => s + i.fours, 0);
    const s = scorecard.inningsList.reduce((sum, i) => sum + i.sixes, 0);
    const top = [...allBatters].sort((a, b) => b.fours - a.fours)[0];
    return `There have been ${f} fours and ${s} sixes so far. ${top.name} leads in fours with ${top.fours}.`;
  }
  if (/(extras|wides|no ball)/.test(ql)) {
    const total = scorecard.inningsList.reduce((s, i) => s + i.extras, 0);
    return `Total extras conceded in the match so far: ${total} (${curr.extras} in the current innings).`;
  }

  for (const b of allBatters) {
    const last = b.name.split(" ").pop().toLowerCase();
    if (ql.includes(b.name.toLowerCase()) || (last.length >= 4 && ql.includes(last))) {
      return `${b.name} (${b.team}): ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}) — ${b.dismissal}.`;
    }
  }
  for (const bw of allBowlers) {
    const last = bw.name.split(" ").pop().toLowerCase();
    if (ql.includes(bw.name.toLowerCase()) || (last.length >= 4 && ql.includes(last))) {
      return `${bw.name} (${bw.team}): ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}, ${bw.wides} wides, ${bw.noballs} no-balls).`;
    }
  }

  if (config.geminiApiKey) {
    const facts = JSON.stringify({
      title: scorecard.title,
      innings: scorecard.innings,
      target: scorecard.target,
      score: `${curr.runs}/${curr.wickets} (${curr.overs})`,
      runRate: curr.runRate,
      batters: allBatters.map((b) => ({ name: b.name, team: b.team, runs: b.runs, balls: b.balls, "4s": b.fours, "6s": b.sixes, status: b.dismissal })),
      bowlers: allBowlers.map((bw) => ({ name: bw.name, team: bw.team, overs: bw.overs, runs: bw.runs, wkts: bw.wickets, econ: bw.economy })),
    });
    const ans = await callGemini(
      `DATA:\n${facts}\n\nQUESTION: ${q}\n\nAnswer in 1-2 short sentences using ONLY the DATA above. If the DATA does not contain the answer, reply strictly: "I can't answer that from the stored match data."`,
      "You are a grounded cricket stats assistant. Never invent numbers or outside facts.",
      4000
    );
    if (ans) return ans;
  }

  return "I can't answer that from the stored match data. Try asking about the current score, top scorer, best bowler, run rate, extras, boundaries, or a player in this match.";
}
