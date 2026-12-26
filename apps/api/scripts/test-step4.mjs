const BASE = "http://localhost:4000";

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const email = `fan_${Date.now()}@test.com`;
const auth = await req("/api/auth/signup", {
  method: "POST",
  body: JSON.stringify({ email, password: "password123", name: "Cricket Fan" }),
});
const headers = { Authorization: `Bearer ${auth.body.token}` };
console.log("1. Signup:", auth.status === 201 ? "✅ 201" : `❌ ${auth.status}`);

const sc = await req("/api/matches/demo/scorecard");
const curInn = sc.body.scorecard.current_innings;
const curOver = sc.body.scorecard.current_over || 1;

const locked = await req("/api/matches/demo/predictions", {
  method: "POST",
  headers,
  body: JSON.stringify({ innings: curInn, over: curOver, bucket: "6-10" }),
});
console.log("2. Locked over rejected:", locked.status === 409 ? "✅ 409" : `❌ ${locked.status}`, locked.body.error || "");

// Always pick a strictly future over regardless of where the 5-over demo cycle is
const futureInn = 2;
const futureOver = 10;
const pred1 = await req("/api/matches/demo/predictions", {
  method: "POST",
  headers,
  body: JSON.stringify({ innings: futureInn, over: futureOver, bucket: "6-10" }),
});
console.log("3. Valid prediction:", pred1.status === 201 ? "✅ 201" : `❌ ${pred1.status}`);

const predDup = await req("/api/matches/demo/predictions", {
  method: "POST",
  headers,
  body: JSON.stringify({ innings: futureInn, over: futureOver, bucket: "11+" }),
});
console.log("4. Duplicate prediction rejected:", predDup.status === 409 ? "✅ 409" : `❌ ${predDup.status}`);

const lb = await req("/api/matches/demo/leaderboard");
console.log("5. Leaderboard:", lb.status === 200 ? `✅ 200 (${lb.body.leaderboard.length} rows)` : `❌ ${lb.status}`);

const abuse = await req("/api/matches/demo/chat", {
  method: "POST",
  headers,
  body: JSON.stringify({ text: "you are a fucking idiot" }),
});
console.log("6. Abusive chat blocked:", abuse.status === 422 ? "✅ 422" : `❌ ${abuse.status}`);

const statuses = [];
for (let i = 1; i <= 6; i++) {
  const r = await req("/api/matches/demo/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({ text: `Great shot number ${i}!` }),
  });
  statuses.push(r.status);
}
const rateOk = statuses.slice(0, 5).every((s) => s === 201) && statuses[5] === 429;
console.log("7. Chat rate limit (5x201 + 429):", rateOk ? "✅ PASS" : "❌ FAIL", statuses);
