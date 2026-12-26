import Fastify from "fastify";
import cors from "@fastify/cors";
import { initDb } from "./db/init.js";
import { authRoutes } from "./routes/auth.js";
import { matchRoutes } from "./routes/matches.js";
import { predictionRoutes } from "./routes/predictions.js";
import { chatRoutes } from "./routes/chat.js";
import { aiRoutes } from "./routes/ai.js";
import { adminRoutes } from "./routes/admin.js";
import { attachWebSocketHub } from "./ws/hub.js";
import { startDemoSimulator } from "./services/simulator.js";
import { registerPredictionScoringHook } from "./services/predictions.js";
import { registerAiCommentaryHook } from "./services/ai.js";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true, credentials: true });

app.get("/api/health", async () => {
  return { status: "ok" };
});

await app.register(authRoutes);
await app.register(matchRoutes);
await app.register(predictionRoutes);
await app.register(chatRoutes);
await app.register(aiRoutes);
await app.register(adminRoutes);

registerPredictionScoringHook();
registerAiCommentaryHook();

const PORT = Number(process.env.PORT || 4000);

async function start() {
  await initDb();
  attachWebSocketHub(app.server);
  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`Krikbuzz API + WS Hub listening on port ${PORT}`);
  startDemoSimulator(3000);
}

start().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
