export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:4000/ws";

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface BallRecord {
  seq: number;
  match_id: string;
  cycle_id: number;
  innings: number;
  over_num: number;
  ball_in_over: number;
  batsman: string;
  bowler: string;
  runs_off_bat: number;
  extras_runs: number;
  extra_type: "none" | "wide" | "noball" | "bye" | "legbye";
  is_legal: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  commentary: string | null;
  created_at?: string;
}

export interface InningsScorecard {
  innings: number;
  runs: number;
  wickets: number;
  legal_balls: number;
  overs: string;
  run_rate: number;
  extras: number;
}

export interface MatchScorecard {
  cycle_id: number;
  current_innings: number;
  current_over: number;
  last_seq: number;
  innings: Record<number, InningsScorecard>;
  current: InningsScorecard;
}

export interface ChatMessage {
  id: string | number;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: string;
}

export interface LeaderboardRow {
  user_id: string;
  name: string;
  points: number;
  total_predictions: number;
  exact_hits: number;
}

export interface InningsSummary {
  id?: number;
  cycle_id: number;
  innings: number;
  summary: string;
}

export async function apiFetch<T = any>(
  path: string,
  opts: RequestInit = {},
  token?: string | null
): Promise<{ ok: boolean; status: number; data: T }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
