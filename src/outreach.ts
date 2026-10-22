import { addEvent, getDb, getJob } from "./db.js";
import { loadProfile } from "./profile.js";
import type { Job, Outreach } from "./types.js";

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const DAY = 86400e3;

function rowToOutreach(r: Row): Outreach {
  return {
    id: r.id, company: r.company, jobId: r.job_id ?? undefined, person: r.person,
    role: r.role ?? undefined, channel: r.channel, contact: r.contact ?? undefined,
    message: r.message ?? undefined, sentAt: r.sent_at, status: r.status, followUps: r.follow_ups,
    lastTouchAt: r.last_touch_at, notes: r.notes ?? undefined,
  };
}

function getOutreach(id: number): Outreach | undefined {
  const r = getDb().prepare("SELECT * FROM outreach WHERE id = ?").get(id) as Row | undefined;
  return r ? rowToOutreach(r) : undefined;
}

export interface LogOutreachInput {
  company: string; jobId?: string; person: string; role?: string; channel: string;
  contact?: string; message?: string; sentAt?: string; notes?: string;
}

function insertOutreach(input: LogOutreachInput, status: "draft" | "sent"): Outreach {
  const at = input.sentAt ?? now();
  const res = getDb().prepare(`INSERT INTO outreach (company, job_id, person, role, channel, contact, message,
      sent_at, status, follow_ups, last_touch_at, notes) VALUES (?,?,?,?,?,?,?,?,?, 0, ?, ?)`)
    .run(input.company, input.jobId ?? null, input.person, input.role ?? null, input.channel,
      input.contact ?? null, input.message ?? null, at, status, at, input.notes ?? null);
  const who = `${input.person}${input.role ? ` (${input.role})` : ""} at ${input.company}`;
  if (input.jobId) addEvent(input.jobId, "outreach", status === "draft" ? `draft ready: ${input.channel} to ${who}` : `${input.channel} to ${who}`);
  return getOutreach(Number(res.lastInsertRowid))!;
}

/** Record a touch the user (or agent, with approval) actually made. */
export function logOutreach(input: LogOutreachInput): Outreach {
  return insertOutreach(input, "sent");
}

/** LinkedIn's connection-request note limit. A LinkedIn draft is that note: the longer ask waits until they accept. */
export const LINKEDIN_NOTE_MAX = 300;

/** Queue a message for the user to send. It waits in the dashboard until they mark it sent. */
export function draftOutreach(input: Omit<LogOutreachInput, "sentAt">): Outreach {
  if (!input.message?.trim()) throw new Error("A draft needs the message text");
  const len = input.message.trim().length;
  if (/linkedin/i.test(input.channel) && len > LINKEDIN_NOTE_MAX) {
    throw new Error(`A LinkedIn draft is a connection note: ${LINKEDIN_NOTE_MAX} characters max, this one is ${len}. Cut it to one fact and "Would love to connect"; save the ask for after they accept.`);
  }
  return insertOutreach(input, "draft");
}

export function updateOutreach(id: number, patch: { status?: Outreach["status"]; notes?: string; followedUp?: boolean }): Outreach {
  const cur = getOutreach(id);
  if (!cur) throw new Error(`No outreach with id ${id}`);
  const status = patch.status ?? cur.status;
  const sending = cur.status === "draft" && status === "sent";
  const followUps = cur.followUps + (patch.followedUp ? 1 : 0);
  const touch = patch.followedUp || sending ? now() : cur.lastTouchAt;
  getDb().prepare("UPDATE outreach SET status = ?, notes = ?, follow_ups = ?, last_touch_at = ?, sent_at = ? WHERE id = ?")
    .run(status, patch.notes ?? cur.notes ?? null, followUps, touch, sending ? touch : cur.sentAt, id);
  if (cur.jobId) {
    if (sending) addEvent(cur.jobId, "outreach", `${cur.channel} to ${cur.person} at ${cur.company}`);
    if (patch.status && patch.status !== cur.status && (status === "replied" || status === "meeting")) {
      addEvent(cur.jobId, "outreach", `${cur.person} at ${cur.company}: ${status}`);
    }
    if (patch.followedUp) addEvent(cur.jobId, "outreach", `follow-up ${followUps} to ${cur.person}`);
  }
  return getOutreach(id)!;
}

export function listOutreach(filter: { company?: string; status?: Outreach["status"]; jobId?: string } = {}): Outreach[] {
  const where: string[] = [];
  const args: any[] = [];
  if (filter.company) { where.push("lower(company) = lower(?)"); args.push(filter.company); }
  if (filter.status) { where.push("status = ?"); args.push(filter.status); }
  if (filter.jobId) { where.push("job_id = ?"); args.push(filter.jobId); }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  return (getDb().prepare(`SELECT * FROM outreach ${w} ORDER BY last_touch_at DESC, id DESC`).all(...args) as Row[])
    .map(rowToOutreach);
}

export type DueFollowUp = Outreach & { daysSinceTouch: number; suggestion: string };

