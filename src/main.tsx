import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BarChart3,
  CalendarDays,
  Check,
  Download,
  LogOut,
  Network,
  Paperclip,
  Plus,
  Save,
  Trash2,
  Upload,
  Users
} from "lucide-react";
import "./styles.css";

type Role = "admin" | "member";
type Status = "未开始" | "制作中" | "审批" | "结束";
type Period = "week" | "month" | "year";

interface User {
  id: number;
  username: string;
  display_name: string;
  role: Role;
}

interface WorkItem {
  id: number;
  name: string;
  description: string;
  creator_id: number;
  owner_id: number;
  approver_id: number;
  start_date: string;
  end_date: string;
  estimated_hours: number;
  status: Status;
  creator?: User;
  owner?: User;
  approver?: User;
  dependency_ids: number[];
}

interface Attachment {
  id: number;
  original_name: string;
  size: number;
  uploaded_at: string;
}

const statuses: Status[] = ["未开始", "制作中", "审批", "结束"];
const blankForm = {
  name: "",
  description: "",
  owner_id: "",
  approver_id: "",
  start_date: new Date().toISOString().slice(0, 10),
  end_date: new Date().toISOString().slice(0, 10),
  estimated_hours: "8",
  status: "未开始" as Status,
  dependency_ids: [] as number[]
};

