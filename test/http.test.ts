import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "./offline.js";

const home = mkdtempSync(join(tmpdir(), "oa-http-"));
process.env.OPENAPPLY_HOME = home;
const db = await import("../src/db.js");
const { startServer, packFile } = await import("../src/server/http.js");
const { packDir } = await import("../src/paths.js");

const ID = "greenhouse:acme:1";
const job = (n: string, extra: any = {}) => ({
  id: `greenhouse:acme:${n}`, ats: "greenhouse" as const, boardSlug: "acme", company: "Acme",
  title: `Engineer ${n}`, location: "NYC", remote: false, description: "x".repeat(900), url: "https://x", applyUrl: "https://x", ...extra,
});
db.upsertJobs([job("1"), job("2", { remote: true, company: "Globex" })]);

const uiDir = mkdtempSync(join(tmpdir(), "oa-ui-"));
writeFileSync(join(uiDir, "index.html"), "<h1>hi</h1>");
writeFileSync(join(uiDir, "app.js"), "1");
mkdirSync(join(uiDir, "sub"));
writeFileSync(join(uiDir, "sub", "logo.svg"), "<svg/>");
writeFileSync(join(home, "secret.txt"), "secret");
writeFileSync(join(packDir(ID), "resume.pdf"), "%PDF-fake");
writeFileSync(join(packDir(ID), "notes.txt"), "private");
writeFileSync(join(home, "screenshots", "a.png"), "png");

const H = { "x-openapply": "1", "content-type": "application/json" };
let srv: Awaited<ReturnType<typeof startServer>>;
let missing: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  srv = await startServer(0, { uiDir });
  // loader that fails for every sibling module, as if the parallel work had not landed
  missing = await startServer(0, { uiDir, importer: async () => { throw new Error("nope"); } });
});
after(async () => { await srv.close(); await missing.close(); });