/** Touches in 'sent' that are stale. Ones that used up their follow-ups are closed as no_reply. */
export function dueFollowUps(opts: { days?: number; maxFollowUps?: number } = {}): DueFollowUp[] {
  const days = opts.days ?? 7;
  const max = opts.maxFollowUps ?? 3;
  const cutoff = new Date(Date.now() - days * DAY).toISOString();
  const stale = (getDb().prepare("SELECT * FROM outreach WHERE status = 'sent' AND last_touch_at <= ? ORDER BY last_touch_at")
    .all(cutoff) as Row[]).map(rowToOutreach);
  const due: DueFollowUp[] = [];
  for (const o of stale) {
    if (o.followUps >= max) { updateOutreach(o.id, { status: "no_reply" }); continue; }
    const daysSinceTouch = Math.floor((Date.now() - Date.parse(o.lastTouchAt)) / DAY);
    due.push({ ...o, daysSinceTouch, suggestion: followUpSuggestion(o) });
  }
  return due;
}

function followUpSuggestion(o: Outreach): string {
  const n = o.followUps + 1;
  const who = `${o.person} at ${o.company}`;
  if (n === 1) return `Follow-up 1 to ${who}: reply in the same thread with one new piece of value (a relevant link, a short note on something they shipped, or your proof-of-work draft). Do not just "bump".`;
  if (n === 2) return `Follow-up 2 to ${who}: try a different channel or a different person on the team, and share something concrete you built or learned since the first note.`;
  return `Final follow-up to ${who}: keep it two lines, say you will stop here, and leave the door open. It is marked no_reply if this goes unanswered.`;
}

export interface OutreachBrief {
  company: string;
  job?: { id: string; title: string; url: string; location: string };
  people_to_find: string[];
  channels: string[];
  rules: string[];
  history: Outreach[];
  existingContacts: Array<{ person: string; role?: string; channel: string; contact?: string; status: string }>;
}

/** Guidance for a human, personal approach. Never invents people or contact details. */
export function outreachBrief(company: string, jobId?: string): OutreachBrief {
  const job: Job | undefined = jobId ? getJob(jobId) : undefined;
  const profile = loadProfile();
  const history = listOutreach({ company });
  const title = job ? ` (${job.title})` : "";

  const people_to_find = [
    `The recruiter or talent partner running this search at ${company}${title}: they own the pipeline and can route you.`,
    `The hiring manager for this role: the person whose problem it solves. They decide, and they answer people who understand their problem.`,
    `An individual contributor on the team you would join: they can tell you what the work is really like and refer you internally.`,
    `A founder or executive, if ${company} has under about 50 people: at that size they usually make hiring calls directly.`,
    `Anyone in your network who already works there or knows someone who does: a warm intro beats every cold route.`,
    "OpenApply does not look people up or scrape LinkedIn. Find names yourself (company page, posts, team page) and tell the agent who and how to reach them.",
  ];
  const channels = [
    "1. In person or at an event (meetups, demo days, conferences): warmest, most memorable.",
    "2. Intro or referral from a mutual connection: ask them to forward a two-line blurb you wrote.",
    "3. Text or DM (X, LinkedIn message) to someone you have a real reason to contact.",
    "4. Email: coldest, but fine when the note is short and specific. Use an address you were given or found yourself.",
  ];
  const rules = [
    "Under 120 words. Short and specific beats polished.",
    `LinkedIn: send a connection request with a note of ${LINKEDIN_NOTE_MAX} characters or fewer (greeting and sign-off count). One fact, then "Would love to connect"; the 15-minute ask goes in a follow-up after they accept.`,
    `Lead with something specific about ${company}'s product or the problem this hire solves, not with yourself.`,
    "One line of relevant evidence: something you built or shipped that maps to their problem.",
    "Name a past employer only if the reader will recognize it; otherwise say the work and the result. A short note has no resume next to it to explain the name.",
    "One concrete ask: a 15-minute chat, or feedback on a small project you built for them.",
    "No AI clichés (\"I hope this finds you well\", \"I'm passionate about\", \"synergy\"). Write it in your own words.",
    "Follow up about once a week, up to 3 times. Each follow-up adds something new (a link, a draft, a thought), never just a bump.",
    "Aim at 2 of 4 parameters (role, stage, geography, industry) and ignore the rest; a targeted list beats a wide one.",
    "Warm intros and referrals beat inbound applications. Apply too, but do not rely on it.",
  ];
  const samples = (profile?.voiceSamples ?? []).filter(s => s.trim());
  if (samples.length) {
    rules.push("Write in the user's voice. Samples of how they write:\n" +
      samples.slice(0, 3).map(s => `- ${s.trim().replace(/\s+/g, " ").slice(0, 300)}`).join("\n"));
  } else {
    rules.push("No voice samples saved yet: ask the user for two or three things they wrote (emails, posts) and save them to the profile before drafting.");
  }
  if (profile?.story) rules.push(`Personal context the user supplied (use only what is true): ${profile.story.replace(/\s+/g, " ").slice(0, 300)}`);

  return {
    company,
    job: job && { id: job.id, title: job.title, url: job.url, location: job.location },
    people_to_find, channels, rules, history,
    existingContacts: history.map(h => ({ person: h.person, role: h.role, channel: h.channel, contact: h.contact, status: h.status })),
  };
}
