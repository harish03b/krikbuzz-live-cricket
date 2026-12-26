"use client";

import { useEffect, useRef, useState, FormEvent } from "react";
import Link from "next/link";
import {
  apiFetch,
  BallRecord,
  ChatMessage,
  InningsSummary,
  LeaderboardRow,
  MatchScorecard,
  User,
  WS_URL,
} from "@/lib/api";

interface LiveMatchItem {
  id: string;
  team_a: string;
  team_b: string;
  status: string;
  current_innings: number;
  current_over: number;
}

function ballBadge(b: BallRecord) {
  if (b.is_wicket) return { label: "W", cls: "bg-rose-600 text-white" };
  if (b.extra_type === "wide") return { label: "WD", cls: "bg-amber-500/20 text-amber-300 border border-amber-500/40" };
  if (b.extra_type === "noball") return { label: "NB", cls: "bg-amber-500/20 text-amber-300 border border-amber-500/40" };
  if (b.runs_off_bat === 6) return { label: "6", cls: "bg-emerald-500 text-slate-950 font-bold" };
  if (b.runs_off_bat === 4) return { label: "4", cls: "bg-sky-500 text-slate-950 font-bold" };
  if (b.runs_off_bat === 0) return { label: "0", cls: "bg-slate-800 text-slate-400" };
  return { label: String(b.runs_off_bat), cls: "bg-slate-800 text-slate-100" };
}

