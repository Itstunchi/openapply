# OpportunityOS architecture

OpportunityOS is an extension of the existing OpenApply application. It deliberately keeps the current Node.js/TypeScript ESM runtime, loopback HTTP server, static dashboard, SQLite database, JSON profile/resume files, MCP server, CLI, job sources, match engine, application tracker, and Playwright application flow. No second web framework or paid service is required.

## Runtime and data flow

- `npm run dev` starts the existing CLI's `ui` command through `tsx`. The HTTP server binds to `127.0.0.1`; its API and static UI remain in one process.
- `src/server/http.ts` serves the dashboard and existing OpenApply API, and now also exposes OpportunityOS profile, document, provider, agent, activity, notification, settings, and security APIs.
- `src/opportunityos/openapply.ts` is the integration layer for existing OpenApply search, matches, details, sync, and application tracking. It calls TypeScript modules directly; it does not parse CLI output.
- Existing job and application data remain in the OpenApply SQLite database. OpenApply's existing job source adapters and matching engine continue to power Discover and the application tracker.
- The structured profile and master resume remain in `profile.json` and `resume.json`, preserving compatibility with OpenApply's existing consumers. Profile updates from the browser are validated with Zod.
- Provider settings, agent task records, document metadata, activity, notifications, and general settings use additional SQLite tables created idempotently by `src/opportunityos/store.ts`.
- Uploaded originals are held under `OPENAPPLY_HOME/documents/`. They are not served from the static UI directory.

## Web pages

The existing dashboard router and UI components are extended rather than replaced. The sidebar includes Dashboard, My Profile, CV & Documents, Discover Opportunities, Opportunity Details, Applications Tracker, AI Agents, AI Provider Settings, Activity Logs, Notifications, General Settings, and Security & Privacy. Existing OpenApply pages such as Matches, Review, Answers, Outreach, Search, and Scoreboard remain available.

Pages use the current dashboard's loading skeletons, empty states, error states, responsive styles, and shared local API client. Profile education, employment, projects, certifications, skills, career preferences, salary, location, study, and eligibility can be edited in the browser.

## AI providers

`src/opportunityos/providers.ts` implements server-side request adapters for Gemini, Grok, OpenAI-compatible chat-completions APIs, and Ollama. A provider has a name, model, optional base URL, task assignments, enabled flag, priority, and optional credential. Providers with no manual task assignments are automatically distributed across tasks in priority order; configured fallbacks are tried in that order. Explicit task assignments override automatic routing for those tasks. Multiple configured entries are supported; having multiple keys does not imply a performance improvement.

`completeWithProvider()` makes up to two attempts per provider, uses a 25-second timeout, updates failure counts, and tries the next assigned provider. The AI Chat page invokes it for user questions. Profile/resume context is sent only after the user checks the opt-in box; a selected local job description is optional. Conversation history stays in the page's memory. Chat responses can be copied as drafts, but are never saved to application packs or submitted automatically.

## Agent status

The registry defines nine requested agent responsibilities. `runAgentWorkflow()` provides permission checks, provider access, persisted task states, and a three-attempt limit. No OpportunityOS agent workflow is registered yet; the UI labels agents as planned, and task creation is recorded as blocked until a workflow exists. Application submission is always blocked in this orchestrator and remains subject to OpenApply's existing explicit approval flow.

## Deliberate non-choices

- No Next.js, Tailwind, shadcn/ui, additional SQLite package, or provider SDK was added. The existing static dashboard and built-in `node:sqlite` meet the current integration needs with fewer runtime changes.
- Playwright continues to serve OpenApply's supported visible-browser application flow. No unattended submission was added.
- Provider calls, document imports, sync, and profile saves use server-side modules and existing OpenApply contracts rather than terminal output.
