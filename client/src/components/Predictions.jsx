import React, { useState } from "react";
import { apiRequest } from "../api.js";

const BUCKETS = [
  { value: "0-5", label: "0–5" },
  { value: "6-10", label: "6–10" },
  { value: "11+", label: "11+" },
];

export default function Predictions({
  matchId,
  scorecard,
  token,
  leaderboard,
  myPredictions,
  onRequireAuth,
  onPredicted,
  onRefreshLeaderboard,
}) {
  const [note, setNote] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const nextOver = scorecard?.nextOverToPredict;
  const currentInnings = scorecard?.innings;
  const alreadyPicked = Boolean(
    nextOver &&
      myPredictions?.some((p) => p.innings === currentInnings && p.over === nextOver)
  );
  const isClosed = !nextOver || scorecard?.status === "completed";

  async function submitBucket(bucket) {
    if (!token) return onRequireAuth();
    if (isClosed) {
      setNote({ text: "No open over available right now.", error: true });
      return;
    }
    if (alreadyPicked) {
      setNote({ text: `You already picked for Innings ${currentInnings}, Over ${nextOver}.`, error: true });
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest(`/api/matches/${matchId}/predictions`, {
        method: "POST",
        token,
        body: JSON.stringify({
          innings: currentInnings,
          over: nextOver,
          bucket,
        }),
      });
      setNote({
        text: `Locked in ${bucket} for Innings ${currentInnings}, Over ${nextOver}.`,
        error: false,
      });
      onPredicted();
    } catch (err) {
      setNote({ text: err.message, error: true });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card panel side-panel" role="tabpanel">
      <div className="panel-head">
        <h2>Next over runs</h2>
        <span className="muted small">
          {scorecard?.nextOverToPredict
            ? `Inn ${scorecard.innings} · Over ${scorecard.nextOverToPredict}`
            : "Closed"}
        </span>
      </div>
      <p className="helper-text">
        Pick the runs bucket before the over starts. <strong>10 pts</strong> for exact,{" "}
        <strong>3 pts</strong> for adjacent.
      </p>

      <div className="bucket-grid">
        {BUCKETS.map((b) => (
          <button
            key={b.value}
            type="button"
            className="bucket-btn"
            disabled={submitting || isClosed || alreadyPicked}
            onClick={() => submitBucket(b.value)}
          >
            {b.label}
          </button>
        ))}
      </div>

      {note && (
        <div className={note.error ? "inline-error" : "inline-note"}>{note.text}</div>
      )}

      {myPredictions?.length > 0 && (
        <div className="sub-section">
          <h3>Your picks</h3>
          <ul className="mini-list">
            {myPredictions.slice(0, 6).map((p) => (
              <li key={p.id}>
                <span>
                  Inn {p.innings}, Ov {p.over}: {p.bucket}
                </span>
                <span className="muted">
                  {p.status === "scored"
                    ? `${p.pointsAwarded} pts (${p.actualRuns} runs)`
                    : "Pending"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sub-section">
        <div className="sub-head">
          <h3>Leaderboard</h3>
          <button type="button" className="link-btn" onClick={onRefreshLeaderboard}>
            Refresh
          </button>
        </div>
        <table className="data-table compact" aria-label="Prediction leaderboard">
          <thead>
            <tr>
              <th>#</th>
              <th>Fan</th>
              <th className="num">Exact</th>
              <th className="num">Pts</th>
            </tr>
          </thead>
          <tbody>
            {leaderboard?.length ? (
              leaderboard.map((r) => (
                <tr key={r.userId}>
                  <td>{r.rank}</td>
                  <td>{r.name}</td>
                  <td className="num">{r.exactHits}</td>
                  <td className="num">{r.points}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="4" className="empty-cell">
                  No scores yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
