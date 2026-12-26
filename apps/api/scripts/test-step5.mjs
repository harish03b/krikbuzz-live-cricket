const BASE = "http://localhost:4000";

async function req(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// Wait 5s so at least 1 new ball gets async AI commentary
await new Promise((r) => setTimeout(r, 5000));

// 1. Verify async commentary populated on recent balls
const ballsRes = await req("/api/matches/demo/balls?since=0");
const withCommentary = (ballsRes.body.balls || []).filter((b) => b.commentary && b.commentary.length > 5);
console.log(
  "1. Async ball commentary:",
  withCommentary.length > 0 ? `✅ ${withCommentary.length} balls have commentary` : "❌ none yet"
);
if (withCommentary.length > 0) {
  console.log("   Sample:", withCommentary[withCommentary.length - 1].commentary);
}

// 2. Grounded question -> should answer with live numbers
const q1 = await req("/api/matches/demo/ask", {
  method: "POST",
  body: JSON.stringify({ question: "What is the current score, overs, and run rate?" }),
});
console.log("2. Grounded Ask:", q1.status === 200 && q1.body.grounded ? "✅ PASS" : "❌ FAIL");
console.log("   Answer:", q1.body.answer);

// 3. Out-of-scope question -> must refuse (zero hallucination)
const q2 = await req("/api/matches/demo/ask", {
  method: "POST",
  body: JSON.stringify({ question: "Who won the 1983 Cricket World Cup and what is the weather in Pune?" }),
});
console.log("3. Hallucination refusal:", q2.status === 200 && q2.body.grounded === false ? "✅ PASS" : "❌ FAIL");
console.log("   Answer:", q2.body.answer);

// 4. Innings summaries endpoint
const sum = await req("/api/matches/demo/summaries");
console.log("4. Summaries endpoint:", sum.status === 200 ? `✅ 200 (${sum.body.summaries.length} summaries)` : `❌ ${sum.status}`);
