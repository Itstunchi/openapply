import { randomUUID } from "node:crypto";
import { z } from "zod";
import { decryptCredential, encryptCredential, maskCredential } from "./credentials.js";
import {
  deleteProviderRecord, listProviderRecords, recordProviderFailure, recordProviderSuccess,
  saveProviderRecord, type ProviderKind, type ProviderRecord, type ProviderTask,
} from "./store.js";
import { logActivity } from "./store.js";

export const PROVIDER_KINDS: ProviderKind[] = ["gemini", "grok", "openai-compatible", "ollama"];
export const PROVIDER_TASKS: ProviderTask[] = [
  "discovery", "research", "eligibility", "matching", "cv-tailoring",
  "cover-letter", "application-preparation", "deadline", "quality-control", "assistant-chat",
];
export const providerInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  kind: z.enum(PROVIDER_KINDS),
  model: z.string().trim().min(1).max(120),
  baseUrl: z.string().url().max(500).refine(value => {
    try {
      const url = new URL(value);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  }, "Provider URL must not include credentials, a query, or a fragment.").optional(),
  priority: z.number().int().min(0).max(1000),
  enabled: z.boolean(),
  tasks: z.array(z.enum(PROVIDER_TASKS)).max(PROVIDER_TASKS.length),
  credential: z.string().min(8).max(4096).refine(value => !/[\u0000-\u001f]/.test(value)).optional(),
}).strict();
const providerModelLookupSchema = z.object({
  providerId: z.string().uuid().optional(),
  kind: z.enum(PROVIDER_KINDS),
  baseUrl: providerInputSchema.shape.baseUrl,
  credential: z.string().min(8).max(4096).refine(value => !/[\u0000-\u001f]/.test(value)).optional(),
}).strict();
const MAX_RETRIES = 1;
const TIMEOUT_MS = 25_000;
const MODEL_LOOKUP_TIMEOUT_MS = 12_000;

export class ProviderModelError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface ProviderInput {
  id?: string;
  name: string;
  kind: ProviderKind;
  model: string;
  baseUrl?: string;
  priority: number;
  enabled: boolean;
  tasks: ProviderTask[];
  credential?: string;
}

