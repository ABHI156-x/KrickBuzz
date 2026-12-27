import React from "react";
import { ballBadgeClass } from "../api.js";

export default function Scoreboard({ scorecard, isAdmin, onSimulate }) {
  if (!scorecard) {
    return (
      <section className="scoreboard card" aria-label="Live scoreboard">
        <p className="empty-state">Loading match centre…</p>
      </section>
    );
  }

  const curr = scorecard.current;
  const isTeamA = curr.battingTeam === scorecard.teamA;
  const hasTarget = scorecard.target !== null && scorecard.target !== undefined;
  const prevInnings = scorecard.innings === 2 ? scorecard.inningsList?.[0] : null;
  const striker = curr.batters?.find((b) => b.name === curr.currentStriker);
  const nonStriker = curr.batters?.find((b) => b.name === curr.currentNonStriker);
  const bowler = curr.bowlers?.find((bw) => bw.name === curr.currentBowler);

  let statusText = scorecard.tossText || "Match in progress";
  if (scorecard.resultText) {
    statusText = scorecard.resultText;
  } else if (scorecard.innings === 2 && hasTarget) {
    statusText = `${curr.battingTeam} need ${scorecard.runsNeeded} runs in ${scorecard.ballsRemaining} balls`;
  } else if (curr.legalBalls > 0) {
    statusText = `${curr.battingTeam} batting · Over ${curr.overs} of ${scorecard.oversLimit}`;
  }

  return (
    <section className="scoreboard card" aria-label="Live scoreboard">
      <div className="match-meta">
        <span className="meta-tag">{scorecard.format || "T20"}</span>
        <span>{scorecard.venue}</span>
        <span className="meta-toss">{scorecard.tossText}</span>
      </div>

      <div className="score-grid" aria-live="polite">
        <div className="score-primary">
          <div className="team-row">
            <span className="team-code">
              {isTeamA ? scorecard.teamAShort : scorecard.teamBShort}
            </span>
            <h1 className="team-name">{curr.battingTeam}</h1>
          </div>
          <div className="score-figures">
            <span className="runs-wkts">
              {curr.runs}/{curr.wickets}
            </span>
            <span className="overs">({curr.overs})</span>
          </div>
          <div className="rate-line">
            <span>
              CRR <strong>{Number(curr.runRate || 0).toFixed(2)}</strong>
            </span>
            {hasTarget && (
              <>
                <span>
                  Target <strong>{scorecard.target}</strong>
                </span>
                <span>
                  RRR <strong>{Number(scorecard.requiredRunRate || 0).toFixed(2)}</strong>
                </span>
              </>
            )}
          </div>
        </div>

        {prevInnings && (
          <div className="score-secondary">
            <div className="prev-label">{prevInnings.battingTeam}</div>
            <div className="prev-score">
              {prevInnings.runs}/{prevInnings.wickets} ({prevInnings.overs})
            </div>
          </div>
        )}
      </div>

      <div className="match-status-bar">{statusText}</div>

      {(striker || bowler) && (
        <div className="crease-strip">
          <div className="crease-group">
            {striker && (
              <span>
                {striker.name}* {striker.runs}({striker.balls})
              </span>
            )}
            {nonStriker && (
              <span className="muted">
                {nonStriker.name} {nonStriker.runs}({nonStriker.balls})
              </span>
            )}
          </div>
          <div className="crease-group crease-bowler">
            {bowler && (
              <span>
                {bowler.name} {bowler.wickets}-{bowler.runs} ({bowler.overs})
              </span>
            )}
          </div>
        </div>
      )}

      <div className="recent-wrap">
        <span className="recent-label">Recent</span>
        <div className="recent-balls" aria-label="Recent deliveries">
          {curr.recentBalls?.length ? (
            curr.recentBalls.map((rb) => (
              <span
                key={rb.seq}
                className={ballBadgeClass(rb)}
                title={`Over ${rb.over}.${rb.ball}`}
              >
                {rb.label}
              </span>
            ))
          ) : (
            <span className="muted small">—</span>
          )}
        </div>
      </div>

      {isAdmin && (
        <div className="admin-bar">
          <span className="admin-tag">Admin</span>
          <button type="button" className="btn-small" onClick={() => onSimulate({})}>
            Next ball
          </button>
          <button type="button" className="btn-small" onClick={() => onSimulate({ runs: 4 })}>
            4
          </button>
          <button type="button" className="btn-small" onClick={() => onSimulate({ runs: 6 })}>
            6
          </button>
          <button
            type="button"
            className="btn-small btn-danger-outline"
            onClick={() => onSimulate({ isWicket: true, wicketType: "bowled" })}
          >
            Wicket
          </button>
        </div>
      )}
    </section>
  );
}
