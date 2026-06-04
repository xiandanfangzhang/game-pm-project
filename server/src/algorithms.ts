import { db } from "./db.js";
import type { WorkItemRow } from "./types.js";

export function listDependencies() {
  return db
    .prepare("SELECT work_item_id, dependency_id FROM work_item_dependencies")
    .all() as Array<{ work_item_id: number; dependency_id: number }>;
}

export function dependencyIdsFor(workItemId: number) {
  return db
    .prepare("SELECT dependency_id FROM work_item_dependencies WHERE work_item_id = ?")
    .all(workItemId)
    .map((row: any) => Number(row.dependency_id));
}

export function assertNoDependencyCycle(workItemId: number, dependencyIds: number[]) {
  if (dependencyIds.includes(workItemId)) throw new Error("工作单不能依赖自己");
  const allEdges = listDependencies().filter((edge) => edge.work_item_id !== workItemId);
  for (const dependencyId of dependencyIds) {
    allEdges.push({ work_item_id: workItemId, dependency_id: dependencyId });
  }
  const byItem = new Map<number, number[]>();
  for (const edge of allEdges) {
    byItem.set(edge.work_item_id, [...(byItem.get(edge.work_item_id) ?? []), edge.dependency_id]);
  }
  const stack = [...(byItem.get(workItemId) ?? [])];
  const seen = new Set<number>();
  while (stack.length) {
    const next = stack.pop()!;
    if (next === workItemId) throw new Error("前置工作单形成了循环依赖");
    if (seen.has(next)) continue;
    seen.add(next);
    stack.push(...(byItem.get(next) ?? []));
  }
}

export function workdaysBetween(start: string, end: string) {
  const dates: string[] = [];
  const cursor = parseLocalDate(start);
  const last = parseLocalDate(end);
  while (cursor <= last) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) dates.push(formatLocalDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates.length ? dates : [start];
}

export function periodKey(dateText: string, period: "week" | "month" | "year") {
  const date = parseLocalDate(dateText);
  if (period === "year") return String(date.getFullYear());
  if (period === "month") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  const day = date.getDay() || 7;
  date.setDate(date.getDate() + 4 - day);
  const yearStart = new Date(date.getFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

function parseLocalDate(dateText: string) {
  const [year, month, day] = dateText.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatLocalDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

export function shortestPaths(startId: number, direction: "predecessors" | "successors") {
  const edges = listDependencies();
  const graph = new Map<number, number[]>();
  for (const edge of edges) {
    const from = direction === "predecessors" ? edge.work_item_id : edge.dependency_id;
    const to = direction === "predecessors" ? edge.dependency_id : edge.work_item_id;
    graph.set(from, [...(graph.get(from) ?? []), to]);
  }
  for (const values of graph.values()) values.sort((a, b) => a - b);

  const queue: number[][] = [[startId]];
  const best = new Map<number, number>();
  const paths: number[][] = [];
  while (queue.length) {
    const path = queue.shift()!;
    const current = path[path.length - 1];
    for (const next of graph.get(current) ?? []) {
      if (path.includes(next)) continue;
      const nextPath = [...path, next];
      const length = nextPath.length - 1;
      const known = best.get(next);
      if (known !== undefined && known < length) continue;
      best.set(next, length);
      paths.push(nextPath);
      queue.push(nextPath);
    }
  }
  return paths.slice(0, 50);
}

export function hydratePath(path: number[]) {
  const items = db.prepare("SELECT id, name, status FROM work_items").all() as WorkItemRow[];
  const byId = new Map(items.map((item) => [item.id, item]));
  return path.map((id) => byId.get(id)).filter(Boolean);
}
