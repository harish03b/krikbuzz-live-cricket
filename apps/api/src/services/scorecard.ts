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

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Number((runs / (legalBalls / 6)).toFixed(2));
}

export function computeScorecard(balls: BallRecord[], cycleId = 1): MatchScorecard {
  const activeBalls = balls.filter((b) => b.cycle_id === cycleId);

  const initInnings = (inn: number): InningsScorecard => ({
    innings: inn,
    runs: 0,
    wickets: 0,
    legal_balls: 0,
    overs: "0.0",
    run_rate: 0,
    extras: 0,
  });

  const inningsMap: Record<number, InningsScorecard> = {
    1: initInnings(1),
    2: initInnings(2),
  };

  let currentInnings = 1;
  let currentOver = 0;
  let lastSeq = 0;

  for (const b of activeBalls) {
    const inn = inningsMap[b.innings] ?? initInnings(b.innings);
    inn.runs += b.runs_off_bat + b.extras_runs;
    inn.extras += b.extras_runs;
    if (b.is_legal) inn.legal_balls += 1;
    if (b.is_wicket) inn.wickets += 1;
    inningsMap[b.innings] = inn;

    if (b.innings >= currentInnings) {
      currentInnings = b.innings;
      currentOver = b.over_num;
    }
    if (b.seq > lastSeq) lastSeq = b.seq;
  }

  for (const inn of Object.values(inningsMap)) {
    inn.overs = formatOvers(inn.legal_balls);
    inn.run_rate = computeRunRate(inn.runs, inn.legal_balls);
  }

  return {
    cycle_id: cycleId,
    current_innings: currentInnings,
    current_over: currentOver,
    last_seq: lastSeq,
    innings: inningsMap,
    current: inningsMap[currentInnings],
  };
}
