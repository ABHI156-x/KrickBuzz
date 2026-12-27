import React, { useState } from "react";
import { apiRequest } from "../api.js";

const QUICK_PROMPTS = [
  { label: "Top scorer", q: "Who is the top scorer?" },
  { label: "Best bowler", q: "Who has the most wickets?" },
  { label: "Run rate", q: "What is the current run rate?" },
  { label: "Boundaries", q: "How many fours and sixes?" },
];

export default function AskMatch({ matchId }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);

  const SpeechRec =
    typeof window !== "undefined"
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  async function ask(qText) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setError("");
    setLoading(true);
    setAnswer("Checking match data…");
    try {
      const data = await apiRequest(`/api/matches/${matchId}/ask`, {
        method: "POST",
        body: JSON.stringify({ question: trimmed }),
      });
      setAnswer(data.answer);
    } catch (err) {
      setAnswer("");
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function startVoice() {
    if (!SpeechRec) return;
    const rec = new SpeechRec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (e) => {
      const t = e.results[0][0].transcript;
      setQuestion(t);
      setListening(false);
      ask(t);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }

  return (
    <section className="card panel side-panel" role="tabpanel">
      <div className="panel-head">
        <h2>Ask the match</h2>
        <span className="muted small">Live stats only</span>
      </div>
      <div className="quick-prompts">
        {QUICK_PROMPTS.map((p) => (
          <button
            key={p.label}
            type="button"
            className="chip"
            disabled={loading}
            onClick={() => {
              setQuestion(p.q);
              ask(p.q);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <form
        className="input-row"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <label htmlFor="ask-input" className="sr-only">
          Question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, batters, bowlers…"
          autoComplete="off"
        />
        {SpeechRec && (
          <button
            type="button"
            className="btn-ghost icon-btn"
            onClick={startVoice}
            title="Voice input"
            aria-label="Ask with voice"
          >
            {listening ? "…" : "Mic"}
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={loading}>
          Ask
        </button>
      </form>
      {answer && (
        <div className="ask-answer" aria-live="polite">
          {answer}
        </div>
      )}
      {error && <div className="inline-error">{error}</div>}
    </section>
  );
}