function token() {
  return localStorage.getItem("pm_token") ?? "";
}

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (token()) headers.set("Authorization", `Bearer ${token()}`);
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: "请求失败" }));
    throw new Error(body.error ?? "请求失败");
  }
  return response.json();
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [tab, setTab] = useState("work");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const [userRows, itemRows] = await Promise.all([
      api<User[]>("/api/users"),
      api<WorkItem[]>("/api/work-items")
    ]);
    setUsers(userRows);
    setItems(itemRows);
  }

  useEffect(() => {
    api<{ user: User }>("/api/auth/me")
      .then(async (result) => {
        setUser(result.user);
        await refresh();
      })
      .catch(() => localStorage.removeItem("pm_token"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="center">加载中</div>;
  if (!user) return <Login onLogin={async (next) => { setUser(next); await refresh(); }} />;

  return (
    <div className="app">
      <aside className="sidebar">
        <div>
          <h1>项目管理</h1>
          <p>{user.display_name} · {user.role === "admin" ? "管理员" : "成员"}</p>
        </div>
        <nav>
          <button className={tab === "work" ? "active" : ""} onClick={() => setTab("work")}><CalendarDays size={18} />工作单</button>
          <button className={tab === "gantt" ? "active" : ""} onClick={() => setTab("gantt")}><BarChart3 size={18} />甘特图</button>
          <button className={tab === "burndown" ? "active" : ""} onClick={() => setTab("burndown")}><BarChart3 size={18} />燃尽图</button>
          <button className={tab === "time" ? "active" : ""} onClick={() => setTab("time")}><Users size={18} />工时统计</button>
          <button className={tab === "paths" ? "active" : ""} onClick={() => setTab("paths")}><Network size={18} />依赖路径</button>
          {user.role === "admin" && <button className={tab === "users" ? "active" : ""} onClick={() => setTab("users")}><Users size={18} />成员</button>}
        </nav>
        <button
          className="ghost"
          onClick={async () => {
            await api("/api/auth/logout", { method: "POST" }).catch(() => null);
            localStorage.removeItem("pm_token");
            setUser(null);
          }}
        >
          <LogOut size={18} />退出
        </button>
      </aside>
      <main>
        {error && <div className="toast" onClick={() => setError("")}>{error}</div>}
        {tab === "work" && <WorkPage current={user} users={users} items={items} refresh={refresh} onError={setError} />}
        {tab === "gantt" && <Gantt items={items} />}
        {tab === "burndown" && <Burndown onError={setError} />}
        {tab === "time" && <TimeReport onError={setError} />}
        {tab === "paths" && <Paths items={items} onError={setError} />}
        {tab === "users" && user.role === "admin" && <UsersPage users={users} refresh={refresh} onError={setError} />}
      </main>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (user: User) => void | Promise<void> }) {
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("admin123");
  const [error, setError] = useState("");
  return (
    <div className="login">
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            const result = await api<{ token: string; user: User; mustChangePassword: boolean }>("/api/auth/login", {
              method: "POST",
              body: JSON.stringify({ username, password })
            });
            localStorage.setItem("pm_token", result.token);
            await onLogin(result.user);
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <h1>游戏项目管理</h1>
        <label>账号<input value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label>密码<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <button><Check size={18} />登录</button>
      </form>
    </div>
  );
}

function WorkPage({ current, users, items, refresh, onError }: {
  current: User;
  users: User[];
  items: WorkItem[];
  refresh: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<WorkItem | null>(null);
  const [form, setForm] = useState({ ...blankForm });
  const [query, setQuery] = useState("");
  const filtered = items.filter((item) => item.name.includes(query) || item.description.includes(query));

  function edit(item: WorkItem) {
    setEditing(item);
    setForm({
      name: item.name,
      description: item.description,
      owner_id: String(item.owner_id),
      approver_id: String(item.approver_id),
      start_date: item.start_date,
      end_date: item.end_date,
      estimated_hours: String(item.estimated_hours),
      status: item.status,
      dependency_ids: item.dependency_ids
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    try {
      const payload = {
        ...form,
        owner_id: Number(form.owner_id),
        approver_id: Number(form.approver_id),
        estimated_hours: Number(form.estimated_hours)
      };
      await api(editing ? `/api/work-items/${editing.id}` : "/api/work-items", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(payload)
      });
      setEditing(null);
      setForm({ ...blankForm });
      await refresh();
    } catch (err: any) {
      onError(err.message);
    }
  }

  return (
    <section>
      <div className="section-head">
        <div>
          <h2>工作单</h2>
          <p>{items.length} 个工作单，{items.filter((item) => item.status !== "结束").length} 个进行中</p>
        </div>
        <input className="search" placeholder="搜索名称或描述" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="split">
        <form className="panel form" onSubmit={submit}>
          <h3>{editing ? "编辑工作单" : "创建工作单"}</h3>
          <label>名称<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>描述<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <div className="grid2">
            <label>负责人<select required value={form.owner_id} onChange={(e) => setForm({ ...form, owner_id: e.target.value })}><option value="">选择</option>{users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></label>
            <label>审批人<select required value={form.approver_id} onChange={(e) => setForm({ ...form, approver_id: e.target.value })}><option value="">选择</option>{users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></label>
            <label>开始<input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></label>
            <label>结束<input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></label>
            <label>预计工时<input type="number" min="0.1" step="0.1" value={form.estimated_hours} onChange={(e) => setForm({ ...form, estimated_hours: e.target.value })} /></label>
            <label>状态<select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Status })}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
          </div>
          <label>前置工作单
            <select multiple value={form.dependency_ids.map(String)} onChange={(e) => setForm({ ...form, dependency_ids: [...e.target.selectedOptions].map((o) => Number(o.value)) })}>
              {items.filter((item) => item.id !== editing?.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <div className="actions">
            <button><Save size={18} />保存</button>
            {editing && <button type="button" className="ghost" onClick={() => { setEditing(null); setForm({ ...blankForm }); }}><Plus size={18} />新建</button>}
          </div>
        </form>
        <div className="list">
          {filtered.map((item) => (
            <article className="card" key={item.id}>
              <div>
                <h3>{item.name}</h3>
                <p>{item.description || "无描述"}</p>
              </div>
              <div className="meta">
                <span className={`status s-${statuses.indexOf(item.status)}`}>{item.status}</span>
                <span>{item.owner?.display_name}</span>
                <span>{item.start_date} 至 {item.end_date}</span>
                <span>{item.estimated_hours}h</span>
              </div>
              <div className="actions">
                <button type="button" onClick={() => edit(item)}>编辑</button>
                <AttachmentPanel item={item} refresh={refresh} onError={onError} />
                {(current.role === "admin" || item.creator_id === current.id) && (
                  <button type="button" className="danger" onClick={async () => {
                    try {
                      await api(`/api/work-items/${item.id}`, { method: "DELETE" });
                      await refresh();
                    } catch (err: any) {
                      onError(err.message);
                    }
                  }}><Trash2 size={16} /></button>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function AttachmentPanel({ item, refresh, onError }: { item: WorkItem; refresh: () => Promise<void>; onError: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  async function load() {
    setAttachments(await api<Attachment[]>(`/api/work-items/${item.id}/attachments`));
  }
  useEffect(() => { if (open) void load(); }, [open]);
  return (
    <div className="attach">
      <button type="button" className="ghost" onClick={() => setOpen(!open)}><Paperclip size={16} /></button>
      {open && (
        <div className="popover">
          <label className="upload"><Upload size={16} />上传
            <input type="file" onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const data = new FormData();
              data.append("file", file);
              try {
                await api(`/api/work-items/${item.id}/attachments`, { method: "POST", body: data });
                await load();
                await refresh();
              } catch (err: any) {
                onError(err.message);
              }
            }} />
          </label>
          {attachments.map((file) => (
            <div className="file" key={file.id}>
              <span>{file.original_name}</span>
              <a href={`/api/work-items/${item.id}/attachments/${file.id}/download?token=${encodeURIComponent(token())}`} target="_blank"><Download size={15} /></a>
            </div>
          ))}
          {!attachments.length && <p>暂无附件</p>}
        </div>
      )}
    </div>
  );
}

function Gantt({ items }: { items: WorkItem[] }) {
  const range = useMemo(() => {
    if (!items.length) return null;
    const start = items.map((item) => item.start_date).sort()[0];
    const end = items.map((item) => item.end_date).sort().at(-1)!;
    const days = Math.max(1, (new Date(`${end}T00:00:00`).getTime() - new Date(`${start}T00:00:00`).getTime()) / 86400000 + 1);
    return { start, days };
  }, [items]);
  return (
    <section>
      <h2>甘特图</h2>
      <div className="gantt">
        {!range && <p>暂无工作单</p>}
        {range && items.map((item) => {
          const offset = (new Date(`${item.start_date}T00:00:00`).getTime() - new Date(`${range.start}T00:00:00`).getTime()) / 86400000;
          const span = (new Date(`${item.end_date}T00:00:00`).getTime() - new Date(`${item.start_date}T00:00:00`).getTime()) / 86400000 + 1;
          return (
            <div className="gantt-row" key={item.id}>
              <div className="gantt-label">{item.name}</div>
              <div className="gantt-track">
                <div className={`gantt-bar s-${statuses.indexOf(item.status)}`} style={{ left: `${(offset / range.days) * 100}%`, width: `${Math.max(4, (span / range.days) * 100)}%` }}>
                  {item.owner?.display_name}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Burndown({ onError }: { onError: (message: string) => void }) {
  const [rows, setRows] = useState<Array<{ date: string; remaining: number; total: number }>>([]);
  useEffect(() => { api<typeof rows>("/api/reports/burndown").then(setRows).catch((e) => onError(e.message)); }, []);
  const max = Math.max(1, ...rows.map((row) => row.total));
  return (
    <section>
      <h2>燃尽图</h2>
      <div className="chart">
        {rows.map((row) => <div key={row.date} className="bar" title={`${row.date}: ${row.remaining}h`} style={{ height: `${(row.remaining / max) * 100}%` }} />)}
      </div>
      <div className="axis">{rows[0]?.date ?? "暂无数据"}<span>{rows.at(-1)?.date ?? ""}</span></div>
    </section>
  );
}

function TimeReport({ onError }: { onError: (message: string) => void }) {
  const [period, setPeriod] = useState<Period>("week");
  const [rows, setRows] = useState<Array<{ user_name: string; period: string; hours: number }>>([]);
  useEffect(() => { api<typeof rows>(`/api/reports/time?period=${period}`).then(setRows).catch((e) => onError(e.message)); }, [period]);
  return (
    <section>
      <div className="section-head">
        <h2>个人工时统计</h2>
        <div className="segmented">{(["week", "month", "year"] as Period[]).map((p) => <button className={period === p ? "active" : ""} onClick={() => setPeriod(p)} key={p}>{p}</button>)}</div>
      </div>
      <table>
        <thead><tr><th>成员</th><th>周期</th><th>预计工时</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.user_name}-${row.period}`}><td>{row.user_name}</td><td>{row.period}</td><td>{row.hours}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

function Paths({ items, onError }: { items: WorkItem[]; onError: (message: string) => void }) {
  const [selected, setSelected] = useState("");
  const [paths, setPaths] = useState<{ predecessors: Array<Array<{ id: number; name: string; status: Status }>>; successors: Array<Array<{ id: number; name: string; status: Status }>> }>({ predecessors: [], successors: [] });
  useEffect(() => {
    if (!selected) return;
    api<typeof paths>(`/api/work-items/${selected}/paths`).then(setPaths).catch((e) => onError(e.message));
  }, [selected]);
  return (
    <section>
      <h2>依赖最短路径</h2>
      <select value={selected} onChange={(e) => setSelected(e.target.value)}><option value="">选择工作单</option>{items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      <div className="path-grid">
        <PathList title="前置路径" paths={paths.predecessors} />
        <PathList title="后续路径" paths={paths.successors} />
      </div>
    </section>
  );
}

function PathList({ title, paths }: { title: string; paths: Array<Array<{ id: number; name: string }>> }) {
  return <div className="panel"><h3>{title}</h3>{paths.length ? paths.map((path) => <p key={path.map((p) => p.id).join("-")}>{path.map((p) => p.name).join(" → ")}</p>) : <p>暂无路径</p>}</div>;
}

function UsersPage({ users, refresh, onError }: { users: User[]; refresh: () => Promise<void>; onError: (message: string) => void }) {
  const [form, setForm] = useState({ username: "", display_name: "", password: "123456", role: "member" as Role });
  return (
    <section>
      <h2>成员管理</h2>
      <form className="inline-form" onSubmit={async (event) => {
        event.preventDefault();
        try {
          await api("/api/users", { method: "POST", body: JSON.stringify(form) });
          setForm({ username: "", display_name: "", password: "123456", role: "member" });
          await refresh();
        } catch (err: any) {
          onError(err.message);
        }
      }}>
        <input placeholder="账号" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        <input placeholder="显示名" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
        <input placeholder="密码" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}><option value="member">成员</option><option value="admin">管理员</option></select>
        <button><Plus size={18} />添加</button>
      </form>
      <table>
        <thead><tr><th>账号</th><th>显示名</th><th>角色</th></tr></thead>
        <tbody>{users.map((u) => <tr key={u.id}><td>{u.username}</td><td>{u.display_name}</td><td>{u.role}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
