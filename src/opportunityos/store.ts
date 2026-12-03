import { getDb } from "../db.js";
import { paths } from "../paths.js";

let initializedFor = "";

function store() {
  const db = getDb();
  if (initializedFor !== paths.db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS os_documents (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
        extension TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL,
        is_primary INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS os_providers (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, model TEXT NOT NULL,
        base_url TEXT, priority INTEGER NOT NULL, enabled INTEGER NOT NULL,
        tasks TEXT NOT NULL, credential TEXT, failures INTEGER NOT NULL DEFAULT 0,
        last_error TEXT, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS os_agent_tasks (
        id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS os_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL,
        summary TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS os_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        message TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS os_settings (
        key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL
      );
    `);
    initializedFor = paths.db;
  }
  return db;
}

export type ProviderKind = "gemini" | "grok" | "openai-compatible" | "ollama";
export type ProviderTask =
  | "discovery" | "research" | "eligibility" | "matching" | "cv-tailoring"
  | "cover-letter" | "application-preparation" | "deadline" | "quality-control" | "assistant-chat";

export interface ProviderRecord {
  id: string;
  name: string;
  kind: ProviderKind;
  model: string;
  baseUrl?: string;
  priority: number;
  enabled: boolean;
  tasks: ProviderTask[];
  credential?: string;
  failures: number;
  lastError?: string;
  updatedAt: string;
}

export interface DocumentRecord {
  id: string;
  name: string;
  category: "cv" | "certificate" | "transcript" | "other";
  extension: ".pdf" | ".docx";
  size: number;
  createdAt: string;
  isPrimary: boolean;
}

const providerFromRow = (r: Record<string, unknown>): ProviderRecord => ({
  id: String(r.id), name: String(r.name), kind: r.kind as ProviderKind, model: String(r.model),
  baseUrl: r.base_url == null ? undefined : String(r.base_url), priority: Number(r.priority),
  enabled: Boolean(r.enabled), tasks: JSON.parse(String(r.tasks)) as ProviderTask[],
  credential: r.credential == null ? undefined : String(r.credential), failures: Number(r.failures),
  lastError: r.last_error == null ? undefined : String(r.last_error), updatedAt: String(r.updated_at),
});

export function listProviderRecords(): ProviderRecord[] {
  return (store().prepare("SELECT * FROM os_providers ORDER BY priority, name").all() as Record<string, unknown>[]).map(providerFromRow);
}

export function saveProviderRecord(provider: ProviderRecord): void {
  store().prepare(`
    INSERT INTO os_providers
      (id,name,kind,model,base_url,priority,enabled,tasks,credential,failures,last_error,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, kind=excluded.kind, model=excluded.model, base_url=excluded.base_url,
      priority=excluded.priority, enabled=excluded.enabled, tasks=excluded.tasks,
      credential=excluded.credential, updated_at=excluded.updated_at
  `).run(provider.id, provider.name, provider.kind, provider.model, provider.baseUrl ?? null,
    provider.priority, provider.enabled ? 1 : 0, JSON.stringify(provider.tasks),
    provider.credential ?? null, provider.updatedAt);
}

export function deleteProviderRecord(id: string): boolean {
  return store().prepare("DELETE FROM os_providers WHERE id=?").run(id).changes > 0;
}

export function recordProviderFailure(id: string, message: string): void {
  store().prepare("UPDATE os_providers SET failures=failures+1,last_error=?,updated_at=? WHERE id=?")
    .run(message.slice(0, 300), new Date().toISOString(), id);
}

export function recordProviderSuccess(id: string): void {
  store().prepare("UPDATE os_providers SET failures=0,last_error=NULL,updated_at=? WHERE id=?")
    .run(new Date().toISOString(), id);
}

const documentFromRow = (r: Record<string, unknown>): DocumentRecord => ({
  id: String(r.id), name: String(r.name), category: r.category as DocumentRecord["category"],
  extension: r.extension as DocumentRecord["extension"], size: Number(r.size),
  createdAt: String(r.created_at), isPrimary: Boolean(r.is_primary),
});

export function listDocumentRecords(): DocumentRecord[] {
  return (store().prepare("SELECT * FROM os_documents ORDER BY created_at DESC").all() as Record<string, unknown>[]).map(documentFromRow);
}

export function getDocumentRecord(id: string): DocumentRecord | undefined {
  const row = store().prepare("SELECT * FROM os_documents WHERE id=?").get(id) as Record<string, unknown> | undefined;
  return row ? documentFromRow(row) : undefined;
}

export function insertDocumentRecord(doc: DocumentRecord): void {
  store().prepare("INSERT INTO os_documents (id,name,category,extension,size,created_at,is_primary) VALUES (?,?,?,?,?,?,?)")
    .run(doc.id, doc.name, doc.category, doc.extension, doc.size, doc.createdAt, doc.isPrimary ? 1 : 0);
}

export function setPrimaryDocumentRecord(id: string): boolean {
  const db = store();
  const row = db.prepare("SELECT category FROM os_documents WHERE id=?").get(id) as { category: string } | undefined;
  if (!row || row.category !== "cv") return false;
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE os_documents SET is_primary=0 WHERE category='cv'").run();
    db.prepare("UPDATE os_documents SET is_primary=1 WHERE id=?").run(id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return true;
}

export function deleteDocumentRecord(id: string): boolean {
  return store().prepare("DELETE FROM os_documents WHERE id=?").run(id).changes > 0;
}

export interface AgentTaskRecord {
  id: string;
  agentId: string;
  status: "queued" | "running" | "completed" | "failed" | "blocked";
  attempts: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export function listAgentTaskRecords(): AgentTaskRecord[] {
  return (store().prepare("SELECT * FROM os_agent_tasks ORDER BY created_at DESC LIMIT 200").all() as Record<string, unknown>[])
    .map(r => ({
      id: String(r.id), agentId: String(r.agent_id), status: r.status as AgentTaskRecord["status"],
      attempts: Number(r.attempts), error: r.error == null ? undefined : String(r.error),
      createdAt: String(r.created_at), updatedAt: String(r.updated_at),
    }));
}

export function insertAgentTaskRecord(task: AgentTaskRecord): void {
  store().prepare("INSERT INTO os_agent_tasks (id,agent_id,status,attempts,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
    .run(task.id, task.agentId, task.status, task.attempts, task.error ?? null, task.createdAt, task.updatedAt);
}

export function updateAgentTaskRecord(id: string, patch: Pick<AgentTaskRecord, "status" | "attempts"> & { error?: string }): void {
  store().prepare("UPDATE os_agent_tasks SET status=?,attempts=?,error=?,updated_at=? WHERE id=?")
    .run(patch.status, patch.attempts, patch.error ?? null, new Date().toISOString(), id);
}

export function logActivity(kind: string, summary: string): void {
  store().prepare("INSERT INTO os_activity (kind,summary,created_at) VALUES (?,?,?)")
    .run(kind, summary.slice(0, 1000), new Date().toISOString());
}

export function listActivity(limit = 100): Array<{ id: number; kind: string; summary: string; createdAt: string }> {
  return (store().prepare("SELECT * FROM os_activity ORDER BY id DESC LIMIT ?").all(limit) as Record<string, unknown>[])
    .map(r => ({ id: Number(r.id), kind: String(r.kind), summary: String(r.summary), createdAt: String(r.created_at) }));
}

export function addNotification(title: string, message: string): void {
  store().prepare("INSERT INTO os_notifications (title,message,created_at) VALUES (?,?,?)")
    .run(title.slice(0, 200), message.slice(0, 2000), new Date().toISOString());
}

export function listNotifications(): Array<{ id: number; title: string; message: string; read: boolean; createdAt: string }> {
  return (store().prepare("SELECT * FROM os_notifications ORDER BY id DESC LIMIT 200").all() as Record<string, unknown>[])
    .map(r => ({ id: Number(r.id), title: String(r.title), message: String(r.message), read: Boolean(r.read), createdAt: String(r.created_at) }));
}

export function markNotificationRead(id: number, read: boolean): boolean {
  return store().prepare("UPDATE os_notifications SET read=? WHERE id=?").run(read ? 1 : 0, id).changes > 0;
}

export function getSetting(key: string): unknown {
  const row = store().prepare("SELECT value FROM os_settings WHERE key=?").get(key) as { value: string } | undefined;
  return row ? JSON.parse(row.value) as unknown : undefined;
}

export function setSetting(key: string, value: unknown): void {
  store().prepare("INSERT INTO os_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
    .run(key, JSON.stringify(value), new Date().toISOString());
}
