import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { SqliteStore } from "./db.ts";

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 32);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, saltHex, hashHex] = stored.split(":");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const hash = scryptSync(pw, Buffer.from(saltHex, "hex"), 32);
  return timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export type Role = "owner" | "manager" | "staff" | "viewer";
const RANK: Record<Role, number> = { viewer: 0, staff: 1, manager: 2, owner: 3 };

export interface AuthUser { id: string; tenantId: string; email: string; name: string; role: Role }

declare module "fastify" {
  interface FastifyRequest { user?: AuthUser }
}

/** Role-based access (PRD 04). */
export function requireRole(store: SqliteStore, min: Role) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const h = req.headers.authorization;
    const token = h?.startsWith("Bearer ") ? h.slice(7) : undefined;
    const u = token ? store.sessionUser(token) : undefined;
    if (!u) return reply.code(401).send({ error: "unauthorized" });
    if (RANK[u.role as Role] < RANK[min]) return reply.code(403).send({ error: "forbidden", need: min });
    req.user = { id: u.id, tenantId: u.tenant_id, email: u.email, name: u.name, role: u.role as Role };
  };
}
