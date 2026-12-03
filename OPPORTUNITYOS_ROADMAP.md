# OpportunityOS roadmap

This roadmap describes the current implementation rather than implying future workflows are already complete.

## Phase 1 foundation delivered

- Extended the existing OpenApply static dashboard with the requested OpportunityOS page navigation and responsive views.
- Added browser forms for profile and structured master-resume CRUD, with server-side Zod validation.
- Added private local PDF/DOCX storage, size/type checks, primary CV selection, download/delete, and import into the existing master-resume path.
- Added a direct TypeScript integration layer over OpenApply search, matches, job details, sync, and application tracking.
- Added server-side Gemini, Grok, OpenAI-compatible, and Ollama adapters; encrypted credential persistence; task assignments; priorities; timeout, retry, fallback, and failure tracking.
- Added automatic provider task distribution and explicit per-task overrides, plus a user-triggered AI chat for general questions and reviewable application-answer drafts.
- Registered the nine requested agent responsibilities and added task-state persistence, a bounded orchestrator interface, permission checks, and explicit blocking of application submission.
- Added local activity, notification, general settings, and privacy/security APIs and views.
- Added Windows-compatible development, security setup, build, and test commands, plus architecture/setup/security documentation.

## Still pending

- Implement agent-specific tools and workflows; add tests and human review checkpoints for each workflow before marking any agent operational.
- Add user-visible execution for agent workflows, provider connectivity checks, and credential rotation/recovery. The Gemini adapter is tested against a mocked response; live provider connectivity has not been exercised.
- Expand notification sources and scheduling beyond sync-completion notices; support dismissal/retention policies.
- Add stronger tests for realistic DOCX/PDF imports, larger document edge cases, and profile-to-application field mapping.
- Validate the dashboard visually across supported browser sizes and add browser-driven interaction tests for every new page.
- Consider a future framework migration only if the existing static dashboard stops meeting product needs; no Next.js migration is required by this foundation.

## Safety constraints for future phases

- Never fabricate profile, eligibility, or application facts.
- Never submit an application without explicit per-application user approval through the existing OpenApply gate.
- Keep credentials server-side and encrypted at rest; do not emit secrets in logs or API responses.
- Use direct module/service interfaces instead of parsing CLI output.
- Keep paid providers optional and preserve local-only operation for existing OpenApply features.
