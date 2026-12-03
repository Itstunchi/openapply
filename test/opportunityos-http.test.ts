import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import "./offline.js";

const home = mkdtempSync(join(tmpdir(), "oa-os-http-"));
process.env.OPENAPPLY_HOME = home;
process.env.OPENAPPLY_MASTER_KEY = randomBytes(32).toString("base64");
const db = await import("../src/db.js");
const { startServer } = await import("../src/server/http.js");
const ID = "greenhouse:local:opportunityos-test";
db.upsertJobs([{
  id: ID, ats: "greenhouse", boardSlug: "local", company: "Local Co", title: "Engineer",
  location: "Remote", remote: true, description: "Test role", descriptionComplete: true,
  url: "https://example.test/role", applyUrl: "https://example.test/apply",
}]);

const H = { "x-openapply": "1", "content-type": "application/json" };
let server: Awaited<ReturnType<typeof startServer>>;
before(async () => { server = await startServer(0); });
after(async () => {
  await server.close();
  db.closeDb();
  rmSync(home, { recursive: true, force: true });
});

const requestJson = async (path: string, method = "GET", body?: unknown) => {
  const response = await fetch(server.url + path, {
    method, headers: H,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as any };
};

test("profile API validates full profile sections and edits the master resume", async () => {
  const invalid = await requestJson("/api/profile", "PUT", { email: "x".repeat(400) });
  assert.equal(invalid.status, 400);
  const saved = await requestJson("/api/profile", "PUT", {
    profile: {
      firstName: "Ada", lastName: "Lovelace", email: "ada@example.test",
      education: [{ school: "University" }],
      certifications: [{ name: "Safety Certificate" }],
      studyPreferences: { fields: ["mathematics"] },
      eligibility: { workAuthorization: "Citizen" },
    },
    resume: {
      name: "Ada Lovelace", contact: { email: "ada@example.test" }, experience: [],
      education: [{ school: "University" }], skills: ["reasoning"],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.profile.education[0].school, "University");
  assert.equal(saved.body.resume.skills[0], "reasoning");
  const loaded = await requestJson("/api/profile");
  assert.equal(loaded.body.profile.studyPreferences.fields[0], "mathematics");
});

test("provider, agents, settings, security, and activity routes do not expose credentials", async () => {
  const provider = await requestJson("/api/providers", "POST", {
    name: "Local test", kind: "grok", model: "test-model", priority: 1,
    enabled: true, tasks: ["research"], credential: "super-private-key",
  });
  assert.equal(provider.status, 201);
  assert.equal(provider.body.credentialMasked, "••••••••");
  assert.equal(JSON.stringify(provider.body).includes("super-private-key"), false);
  const stored = db.getDb().prepare("SELECT credential FROM os_providers WHERE id=?").get(provider.body.id) as { credential: string };
  assert.equal(stored.credential.includes("super-private-key"), false);
  const providers = await requestJson("/api/providers");
  assert.equal(JSON.stringify(providers.body).includes("super-private-key"), false);

  const agents = await requestJson("/api/agents");
  assert.equal(agents.body.length, 9);
  assert.ok(agents.body.every((agent: any) => agent.operational === false));
  const blocked = await requestJson("/api/agents/application-preparation/tasks", "POST", { action: "submit_application" });
  assert.equal(blocked.status, 202);
  assert.equal(blocked.body.status, "blocked");

  const settings = await requestJson("/api/settings", "PUT", { theme: "dark", syncOnLaunch: true });
  assert.equal(settings.body.theme, "dark");
  assert.equal((await requestJson("/api/security")).body.localOnly, true);
  assert.ok(Array.isArray((await requestJson("/api/activity")).body));
  assert.ok(Array.isArray((await requestJson("/api/notifications")).body));
});

test("provider model lookup returns account models with pricing labels but never the key", async () => {
  const originalFetch = globalThis.fetch;
  let receivedKey = "";
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = new URL(String(input));
    if (url.hostname !== "generativelanguage.googleapis.com") return originalFetch(input, init);
    receivedKey = url.searchParams.get("key") || "";
    return Response.json({ models: [
      { name: "models/gemini-3.8-flash", displayName: "Gemini 3.8 Flash", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-4-neon", displayName: "Gemini 4 Neon", supportedGenerationMethods: ["generateContent"] },
      { name: "models/text-embedding-test", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
    ] });
  }) as typeof fetch;
  try {
    const result = await requestJson("/api/providers/models", "POST", {
      kind: "gemini", credential: "local-model-lookup-secret",
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(receivedKey, "local-model-lookup-secret");
    assert.deepEqual(result.body.models.map((model: any) => [model.id, model.pricing]), [
      ["gemini-3.8-flash", "Free tier available"],
      ["gemini-4-hydrogen", "Free tier available"],
      ["gemini-4-neon", "Paid tier only"],
    ]);
    assert.equal(JSON.stringify(result.body).includes("local-model-lookup-secret"), false);
  } finally { globalThis.fetch = originalFetch; }

  assert.equal((await requestJson("/api/providers/models", "POST", { kind: "gemini" })).status, 400);
});

test("AI chat uses the assigned Gemini adapter and only sends opted-in context", async () => {
  const configured = await requestJson("/api/providers", "POST", {
    name: "Gemini chat test", kind: "gemini", model: "gemini-test-model", priority: 1,
    enabled: true, tasks: [], credential: "gemini-test-secret",
  });
  assert.equal(configured.status, 201);
  const assignments = await requestJson("/api/providers/assignments");
  assert.equal(assignments.body["assistant-chat"][0].name, "Gemini chat test");
  assert.equal(assignments.body["assistant-chat"][0].mode, "automatic");

  const originalFetch = globalThis.fetch;
  let prompt = "";
  let credentialWasSent = false;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = new URL(String(input));
    if (url.hostname !== "generativelanguage.googleapis.com") return originalFetch(input, init);
    credentialWasSent = url.searchParams.get("key") === "gemini-test-secret";
    const body = JSON.parse(String(init?.body));
    prompt = body.contents[0].parts[0].text;
    return Response.json({ candidates: [{ content: { parts: [{ text: "Use only facts you provided; here is a draft." }] } }] });
  }) as typeof fetch;
  try {
    const chat = await requestJson("/api/chat", "POST", {
      messages: [{ role: "user", content: "Help me answer why this role." }],
      jobId: ID, includeProfile: false,
    });
    assert.equal(chat.status, 200);
    assert.equal(chat.body.provider, "Gemini chat test");
    assert.equal(chat.body.answer, "Use only facts you provided; here is a draft.");
    assert.equal(credentialWasSent, true);
    assert.match(prompt, /Engineer/);
    assert.doesNotMatch(prompt, /User-approved profile and master-resume context/);
    assert.match(prompt, /User-selected opportunity context/);
    assert.doesNotMatch(prompt, /ada@example\.test/);
  } finally { globalThis.fetch = originalFetch; }

  assert.equal((await requestJson("/api/chat", "POST", { messages: [] })).status, 400);
});

test("document APIs validate bytes and keep files off the static public path", async () => {
  const upload = await fetch(`${server.url}/api/documents`, {
    method: "POST",
    headers: {
      "x-openapply": "1", "content-type": "application/octet-stream",
      "x-document-name": encodeURIComponent("..\\..\\private-cv.pdf"), "x-document-category": "cv",
    },
    body: Buffer.from("%PDF-1.7\nprivate resume"),
  });
  assert.equal(upload.status, 201);
  const doc = await upload.json() as any;
  assert.equal(doc.name, "private-cv.pdf");
  const primary = await requestJson(`/api/documents/${doc.id}/primary`, "POST", {});
  assert.equal(primary.body.isPrimary, true);
  const unguardedDownload = await fetch(`${server.url}/api/documents/${doc.id}/download`);
  assert.equal(unguardedDownload.status, 403);
  const downloaded = await fetch(`${server.url}/api/documents/${doc.id}/download`, { headers: { "x-openapply": "1" } });
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get("content-disposition") ?? "", /attachment/);
  assert.equal((await fetch(`${server.url}/files/documents/${doc.id}.pdf`)).status, 404);
  assert.equal((await fetch(`${server.url}/api/documents/${doc.id}`, { method: "DELETE", headers: H })).status, 200);
  assert.equal((await requestJson("/api/documents")).body.length, 0);

  const invalid = await fetch(`${server.url}/api/documents`, {
    method: "POST",
    headers: {
      "x-openapply": "1", "content-type": "application/octet-stream",
      "x-document-name": "bad.pdf", "x-document-category": "cv",
    },
    body: Buffer.from("<script>not a PDF</script>"),
  });
  assert.equal(invalid.status, 400);
  const invalidDocx = await fetch(`${server.url}/api/documents`, {
    method: "POST",
    headers: {
      "x-openapply": "1", "content-type": "application/octet-stream",
      "x-document-name": "bad.docx", "x-document-category": "cv",
    },
    body: Buffer.from("PK\u0003\u0004broken"),
  });
  assert.equal(invalidDocx.status, 400);
});

test("OpportunityOS job routes use the existing OpenApply index and tracker", async () => {
  const found = await requestJson("/api/opportunities?q=Engineer");
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 1);
  const details = await requestJson(`/api/opportunities/${encodeURIComponent(ID)}`);
  assert.equal(details.body.job.id, ID);
  const saved = await requestJson(`/api/opportunities/${encodeURIComponent(ID)}/save`, "POST", {});
  assert.equal(saved.body.status, "saved");
  assert.equal((await requestJson("/api/applications")).body.items[0].jobId, ID);
});
