import { getApplication, getJob, searchJobs } from "../db.js";
import { getJobFull } from "../details.js";
import { listMatches } from "../match.js";
import { saveJob, updateStatus } from "../track.js";
import { sync } from "../sync.js";
import type { ApplicationStatus, JobFilters } from "../types.js";

export function searchOpportunities(filters: JobFilters = {}) {
  return searchJobs(filters);
}

export function matchOpportunities(options: { limit?: number; postedWithinDays?: number; query?: string } = {}) {
  return listMatches(options);
}

export async function opportunityDetails(id: string) {
  const job = await getJobFull(id);
  if (!job) return undefined;
  return { job, application: getApplication(id) };
}

export function trackOpportunity(id: string, status?: ApplicationStatus, note?: string) {
  return status ? updateStatus(id, status, note) : saveJob(id, note);
}

export function synchronizeOpportunities() {
  return sync();
}

export function hasOpportunity(id: string): boolean {
  return getJob(id) !== undefined;
}
