/**
 * The employer's real application questions, read from the ATS's public form data instead of a browser, so a
 * pack can be written (and checked) against what the form will actually ask. Greenhouse and Ashby only; every
 * failure resolves undefined and callers fall back to guessing.
 */
import { kvGetJson, kvSetJson } from "./db.js";
import { postingId } from "./details.js";
import { getJson, str } from "./sources/http.js";
import type { FormField, Job } from "./types.js";

const TTL_MS = 12 * 3600_000; // forms rarely change between drafting a pack and filling it; the fill reads the live form anyway
const cacheKey = (jobId: string) => `formq:${jobId}`;

const ASHBY_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    applicationForm { sections { fieldEntries { ... on FormFieldEntry { field isRequired } } } }
  }
}`;

const GH_TYPES: Record<string, FormField["type"]> = {
  input_text: "text", textarea: "textarea", input_file: "file",
  multi_value_single_select: "select", multi_value_multi_select: "checkbox",
};

function greenhouse(d: any): FormField[] {
  const out: FormField[] = [];
  for (const q of [...(d?.questions ?? []), ...(d?.location_questions ?? [])]) {
    const fields: any[] = Array.isArray(q?.fields) ? q.fields : [];
    const f = fields.find(x => x?.type === "input_file") ?? fields[0]; // Resume/CV and Cover Letter offer a file or pasted text
    if (!f || f.type === "input_hidden" || !str(q.label)) continue; // latitude/longitude ride along with the location widget
    const options = (Array.isArray(f.values) ? f.values : []).map((v: any) => str(v?.label)).filter(Boolean);
    out.push({ key: str(f.name), label: str(q.label), type: GH_TYPES[f.type] ?? "unknown", required: !!q.required, ...(options.length ? { options } : {}) });
  }
  return out;
}

const ASHBY_TYPES: Record<string, FormField["type"]> = {
  String: "text", Email: "email", Phone: "tel", LongText: "textarea", File: "file", ValueSelect: "select",
  MultiValueSelect: "checkbox", Number: "number", Date: "date", Boolean: "select",
};

function ashby(d: any): FormField[] {
  const out: FormField[] = [];
  for (const section of d?.data?.jobPosting?.applicationForm?.sections ?? []) {
    for (const e of section?.fieldEntries ?? []) {
      const f = e?.field;
      if (!f || f.isDeactivated || !str(f.title)) continue;
      const options = f.type === "Boolean" ? ["Yes", "No"]
        : (Array.isArray(f.selectableValues) ? f.selectableValues : []).filter((v: any) => !v?.isArchived).map((v: any) => str(v?.label)).filter(Boolean);
      out.push({ key: str(f.path), label: str(f.title), type: ASHBY_TYPES[f.type] ?? "unknown", required: !!e.isRequired, ...(options.length ? { options } : {}) });
    }
  }
  return out;
}

async function fetchQuestions(job: Job): Promise<FormField[] | undefined> {
  const id = postingId(job);
  const opts = { retries: 0, timeoutMs: 8000 };
  if (job.ats === "greenhouse") return greenhouse(await getJson<any>(`https://boards-api.greenhouse.io/v1/boards/${job.boardSlug}/jobs/${encodeURIComponent(id)}?questions=true`, opts));
  if (job.ats === "ashby") {
    const body = { operationName: "ApiJobPosting", variables: { organizationHostedJobsPageName: job.boardSlug, jobPostingId: id }, query: ASHBY_QUERY };
    return ashby(await getJson<any>("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", { ...opts, body }));
  }
  return undefined; // Lever and the rest: no public question endpoint yet
}

/** The job's real form questions in form order, or undefined when they could not be read (never throws). Cached 12 hours. */
export async function formQuestions(job: Job): Promise<FormField[] | undefined> {
  try {
    const hit = kvGetJson<{ at: number; fields: FormField[] }>(cacheKey(job.id));
    if (hit && Date.now() - hit.at < TTL_MS) return hit.fields;
    const fields = await fetchQuestions(job);
    if (fields?.length) kvSetJson(cacheKey(job.id), { at: Date.now(), fields });
    return fields?.length ? fields : undefined;
  } catch {
    return undefined;
  }
}
