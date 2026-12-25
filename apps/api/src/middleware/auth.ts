import { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

const getJwtSecret = () => process.env.JWT_SECRET || "dev-secret-change-me";

export function signToken(user: AuthUser): string {
  return jwt.sign(user, getJwtSecret(), { expiresIn: "7d" });
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return reply.code(401).send({ error: "Missing or invalid Authorization header" });
  }

  const token = header.slice(7);
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
    request.user = decoded;
  } catch {
    return reply.code(401).send({ error: "Invalid or expired token" });
  }
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  await requireAuth(request, reply);
  if (reply.sent) return;

  if (request.user?.role !== "admin") {
    return reply.code(403).send({ error: "Admin role required" });
  }
}
