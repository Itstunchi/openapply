/**
 * The prompt for the dashboard's "Draft pack" button: a headless `claude -p` run that may only call
 * the OpenApply tools listed in runs.ts. Edit freely; the job id and base resume path are filled in.
 */
export function draftPrompt(jobId: string, resumePdf: string): string {
  return `You are drafting a job application pack for the user, using only the openapply tools.

Job id: ${jobId}

Steps:
1. Call get_tailoring_brief and company_brief for this job id. Call get_profile if you need more.
2. Write a cover letter (150 to 250 words) and the answers the form needs. When the brief has formQuestions (the real
   form), answer every question with needsAnswer true, keyed by its EXACT question text; skip the ones with willFill
   (OpenApply enters those from the profile) and leave optional ones out unless the profile makes the answer obvious.
   Choice questions: the answer is one of the listed options. Only when formQuestions is missing, answer the likely
   questions from questionsHint instead.
3. Call save_application_pack once with:
   - job_id: ${jobId}
   - resume: the master resume from the brief, unchanged. Do NOT write a tailored resume.
   - resume_pdf: ${resumePdf} (the user's own resume PDF, uploaded as is)
   - cover_letter and answers as written
4. If save_application_pack returns warnings, fix the cover letter or answers and save again (at most twice).

Voice (the user's own, from the brief's voiceSamples):
- Plain, short, specific. Every sentence must be about this company or this person.
- No em dashes anywhere.
- No filler: honestly, passionate, thrilled, leverage, proven track record, fast-paced, dynamic, seamless, robust.

Truth:
- Never invent employers, titles, dates, numbers, schools or skills. Use only the master resume, profile and profile.story.
- For any "why this company" / "why us" question, do not invent a reason. Set the answer to exactly:
  "TODO (you): one specific, true reason."
- Personal facts you cannot find in the profile (start date, salary, references) and any form question only the user can answer get the same kind of TODO answer.
- Relocating, office or on-site days, commuting, travel, or starting in a given city: never answer these yourself, not even
  "yes". Use a saved answer only when it names that exact city (a New York answer does not answer a San Francisco or
  Chicago question; a question that names no city means the job's city, unless the job is remote). Otherwise set the
  answer to exactly "TODO (you): answer this form question". Skip it if the brief marks it willFill.

Do not call any other tools. Do not fill or submit anything. When the pack is saved, reply with one line: the number of warnings left.`;
}
