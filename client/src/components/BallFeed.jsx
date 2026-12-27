import React from "react";
import { ballBadgeClass, ballLabel } from "../api.js";

export default function BallFeed({ balls, error }) {
  const recent = [...balls].slice(-40).reverse();

  return (
    <section className="card panel" role="tabpanel">
      <div className="panel-head">
        <h2>Ball-by-ball</h2>
        <span className="muted small">
          {balls.length} ball{balls.length === 1 ? "" : "s"}
        </span>
      </div>
      {error && <div className="inline-error">{error}</div>}
      <ul className="ball-feed" aria-live="polite">
        {recent.length ? (
          recent.map((b) => (
            <li key={b.seq} className="feed-item">
              <span className="feed-over">
                {b.over}.{b.ball}
              </span>
              <span className={ballBadgeClass(b)}>{ballLabel(b)}</span>
              <span className={b.isWicket ? "feed-text wicket" : "feed-text"}>
                {b.commentary || `${b.bowler} to ${b.batsman}`}
              </span>
            </li>
          ))
        ) : (
          <li className="empty-state">Waiting for live deliveries…</li>
        )}
      </ul>
    </section>
  );
}
