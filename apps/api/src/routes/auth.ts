import { FastifyInstance } from "fastify";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { signToken, AuthUser } from "../middleware/auth.js";

const signupSchema = z.object({
  email: z.string().email().toLowerCase().trim(),
  password: z.string().min(6),
  name: z.string().min(1).max(80).trim(),
});

const loginSchema = z.object({
  email: z.string().email().toLowerCase().trim(),
  password: z.string().min(1),
});

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/auth/signup", async (request, reply) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid signup payload", details: parsed.error.flatten() });
    }

    const { email, password, name } = parsed.data;
    const passwordHash = await bcrypt.hash(password, 10);

    try {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, 'fan')
         RETURNING id, email, name, role`,
        [email, passwordHash, name]
      );
      const user: AuthUser = rows[0];
      const token = signToken(user);
      return reply.code(201).send({ token, user });
    } catch (err: any) {
      if (err?.code === "23505") {
        return reply.code(409).send({ error: "Email already registered" });
      }
      throw err;
    }
  });

  app.post("/api/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid login payload" });
    }

    const { email, password } = parsed.data;
    const { rows } = await pool.query(
      `SELECT id, email, name, role, password_hash FROM users WHERE email = $1`,
      [email]
    );

    const record = rows[0];
    if (!record) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    const valid = await bcrypt.compare(password, record.password_hash);
    if (!valid) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    const user: AuthUser = {
      id: record.id,
      email: record.email,
      name: record.name,
      role: record.role,
    };
    const token = signToken(user);
    return reply.send({ token, user });
  });
}