const j = async (path: string, init?: RequestInit, base = srv.url) => {
  const r = await fetch(base + path, init);
  return { status: r.status, body: await r.json() as any };
};
const post = (path: string, body?: unknown, headers = H) =>
  j(path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
const enc = encodeURIComponent;

/** Send an exact request path (fetch would normalise `..`). */
const raw = (path: string) => new Promise<{ status: number; body: string }>((ok, fail) => {
  const u = new URL(srv.url);
  const req = request({ host: u.hostname, port: u.port, path, method: "GET" }, res => {
    let b = ""; res.on("data", c => b += c); res.on("end", () => ok({ status: res.statusCode!, body: b }));
  });
  req.on("error", fail); req.end();
});

test("listens on an ephemeral loopback port", () => {
  assert.match(srv.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(new URL(srv.url).port, "0");
});

test("GET /api/jobs: filters, truncation, bad input", async () => {
  const all = await j("/api/jobs");
  assert.equal(all.status, 200);
  assert.equal(all.body.total, 2);
  assert.equal(all.body.jobs[0].description.length, 400);
  assert.equal((await j("/api/jobs?remote=1")).body.total, 1);
  assert.equal((await j("/api/jobs?company=globex")).body.jobs[0].company, "Globex");
  assert.equal((await j("/api/jobs?q=engineer&limit=1")).body.jobs.length, 1);
  assert.equal((await j("/api/jobs?limit=abc")).status, 400);
});

test("GET /api/jobs/:id with encoded colons returns the full text, fetched once", async () => {
  // the index holds a snippet; the detail view pulls the whole posting from the ATS
  const real = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = String(input);
    if (!u.startsWith("http://127.0.0.1")) { urls.push(u); return new Response(JSON.stringify({ content: "&lt;p&gt;" + "y".repeat(900) + "&lt;/p&gt;" })); }
    return real(input, init);
  }) as typeof fetch;
  try {
    assert.equal(db.getJob(ID)!.descriptionComplete, false);
    const r = await j(`/api/jobs/${enc(ID)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.job.id, ID);
    assert.equal(r.body.job.description.length, 900);
    assert.equal(r.body.job.descriptionComplete, true);
    assert.deepEqual(urls, ["https://boards-api.greenhouse.io/v1/boards/acme/jobs/1"]);
    await j(`/api/jobs/${enc(ID)}`);
    assert.equal(urls.length, 1);
    const l = await j("/api/jobs?q=engineer");
    assert.ok(l.body.jobs.every((x: any) => x.description.length <= 400));
    assert.ok(Array.isArray(r.body.events));
    assert.equal(r.body.application, undefined);
  } finally { globalThis.fetch = real; }
  assert.equal((await j(`/api/jobs/${enc("nope:x:1")}`)).status, 404);
});

test("save / status / approve flow and pipeline", async () => {
  assert.equal((await post(`/api/jobs/${enc(ID)}/save`, { notes: "hello" })).body.status, "saved");
  assert.equal((await post(`/api/jobs/${enc(ID)}/approve`)).status, 400);      // saved can't be approved
  assert.equal((await post(`/api/jobs/${enc(ID)}/status`, { status: "bogus" })).status, 400);
  assert.equal((await post(`/api/jobs/${enc(ID)}/status`, {})).status, 400);
  const bad = await j(`/api/jobs/${enc(ID)}/status`, { method: "POST", headers: H, body: "{oops" });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /JSON/);
  assert.equal((await post(`/api/jobs/${enc("nope:x:1")}/save`)).status, 404);
  assert.equal((await post(`/api/jobs/${enc(ID)}/status`, { status: "approved" })).status, 400); // no back door
  assert.equal((await post(`/api/jobs/${enc(ID)}/status`, { status: "filled", note: "ok" })).body.status, "filled");
  db.setApplication(ID, { confirmationCode: "QWE234" }); // what a real fill stores
  assert.equal((await post(`/api/jobs/${enc(ID)}/approve`, { code: "STALE1" })).status, 400);
  assert.equal((await j(`/api/jobs/${enc(ID)}/approve`, { method: "POST", headers: H, body: "null" })).status, 400);
  const ap = await post(`/api/jobs/${enc(ID)}/approve`, { code: "QWE234" });
  assert.equal(ap.status, 200);
  assert.equal(ap.body.status, "approved");
  assert.match(ap.body.notes, /hello[\s\S]*ok/);
  const p = await j("/api/pipeline");
  assert.equal(p.body.counts.approved, 1);
  assert.equal(p.body.items[0].job.id, ID);
  assert.ok(p.body.recent.length > 0);
  const d = await j(`/api/jobs/${enc(ID)}`);
  assert.equal(d.body.application.status, "approved");
  assert.ok(d.body.events.length >= 3);
});

test("GET /api/stats", async () => {
  const r = await j("/api/stats");
  assert.equal(r.status, 200);
  assert.equal(r.body.jobs.open, 2);
  assert.equal(r.body.pipeline.approved, 1);
  assert.ok("profile" in r.body);
  const m = await j("/api/stats", undefined, missing.url);
  assert.equal(m.status, 200);
  assert.equal(m.body.profile, null);
});

test("module-backed routes answer 503 when the module is missing", async () => {
  for (const [path, init] of [
    ["/api/matches", undefined], ["/api/profile", undefined],
    ["/api/profile", { method: "PUT", headers: H, body: "{}" }],
    ["/api/sync", { method: "POST", headers: H }],
  ] as const) {
    const r = await j(path, init, missing.url);
    assert.equal(r.status, 503, path);
    assert.deepEqual(r.body, { error: "module not ready" });
  }
  // job detail still works without the pack module
  const d = await j(`/api/jobs/${enc(ID)}`, undefined, missing.url);
  assert.equal(d.status, 200);
  assert.equal(d.body.pack, undefined);
  assert.deepEqual((await j("/api/sync", undefined, missing.url)).body, { running: false });
});

test("module-backed routes use the module when present", async () => {
  let ran = 0;
  const fake = await startServer(0, {
    uiDir,
    importer: async (name: string) => {
      if (name.endsWith("match.js")) return { listMatches: (o: any) => [{ job: job("1"), score: 9, reasons: [String(o.limit)] }] };
      if (name.endsWith("profile.js")) return {
        loadProfile: () => ({ firstName: "A" }), loadResume: () => undefined,
        profileStatus: () => ({ hasProfile: true, hasResume: false, missing: ["resume"] }),
        saveProfile: (p: any) => ({ firstName: "A", ...p }),
      };
      if (name.endsWith("tailor.js")) return { loadPack: (id: string) => ({ jobId: id }) };
      if (name.endsWith("sync.js")) return { sync: async () => { ran++; await new Promise(r => setTimeout(r, 50)); return { newJobs: 3 }; } };
      throw new Error("unexpected " + name);
    },
  });
  try {
    const m = await j("/api/matches?limit=5", undefined, fake.url);
    assert.equal(m.body[0].score, 9);
    assert.deepEqual(m.body[0].reasons, ["5"]);
    assert.equal(m.body[0].job.description.length, 400);
    const p = await j("/api/profile", undefined, fake.url);
    assert.deepEqual(p.body, { profile: { firstName: "A" }, resume: null, status: { hasProfile: true, hasResume: false, missing: ["resume"] } });
    const put = await j("/api/profile", { method: "PUT", headers: H, body: JSON.stringify({ lastName: "B" }) }, fake.url);
    assert.deepEqual(put.body, { firstName: "A", lastName: "B" });
    assert.equal((await j("/api/stats", undefined, fake.url)).body.profile.hasProfile, true);
    assert.equal((await j(`/api/jobs/${enc(ID)}`, undefined, fake.url)).body.pack.jobId, ID);

    const hdr = { method: "POST", headers: H };
    assert.deepEqual((await j("/api/sync", hdr, fake.url)).body, { started: true });
    assert.equal((await j("/api/sync", hdr, fake.url)).body.started, false);   // already running
    assert.equal((await j("/api/sync", undefined, fake.url)).body.running, true);
    await new Promise(r => setTimeout(r, 150));
    const done = await j("/api/sync", undefined, fake.url);
    assert.deepEqual(done.body, { running: false, lastReport: { newJobs: 3 } });
    assert.equal(ran, 1);
    assert.equal(db.kvGet("lastSyncReport"), '{"newJobs":3}');
  } finally { await fake.close(); }
});

test("CSRF guard on mutating routes", async () => {
  const url = `/api/jobs/${enc(ID)}/save`;
  const noHeader = await j(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(noHeader.status, 403);
  const evil = await j(url, { method: "POST", headers: { ...H, origin: "http://evil.example" }, body: "{}" });
  assert.equal(evil.status, 403);
  const wrongPort = await j(url, { method: "POST", headers: { ...H, origin: "http://localhost:1" }, body: "{}" });
  assert.equal(wrongPort.status, 403);
  const okLocal = await j(url, { method: "POST", headers: { ...H, origin: `http://localhost:${srv.port}` }, body: "{}" });
  assert.equal(okLocal.status, 200);
  const okIp = await j(url, { method: "POST", headers: { ...H, origin: srv.url }, body: "{}" });
  assert.equal(okIp.status, 200);
  assert.equal((await j("/api/profile", { method: "PUT", body: "{}" })).status, 403);
  // reads need no header
  assert.equal((await j("/api/pipeline")).status, 200);
});

test("static serving and traversal", async () => {
  const idx = await fetch(srv.url + "/");
  assert.equal(idx.status, 200);
  assert.match(idx.headers.get("content-type")!, /text\/html/);
  assert.equal(await idx.text(), "<h1>hi</h1>");
  assert.match((await fetch(srv.url + "/app.js")).headers.get("content-type")!, /javascript/);
  assert.equal((await fetch(srv.url + "/sub/logo.svg")).headers.get("content-type"), "image/svg+xml");
  for (const p of ["/../package.json", "/%2e%2e/package.json", "/%2e%2e%2fpackage.json", "/sub/..%2f..%2fpackage.json",
    "/..%5cpackage.json", "/%00", "/missing.html", "/sub/../../secret.txt", "/files/packs/x/../../secret.txt"]) {
    const r = await raw(p);
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(r.body, /secret|"name"/, p);
  }
  const bad = await raw("/%E0%A4%A");
  assert.equal(bad.status, 400);
  const unknown = await j("/api/nope");
  assert.equal(unknown.status, 404);
  assert.ok(unknown.body.error);
});

test("generated files: packs and screenshots", async () => {
  const pdf = await fetch(`${srv.url}/files/packs/${enc(ID)}/resume.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(await pdf.text(), "%PDF-fake");
  assert.equal((await fetch(`${srv.url}/files/packs/${enc(ID)}/notes.txt`)).status, 404);        // not allow-listed
  assert.equal((await fetch(`${srv.url}/files/packs/${enc(ID)}/cover-letter.pdf`)).status, 404); // absent
  assert.equal((await raw(`/files/packs/..%2f..%2f/resume.pdf`)).status, 404);
  // a pack saved with resume_pdf keeps the user's file name; serve exactly that one
  const own = "ashby:soylent:9", dir = packDir(own);
  writeFileSync(join(dir, "Jane_Doe_Resume.pdf"), "%PDF-own");
  writeFileSync(join(dir, "Other.pdf"), "%PDF-other");
  writeFileSync(join(dir, "pack.json"), JSON.stringify({ resumePdf: join(dir, "Jane_Doe_Resume.pdf") }));
  const mine = await fetch(`${srv.url}/files/packs/${enc(own)}/Jane_Doe_Resume.pdf`);
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get("content-type"), "application/pdf");
  assert.equal(await mine.text(), "%PDF-own");
  assert.equal((await fetch(`${srv.url}/files/packs/${enc(own)}/Other.pdf`)).status, 404); // not the pack's file
  const png = await fetch(`${srv.url}/files/screenshots/a.png`);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.equal((await raw(`/files/screenshots/..%2fsecret.png`)).status, 404);
  assert.equal((await raw(`/files/screenshots/a.txt`)).status, 404);
});

test("pack files: non-ASCII and quoted names get a safe content-disposition", async () => {
  const id = "ashby:soylent:10", dir = packDir(id);
  for (const [name, ascii, utf8] of [
    ["Noël Résumé.pdf", "No_l R_sum_.pdf", "No%C3%ABl%20R%C3%A9sum%C3%A9.pdf"],
    ["简历 2026.pdf", "__ 2026.pdf", "%E7%AE%80%E5%8E%86%202026.pdf"], // not even latin1: a raw header throws (500)
    ['Jane "JD" O\'Doe.pdf', "Jane _JD_ O'Doe.pdf", "Jane%20%22JD%22%20O%27Doe.pdf"],
  ]) {
    writeFileSync(join(dir, name), "%PDF-x");
    writeFileSync(join(dir, "pack.json"), JSON.stringify({ resumePdf: join(dir, name) }));
    const r = await fetch(`${srv.url}/files/packs/${enc(id)}/${enc(name)}`);
    assert.equal(r.status, 200, name);
    assert.equal(r.headers.get("content-disposition"), `inline; filename="${ascii}"; filename*=UTF-8''${utf8}`);
    assert.equal(await r.text(), "%PDF-x");
  }
});

test("pack files: '.', '..', empty and path names are never served, even when pack.json lists them", async () => {
  const id = "ashby:soylent:11", dir = packDir(id);
  writeFileSync(join(dir, "resume.pdf"), "%PDF-x");
  for (const bad of ["..", ".", "/tmp/.."]) {
    writeFileSync(join(dir, "pack.json"), JSON.stringify({ resumePdf: bad, coverLetterPdf: "." }));
    for (const name of ["..", ".", "", "a/b.pdf", "a\\b.pdf"]) assert.equal(await packFile(id, name), undefined, `${bad} ${name}`);
  }
  assert.equal(await packFile(id, "resume.pdf"), join(dir, "resume.pdf"));
});

test("Host header must be loopback (DNS rebinding)", async () => {
  const u = new URL(srv.url);
  const status = await new Promise<number>((ok, fail) => {
    const req = request({ host: u.hostname, port: u.port, path: "/api/pipeline", headers: { host: "evil.example" } },
      res => { res.resume(); ok(res.statusCode!); });
    req.on("error", fail); req.end();
  });
  assert.equal(status, 403);
});

test("PUT /api/jobs/:id/pack: header guard, validation, merge, TODO list, locked statuses", async () => {
  const { saveResume } = await import("../src/profile.js");
  saveResume({ name: "Jane Doe", contact: { email: "jane@example.com" }, experience: [{ company: "Acme", title: "Engineer", bullets: ["Built 3 tools"] }], education: [] });
  const id = "greenhouse:acme:2", url = `/api/jobs/${enc(id)}/pack`;
  const put = (body: unknown, headers: Record<string, string> = H) => j(url, { method: "PUT", headers, body: JSON.stringify(body) });

  assert.equal((await put({ answers: { "Why us?": "x" } })).status, 400);                // no pack yet
  writeFileSync(join(packDir(id), "pack.json"), JSON.stringify({ jobId: id, resume: { name: "Jane Doe", contact: {}, experience: [], education: [] },
    answers: { "Why us?": "TODO (you): one specific, true reason.", "Salary?": "TODO (you): number", "Start?": "Two weeks" },
    warnings: [], createdAt: "2026-10-13T00:00:00.000Z", needsTailoredCut: true }));

  assert.equal((await put({ answers: { "Why us?": "x" } }, { "content-type": "application/json" })).status, 403);
  for (const bad of [{}, { answers: "x" }, { answers: ["x"] }, { answers: { q: 1 } }, { answers: { "": "x" } }, { coverLetter: 5 }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await j(`/api/jobs/${enc("nope:x:1")}/pack`, { method: "PUT", headers: H, body: "{}" })).status, 404);

  const r = await put({ answers: { "Why us?": "I run my own integrations every week." } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.pack.answers["Why us?"], "I run my own integrations every week.");
  assert.equal(r.body.pack.answers["Start?"], "Two weeks");
  assert.equal(r.body.pack.needsTailoredCut, true);
  assert.ok(Array.isArray(r.body.pack.warnings));
  assert.deepEqual(r.body.todos, ["Salary?"]);
  const done = await put({ answers: { "Salary?": "Open, around the posted range" } });
  assert.deepEqual(done.body.todos, []);
  assert.ok((await j(`/api/jobs/${enc(id)}`)).body.events.some((e: any) => e.kind === "pack" && /Edited in dashboard/.test(e.text)));

  const unknown = await put({ answers: { "Start?": "Now", "Not asked?": "x" } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /not a question in this pack: Not asked\?/);
  assert.equal((await j(`/api/jobs/${enc(id)}`)).body.pack.answers["Start?"], "Two weeks"); // nothing applied

  db.setApplication(id, { status: "submitted" });
  const locked = await put({ answers: { "Start?": "Now" } });
  assert.equal(locked.status, 400);
  assert.match(locked.body.error, /Cannot edit .*submitted/);
  assert.equal((await j(`/api/jobs/${enc(id)}`)).body.pack.answers["Start?"], "Two weeks");
  db.setApplication(id, { status: "filled", confirmationCode: "ABC234" }); // editing a filled form voids the fill
  assert.equal((await put({ answers: { "Start?": "Now" } })).status, 200);
  assert.equal(db.getApplication(id)?.status, "drafted");
});

test("job detail: fill lists what the current fill put on the form and its blanks; approve refuses them", async () => {
  db.upsertJobs([job("4", { description: "short" })]);
  const id = "greenhouse:acme:4";
  const { saveFill } = await import("../src/track.js");
  const detail = async () => (await j(`/api/jobs/${enc(id)}`)).body;
  assert.equal((await detail()).fill, undefined); // never filled
  db.setApplication(id, { status: "filled", confirmationCode: "FIL234" });
  saveFill(id, {
    at: "2026-10-14T12:00:00.000Z", code: "FIL234", filled: [{ key: "first_name", label: "First Name", value: "Test" }],
    blanks: ["Country"], failed: ["Location"],
  });
  const d = await detail();
  assert.deepEqual(d.fill.blanks, ["Country"]);
  assert.deepEqual(d.fill.filled, [{ key: "first_name", label: "First Name", value: "Test" }]);
  assert.deepEqual(d.fill.failed, ["Location"]); // the dashboard shows fields the filler could not enter
  assert.equal(d.fill.code, undefined);
  const ap = await post(`/api/jobs/${enc(id)}/approve`, { code: "FIL234" });
  assert.equal(ap.status, 400);
  assert.match(ap.body.error, /required fields are blank on the form: Country/);
  db.setApplication(id, { status: "drafted", confirmationCode: undefined }); // voided: the old fill is not shown as current
  assert.equal((await detail()).fill, undefined);
});

test("job detail: the screenshot is the latest fill's or newer, never an empty file", async () => {
  db.upsertJobs([job("3", { description: "short" })]);
  const id = "greenhouse:acme:3";
  writeFileSync(join(home, "screenshots", "empty.png"), "");
  const shot = async () => (await j(`/api/jobs/${enc(id)}`)).body.screenshot;
  db.addEvent(id, "filled", JSON.stringify({ screenshot: "a.png" }));
  assert.equal(await shot(), "a.png");
  db.addEvent(id, "submitted", JSON.stringify({ screenshot: "gone.png" }));
  assert.equal(await shot(), "a.png"); // missing file: fall back to the fill's
  db.addEvent(id, "filled", JSON.stringify({ screenshot: "empty.png" }));
  assert.equal(await shot(), undefined); // a 0-byte capture shows nothing, not the older fill
  db.addEvent(id, "filled", JSON.stringify({ summary: "no screenshot" }));
  assert.equal(await shot(), undefined);
});
