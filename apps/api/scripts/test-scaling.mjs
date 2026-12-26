const NGINX_HTTP = "http://localhost:8080";
const NGINX_WS = "ws://localhost:8080/ws?matchId=demo&since=999999";
const API2_WS = "ws://localhost:4002/ws?matchId=demo&since=999999";

// 1. Verify Nginx round-robin hits both api-1 and api-2
const seen = new Set();
const sequence = [];
for (let i = 0; i < 6; i++) {
  const res = await fetch(`${NGINX_HTTP}/api/health`);
  const body = await res.json();
  const hdr = res.headers.get("x-instance-id");
  seen.add(body.instance);
  sequence.push(`${body.instance}(hdr=${hdr})`);
}
console.log(
  "1. Nginx Load Balancing:",
  seen.has("api-1") && seen.has("api-2") ? "PASS" : "FAIL",
  sequence.join(" -> ")
);

function waitForLiveBall(url, label, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      resolve({ ok: false, label, reason: "timeout" });
    }, timeoutMs);

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "ball") {
          clearTimeout(timer);
          ws.close();
          resolve({ ok: true, label, seq: msg.seq, over: `${msg.over_num - 1}.${msg.ball_in_over}` });
        }
      } catch {}
    };

    ws.onerror = () => {
      clearTimeout(timer);
      resolve({ ok: false, label, reason: "ws error" });
    };
  });
}

// 2. Verify api-2 (simulator=false) receives live balls produced by api-1 via Redis Pub/Sub
const crossInstance = await waitForLiveBall(API2_WS, "api-2 direct");
console.log(
  "2. Cross-Instance Redis Pub/Sub (api-1 -> api-2):",
  crossInstance.ok ? `PASS (received seq #${crossInstance.seq} at ${crossInstance.over})` : `FAIL (${crossInstance.reason})`
);

// 3. Verify WebSocket upgrade & streaming through Nginx (:8080)
const throughNginx = await waitForLiveBall(NGINX_WS, "nginx :8080");
console.log(
  "3. WebSocket via Nginx Proxy (:8080):",
  throughNginx.ok ? `PASS (received seq #${throughNginx.seq} at ${throughNginx.over})` : `FAIL (${throughNginx.reason})`
);
