import { describe, it, expect } from "vitest";
import { computeScorecard, BallRecord } from "../scorecard.js";

function makeBall(overrides: Partial<BallRecord> = {}): BallRecord {
  return {
    seq: 1,
    match_id: "demo",
    cycle_id: 1,
    innings: 1,
    over_num: 1,
    ball_in_over: 1,
    batsman: "Virat Kohli",
    bowler: "Pat Cummins",
    runs_off_bat: 0,
    extras_runs: 0,
    extra_type: "none",
    is_legal: true,
    is_wicket: false,
    wicket_type: null,
    commentary: null,
    ...overrides,
  };
}

describe("computeScorecard", () => {
  it("returns a clean 0/0 scorecard when no balls have been bowled", () => {
    const sc = computeScorecard([], 1);
    expect(sc.cycle_id).toBe(1);
    expect(sc.current_innings).toBe(1);
    expect(sc.current.runs).toBe(0);
    expect(sc.current.wickets).toBe(0);
    expect(sc.current.legal_balls).toBe(0);
    expect(sc.current.overs).toBe("0.0");
    expect(sc.current.run_rate).toBe(0);
    expect(sc.current.extras).toBe(0);
  });

  it("calculates runs, wickets, overs, and run rate accurately", () => {
    // 8 legal balls = 1.2 overs, 17 runs (16 off bat + 1 wide), 1 wicket -> CRR 12.75
    const balls: BallRecord[] = [
      makeBall({ seq: 1, over_num: 1, ball_in_over: 1, runs_off_bat: 4 }),
      makeBall({ seq: 2, over_num: 1, ball_in_over: 2, runs_off_bat: 0 }),
      makeBall({ seq: 3, over_num: 1, ball_in_over: 3, runs_off_bat: 2 }),
      makeBall({ seq: 4, over_num: 1, ball_in_over: 4, runs_off_bat: 4 }),
      makeBall({ seq: 5, over_num: 1, ball_in_over: 4, extras_runs: 1, extra_type: "wide", is_legal: false }),
      makeBall({ seq: 6, over_num: 1, ball_in_over: 5, is_wicket: true, wicket_type: "caught" }),
      makeBall({ seq: 7, over_num: 1, ball_in_over: 6, runs_off_bat: 0 }),
      makeBall({ seq: 8, over_num: 2, ball_in_over: 1, runs_off_bat: 0 }),
      makeBall({ seq: 9, over_num: 2, ball_in_over: 2, runs_off_bat: 6 }),
    ];

    const sc = computeScorecard(balls, 1);
    expect(sc.last_seq).toBe(9);
    expect(sc.current.runs).toBe(17);
    expect(sc.current.wickets).toBe(1);
    expect(sc.current.legal_balls).toBe(8);
    expect(sc.current.overs).toBe("1.2");
    expect(sc.current.extras).toBe(1);
    expect(sc.current.run_rate).toBe(12.75);
  });

  it("does not count wides or no-balls toward legal_balls or overs", () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, extras_runs: 1, extra_type: "wide", is_legal: false }),
      makeBall({ seq: 2, runs_off_bat: 4, extras_runs: 1, extra_type: "noball", is_legal: false }),
      makeBall({ seq: 3, runs_off_bat: 1, is_legal: true }),
    ];

    const sc = computeScorecard(balls, 1);
    expect(sc.current.runs).toBe(7);
    expect(sc.current.extras).toBe(2);
    expect(sc.current.legal_balls).toBe(1);
    expect(sc.current.overs).toBe("0.1");
  });

  it("tracks Innings 1 and Innings 2 totals independently", () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, innings: 1, runs_off_bat: 6 }),
      makeBall({ seq: 2, innings: 1, runs_off_bat: 4 }),
      makeBall({ seq: 3, innings: 2, runs_off_bat: 2 }),
      makeBall({ seq: 4, innings: 2, is_wicket: true, wicket_type: "bowled" }),
    ];

    const sc = computeScorecard(balls, 1);
    expect(sc.current_innings).toBe(2);
    expect(sc.innings[1].runs).toBe(10);
    expect(sc.innings[1].wickets).toBe(0);
    expect(sc.innings[2].runs).toBe(2);
    expect(sc.innings[2].wickets).toBe(1);
    expect(sc.current.runs).toBe(2);
  });
});
