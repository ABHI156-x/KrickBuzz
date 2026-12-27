import React, { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { API_URL,apiRequest } from "./api.js";
import Scoreboard from "./components/Scoreboard.jsx";
import BallFeed from "./components/BallFeed.jsx";
import Scorecard from "./components/Scorecard.jsx";
import Predictions from "./components/Predictions.jsx";
import FanChat from "./components/FanChat.jsx";
import AskMatch from "./components/AskMatch.jsx";
import AuthModal from "./components/AuthModal.jsx";

const MATCH_ID = new URLSearchParams(window.location.search).get("matchId") || "demo";
const CACHE_KEY = `krikbuzz_scorecard_${MATCH_ID}`;
const TOKEN_KEY = "krikbuzz_token";
const USER_KEY = "krikbuzz_user";

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || "");
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || "null");
    } catch {
      return null;
    }
  });
  const [scorecard, setScorecard] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    } catch {
      return null;
    }
  });
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [connStatus, setConnStatus] = useState({ online: false, label: "Connecting…" });
  const [feedError, setFeedError] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [notifyEnabled, setNotifyEnabled] = useState(false);

  const [mainTab, setMainTab] = useState("comm");
  const [sideTab, setSideTab] = useState("predict");
  const [isDesktop, setIsDesktop] = useState(() => window.innerWidth >= 860);

  const lastSeqRef = useRef(0);
  const notifyRef = useRef(false);
  notifyRef.current = notifyEnabled;
  const loadMyPredictionsRef = useRef(null);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 860);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const loadLeaderboard = useCallback(async () => {
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}/leaderboard`);
      setLeaderboard(data.leaderboard || []);
    } catch {
      // keep existing
    }
  }, []);

  const loadMyPredictions = useCallback(async (authToken = token) => {
    if (!authToken) {
      setMyPredictions([]);
      return;
    }
    try {
      const data = await apiRequest(`/api/matches/${MATCH_ID}/predictions/me`, {
        token: authToken,
      });
      setMyPredictions(data.predictions || []);
    } catch {
      // ignore
    }
  }, [token]);
  loadMyPredictionsRef.current = loadMyPredictions;

  useEffect(() => {
    (async () => {
      try {
        const sc = await apiRequest(`/api/matches/${MATCH_ID}`);
        setScorecard(sc);
        setFeedError("");
        localStorage.setItem(CACHE_KEY, JSON.stringify(sc));
      } catch {
        setFeedError("Showing cached scorecard — unable to reach live server.");
      }
      loadLeaderboard();
      try {
        const chat = await apiRequest(`/api/matches/${MATCH_ID}/chat`);
        setChatMessages(chat.messages || []);
      } catch {
        // ignore
      }
      if (token) loadMyPredictions(token);
    })();
  }, [loadLeaderboard, loadMyPredictions, token]);

  // Socket.IO realtime connection with ordered replay via ?since=<lastSeq>
  useEffect(() => {
    const socket = io(API_URL || "/", {
      query: { matchId: MATCH_ID, since: lastSeqRef.current },
      transports: ["websocket", "polling"],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    });

    socket.on("connect", () => {
      // Send latest seq on every reconnect so missed balls replay cleanly
      socket.io.opts.query = { matchId: MATCH_ID, since: lastSeqRef.current };
      setConnStatus({ online: true, label: "LIVE" });
      setFeedError("");
    });

    socket.on("disconnect", () => {
      setConnStatus({ online: false, label: "Offline" });
    });

    socket.on("connect_error", () => {
      setConnStatus({ online: false, label: "Offline" });
    });

    socket.io.on("reconnect_attempt", () => {
      setConnStatus({ online: false, label: "Reconnecting…" });
    });

    socket.on("ball", (b) => {
      if (b.seq <= lastSeqRef.current) return;
      lastSeqRef.current = b.seq;
      setBalls((prev) => [...prev.slice(-249), b]);

      if (
        b.isWicket &&
        notifyRef.current &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification("Wicket!", {
            body: `${b.dismissedBatter || b.batsman} out off ${b.bowler} (${b.over}.${b.ball})`,
          });
        } catch {
          // ignore
        }
      }
    });

    socket.on("commentary", (msg) => {
      setBalls((prev) =>
        prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
      );
    });

    socket.on("scorecard", (msg) => {
      if (msg.scorecard) {
        setScorecard(msg.scorecard);
        setFeedError("");
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(msg.scorecard));
        } catch {
          // ignore
        }
      }
    });

    socket.on("chat", (msg) => {
      setChatMessages((prev) => [...prev.slice(-99), msg]);
    });

    socket.on("prediction_scored", (msg) => {
      if (msg.leaderboard) setLeaderboard(msg.leaderboard);
      loadMyPredictionsRef.current?.();
    });

    socket.on("match_reset", () => {
      lastSeqRef.current = 0;
      setBalls([]);
      loadMyPredictionsRef.current?.();
    });

    return () => socket.disconnect();
  }, []);

  function handleAuthenticated(newToken, newUser) {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(USER_KEY, JSON.stringify(newUser));
    loadMyPredictions(newToken);
  }

  function handleLogout() {
    setToken("");
    setUser(null);
    setMyPredictions([]);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  async function toggleAlerts() {
    if (!("Notification" in window)) return;
    if (!notifyEnabled) {
      const perm = await Notification.requestPermission();
      if (perm === "granted") setNotifyEnabled(true);
    } else {
      setNotifyEnabled(false);
    }
  }

  async function handleSimulate(override) {
    try {
      await apiRequest(`/api/matches/${MATCH_ID}/simulate`, {
        method: "POST",
        token,
        body: JSON.stringify(override),
      });
    } catch {
      // ignore
    }
  }

  const latestSummary = scorecard?.inningsSummaries?.length
    ? scorecard.inningsSummaries[scorecard.inningsSummaries.length - 1]
    : null;

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to match centre
      </a>

      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              KB
            </span>
            <span className="brand-name">krikbuzz</span>
            <span
              className={`live-pill ${connStatus.online ? "" : "offline"}`}
              role="status"
              aria-live="polite"
            >
              <span className="live-dot" aria-hidden="true" />
              <span>{connStatus.label}</span>
            </span>
          </div>
          <div className="topbar-actions">
            {typeof window !== "undefined" && "Notification" in window && (
              <button
                type="button"
                className="btn-ghost"
                aria-pressed={notifyEnabled}
                onClick={toggleAlerts}
              >
                {notifyEnabled ? "Alerts on" : "Alerts off"}
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => (user ? handleLogout() : setAuthOpen(true))}
            >
              {user ? `${user.name} (Out)` : "Log in"}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="layout">
        <Scoreboard
          scorecard={scorecard}
          isAdmin={user?.role === "admin"}
          onSimulate={handleSimulate}
        />

        {latestSummary && (
          <section className="summary-banner card" aria-label="Innings summary">
            <div className="summary-head">
              <span className="summary-title">
                Innings {latestSummary.innings} summary
              </span>
            </div>
            <p className="summary-line">{latestSummary.summary}</p>
            <ul className="summary-highlights">
              {latestSummary.highlights.map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </section>
        )}

        <div className="workspace">
          <div className="col-main">
            <nav className="tab-bar" role="tablist" aria-label="Match views">
              <button
                type="button"
                className={`tab ${mainTab === "comm" ? "active" : ""}`}
                role="tab"
                aria-selected={mainTab === "comm"}
                onClick={() => setMainTab("comm")}
              >
                Commentary
              </button>
              <button
                type="button"
                className={`tab ${mainTab === "card" ? "active" : ""}`}
                role="tab"
                aria-selected={mainTab === "card"}
                onClick={() => setMainTab("card")}
              >
                Scorecard
              </button>
              {!isDesktop && (
                <>
                  <button
                    type="button"
                    className={`tab ${mainTab === "predict" ? "active" : ""}`}
                    role="tab"
                    aria-selected={mainTab === "predict"}
                    onClick={() => setMainTab("predict")}
                  >
                    Predict
                  </button>
                  <button
                    type="button"
                    className={`tab ${mainTab === "chat" ? "active" : ""}`}
                    role="tab"
                    aria-selected={mainTab === "chat"}
                    onClick={() => setMainTab("chat")}
                  >
                    Chat
                  </button>
                  <button
                    type="button"
                    className={`tab ${mainTab === "ask" ? "active" : ""}`}
                    role="tab"
                    aria-selected={mainTab === "ask"}
                    onClick={() => setMainTab("ask")}
                  >
                    Ask
                  </button>
                </>
              )}
            </nav>

            {mainTab === "comm" && <BallFeed balls={balls} error={feedError} />}
            {mainTab === "card" && <Scorecard scorecard={scorecard} />}
            {!isDesktop && mainTab === "predict" && (
              <Predictions
                matchId={MATCH_ID}
                scorecard={scorecard}
                token={token}
                leaderboard={leaderboard}
                myPredictions={myPredictions}
                onRequireAuth={() => setAuthOpen(true)}
                onPredicted={() => loadMyPredictions()}
                onRefreshLeaderboard={loadLeaderboard}
              />
            )}
            {!isDesktop && mainTab === "chat" && (
              <FanChat
                matchId={MATCH_ID}
                token={token}
                messages={chatMessages}
                onRequireAuth={() => setAuthOpen(true)}
              />
            )}
            {!isDesktop && mainTab === "ask" && <AskMatch matchId={MATCH_ID} />}
          </div>

          {isDesktop && (
            <aside className="col-side">
              <nav className="tab-bar" role="tablist" aria-label="Fan engagement">
                <button
                  type="button"
                  className={`tab ${sideTab === "predict" ? "active" : ""}`}
                  role="tab"
                  aria-selected={sideTab === "predict"}
                  onClick={() => setSideTab("predict")}
                >
                  Predict
                </button>
                <button
                  type="button"
                  className={`tab ${sideTab === "chat" ? "active" : ""}`}
                  role="tab"
                  aria-selected={sideTab === "chat"}
                  onClick={() => setSideTab("chat")}
                >
                  Chat
                </button>
                <button
                  type="button"
                  className={`tab ${sideTab === "ask" ? "active" : ""}`}
                  role="tab"
                  aria-selected={sideTab === "ask"}
                  onClick={() => setSideTab("ask")}
                >
                  Ask match
                </button>
              </nav>

              {sideTab === "predict" && (
                <Predictions
                  matchId={MATCH_ID}
                  scorecard={scorecard}
                  token={token}
                  leaderboard={leaderboard}
                  myPredictions={myPredictions}
                  onRequireAuth={() => setAuthOpen(true)}
                  onPredicted={() => loadMyPredictions()}
                  onRefreshLeaderboard={loadLeaderboard}
                />
              )}
              {sideTab === "chat" && (
                <FanChat
                  matchId={MATCH_ID}
                  token={token}
                  messages={chatMessages}
                  onRequireAuth={() => setAuthOpen(true)}
                />
              )}
              {sideTab === "ask" && <AskMatch matchId={MATCH_ID} />}
            </aside>
          )}
        </div>
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </>
  );
}
