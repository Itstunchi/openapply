import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import "./offline.js";

const home = mkdtempSync(join(tmpdir(), "oa-opportunityos-"));
process.env.OPENAPPLY_HOME = home;
process.env.OPENAPPLY_MASTER_KEY = randomBytes(32).toString("base64");
const { closeDb, getDb } = await import("../src/db.js");
const { decryptCredential, encryptCredential, masterKeyAvailable } = await import("../src/opportunityos/credentials.js");
const { getDocuments, removeDocument, setPrimaryCv, uploadDocument } = await import("../src/opportunityos/documents.js");
const { AGENTS, MAX_AGENT_ATTEMPTS, agentOverview, recordBlockedAgentTask, runAgentWorkflow } = await import("../src/opportunityos/agents.js");
const { completeWithProvider, listProviders, providerAssignments, saveProvider } = await import("../src/opportunityos/providers.js");

before(() => { getDb(); });
after(() => {
  closeDb();
  rmSync(home, { recursive: true, force: true });
});

test("AES-256-GCM credentials are authenticated and keyed by provider id", () => {
  const ciphertext = encryptCredential("secret-token-123", "provider-a");
  assert.notEqual(ciphertext, "secret-token-123");
  assert.equal(decryptCredential(ciphertext, "provider-a"), "secret-token-123");
  assert.throws(() => decryptCredential(ciphertext, "provider-b"));
  assert.throws(() => decryptCredential(`${ciphertext.slice(0, -2)}xx`, "provider-a"));
});

test("master key created after startup is loaded from the local env file", () => {
  const directory = mkdtempSync(join(tmpdir(), "oa-master-key-"));
  const previousDirectory = process.cwd();
  const previousKey = process.env.OPENAPPLY_MASTER_KEY;
  const generatedKey = randomBytes(32).toString("base64");
  writeFileSync(join(directory, ".env.local"), `OPENAPPLY_MASTER_KEY=${generatedKey}\n`);
  try {
    delete process.env.OPENAPPLY_MASTER_KEY;
    process.chdir(directory);
    assert.equal(masterKeyAvailable(), true);
    const ciphertext = encryptCredential("new-secret-1234", "provider");
    assert.notEqual(ciphertext, "new-secret-1234");
    assert.equal(decryptCredential(ciphertext, "provider"), "new-secret-1234");
  } finally {
    process.chdir(previousDirectory);
    if (previousKey === undefined) delete process.env.OPENAPPLY_MASTER_KEY;
    else process.env.OPENAPPLY_MASTER_KEY = previousKey;
    rmSync(directory, { recursive: true, force: true });
  }
});

test("provider responses mask credentials and retry before falling back", async () => {
  const first = saveProvider({
    name: "Primary", kind: "grok", model: "test-model", priority: 1, enabled: true,
    tasks: ["research"], credential: "first-secret-1234",
  });
  const second = saveProvider({
    name: "Backup", kind: "openai-compatible", model: "test-model", priority: 2, enabled: true,
    tasks: ["research"], credential: "backup-secret-5678",
  });
  assert.equal(first.credentialConfigured, true);
  assert.equal(first.credentialMasked, "••••••••");
  assert.equal("credential" in first, false);
  const rawRows = getDb().prepare("SELECT credential FROM os_providers WHERE id=?").get(first.id) as { credential: string };
  assert.ok(rawRows.credential);
  assert.equal(rawRows.credential.includes("first-secret-1234"), false);

  let firstAttempts = 0;
  const result = await completeWithProvider("research", "prompt", async (input, init) => {
    const url = String(input);
    if (url.includes("x.ai")) {
      firstAttempts++;
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer first-secret-1234");
      return new Response("no details", { status: 503 });
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer backup-secret-5678");
    return Response.json({ choices: [{ message: { content: "Research draft" } }] });
  });
  assert.equal(firstAttempts, 2);
  assert.equal(result.providerId, second.id);
  assert.equal(result.text, "Research draft");
  assert.equal(listProviders().find(p => p.id === first.id)?.failures, 2);
});

test("providers auto-distribute tasks with priority fallbacks while explicit assignments override", () => {
  const first = saveProvider({
    name: "Auto first", kind: "ollama", model: "local", priority: 10, enabled: true, tasks: [],
  });
  const second = saveProvider({
    name: "Auto second", kind: "ollama", model: "local", priority: 20, enabled: true, tasks: [],
  });
  const routes = providerAssignments();
  assert.equal(routes["assistant-chat"][0].mode, "automatic");
  assert.deepEqual(routes["assistant-chat"].map(provider => provider.providerId), [second.id, first.id]);
  assert.equal(routes.research[0].mode, "manual");
  assert.deepEqual(routes.research.map(provider => provider.name), ["Primary", "Backup"]);
});

test("documents are validated, stored privately, and a primary CV can be selected", async () => {
  await assert.rejects(uploadDocument("bad.pdf", "cv", Buffer.from("<html>")));
  await assert.rejects(uploadDocument("bad.docx", "cv", Buffer.from("PK\u0003\u0004broken")));
  const cv = await uploadDocument("resume.pdf", "cv", Buffer.from("%PDF-1.7\nprivate"));
  assert.equal(cv.category, "cv");
  assert.equal(getDocuments()[0].id, cv.id);
  assert.equal(setPrimaryCv(cv.id).isPrimary, true);
  assert.equal(getDocuments()[0].isPrimary, true);
  assert.equal(await removeDocument(cv.id), true);
  assert.deepEqual(getDocuments(), []);
});

test("agent registry reports planned workflows honestly and blocks unimplemented work", () => {
  const agents = agentOverview();
  assert.equal(agents.length, 9);
  assert.deepEqual(agents.map(a => a.id), AGENTS.map(a => a.id));
  assert.ok(agents.every(a => a.operational === false && a.status === "registered"));
  const task = recordBlockedAgentTask("application-preparation", "submit_application");
  assert.equal(task.status, "blocked");
  assert.match(task.error ?? "", /explicit approval/);
});

test("agent orchestrator retries bounded workflows and never runs a submission action", async () => {
  let attempts = 0;
  const completed = await runAgentWorkflow("research", "research", { query: "role" }, async () => {
    attempts++;
    if (attempts < MAX_AGENT_ATTEMPTS) throw new Error("temporary provider issue");
    return "reviewable research";
  });
  assert.equal(attempts, MAX_AGENT_ATTEMPTS);
  assert.equal(completed.task.status, "completed");
  assert.equal(completed.task.attempts, MAX_AGENT_ATTEMPTS);

  attempts = 0;
  const blocked = await runAgentWorkflow("application-preparation", "submit_application", {}, async () => {
    attempts++;
    return "must never run";
  });
  assert.equal(blocked.task.status, "blocked");
  assert.equal(attempts, 0);
});
