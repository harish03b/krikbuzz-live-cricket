import { pool } from "../db/pool.js";
import { publishMatchEvent } from "./redis.js";
import { BallRecord, computeScorecard } from "./scorecard.js";
import { onBallSimulated } from "./simulator.js";

const GEMINI_MODELS = (
  process.env.GEMINI_MODELS ||
  "gemini-3.1-flash-lite,gemini-3.1-flash-lite-preview,gemini-3-flash-preview,gemini-3.5-flash-lite"
)
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

const modelCooldownUntil = new Map<string, number>();

async function ensureAiTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS innings_summaries (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      cycle_id INT NOT NULL,
      innings INT NOT NULL,
      summary TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (match_id, cycle_id, innings)
    );
  `);
}

async function callGemini(prompt: string, timeoutMs = 6000): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    return null;
  }

  const now = Date.now();
  for (const model of GEMINI_MODELS) {
    const cooldown = modelCooldownUntil.get(model) || 0;
    if (cooldown > now) continue;

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
          }),
        }
      );

      if (res.status === 429) {
        console.warn(`[Gemini] ${model} rate-limited (429). Cooling down 60s and trying next model.`);
        modelCooldownUntil.set(model, Date.now() + 60_000);
        continue;
      }

      if (!res.ok) {
        console.warn(`[Gemini] ${model} failed with HTTP ${res.status}. Trying next model.`);
        continue;
      }

      const data: any = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return text;
    } catch (err) {
      console.warn(`[Gemini] ${model} error:`, (err as Error)?.message || err);
    }
  }

  return null;
}

function fallbackBallCommentary(ball: BallRecord): string {
  const label = `${ball.over_num - 1}.${ball.ball_in_over}`;
  if (ball.is_wicket) {
    return `${label}: OUT! ${ball.batsman} is ${ball.wicket_type || "dismissed"} off ${ball.bowler}!`;
  }
  if (ball.extra_type === "wide") {
    return `${label}: Wide ball from ${ball.bowler}, ${ball.extras_runs} extra run added.`;
  }
  if (ball.extra_type === "noball") {
    return `${label}: No-ball from ${ball.bowler}! ${ball.runs_off_bat + ball.extras_runs} runs added.`;
  }
  if (ball.runs_off_bat === 6) {
    return `${label}: SIX! ${ball.batsman} launches ${ball.bowler} over the ropes!`;
  }
  if (ball.runs_off_bat === 4) {
    return `${label}: FOUR! Crisp boundary by ${ball.batsman} off ${ball.bowler}.`;
  }
  if (ball.runs_off_bat === 0) {
    return `${label}: Dot ball. Tight line from ${ball.bowler} to ${ball.batsman}.`;
  }
  return `${label}: ${ball.batsman} takes ${ball.runs_off_bat} run${ball.runs_off_bat > 1 ? "s" : ""} off ${ball.bowler}.`;
}

export async function generateBallCommentary(ball: BallRecord): Promise<string> {
  const prompt = `Write one vivid, single-sentence live cricket commentary line (max 22 words) using ONLY these facts:
Over: ${ball.over_num - 1}.${ball.ball_in_over}, Bowler: ${ball.bowler}, Batsman: ${ball.batsman}, Runs off bat: ${ball.runs_off_bat}, Extras: ${ball.extras_runs} (${ball.extra_type}), Wicket: ${ball.is_wicket ? ball.wicket_type : "no"}.
Do not invent fielding positions, speeds, or player stats not listed.`;

  const isKeyBall = ball.is_wicket || ball.runs_off_bat >= 4 || ball.ball_in_over === 6;
  const aiText = isKeyBall ? await callGemini(prompt, 4000) : null;
  const commentary = aiText || fallbackBallCommentary(ball);

  await pool.query(
    `UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3`,
    [commentary, ball.match_id, ball.seq]
  );

  await publishMatchEvent(ball.match_id, {
    type: "commentary_update",
    match_id: ball.match_id,
    seq: ball.seq,
    commentary,
  });

  return commentary;
}

export async function buildMatchFacts(matchId: string) {
  const matchRes = await pool.query(
    `SELECT id, team_a, team_b, status, current_innings, current_over, cycle_id
     FROM matches WHERE id = $1`,
    [matchId]
  );
  if (matchRes.rowCount === 0) return null;

  const match = matchRes.rows[0];
  const ballsRes = await pool.query<BallRecord>(
    `SELECT seq, match_id, cycle_id, innings, over_num, ball_in_over,
            batsman, bowler, runs_off_bat, extras_runs, extra_type,
            is_legal, is_wicket, wicket_type, commentary, created_at
     FROM balls
     WHERE match_id = $1 AND cycle_id = $2
     ORDER BY seq ASC`,
    [matchId, match.cycle_id]
  );

  const balls = ballsRes.rows;
  const scorecard = computeScorecard(balls, match.cycle_id);

  const batterStats = new Map<string, { runs: number; balls: number; fours: number; sixes: number; out: boolean }>();
  const bowlerStats = new Map<string, { runs: number; legal_balls: number; wickets: number }>();

  for (const b of balls) {
    if (b.innings !== scorecard.current_innings) continue;

    const bat = batterStats.get(b.batsman) || { runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    bat.runs += b.runs_off_bat;
    if (b.extra_type !== "wide") bat.balls += 1;
    if (b.runs_off_bat === 4) bat.fours += 1;
    if (b.runs_off_bat === 6) bat.sixes += 1;
    if (b.is_wicket) bat.out = true;
    batterStats.set(b.batsman, bat);

    const bowl = bowlerStats.get(b.bowler) || { runs: 0, legal_balls: 0, wickets: 0 };
    bowl.runs += b.runs_off_bat + b.extras_runs;
    if (b.is_legal) bowl.legal_balls += 1;
    if (b.is_wicket) bowl.wickets += 1;
    bowlerStats.set(b.bowler, bowl);
  }

  const batters = [...batterStats.entries()]
    .map(([name, s]) => ({ name, ...s }))
    .sort((a, b) => b.runs - a.runs);

  const bowlers = [...bowlerStats.entries()]
    .map(([name, s]) => ({ name, ...s }))
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const recentBalls = balls.slice(-10).map((b) => ({
    seq: b.seq,
    over: `${b.over_num - 1}.${b.ball_in_over}`,
    batsman: b.batsman,
    bowler: b.bowler,
    runs: b.runs_off_bat + b.extras_runs,
    extra_type: b.extra_type,
    is_wicket: b.is_wicket,
    wicket_type: b.wicket_type,
  }));

  return {
    match: {
      id: match.id,
      team_a: match.team_a,
      team_b: match.team_b,
      status: match.status,
      cycle_id: match.cycle_id,
    },
    scorecard,
    current_innings_batters: batters,
    current_innings_bowlers: bowlers,
    recent_balls: recentBalls,
  };
}

export async function generateInningsSummary(ball: BallRecord) {
  await ensureAiTables();
  const facts = await buildMatchFacts(ball.match_id);
  if (!facts) return;

  const inn = facts.scorecard.innings[ball.innings];
  const battingTeam = ball.innings === 1 ? facts.match.team_a : facts.match.team_b;

  const prompt = `Write a concise 2-sentence cricket innings summary using ONLY these verified facts:
