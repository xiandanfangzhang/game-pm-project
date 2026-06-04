import bcrypt from "bcryptjs";
import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { db, nowIso, rootDir, uploadDir } from "./db.js";
import { authToken, clearSession, createSession, requireAdmin, requireAuth } from "./auth.js";
import {
  assertNoDependencyCycle,
  dependencyIdsFor,
  hydratePath,
  periodKey,
  shortestPaths,
  workdaysBetween
} from "./algorithms.js";
import type { User, WorkItemRow, WorkStatus } from "./types.js";

const statuses: WorkStatus[] = ["未开始", "制作中", "审批", "结束"];
const app = express();
const upload = multer({ dest: uploadDir });

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));

function cleanUser(row: any): User {
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    created_at: row.created_at
  };
}

function parseId(value: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new Error("无效 ID");
  return id;
}

function validateDateRange(start: string, end: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw new Error("日期格式必须为 YYYY-MM-DD");
  }
  if (start > end) throw new Error("结束时间不能早于起始时间");
}

function validateWorkPayload(body: any, partial = false) {
  const item: any = {};
  const requireValue = (key: string) => {
    if (!partial && (body[key] === undefined || body[key] === "")) throw new Error(`${key} 不能为空`);
    return body[key];
  };
  for (const key of ["name", "description", "start_date", "end_date", "status"]) {
    const value = partial ? body[key] : requireValue(key);
    if (value !== undefined) item[key] = String(value);
  }
  for (const key of ["owner_id", "approver_id"]) {
    const value = partial ? body[key] : requireValue(key);
    if (value !== undefined) item[key] = parseId(String(value));
  }
  const hours = partial ? body.estimated_hours : requireValue("estimated_hours");
  if (hours !== undefined) {
    item.estimated_hours = Number(hours);
    if (!Number.isFinite(item.estimated_hours) || item.estimated_hours <= 0) {
      throw new Error("预计所需工时必须为正数");
    }
  }
  if (item.status !== undefined && !statuses.includes(item.status)) throw new Error("状态无效");
  const start = item.start_date ?? body.current_start_date;
  const end = item.end_date ?? body.current_end_date;
  if (start && end) validateDateRange(start, end);
  const dependencies = Array.isArray(body.dependency_ids)
    ? body.dependency_ids.map((id: unknown) => parseId(String(id)))
    : undefined;
  return { item, dependencies };
}

function canEditWork(user: User, item: WorkItemRow) {
  return user.role === "admin" || item.creator_id === user.id || item.owner_id === user.id;
}

function withPeople(row: WorkItemRow) {
  const users = db.prepare("SELECT id, username, display_name, role, created_at FROM users").all() as User[];
  const byId = new Map(users.map((user) => [user.id, user]));
  return {
    ...row,
    creator: byId.get(row.creator_id),
    owner: byId.get(row.owner_id),
    approver: byId.get(row.approver_id),
    dependency_ids: dependencyIdsFor(row.id)
  };
}

app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body ?? {};
  const row = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as any;
  if (!row || !bcrypt.compareSync(String(password ?? ""), row.password_hash)) {
    return res.status(401).json({ error: "用户名或密码错误" });
  }
  const token = createSession(row.id);
  res.json({ token, user: cleanUser(row), mustChangePassword: username === "admin" && password === "admin123" });
});

app.post("/api/auth/logout", requireAuth, (req, res) => {
  const token = authToken(req);
  if (token) clearSession(token);
  res.json({ ok: true });
});

app.get("/api/auth/me", requireAuth, (req, res) => res.json({ user: req.user }));

app.get("/api/users", requireAuth, (_req, res) => {
  const rows = db
    .prepare("SELECT id, username, display_name, role, created_at FROM users ORDER BY display_name")
    .all();
  res.json(rows);
});

