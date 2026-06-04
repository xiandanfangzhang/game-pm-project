import type { NextFunction, Request, Response } from "express";
import crypto from "node:crypto";
import { db } from "./db.js";
import type { User } from "./types.js";

export function createSession(userId: number) {
  const token = crypto.randomBytes(32).toString("hex");
  const expires = new Date();
  expires.setDate(expires.getDate() + 14);
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(
    token,
    userId,
    expires.toISOString()
  );
  return token;
}

export function clearSession(token: string) {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

export function authToken(req: Request) {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  if (typeof req.query.token === "string") return req.query.token;
  return undefined;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = authToken(req);
  if (!token) return res.status(401).json({ error: "请先登录" });
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > datetime('now')`
    )
    .get(token) as User | undefined;
  if (!row) return res.status(401).json({ error: "登录已失效" });
  req.user = row;
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "需要管理员权限" });
  next();
}
