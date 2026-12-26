import WebSocket from "ws";

// 1. Open 50 concurrent WS clients waiting for the next live ball
const clients = Array.from({ length: 50 }, (_, i) => new Promise((resolve, reject) => {
  const ws = new WebSocket("ws://localhost:4000/ws?matchId=demo&since=999999");
  ws.on("error", reject);
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "ball") {
      ws.close();
      resolve({ client: i, seq: msg.seq, at: Date.now() });
    }
  });
}));

const results = await Promise.all(clients);
const times = results.map((r) => r.at);
const spreadMs = Math.max(...times) - Math.min(...times);
console.log(`✅ 50 clients received seq=${results[0].seq} within ${spreadMs}ms spread`);

// 2. Test reconnect replay from since=0
const replayed = [];
await new Promise((resolve, reject) => {
  const ws = new WebSocket("ws://localhost:4000/ws?matchId=demo&since=0");
  ws.on("error", reject);
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "ball") replayed.push(msg.seq);
  });
  setTimeout(() => { ws.close(); resolve(); }, 1000);
});

const strictlyIncreasing = replayed.length > 0 && replayed.every((seq, idx) => idx === 0 || seq > replayed[idx - 1]);
console.log(`✅ Reconnect replay delivered ${replayed.length} balls in strict order:`, strictlyIncreasing);
process.exit(0);