export default function MatchCenter() {
  const [matches, setMatches] = useState<LiveMatchItem[]>([]);
  const [matchId, setMatchId] = useState<string>("demo");

  const [matchMeta, setMatchMeta] = useState({ team_a: "India", team_b: "Australia" });
  const [scorecard, setScorecard] = useState<MatchScorecard | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [wsStatus, setWsStatus] = useState<"connecting" | "live" | "reconnecting">("connecting");

  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(null);
  const [authForm, setAuthForm] = useState({ name: "", email: "", password: "" });
  const [authError, setAuthError] = useState("");

  const [predStatus, setPredStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatError, setChatError] = useState("");

  const [askInput, setAskInput] = useState("");
  const [askLoading, setAskLoading] = useState(false);
  const [askHistory, setAskHistory] = useState<{ q: string; a: string; grounded: boolean }[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voiceError, setVoiceError] = useState("");
  const recognitionRef = useRef<any>(null);
  const voiceTranscriptRef = useRef<string>("");
  const askLoadingRef = useRef<boolean>(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const w = window as any;
      setVoiceSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    }
    return () => {
      recognitionRef.current?.abort?.();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    const savedToken = localStorage.getItem("kb_token");
    const savedUser = localStorage.getItem("kb_user");
    if (savedToken && savedUser) {
      setToken(savedToken);
      try {
        setUser(JSON.parse(savedUser));
      } catch {}
    }
  }, []);

  // Poll available live matches so newly created admin matches appear automatically
  useEffect(() => {
    let active = true;
    async function loadLiveMatches() {
      const res = await apiFetch("/api/matches/live");
      if (active && res.ok && Array.isArray(res.data?.matches)) {
        setMatches(res.data.matches);
      }
    }
    loadLiveMatches();
    const timer = setInterval(loadLiveMatches, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Re-hydrate and reconnect WebSocket whenever matchId changes
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    lastSeqRef.current = 0;
    setBalls([]);
    setChat([]);
    setLeaderboard([]);
    setSummaries([]);
    setAskHistory([]);
    setPredStatus(null);
    setChatError("");

    function connectWs() {
      if (disposed) return;
      setWsStatus((prev) => (prev === "live" ? "reconnecting" : "connecting"));
      ws = new WebSocket(`${WS_URL}?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`);

      ws.onopen = () => {
        if (!disposed) setWsStatus("live");
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          if (msg.type === "ball") {
            const ball: BallRecord = msg;
            if (ball.seq > lastSeqRef.current) lastSeqRef.current = ball.seq;

            setBalls((prev) => {
              if (prev.some((b) => b.seq === ball.seq)) return prev;
              return [ball, ...prev].slice(0, 60);
            });

            if (msg.scorecard) {
              setScorecard(msg.scorecard);
            }
          } else if (msg.type === "commentary_update") {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === "chat") {
            setChat((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev, msg].slice(-50);
            });
          } else if (msg.type === "leaderboard_update") {
            setLeaderboard(msg.leaderboard || []);
          } else if (msg.type === "innings_summary") {
            setSummaries((prev) => [
              { cycle_id: msg.cycle_id, innings: msg.innings, summary: msg.summary },
              ...prev.slice(0, 5),
            ]);
          }
        } catch {}
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus("reconnecting");
        reconnectTimer = setTimeout(connectWs, 2000);
      };
    }

    async function hydrate() {
      const [scRes, ballsRes, chatRes, lbRes, sumRes] = await Promise.all([
        apiFetch(`/api/matches/${matchId}/scorecard`),
        apiFetch(`/api/matches/${matchId}/balls?since=0`),
        apiFetch(`/api/matches/${matchId}/chat`),
        apiFetch(`/api/matches/${matchId}/leaderboard`),
        apiFetch(`/api/matches/${matchId}/summaries`),
      ]);

      if (disposed) return;

      if (scRes.ok) {
        setMatchMeta({ team_a: scRes.data.match.team_a, team_b: scRes.data.match.team_b });
        setScorecard(scRes.data.scorecard);
      }
      if (ballsRes.ok) {
        const fetched: BallRecord[] = ballsRes.data.balls || [];
        if (fetched.length > 0) {
          lastSeqRef.current = fetched[fetched.length - 1].seq;
        }
        setBalls([...fetched].reverse().slice(0, 60));
      }
      if (chatRes.ok) setChat(chatRes.data.messages || []);
      if (lbRes.ok) setLeaderboard(lbRes.data.leaderboard || []);
      if (sumRes.ok) setSummaries(sumRes.data.summaries || []);

      connectWs();
    }

    hydrate();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError("");
    const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const payload =
      authMode === "signup"
        ? authForm
        : { email: authForm.email, password: authForm.password };

    const res = await apiFetch(endpoint, { method: "POST", body: JSON.stringify(payload) });
    if (!res.ok) {
      setAuthError(res.data?.error || "Authentication failed");
      return;
    }

    setToken(res.data.token);
    setUser(res.data.user);
    localStorage.setItem("kb_token", res.data.token);
    localStorage.setItem("kb_user", JSON.stringify(res.data.user));
    setAuthMode(null);
    setAuthForm({ name: "", email: "", password: "" });
  }

  function logout() {
    setToken(null);
    setUser(null);
    localStorage.removeItem("kb_token");
    localStorage.removeItem("kb_user");
  }

  async function submitPrediction(bucket: "0-5" | "6-10" | "11+") {
    if (!token) {
      setAuthMode("login");
      return;
    }
    setPredStatus(null);
    const curInn = scorecard?.current_innings ?? 1;
    const curOver = scorecard?.current_over ?? 0;
    const nextOver = curOver < 5 ? curOver + 1 : 1;
    const nextInn = curOver < 5 ? curInn : curInn === 1 ? 2 : 1;

    const res = await apiFetch(
      `/api/matches/${matchId}/predictions`,
      {
        method: "POST",
        body: JSON.stringify({ innings: nextInn, over: nextOver, bucket }),
      },
      token
    );

    if (res.ok) {
      setPredStatus({ type: "ok", text: `Locked "${bucket}" for Innings ${nextInn}, Over ${nextOver}!` });
    } else {
      setPredStatus({ type: "err", text: res.data?.error || "Could not submit prediction" });
    }
  }

  async function sendChat(e: FormEvent) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    if (!token) {
      setAuthMode("login");
      return;
    }
    setChatError("");
    const res = await apiFetch(
      `/api/matches/${matchId}/chat`,
      { method: "POST", body: JSON.stringify({ text: chatInput.trim() }) },
      token
    );
    if (!res.ok) {
      setChatError(res.data?.reason || res.data?.error || "Message rejected");
      return;
    }
    setChatInput("");
  }

  async function submitQuestion(rawQuestion: string) {
    const q = rawQuestion.trim();
    if (!q || askLoadingRef.current) return;
    askLoadingRef.current = true;
    setAskLoading(true);
    setAskInput("");
    setVoiceError("");
    try {
      const res = await apiFetch(`/api/matches/${matchId}/ask`, {
        method: "POST",
        body: JSON.stringify({ question: q }),
      });
      if (res.ok) {
        const answer = res.data.answer;
        setAskHistory((prev) => [{ q, a: answer, grounded: res.data.grounded }, ...prev]);
        if (speakReplies && typeof window !== "undefined" && "speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(answer);
          utter.lang = "en-IN";
          window.speechSynthesis.speak(utter);
        }
      }
    } finally {
      askLoadingRef.current = false;
      setAskLoading(false);
    }
  }

  async function askMatch(e: FormEvent) {
    e.preventDefault();
    await submitQuestion(askInput);
  }

  function toggleVoiceAsk() {
    if (typeof window === "undefined") return;
    if (isListening) {
      recognitionRef.current?.stop?.();
      return;
    }
    const w = window as any;
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError("Voice input is not supported in this browser.");
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    const recognition = new SpeechRec();
    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    voiceTranscriptRef.current = "";

    recognition.onstart = () => {
      setIsListening(true);
      setVoiceError("");
    };
    recognition.onresult = (event: any) => {
      let full = "";
      for (let i = 0; i < event.results.length; i++) {
        full += event.results[i][0].transcript;
      }
      full = full.trim();
      voiceTranscriptRef.current = full;
      setAskInput(full);
    };
    recognition.onerror = (event: any) => {
      const code = event?.error || "unknown";
      voiceTranscriptRef.current = "";
      setVoiceError(
        code === "not-allowed"
          ? "Microphone permission denied. Allow mic access in browser settings."
          : code === "no-speech"
          ? "No speech detected. Tap Mic and try again."
          : `Voice input error: ${code}`
      );
      setIsListening(false);
    };
    recognition.onend = () => {
      setIsListening(false);
      const finalQ = voiceTranscriptRef.current.trim();
      voiceTranscriptRef.current = "";
      if (finalQ) {
        void submitQuestion(finalQ);
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  const cur = scorecard?.current;
  const battingTeam = (scorecard?.current_innings ?? 1) === 1 ? matchMeta.team_a : matchMeta.team_b;
  const bowlingTeam = (scorecard?.current_innings ?? 1) === 1 ? matchMeta.team_b : matchMeta.team_a;
  const curOverNum = scorecard?.current_over ?? 0;
  const nextPredOver = curOverNum < 5 ? curOverNum + 1 : 1;
  const nextPredInn =
    curOverNum < 5
      ? scorecard?.current_innings ?? 1
      : (scorecard?.current_innings ?? 1) === 1
      ? 2
      : 1;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800/80 bg-[#0d1321]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xl font-extrabold tracking-tight text-emerald-400">
              KRIKBUZZ LIVE
            </span>
            <span
              className={`text-xs px-2.5 py-0.5 rounded-full font-medium flex items-center gap-1.5 ${
                wsStatus === "live"
                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  wsStatus === "live" ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
                }`}
              />
              {wsStatus === "live" ? "LIVE WS" : wsStatus.toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {user?.role === "admin" && (
              <Link
                href="/admin"
                className="text-xs px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25"
              >
                Admin Scorer
              </Link>
            )}
            {user ? (
              <>
                <span className="text-sm text-slate-300 hidden sm:inline">
                  {user.name} <span className="text-xs text-slate-500">({user.role})</span>
                </span>
                <button
                  onClick={logout}
                  className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setAuthMode("login")}
                  className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
                >
                  Log in
                </button>
                <button
                  onClick={() => setAuthMode("signup")}
                  className="text-xs px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold cursor-pointer"
                >
                  Sign up
                </button>
              </>
            )}
          </div>
        </div>

        {/* Live Match Switcher Bar */}
        {matches.length > 0 && (
          <div className="border-t border-slate-800/70 bg-[#0b101d]">
            <div className="max-w-7xl mx-auto px-4 py-2 flex items-center gap-2 overflow-x-auto">
              <span className="text-[11px] uppercase tracking-wider text-slate-500 shrink-0 mr-1">
                Matches:
              </span>
              {matches.map((m) => {
                const active = m.id === matchId;
                return (
                  <button
                    key={m.id}
                    onClick={() => setMatchId(m.id)}
                    className={`text-xs px-3 py-1.5 rounded-full shrink-0 transition cursor-pointer border ${
                      active
                        ? "bg-emerald-500 text-slate-950 font-bold border-emerald-400"
                        : "bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500"
                    }`}
                  >
                    {m.team_a} vs {m.team_b}
                    {m.id === "demo" ? " (Auto)" : ""}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          <section className="rounded-2xl bg-gradient-to-br from-[#11192c] to-[#0d1321] border border-slate-800 p-5 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="text-xs uppercase tracking-wider text-slate-400">
                Match: {matchId} | Cycle #{scorecard?.cycle_id ?? 1} | Innings {scorecard?.current_innings ?? 1}
              </div>
              <div className="text-xs text-slate-400">
                {matchMeta.team_a} vs {matchMeta.team_b}
              </div>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-white">{battingTeam}</h1>
                <p className="text-xs text-slate-400 mt-0.5">Bowling: {bowlingTeam}</p>
              </div>
              <div className="text-right">
                <div className="text-4xl sm:text-5xl font-black tracking-tight text-emerald-400">
                  {cur ? `${cur.runs}/${cur.wickets}` : "0/0"}
                </div>
                <div className="text-sm text-slate-300 mt-1">
                  Overs <span className="font-semibold text-white">{cur?.overs ?? "0.0"}</span> | CRR{" "}
                  <span className="font-semibold text-white">{cur?.run_rate ?? 0}</span> | Extras{" "}
                  <span className="font-semibold text-white">{cur?.extras ?? 0}</span>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-800/80 flex items-center gap-2 overflow-x-auto">
              <span className="text-xs text-slate-500 shrink-0">RECENT:</span>
              {balls.length === 0 ? (
                <span className="text-xs text-slate-500">Waiting for first delivery...</span>
              ) : (
                balls.slice(0, 12).map((b) => {
                  const badge = ballBadge(b);
                  return (
                    <span
                      key={b.seq}
                      className={`h-7 min-w-7 px-1.5 rounded-full text-xs flex items-center justify-center shrink-0 ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                  );
                })
              )}
            </div>
          </section>

          {summaries.length > 0 && (
            <section className="rounded-2xl bg-[#11192c] border border-emerald-500/30 p-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-400 mb-2">
                AI Innings Summary
              </h2>
              <p className="text-sm text-slate-200 leading-relaxed">{summaries[0].summary}</p>
            </section>
          )}

          <section className="rounded-2xl bg-[#0f1626] border border-slate-800 p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-sm font-bold text-white">Ask the Match (Grounded AI)</h2>
              <button
                type="button"
                onClick={() => setSpeakReplies((v) => !v)}
                aria-pressed={speakReplies}
                className={`text-[11px] px-2.5 py-1 rounded-lg border cursor-pointer ${
                  speakReplies
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border-slate-700 bg-slate-900 text-slate-400"
                }`}
              >
                {speakReplies ? "Voice Reply: ON" : "Voice Reply: OFF"}
              </button>
            </div>
            <form onSubmit={askMatch} className="flex gap-2">
              <input
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                placeholder={isListening ? "Listening... speak your match question" : "Ask about current score, top batters, bowlers, or recent overs..."}
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
              />
              {voiceSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceAsk}
                  disabled={askLoading}
                  aria-label={isListening ? "Stop voice input" : "Ask by voice"}
                  className={`px-3 py-2 rounded-xl font-semibold text-sm cursor-pointer disabled:opacity-50 ${
                    isListening
                      ? "bg-rose-500 hover:bg-rose-400 text-white animate-pulse"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700"
                  }`}
                >
                  {isListening ? "Stop" : "Mic"}
                </button>
              )}
              <button
                type="submit"
                disabled={askLoading}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm cursor-pointer"
              >
                {askLoading ? "..." : "Ask"}
              </button>
            </form>
            {voiceError && (
              <p role="alert" className="mt-2 text-xs text-amber-400">
                {voiceError}
              </p>
            )}
            {askHistory.length > 0 && (
              <div className="mt-3 space-y-2 max-h-48 overflow-y-auto">
                {askHistory.map((item, idx) => (
                  <div key={idx} className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 text-xs space-y-1">
                    <div className="text-slate-400 font-medium">Q: {item.q}</div>
                    <div className="text-slate-100">{item.a}</div>
                    <div className={item.grounded ? "text-emerald-400" : "text-amber-400"}>
                      {item.grounded ? "[Grounded in live match stats]" : "[Out of scope - refused]"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-[#0f1626] border border-slate-800 p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-bold text-white">Live Ball-by-Ball Commentary</h2>
              <span className="text-xs text-slate-500">Seq #{lastSeqRef.current}</span>
            </div>
            <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
              {balls.length === 0 && (
                <p className="text-xs text-slate-500">No balls bowled yet in this match.</p>
              )}
              {balls.map((b) => {
                const badge = ballBadge(b);
                return (
                  <div
                    key={b.seq}
                    className="flex items-start gap-3 p-3 rounded-xl bg-slate-900/70 border border-slate-800/80"
                  >
                    <div className="text-xs font-mono text-slate-400 w-10 pt-1 shrink-0">
                      {b.over_num - 1}.{b.ball_in_over}
                    </div>
                    <span
                      className={`h-7 min-w-7 px-1.5 rounded-lg text-xs flex items-center justify-center shrink-0 ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-slate-400">
                        <span className="text-slate-200 font-medium">{b.bowler}</span> to{" "}
                        <span className="text-slate-200 font-medium">{b.batsman}</span>
                      </div>
                      <p className="text-sm text-slate-100 mt-0.5">
                        {b.commentary || (
                          <span className="text-slate-500 italic">Generating AI commentary...</span>
                        )}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className="lg:col-span-4 space-y-6">
          <section className="rounded-2xl bg-[#0f1626] border border-slate-800 p-4">
            <h2 className="text-sm font-bold text-white">Predict Next Over</h2>
            <p className="text-xs text-slate-400 mt-1">
              Runs in <span className="text-emerald-400 font-semibold">Innings {nextPredInn}, Over {nextPredOver}</span>{" "}
              (Exact: +10 pts, Adjacent: +3 pts)
            </p>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {(["0-5", "6-10", "11+"] as const).map((bucket) => (
                <button
                  key={bucket}
                  onClick={() => submitPrediction(bucket)}
                  className="py-2 rounded-xl bg-slate-900 hover:bg-emerald-500/20 border border-slate-700 hover:border-emerald-500 text-sm font-semibold cursor-pointer"
                >
                  {bucket}
                </button>
              ))}
            </div>
            {predStatus && (
              <p
                className={`text-xs mt-2 ${
                  predStatus.type === "ok" ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {predStatus.text}
              </p>
            )}
          </section>

          <section className="rounded-2xl bg-[#0f1626] border border-slate-800 p-4">
            <h2 className="text-sm font-bold text-white mb-2">Live Leaderboard</h2>
            {leaderboard.length === 0 ? (
              <p className="text-xs text-slate-500">No predictions scored yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {leaderboard.map((row, idx) => (
                  <div
                    key={row.user_id}
                    className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-slate-900/70"
                  >
                    <span className="text-slate-200 font-medium">
                      #{idx + 1} {row.name}
                    </span>
                    <span className="text-emerald-400 font-bold">{row.points} pts</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-[#0f1626] border border-slate-800 p-4 flex flex-col h-[420px]">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-bold text-white">Fan Chat</h2>
              <span className="text-[11px] text-slate-500">AI Moderated | 5/10s</span>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {chat.length === 0 && (
                <p className="text-xs text-slate-500">Be the first fan to cheer!</p>
              )}
              {chat.map((m) => (
                <div key={m.id} className="text-xs bg-slate-900/80 rounded-xl px-3 py-2">
                  <span className="font-semibold text-emerald-400">{m.user_name}: </span>
                  <span className="text-slate-200">{m.text}</span>
                </div>
              ))}
            </div>

            {chatError && <p className="text-xs text-rose-400 mt-1">{chatError}</p>}

            <form onSubmit={sendChat} className="flex gap-2 mt-3">
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={user ? "Say something..." : "Log in to chat..."}
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Send
              </button>
            </form>
          </section>
        </div>
      </main>

      {authMode && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-sm rounded-2xl bg-[#11192c] border border-slate-700 p-6">
            <h3 className="text-lg font-bold text-white mb-4">
              {authMode === "signup" ? "Create Fan Account" : "Log in to Krikbuzz"}
            </h3>
            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authMode === "signup" && (
                <input
                  required
                  placeholder="Your Name"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
              )}
              <input
                required
                type="email"
                placeholder="Email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                required
                type="password"
                placeholder="Password (min 6 chars)"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              {authError && <p className="text-xs text-rose-400">{authError}</p>}
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  className="flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
                >
                  {authMode === "signup" ? "Sign up" : "Log in"}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
