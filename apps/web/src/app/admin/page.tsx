"use client";

import { useEffect, useState, FormEvent } from "react";
import Link from "next/link";
import { apiFetch, MatchScorecard, User } from "@/lib/api";

interface AdminMatch {
  id: string;
  team_a: string;
  team_b: string;
  status: string;
  current_innings: number;
  current_over: number;
  current_seq: number;
  cycle_id: number;
}

export default function AdminScorerPage() {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loginForm, setLoginForm] = useState({ email: "admin@krikbuzz.live", password: "" });
  const [loginError, setLoginError] = useState("");

  const [matches, setMatches] = useState<AdminMatch[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState("demo");
  const [scorecard, setScorecard] = useState<MatchScorecard | null>(null);

  const [newMatch, setNewMatch] = useState({ team_a: "", team_b: "", id: "" });
  const [createStatus, setCreateStatus] = useState("");

  const [batsman, setBatsman] = useState("Virat Kohli");
  const [bowler, setBowler] = useState("Pat Cummins");
  const [wicketType, setWicketType] = useState<"caught" | "bowled" | "lbw" | "run out" | "stumped">("caught");
  const [busy, setBusy] = useState(false);
  const [lastLog, setLastLog] = useState("");

  useEffect(() => {
    const savedToken = localStorage.getItem("kb_token");
    const savedUser = localStorage.getItem("kb_user");
    if (savedToken && savedUser) {
      try {
        const parsed: User = JSON.parse(savedUser);
        if (parsed.role === "admin") {
          setToken(savedToken);
          setUser(parsed);
        }
      } catch {}
    }
  }, []);

  async function loadMatches(authToken: string) {
    const res = await apiFetch("/api/admin/matches", {}, authToken);
    if (res.ok) {
      setMatches(res.data.matches || []);
    }
  }

  async function loadScorecard(matchId: string) {
    const res = await apiFetch(`/api/matches/${matchId}/scorecard`);
    if (res.ok) {
      setScorecard(res.data.scorecard);
    }
  }

  useEffect(() => {
    if (token && user?.role === "admin") {
      loadMatches(token);
      loadScorecard(selectedMatchId);
    }
  }, [token, user, selectedMatchId]);

  async function handleAdminLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError("");
    const res = await apiFetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(loginForm),
    });
    if (!res.ok) {
      setLoginError(res.data?.error || "Login failed");
      return;
    }
    if (res.data.user?.role !== "admin") {
      setLoginError("This account does not have admin privileges.");
      return;
    }
    setToken(res.data.token);
    setUser(res.data.user);
    localStorage.setItem("kb_token", res.data.token);
    localStorage.setItem("kb_user", JSON.stringify(res.data.user));
  }

  function logout() {
    setToken(null);
    setUser(null);
    localStorage.removeItem("kb_token");
    localStorage.removeItem("kb_user");
  }

  async function handleCreateMatch(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setCreateStatus("");
    const payload: Record<string, string> = {
      team_a: newMatch.team_a.trim(),
      team_b: newMatch.team_b.trim(),
    };
    if (newMatch.id.trim()) payload.id = newMatch.id.trim().toLowerCase();

    const res = await apiFetch(
      "/api/admin/matches",
      { method: "POST", body: JSON.stringify(payload) },
      token
    );
    if (!res.ok) {
      setCreateStatus(`Error: ${res.data?.error || "Could not create match"}`);
      return;
    }
    const created: AdminMatch = res.data.match;
    setNewMatch({ team_a: "", team_b: "", id: "" });
    setCreateStatus(`Created match "${created.id}" (${created.team_a} vs ${created.team_b})`);
    await loadMatches(token);
    setSelectedMatchId(created.id);
  }

  async function scoreBall(payload: {
    runs_off_bat?: number;
    extras_runs?: number;
    extra_type?: "none" | "wide" | "noball" | "bye" | "legbye";
    is_wicket?: boolean;
    label: string;
  }) {
    if (!token || busy) return;
    setBusy(true);
    setLastLog("");

    const res = await apiFetch(
      `/api/admin/matches/${selectedMatchId}/balls`,
      {
        method: "POST",
        body: JSON.stringify({
          batsman: batsman.trim() || "Batter",
          bowler: bowler.trim() || "Bowler",
          runs_off_bat: payload.runs_off_bat ?? 0,
          extras_runs: payload.extras_runs ?? 0,
          extra_type: payload.extra_type ?? "none",
          is_wicket: payload.is_wicket ?? false,
          wicket_type: payload.is_wicket ? wicketType : null,
        }),
      },
      token
    );

    setBusy(false);
    if (!res.ok) {
      setLastLog(`Error: ${res.data?.error || "Failed to score ball"}`);
      return;
    }

    setScorecard(res.data.scorecard);
    setLastLog(
      `Broadcasted seq #${res.data.ball.seq}: ${payload.label} (${bowler} to ${batsman}) -> ${res.data.scorecard.current.runs}/${res.data.scorecard.current.wickets} (${res.data.scorecard.current.overs} ov)`
    );
  }

  if (!user || user.role !== "admin") {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[#11192c] border border-slate-800 p-6 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <h1 className="text-xl font-bold text-emerald-400">Admin Live Scorer</h1>
            <Link href="/" className="text-xs text-slate-400 hover:text-white">
              Back to Live Match
            </Link>
          </div>
          <p className="text-xs text-slate-400 mb-4">
            Sign in with an admin account to create matches and score deliveries in real time.
          </p>
          <form onSubmit={handleAdminLogin} className="space-y-3">
            <input
              required
              type="email"
              value={loginForm.email}
              onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
              placeholder="Admin email"
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
            />
            <input
              required
              type="password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              placeholder="Admin password"
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
            />
            {loginError && <p className="text-xs text-rose-400">{loginError}</p>}
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Sign in as Admin
            </button>
          </form>
        </div>
      </div>
    );
  }

  const activeMatch = matches.find((m) => m.id === selectedMatchId);
  const cur = scorecard?.current;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800 bg-[#0d1321] sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <span className="text-lg font-extrabold text-emerald-400">KRIKBUZZ ADMIN SCORER</span>
            <Link href="/" className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700">
              Open Live Viewer
            </Link>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400">{user.email}</span>
            <button
              onClick={logout}
              className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer"
            >
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Live Scoring Pad */}
        <section className="lg:col-span-8 rounded-2xl bg-[#0f1626] border border-slate-800 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Active Match</label>
              <select
                value={selectedMatchId}
                onChange={(e) => setSelectedMatchId(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} - {m.team_a} vs {m.team_b}
                  </option>
                ))}
              </select>
            </div>

            <div className="text-right">
              <div className="text-xs text-slate-400">
                {activeMatch ? `${activeMatch.team_a} vs ${activeMatch.team_b}` : selectedMatchId} | Innings{" "}
                {scorecard?.current_innings ?? 1}
              </div>
              <div className="text-3xl font-black text-emerald-400">
                {cur ? `${cur.runs}/${cur.wickets}` : "0/0"}{" "}
                <span className="text-sm font-normal text-slate-300">({cur?.overs ?? "0.0"} ov)</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Striker (Batsman)</label>
              <input
                value={batsman}
                onChange={(e) => setBatsman(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Bowler</label>
              <input
                value={bowler}
                onChange={(e) => setBowler(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-400 mb-2">Score Legal Delivery (Runs Off Bat)</div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[0, 1, 2, 3, 4, 6].map((runs) => (
                <button
                  key={runs}
                  disabled={busy}
                  onClick={() => scoreBall({ runs_off_bat: runs, label: `${runs} run(s)` })}
                  className={`py-3 rounded-xl font-bold text-lg cursor-pointer disabled:opacity-50 ${
                    runs === 6
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : runs === 4
                      ? "bg-sky-500 text-slate-950 hover:bg-sky-400"
                      : "bg-slate-800 hover:bg-slate-700 text-white"
                  }`}
                >
                  {runs}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
            <div>
              <div className="text-xs text-slate-400 mb-2">Extras</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  disabled={busy}
                  onClick={() => scoreBall({ extras_runs: 1, extra_type: "wide", label: "Wide (+1)" })}
                  className="py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-sm font-semibold cursor-pointer"
                >
                  Wide (+1)
                </button>
                <button
                  disabled={busy}
                  onClick={() => scoreBall({ extras_runs: 1, extra_type: "noball", label: "No Ball (+1)" })}
                  className="py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-sm font-semibold cursor-pointer"
                >
                  No Ball (+1)
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 mb-2">Wicket</div>
              <div className="flex gap-2">
                <select
                  value={wicketType}
                  onChange={(e) => setWicketType(e.target.value as any)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-2 text-xs"
                >
                  <option value="caught">Caught</option>
                  <option value="bowled">Bowled</option>
                  <option value="lbw">LBW</option>
                  <option value="run out">Run Out</option>
                  <option value="stumped">Stumped</option>
                </select>
                <button
                  disabled={busy}
                  onClick={() => scoreBall({ is_wicket: true, label: `WICKET (${wicketType})` })}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-bold cursor-pointer"
                >
                  OUT (W)
                </button>
              </div>
            </div>
          </div>

          {lastLog && (
            <div className="rounded-xl bg-slate-900 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300">
              {lastLog}
            </div>
          )}
        </section>

        {/* Right: Create New Match */}
        <section className="lg:col-span-4 rounded-2xl bg-[#0f1626] border border-slate-800 p-5 h-fit">
          <h2 className="text-sm font-bold text-white mb-3">Create New Match</h2>
          <form onSubmit={handleCreateMatch} className="space-y-3">
            <input
              required
              placeholder="Team A (e.g. Mumbai Indians)"
              value={newMatch.team_a}
              onChange={(e) => setNewMatch({ ...newMatch, team_a: e.target.value })}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Team B (e.g. Chennai Super Kings)"
              value={newMatch.team_b}
              onChange={(e) => setNewMatch({ ...newMatch, team_b: e.target.value })}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
            />
            <input
              placeholder="Optional Match ID slug (e.g. mi-vs-csk)"
              value={newMatch.id}
              onChange={(e) => setNewMatch({ ...newMatch, id: e.target.value })}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              Create Match
            </button>
            {createStatus && <p className="text-xs text-emerald-400">{createStatus}</p>}
          </form>
        </section>
      </main>
    </div>
  );
}
