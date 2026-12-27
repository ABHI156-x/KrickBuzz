import React, { useEffect, useRef, useState } from "react";
import { apiRequest } from "../api.js";

export default function FanChat({ matchId, token, messages, onRequireAuth }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (!token) return onRequireAuth();
    const trimmed = text.trim();
    if (!trimmed) {
      setError("Message cannot be empty.");
      return;
    }
    setSending(true);
    try {
      await apiRequest(`/api/matches/${matchId}/chat`, {
        method: "POST",
        token,
        body: JSON.stringify({ text: trimmed }),
      });
      setText("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card panel side-panel" role="tabpanel">
      <div className="panel-head">
        <h2>Fan chat</h2>
        <span className="muted small">5 msgs / 10s</span>
      </div>
      <ul ref={listRef} className="chat-list" aria-live="polite">
        {messages.length ? (
          messages.map((m) => (
            <li key={m.id} className="chat-msg">
              <span className="chat-user">{m.userName}</span>
              {m.text}
            </li>
          ))
        ) : (
          <li className="empty-state">No messages yet. Say hello.</li>
        )}
      </ul>
      {error && <div className="inline-error">{error}</div>}
      <form className="input-row" onSubmit={handleSubmit}>
        <label htmlFor="chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={400}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="React to the over…"
          autoComplete="off"
        />
        <button type="submit" className="btn-primary" disabled={sending}>
          {sending ? "…" : "Send"}
        </button>
      </form>
    </section>
  );
}