app.post("/api/users", requireAuth, requireAdmin, (req, res) => {
  try {
    const { username, display_name, password, role } = req.body ?? {};
    if (!username || !display_name || !password) throw new Error("用户名、显示名和密码不能为空");
    if (!["admin", "member"].includes(role)) throw new Error("角色无效");
    const info = db
      .prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)")
      .run(username, display_name, bcrypt.hashSync(String(password), 10), role);
    res.status(201).json(cleanUser(db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid)));
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.patch("/api/users/:id", requireAuth, requireAdmin, (req, res) => {
  try {
    const id = parseId(String(req.params.id));
    const current = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!current) return res.status(404).json({ error: "用户不存在" });
    const { username, display_name, password, role } = req.body ?? {};
    if (role && !["admin", "member"].includes(role)) throw new Error("角色无效");
    db.prepare(
      `UPDATE users SET
       username = COALESCE(?, username),
       display_name = COALESCE(?, display_name),
       password_hash = COALESCE(?, password_hash),
       role = COALESCE(?, role)
       WHERE id = ?`
    ).run(
      username || null,
      display_name || null,
      password ? bcrypt.hashSync(String(password), 10) : null,
      role || null,
      id
    );
    res.json(cleanUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id)));
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.delete("/api/users/:id", requireAuth, requireAdmin, (req, res) => {
  try {
    const id = parseId(String(req.params.id));
    if (id === req.user!.id) throw new Error("不能删除当前登录用户");
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    res.json({ ok: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/work-items", requireAuth, (_req, res) => {
  const rows = db.prepare("SELECT * FROM work_items ORDER BY start_date, id").all() as WorkItemRow[];
  res.json(rows.map(withPeople));
});

app.post("/api/work-items", requireAuth, (req, res) => {
  try {
    const { item, dependencies } = validateWorkPayload(req.body);
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO work_items
           (name, description, creator_id, owner_id, approver_id, start_date, end_date, estimated_hours, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          item.name,
          item.description,
          req.user!.id,
          item.owner_id,
          item.approver_id,
          item.start_date,
          item.end_date,
          item.estimated_hours,
          item.status
        );
      const id = Number(info.lastInsertRowid);
      assertNoDependencyCycle(id, dependencies ?? []);
      for (const dependencyId of dependencies ?? []) {
        db.prepare("INSERT INTO work_item_dependencies (work_item_id, dependency_id) VALUES (?, ?)").run(id, dependencyId);
      }
      return id;
    });
    const id = tx();
    res.status(201).json(withPeople(db.prepare("SELECT * FROM work_items WHERE id = ?").get(id) as WorkItemRow));
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.patch("/api/work-items/:id", requireAuth, (req, res) => {
  try {
    const id = parseId(String(req.params.id));
    const current = db.prepare("SELECT * FROM work_items WHERE id = ?").get(id) as WorkItemRow | undefined;
    if (!current) return res.status(404).json({ error: "工作单不存在" });
    if (!canEditWork(req.user!, current)) return res.status(403).json({ error: "没有编辑此工作单的权限" });
    const { item, dependencies } = validateWorkPayload(
      { ...req.body, current_start_date: current.start_date, current_end_date: current.end_date },
      true
    );
    if (item.status === "结束" && current.status === "审批" && req.user!.role !== "admin" && current.approver_id !== req.user!.id) {
      return res.status(403).json({ error: "只有审批人或管理员可以确认结束" });
    }
    if (item.status === "结束" && current.status !== "结束" && current.status !== "审批") {
      return res.status(400).json({ error: "工作单需先进入审批状态才能结束" });
    }
    const nextDependencies = dependencies ?? dependencyIdsFor(id);
    assertNoDependencyCycle(id, nextDependencies);
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE work_items SET
         name = COALESCE(?, name),
         description = COALESCE(?, description),
         owner_id = COALESCE(?, owner_id),
         approver_id = COALESCE(?, approver_id),
         start_date = COALESCE(?, start_date),
         end_date = COALESCE(?, end_date),
         estimated_hours = COALESCE(?, estimated_hours),
         status = COALESCE(?, status),
         updated_at = ?
         WHERE id = ?`
      ).run(
        item.name ?? null,
        item.description ?? null,
        item.owner_id ?? null,
        item.approver_id ?? null,
        item.start_date ?? null,
        item.end_date ?? null,
        item.estimated_hours ?? null,
        item.status ?? null,
        nowIso(),
        id
      );
      if (dependencies) {
        db.prepare("DELETE FROM work_item_dependencies WHERE work_item_id = ?").run(id);
        for (const dependencyId of dependencies) {
          db.prepare("INSERT INTO work_item_dependencies (work_item_id, dependency_id) VALUES (?, ?)").run(id, dependencyId);
        }
      }
    });
    tx();
    res.json(withPeople(db.prepare("SELECT * FROM work_items WHERE id = ?").get(id) as WorkItemRow));
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.delete("/api/work-items/:id", requireAuth, (req, res) => {
  try {
    const id = parseId(String(req.params.id));
    const item = db.prepare("SELECT * FROM work_items WHERE id = ?").get(id) as WorkItemRow | undefined;
    if (!item) return res.status(404).json({ error: "工作单不存在" });
    if (req.user!.role !== "admin" && item.creator_id !== req.user!.id) return res.status(403).json({ error: "没有删除权限" });
    db.prepare("DELETE FROM work_items WHERE id = ?").run(id);
    res.json({ ok: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/work-items/:id/attachments", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT * FROM attachments WHERE work_item_id = ? ORDER BY uploaded_at DESC").all(req.params.id);
  res.json(rows);
});

app.post("/api/work-items/:id/attachments", requireAuth, upload.single("file"), (req, res) => {
  try {
    const id = parseId(String(req.params.id));
    const item = db.prepare("SELECT * FROM work_items WHERE id = ?").get(id) as WorkItemRow | undefined;
    if (!item) return res.status(404).json({ error: "工作单不存在" });
    if (!canEditWork(req.user!, item)) return res.status(403).json({ error: "没有上传权限" });
    if (!req.file) throw new Error("请选择附件文件");
    const info = db
      .prepare(
        "INSERT INTO attachments (work_item_id, original_name, stored_name, size, uploaded_by) VALUES (?, ?, ?, ?, ?)"
      )
      .run(id, req.file.originalname, req.file.filename, req.file.size, req.user!.id);
    res.status(201).json(db.prepare("SELECT * FROM attachments WHERE id = ?").get(info.lastInsertRowid));
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/work-items/:workItemId/attachments/:attachmentId/download", requireAuth, (req, res) => {
  const attachment = db
    .prepare("SELECT * FROM attachments WHERE id = ? AND work_item_id = ?")
    .get(req.params.attachmentId, req.params.workItemId) as any;
  if (!attachment) return res.status(404).json({ error: "附件不存在" });
  res.download(path.join(uploadDir, attachment.stored_name), attachment.original_name);
});

app.delete("/api/work-items/:workItemId/attachments/:attachmentId", requireAuth, (req, res) => {
  const attachment = db
    .prepare("SELECT * FROM attachments WHERE id = ? AND work_item_id = ?")
    .get(req.params.attachmentId, req.params.workItemId) as any;
  if (!attachment) return res.status(404).json({ error: "附件不存在" });
  const item = db.prepare("SELECT * FROM work_items WHERE id = ?").get(req.params.workItemId) as WorkItemRow;
  if (!canEditWork(req.user!, item)) return res.status(403).json({ error: "没有删除附件权限" });
  fs.rmSync(path.join(uploadDir, attachment.stored_name), { force: true });
  db.prepare("DELETE FROM attachments WHERE id = ?").run(attachment.id);
  res.json({ ok: true });
});

app.get("/api/reports/time", requireAuth, (req, res) => {
  const period = String(req.query.period ?? "week") as "week" | "month" | "year";
  if (!["week", "month", "year"].includes(period)) return res.status(400).json({ error: "统计周期无效" });
  const rows = db.prepare("SELECT * FROM work_items").all() as WorkItemRow[];
  const users = db.prepare("SELECT id, display_name FROM users").all() as Array<{ id: number; display_name: string }>;
  const userNames = new Map(users.map((user) => [user.id, user.display_name]));
  const buckets = new Map<string, { user_id: number; user_name: string; period: string; hours: number }>();
  for (const item of rows) {
    const days = workdaysBetween(item.start_date, item.end_date);
    const dailyHours = item.estimated_hours / days.length;
    for (const day of days) {
      const key = `${item.owner_id}:${periodKey(day, period)}`;
      const bucket = buckets.get(key) ?? {
        user_id: item.owner_id,
        user_name: userNames.get(item.owner_id) ?? "未知成员",
        period: periodKey(day, period),
        hours: 0
      };
      bucket.hours += dailyHours;
      buckets.set(key, bucket);
    }
  }
  res.json([...buckets.values()].map((row) => ({ ...row, hours: Number(row.hours.toFixed(2)) })));
});

app.get("/api/reports/burndown", requireAuth, (_req, res) => {
  const items = db.prepare("SELECT * FROM work_items").all() as WorkItemRow[];
  if (!items.length) return res.json([]);
  const min = items.map((item) => item.start_date).sort()[0];
  const max = items.map((item) => item.end_date).sort().at(-1)!;
  const total = items.reduce((sum, item) => sum + item.estimated_hours, 0);
  const days: any[] = [];
  const cursor = new Date(`${min}T00:00:00`);
  const last = new Date(`${max}T00:00:00`);
  while (cursor <= last) {
    const day = cursor.toISOString().slice(0, 10);
    const completed = items
      .filter((item) => item.status === "结束" && item.end_date <= day)
      .reduce((sum, item) => sum + item.estimated_hours, 0);
    days.push({ date: day, remaining: Math.max(0, Number((total - completed).toFixed(2))), total });
    cursor.setDate(cursor.getDate() + 1);
  }
  res.json(days);
});

app.get("/api/work-items/:id/paths", requireAuth, (req, res) => {
  const id = parseId(String(req.params.id));
  const item = db.prepare("SELECT id FROM work_items WHERE id = ?").get(id);
  if (!item) return res.status(404).json({ error: "工作单不存在" });
  res.json({
    predecessors: shortestPaths(id, "predecessors").map(hydratePath),
    successors: shortestPaths(id, "successors").map(hydratePath)
  });
});

app.use(express.static(path.join(rootDir, "dist/client")));
app.get(/.*/, (_req, res) => res.sendFile(path.join(rootDir, "dist/client/index.html")));

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`Project manager API listening on http://127.0.0.1:${port}`);
});
