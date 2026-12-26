import { IncomingMessage, Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { pool } from "../db/pool.js";
import { redisSub } from "../services/redis.js";

interface ClientEntry {
  ws: WebSocket;
  matchId: string;
  syncing: boolean;
  buffer: any[];
  isAlive: boolean;
}

const matchSubscribers = new Map<string, Set<ClientEntry>>();

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachWebSocketHub(httpServer: Server) {
  const wss = new WebSocketServer({ noServer: true });

  redisSub.psubscribe("match:*", (err: unknown) => {
    if (err) console.error("❌ Redis psubscribe failed:", err);
    else console.log("📡 WebSocket hub subscribed to Redis match:*");
  });

  redisSub.on("pmessage", (_pattern: string, channel: string, message: string) => {
    const matchId = channel.replace(/^match:/, "");
    const clients = matchSubscribers.get(matchId);
    if (!clients || clients.size === 0) return;

    let parsed: any;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.syncing) {
        client.buffer.push(parsed);
      } else {
        sendJson(client.ws, parsed);
      }
    }
  });

  httpServer.on("upgrade", (request: IncomingMessage, socket, head) => {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, url);
    });
  });

  wss.on("connection", async (ws: WebSocket, _request: IncomingMessage, url: URL) => {
    const matchId = url.searchParams.get("matchId") || "demo";
    const sinceRaw = url.searchParams.get("since") ?? "0";
    const since = Number.parseInt(sinceRaw, 10);
    const safeSince = Number.isNaN(since) || since < 0 ? 0 : since;

    const entry: ClientEntry = {
      ws,
      matchId,
      syncing: true,
      buffer: [],
      isAlive: true,
    };

    if (!matchSubscribers.has(matchId)) {
      matchSubscribers.set(matchId, new Set());
    }
    matchSubscribers.get(matchId)!.add(entry);

    ws.on("pong", () => {
      entry.isAlive = true;
    });

    ws.on("close", () => {
      matchSubscribers.get(matchId)?.delete(entry);
    });

    try {
      const { rows } = await pool.query(
        `SELECT seq, match_id, cycle_id, innings, over_num, ball_in_over,
                batsman, bowler, runs_off_bat, extras_runs, extra_type,
                is_legal, is_wicket, wicket_type, commentary, created_at
         FROM balls
         WHERE match_id = $1 AND seq > $2
         ORDER BY seq ASC`,
        [matchId, safeSince]
      );

      let highestSentSeq = safeSince;

      for (const ball of rows) {
        if (ws.readyState !== WebSocket.OPEN) return;
        sendJson(ws, { type: "ball", ...ball });
        if (ball.seq > highestSentSeq) highestSentSeq = ball.seq;
      }

      for (const bufferedEvent of entry.buffer) {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (bufferedEvent.type === "ball") {
          if (bufferedEvent.seq > highestSentSeq) {
            sendJson(ws, bufferedEvent);
            highestSentSeq = bufferedEvent.seq;
          }
        } else {
          sendJson(ws, bufferedEvent);
        }
      }

      entry.buffer = [];
      entry.syncing = false;
    } catch (err) {
      console.error("WS replay error:", err);
      ws.close(1011, "Replay error");
    }
  });

  const heartbeat = setInterval(() => {
    for (const clients of matchSubscribers.values()) {
      for (const entry of clients) {
        if (!entry.isAlive) {
          entry.ws.terminate();
          clients.delete(entry);
          continue;
        }
        entry.isAlive = false;
        entry.ws.ping();
      }
    }
  }, 30000);

  wss.on("close", () => clearInterval(heartbeat));
}