Batting team: ${battingTeam} (Innings ${ball.innings})
Total: ${inn.runs}/${inn.wickets} in ${inn.overs} overs (Run rate: ${inn.run_rate}, Extras: ${inn.extras})
Top batters: ${JSON.stringify(facts.current_innings_batters.slice(0, 3))}
Top bowlers: ${JSON.stringify(facts.current_innings_bowlers.slice(0, 3))}
Do not add any stats or events not present above.`;

  const aiSummary = await callGemini(prompt, 6000);
  const summary =
    aiSummary ||
    `${battingTeam} finished Innings ${ball.innings} on ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.run_rate}, ${inn.extras} extras).`;

  await pool.query(
    `INSERT INTO innings_summaries (match_id, cycle_id, innings, summary)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (match_id, cycle_id, innings) DO UPDATE SET summary = EXCLUDED.summary`,
    [ball.match_id, ball.cycle_id, ball.innings, summary]
  );

  await publishMatchEvent(ball.match_id, {
    type: "innings_summary",
    match_id: ball.match_id,
    cycle_id: ball.cycle_id,
    innings: ball.innings,
    summary,
  });
}

export async function answerMatchQuestion(matchId: string, question: string) {
  const facts = await buildMatchFacts(matchId);
  if (!facts) return null;

  const prompt = `You are Krikbuzz Live's strictly grounded match assistant.
RULES:
1. Answer ONLY using the LIVE_MATCH_DATA JSON below.
2. NEVER use outside knowledge, cricket history, weather, pitch reports, career stats, or speculation.
3. If the question asks about anything NOT explicitly present in LIVE_MATCH_DATA, reply ONLY with:
   "I don't have that information in the current live match data."
4. Keep answers concise (1-3 sentences) and cite exact numbers from LIVE_MATCH_DATA.

LIVE_MATCH_DATA:
${JSON.stringify(facts)}

USER_QUESTION:
${question}`;

  const aiAnswer = await callGemini(prompt, 7000);

  if (aiAnswer) {
    const grounded = !aiAnswer.toLowerCase().includes("don't have that information");
    return {
      answer: aiAnswer,
      grounded,
      snapshot: {
        innings: facts.scorecard.current_innings,
        runs: facts.scorecard.current.runs,
        wickets: facts.scorecard.current.wickets,
        overs: facts.scorecard.current.overs,
        run_rate: facts.scorecard.current.run_rate,
      },
    };
  }

  // Deterministic fallback if GEMINI_API_KEY is missing/unavailable
  const q = question.toLowerCase();
  const cur = facts.scorecard.current;
  if (q.includes("score") || q.includes("run") || q.includes("wicket") || q.includes("over")) {
    return {
      answer: `${facts.match.team_a} vs ${facts.match.team_b} (Innings ${cur.innings}): ${cur.runs}/${cur.wickets} in ${cur.overs} overs (Run Rate: ${cur.run_rate}, Extras: ${cur.extras}).`,
      grounded: true,
      snapshot: {
        innings: cur.innings,
        runs: cur.runs,
        wickets: cur.wickets,
        overs: cur.overs,
        run_rate: cur.run_rate,
      },
    };
  }

  return {
    answer: "I don't have that information in the current live match data.",
    grounded: false,
    snapshot: {
      innings: cur.innings,
      runs: cur.runs,
      wickets: cur.wickets,
      overs: cur.overs,
      run_rate: cur.run_rate,
    },
  };
}

export function registerAiCommentaryHook() {
  ensureAiTables().catch((err) => console.error("Failed to ensure AI tables:", err));

  onBallSimulated(async (ball, _overCompleted, inningsCompleted) => {
    // Fire-and-forget async commentary generation (never blocks ball delivery)
    void generateBallCommentary(ball).catch((err) => {
      console.error("Async commentary failed:", err);
    });

    if (inningsCompleted) {
      void generateInningsSummary(ball).catch((err) => {
        console.error("Innings summary failed:", err);
      });
    }
  });
}
