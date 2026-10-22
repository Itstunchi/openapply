import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENAPPLY_HOME = mkdtempSync(join(tmpdir(), "oa-outreach-"));
const db = await import("../src/db.js");
const o = await import("../src/outreach.js");
const { saveProfile } = await import("../src/profile.js");

const JOB = "greenhouse:acme:1";
db.upsertJobs([{
  id: JOB, ats: "greenhouse", boardSlug: "acme", company: "Acme", title: "Product Manager",
  location: "New York", remote: false, description: "d", url: "https://x/1", applyUrl: "https://x/1",
}]);
const backdate = (id: number, days: number) =>
  db.getDb().prepare("UPDATE outreach SET last_touch_at = ? WHERE id = ?")
    .run(new Date(Date.now() - days * 86400e3).toISOString(), id);

test("log, list, update with events", () => {
  const a = o.logOutreach({ company: "Acme", jobId: JOB, person: "Dana", role: "recruiter", channel: "email", contact: "dana@acme.test", message: "hi" });
  assert.equal(a.status, "sent");
  assert.equal(a.followUps, 0);
  o.logOutreach({ company: "Other", person: "Sam", channel: "x" });
  assert.equal(o.listOutreach({ company: "acme" }).length, 1);
  assert.equal(o.listOutreach({ jobId: JOB })[0].person, "Dana");
  const r = o.updateOutreach(a.id, { status: "replied", notes: "booked" });
  assert.equal(r.status, "replied");
  assert.equal(r.notes, "booked");
  assert.equal(o.listOutreach({ status: "replied" }).length, 1);
  const kinds = db.listEvents(JOB).map(e => e.kind);
  assert.equal(kinds.filter(k => k === "outreach").length, 2);
  assert.throws(() => o.updateOutreach(9999, {}));
});

test("dueFollowUps: stale only, increments, auto no_reply", () => {
  const a = o.logOutreach({ company: "Due", person: "A", channel: "email" });
  const fresh = o.logOutreach({ company: "Due", person: "B", channel: "email" });
  backdate(a.id, 8);
  let due = o.dueFollowUps();
  assert.deepEqual(due.map(d => d.id), [a.id]);
  assert.ok(due[0].daysSinceTouch >= 8);
  assert.ok(due[0].suggestion.length > 20);
  assert.ok(!due.some(d => d.id === fresh.id));

  for (let i = 0; i < 3; i++) { o.updateOutreach(a.id, { followedUp: true }); backdate(a.id, 8); }
  assert.equal(o.listOutreach({ company: "Due" }).find(x => x.id === a.id)!.followUps, 3);
  due = o.dueFollowUps();
  assert.ok(!due.some(d => d.id === a.id));
  assert.equal(o.listOutreach({ company: "Due" }).find(x => x.id === a.id)!.status, "no_reply");
});

test("outreachBrief: rules, history, voice, no invented people", () => {
  let b = o.outreachBrief("Acme", JOB);
  assert.equal(b.job?.title, "Product Manager");
  assert.ok(b.history.length >= 1);
  assert.equal(b.existingContacts[0].person, "Dana");
  assert.ok(b.channels[0].includes("In person"));
  assert.ok(b.rules.some(r => r.includes("120 words")));
  assert.ok(b.rules.some(r => r.includes("voice samples")));
  assert.ok(!JSON.stringify(b).includes("—"));
  saveProfile({ firstName: "A", lastName: "B", email: "a@b.c", voiceSamples: ["hey, saw your launch, loved it"] });
  b = o.outreachBrief("Nobody");
  assert.ok(b.rules.some(r => r.includes("saw your launch")));
  assert.equal(b.existingContacts.length, 0);
});

test("a LinkedIn draft is a connection note: 300 characters max, other channels are not capped", () => {
  const long = "x".repeat(301);
  assert.throws(() => o.draftOutreach({ company: "Acme", person: "Lee", channel: "LinkedIn InMail", message: long }), /300 characters max, this one is 301/);
  assert.equal(o.draftOutreach({ company: "Acme", person: "Lee", channel: "linkedin", message: "x".repeat(300) }).status, "draft");
  assert.equal(o.draftOutreach({ company: "Acme", person: "Lee", channel: "email", message: long }).status, "draft");
});

test("draft waits, then 'sent' starts the follow-up clock", () => {
  assert.throws(() => o.draftOutreach({ company: "Acme", person: "Lee", channel: "linkedin", message: " " }));
  const d = o.draftOutreach({ company: "Acme", jobId: JOB, person: "Lee", channel: "linkedin", message: "hello" });
  assert.equal(d.status, "draft");
  backdate(d.id, 30);
  assert.ok(!o.dueFollowUps().some(f => f.id === d.id), "drafts never come due");
  const s = o.updateOutreach(d.id, { status: "sent" });
  assert.equal(s.status, "sent");
  assert.ok(Date.now() - Date.parse(s.sentAt) < 5000, "sent_at is reset to the send time");
  assert.ok(!o.dueFollowUps().some(f => f.id === d.id), "fresh send is not due");
  const details = db.listEvents(JOB).map(e => e.detail);
  assert.ok(details.some(x => x?.startsWith("draft ready: linkedin to Lee")));
  assert.ok(details.includes("linkedin to Lee at Acme"));
});
