# OpportunityOS setup

## Requirements

- Node.js 22.5 or later (the existing OpenApply runtime uses `node:sqlite`).
- Dependencies installed with `npm install`.
- Playwright Chromium is only needed for OpenApply's visible browser application flow; install it with `npx playwright install chromium` when needed.

## First run

1. In the repository root, create a local AES key:

   ```text
   npm run setup:security
   ```

   This creates or safely appends `OPENAPPLY_MASTER_KEY` in `.env.local`. The key is not printed and an existing key is not overwritten. `.env.local` is ignored by Git.
2. Start the dashboard:

   ```text
   npm run dev
   ```
3. Open [http://127.0.0.1:4646](http://127.0.0.1:4646).

The server loads `.env.local` at startup and when checking encryption or saving credentials. An environment-provided `OPENAPPLY_MASTER_KEY` takes precedence. Saving API credentials requires a valid key; other local OpenApply features can still run without one.
Press Ctrl+C to stop the dashboard; the HTTP listener, auto-sync timer, and any OpenApply fill browser are closed during shutdown.

For Gemini, select **Google Gemini**, paste your key into the password field, then choose **Load available models**. The app asks Google which text-generation models your key can access and shows free-tier/paid-tier labels where pricing is known. Choose one of the returned IDs, leave **automatic task assignment** enabled, and save. You can also type a custom model ID. Free-tier access has account, region, and rate limits; verify current charges and terms with your provider. The key is used by the local server for the model lookup and is not saved until you save the provider.

Then open **AI Chat** and ask a general question first; opt into profile context only when you want those details sent. The adapter sends the key server-side and never returns it to the browser. No live model call is made during setup.

If PowerShell's execution policy blocks `npm.ps1`, run the Windows command shim instead:

```text
npm.cmd run dev
```

The app remains local-first; no user account or paid service is required. Existing `OPENAPPLY_HOME` can be used to select another private data directory. With no override, OpenApply continues to use `~/.openapply`.

## Using the application

- **My Profile:** edit profile fields and structured resume records, then save. CV import is a starting point for review; confirm parsed facts before relying on them.
- **CV & Documents:** upload PDF/DOCX files up to 15 MB, select one primary CV, download or delete stored files, and import a CV into the editable master resume.
- **Discover Opportunities:** search the local OpenApply job index and use Sync to refresh it from the existing public job sources. Select a role for full details and save it to the existing tracker.
- **Applications Tracker / Review:** use existing OpenApply tracking and review. Filling an application is not the same as submitting it; the existing explicit confirmation gate remains in force.
- **AI Provider Settings:** add separate provider entries to assign tasks and set priority/fallback. Enter credentials only into the password field; responses show a mask, never the original value.
- **AI Chat:** ask general questions or prepare a draft application response. Enable a provider first. Select a local opportunity for posting context and explicitly opt in before sending your profile/resume. Copy a draft to review and paste yourself; chat does not modify application packs.
- **AI Agents:** the nine agents are registered but their workflows are not operational yet.
- **General Settings:** select the theme, choose whether to start auto-sync, and control salary visibility.
- **Security & Privacy:** inspect local-storage and encryption status.

## Development commands

```text
npm run typecheck
npm test
npm run build
```

`npm run build` is platform-neutral and does not run Unix `chmod`. `npm test` explicitly discovers the TypeScript test files, including on Windows.
