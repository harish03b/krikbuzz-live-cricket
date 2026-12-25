import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import { pool } from "./pool.js";

export async function initDb() {
  const schemaPath = path.resolve(process.cwd(), "src/db/schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf-8");
  await pool.query(sql);

  await pool.query(
    `INSERT INTO matches (id, team_a, team_b, status)
     VALUES ('demo', 'India', 'Australia', 'live')
     ON CONFLICT (id) DO NOTHING`
  );

  const adminHash = await bcrypt.hash("Admin@123", 10);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ('admin@krikbuzz.live', $1, 'Match Admin', 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [adminHash]
  );

  console.log("✅ Database schema initialized and demo match + admin seeded.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  initDb()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("❌ DB init failed:", err);
      process.exit(1);
    });
}