function validateInput(input: ProviderInput): void {
  providerInputSchema.parse(input);
  if (!input.name.trim() || input.name.length > 100) throw new Error("Provider name must be 1–100 characters.");
  if (!PROVIDER_KINDS.includes(input.kind)) throw new Error("Unsupported AI provider.");
  if (!input.model.trim() || input.model.length > 120) throw new Error("Provider model must be 1–120 characters.");
  if (!Number.isInteger(input.priority) || input.priority < 0 || input.priority > 1000) throw new Error("Priority must be an integer from 0 to 1000.");
  if (!Array.isArray(input.tasks) || input.tasks.some(task => !PROVIDER_TASKS.includes(task))) throw new Error("Provider task assignment is invalid.");
  if (input.baseUrl && (input.baseUrl.length > 500 || !/^https?:\/\//i.test(input.baseUrl))) throw new Error("Provider URL must be an http(s) URL.");
  if (input.credential !== undefined && (input.credential.length < 8 || input.credential.length > 4096 || /[\u0000-\u001f]/.test(input.credential))) {
    throw new Error("Credential must contain 8–4096 printable characters.");
  }
}

export function listProviders(): Array<Omit<ProviderRecord, "credential"> & { credentialConfigured: boolean; credentialMasked?: string }> {
  return listProviderRecords().map(({ credential, ...provider }) => ({
    ...provider, credentialConfigured: Boolean(credential), credentialMasked: maskCredential(credential),
  }));
}

function orderedProviders() {
  return listProviderRecords()
    .filter(provider => provider.enabled && (provider.credential || provider.kind === "ollama"))
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function providerAssignments(): Record<ProviderTask, Array<{ providerId: string; name: string; mode: "manual" | "automatic"; priority: number }>> {
  const enabled = orderedProviders();
  const tasks = Object.fromEntries(PROVIDER_TASKS.map(task => {
    const manual = enabled.filter(provider => provider.tasks.includes(task));
    const automatic = enabled.filter(provider => provider.tasks.length === 0);
    const assigned = manual.length
      ? manual.map(provider => ({ provider, mode: "manual" as const }))
      : automatic.length
        ? automatic.map((provider, i) => ({ provider, mode: "automatic" as const, order: (i - PROVIDER_TASKS.indexOf(task) % automatic.length + automatic.length) % automatic.length }))
            .sort((a, b) => a.order - b.order)
        : [];
    return [task, assigned.map(({ provider, mode }) => ({
      providerId: provider.id, name: provider.name, mode, priority: provider.priority,
    }))];
  })) as Record<ProviderTask, Array<{ providerId: string; name: string; mode: "manual" | "automatic"; priority: number }>>;
  return tasks;
}

export function saveProvider(input: ProviderInput) {
  validateInput(input);
  const existing = listProviderRecords().find(p => p.id === input.id);
  const id = existing?.id ?? input.id ?? randomUUID();
  const credential = input.credential
    ? encryptCredential(input.credential, id)
    : existing?.credential;
  if (!credential && input.enabled && input.kind !== "ollama") throw new Error("An API credential is required before enabling this provider.");
  const provider: ProviderRecord = {
    id, name: input.name.trim(), kind: input.kind, model: input.model.trim(),
    baseUrl: input.baseUrl?.trim() || undefined, priority: input.priority,
    enabled: input.enabled, tasks: [...new Set(input.tasks)], credential,
    failures: existing?.failures ?? 0, lastError: existing?.lastError,
    updatedAt: new Date().toISOString(),
  };
  saveProviderRecord(provider);
  logActivity("provider", "Saved AI provider settings");
  return listProviders().find(p => p.id === id)!;
}

export function removeProvider(id: string): boolean {
  const removed = deleteProviderRecord(id);
  if (removed) logActivity("provider", "Removed an AI provider configuration");
  return removed;
}

export interface ProviderModelOption {
  id: string;
  name: string;
  pricing: "Free tier available" | "Paid tier only" | "Paid usage-based" | "Free / local" | "Provider pricing";
}

function modelPricing(kind: ProviderKind, id: string, officialOpenAI = false): ProviderModelOption["pricing"] {
  if (kind === "ollama") return "Free / local";
  if (kind === "grok") return "Paid usage-based";
  if (kind === "openai-compatible") return officialOpenAI ? "Paid usage-based" : "Provider pricing";
  if (/^gemini-4-(carbon|neon)(-|$)/.test(id)) return "Paid tier only";
  if (/^gemini-(4-hydrogen|3\.8-flash|3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|2\.5-flash(?:-lite)?)(-|$)/.test(id)) {
    return "Free tier available";
  }
  return "Provider pricing";
}

function modelBaseUrl(kind: ProviderKind, custom?: string): string {
  if (custom) return custom.replace(/\/+$/, "");
  if (kind === "gemini") return "https://generativelanguage.googleapis.com/v1beta";
  if (kind === "grok") return "https://api.x.ai/v1";
  if (kind === "ollama") return "http://127.0.0.1:11434";
  return "https://api.openai.com/v1";
}

async function fetchModelPage(url: URL, headers: Record<string, string>, fetcher: typeof fetch): Promise<unknown> {
  let response: Response;
  try {
    response = await fetcher(url, { method: "GET", headers, signal: AbortSignal.timeout(MODEL_LOOKUP_TIMEOUT_MS) });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "The model-list request timed out." : "Could not reach the provider model list.";
    throw new ProviderModelError(502, message);
  }
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? "The provider rejected the credential while listing models."
      : `The provider model list returned HTTP ${response.status}.`;
    throw new ProviderModelError(502, message);
  }
  try { return await response.json() as unknown; }
  catch { throw new ProviderModelError(502, "The provider returned an invalid model list."); }
}

function modelIdFrom(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.replace(/^models\//, "") : undefined;
  const id = typeof record.id === "string" ? record.id : undefined;
  const model = typeof record.model === "string" ? record.model : undefined;
  const result = name || id || model;
  return result && /^[A-Za-z0-9._:-]{1,120}$/.test(result) ? result : undefined;
}

function optionsFrom(items: unknown[], kind: ProviderKind, gemini = false, officialOpenAI = false): ProviderModelOption[] {
  const options = new Map<string, ProviderModelOption>();
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (gemini && Array.isArray(record.supportedGenerationMethods)
      && !record.supportedGenerationMethods.includes("generateContent")) continue;
    const id = modelIdFrom(item);
    if (!id) continue;
    const name = typeof record.displayName === "string" && record.displayName.trim()
      ? record.displayName.trim().slice(0, 120) : id;
    options.set(id, { id, name, pricing: modelPricing(kind, id, officialOpenAI) });
  }
  return [...options.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function listAvailableProviderModels(input: unknown, fetcher: typeof fetch = fetch): Promise<ProviderModelOption[]> {
  const request = providerModelLookupSchema.parse(input);
  const saved = request.providerId ? listProviderRecords().find(provider => provider.id === request.providerId) : undefined;
  if (request.providerId && !saved) throw new ProviderModelError(404, "Provider not found.");
  if (saved && saved.kind !== request.kind) throw new ProviderModelError(400, "Selected provider type does not match the saved provider.");
  const baseUrl = modelBaseUrl(request.kind, request.baseUrl ?? saved?.baseUrl);
  const credential = request.credential || (saved?.credential ? decryptCredential(saved.credential, saved.id) : undefined);
  if (request.kind !== "ollama" && !credential) {
    throw new ProviderModelError(400, "Enter the provider credential to load models, or save the provider first.");
  }

  const headers: Record<string, string> = {};
  if (credential && request.kind !== "gemini") headers.authorization = `Bearer ${credential}`;

  if (request.kind === "gemini") {
    const options: ProviderModelOption[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const url = new URL(`${baseUrl}/models`);
      url.searchParams.set("key", credential!);
      url.searchParams.set("pageSize", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await fetchModelPage(url, headers, fetcher) as { models?: unknown; nextPageToken?: unknown };
      if (!Array.isArray(data.models)) throw new ProviderModelError(502, "The provider returned an invalid model list.");
      options.push(...optionsFrom(data.models, request.kind, true));
      pageToken = typeof data.nextPageToken === "string" ? data.nextPageToken : undefined;
      if (!pageToken) break;
    }
    return [...new Map(options.map(option => [option.id, option])).values()];
  }

  const url = new URL(request.kind === "ollama" ? `${baseUrl}/api/tags` : `${baseUrl}/models`);
  const data = await fetchModelPage(url, headers, fetcher) as { data?: unknown; models?: unknown };
  const items = request.kind === "ollama" ? data.models : data.data ?? data.models;
  if (!Array.isArray(items)) throw new ProviderModelError(502, "The provider returned an invalid model list.");
  return optionsFrom(items, request.kind, false,
    request.kind === "openai-compatible" && baseUrl === "https://api.openai.com/v1");
}

function completionUrl(p: ProviderRecord): string {
  const base = (p.baseUrl ?? "").replace(/\/+$/, "");
  if (p.kind === "gemini") return `${base || "https://generativelanguage.googleapis.com/v1beta"}/models/${encodeURIComponent(p.model)}:generateContent`;
  if (p.kind === "grok") return `${base || "https://api.x.ai/v1"}/chat/completions`;
  if (p.kind === "ollama") return `${base || "http://127.0.0.1:11434"}/api/chat`;
  return `${base || "https://api.openai.com/v1"}/chat/completions`;
}

async function requestCompletion(provider: ProviderRecord, prompt: string, fetcher: typeof fetch): Promise<string> {
  const credential = provider.credential ? decryptCredential(provider.credential, provider.id) : undefined;
  const url = new URL(completionUrl(provider));
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: unknown;
  if (provider.kind === "gemini") {
    if (!credential) throw new Error("Provider credential is missing");
    url.searchParams.set("key", credential);
    body = { contents: [{ parts: [{ text: prompt }] }] };
  } else if (provider.kind === "ollama") {
    body = { model: provider.model, messages: [{ role: "user", content: prompt }], stream: false };
  } else {
    if (!credential) throw new Error("Provider credential is missing");
    headers.authorization = `Bearer ${credential}`;
    body = { model: provider.model, messages: [{ role: "user", content: prompt }] };
  }
  const response = await fetcher(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
  const data = await response.json() as any;
  const text = provider.kind === "gemini" ? data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("")
    : provider.kind === "ollama" ? data?.message?.content : data?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("Provider returned no text");
  return text;
}

export async function completeWithProvider(task: ProviderTask, prompt: string, fetcher: typeof fetch = fetch): Promise<{ providerId: string; text: string }> {
  const assignedIds = new Set(providerAssignments()[task].map(provider => provider.providerId));
  const providers = orderedProviders().filter(provider => assignedIds.has(provider.id));
  if (!providers.length) throw new Error(`No enabled AI provider is assigned to ${task}.`);
  const errors: string[] = [];
  for (const provider of providers) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        const text = await requestCompletion(provider, prompt, fetcher);
        recordProviderSuccess(provider.id);
        logActivity("provider", "AI task completed using a configured provider");
        return { providerId: provider.id, text };
      } catch (error) {
        const message = error instanceof Error && error.name === "TimeoutError"
          ? `Timed out after ${TIMEOUT_MS} ms` : error instanceof Error ? error.message : "Provider request failed";
        const safeMessage = message.replace(/https?:\/\/\S+/gi, "[provider endpoint]");
        recordProviderFailure(provider.id, safeMessage);
        errors.push(`${provider.name}: ${safeMessage}`);
      }
    }
  }
  throw new Error(`All configured providers failed. ${errors.join("; ")}`);
}
