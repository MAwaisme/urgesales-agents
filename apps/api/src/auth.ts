import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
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

/**
 * Stateless signed session tokens (HMAC-SHA256 with SESSION_SECRET).
 * Works when several server instances run behind a load balancer (Vercel, Render, k8s):
 * any instance can verify the token without a shared session table.
 */
const DEV_SECRET = "urgesales-dev-secret-change-me";
function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s !== "change-me") return s;
  if (process.env.NODE_ENV === "production" && !warned) {
    warned = true;
    console.warn("[auth] SESSION_SECRET is not set; using the insecure demo secret. Set SESSION_SECRET (openssl rand -hex 32) before real use.");
  }
  return DEV_SECRET;
}
let warned = false;
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");

export function newToken(user: AuthUser, days = 14): string {
  const body = Buffer.from(JSON.stringify({ ...user, exp: Date.now() + days * 86400_000, n: randomBytes(6).toString("base64url") })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyToken(token: string): AuthUser | undefined {
  const [body, sig] = token.split(".");
  if (!body || !sig) return undefined;
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return undefined;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AuthUser & { exp: number };
    if (!p.exp || p.exp < Date.now()) return undefined;
    return { id: p.id, tenantId: p.tenantId, email: p.email, name: p.name, role: p.role };
  } catch { return undefined; }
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
    const u = token ? verifyToken(token) : undefined;
    if (!u || store.isTokenRevoked(token!)) return reply.code(401).send({ error: "unauthorized" });
    if (RANK[u.role] < RANK[min]) return reply.code(403).send({ error: "forbidden", need: min });
    req.user = u;
  };
}
