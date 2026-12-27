import React from "react";

export default function Scorecard({ scorecard }) {
  const list = scorecard?.inningsList || [];

  return (
    <section className="card panel" role="tabpanel">
      <div className="panel-head">
        <h2>Scorecard</h2>
      </div>
      {!list.length ? (
        <p className="empty-state">Scorecard populates as balls are bowled.</p>
      ) : (
        <div className="scorecard-tables">
          {list.map((inn) => (
            <div key={inn.innings} className="innings-block">
              <div className="innings-title">
                <span>
                  {inn.battingTeam} — Innings {inn.innings}
                </span>
                <span>
                  {inn.runs}/{inn.wickets} ({inn.overs})
                </span>
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>Batter</th>
                    <th className="num">R</th>
                    <th className="num">B</th>
                    <th className="num">4s</th>
                    <th className="num">6s</th>
                    <th className="num">SR</th>
                  </tr>
                </thead>
                <tbody>
                  {inn.batters.map((b) => (
                    <tr key={b.name}>
                      <td>
                        {b.name}
                        {!b.out ? "*" : ""}
                        <span className="dismissal">{b.dismissal}</span>
                      </td>
                      <td className="num">{b.runs}</td>
                      <td className="num">{b.balls}</td>
                      <td className="num">{b.fours}</td>
                      <td className="num">{b.sixes}</td>
                      <td className="num">{Number(b.strikeRate).toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {inn.fallOfWickets?.length > 0 && (
                <p className="fow-line">
                  Fall of wickets:{" "}
                  {inn.fallOfWickets
                    .map((w) => `${w.wicket}-${w.runs} (${w.batter}, ${w.overs})`)
                    .join(", ")}
                </p>
              )}

              <table className="data-table" style={{ marginTop: 10 }}>
                <thead>
                  <tr>
                    <th>Bowler</th>
                    <th className="num">O</th>
                    <th className="num">R</th>
                    <th className="num">W</th>
                    <th className="num">Econ</th>
                  </tr>
                </thead>
                <tbody>
                  {inn.bowlers.map((bw) => (
                    <tr key={bw.name}>
                      <td>{bw.name}</td>
                      <td className="num">{bw.overs}</td>
                      <td className="num">{bw.runs}</td>
                      <td className="num">{bw.wickets}</td>
                      <td className="num">{Number(bw.economy).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
