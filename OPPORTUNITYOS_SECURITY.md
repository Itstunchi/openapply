# OpportunityOS security and privacy

## Local boundary

The HTTP server binds to `127.0.0.1` and retains OpenApply's Host, Origin, and mutation-header checks. Uploaded-document metadata and downloads additionally require the `X-OpenApply` request header. Uploaded originals are outside the static UI tree, downloads use attachment disposition and `nosniff`, and document paths are generated from random IDs rather than user-supplied paths.

This is a local personal application, not an authenticated multi-user service. Other software running as the same Windows user can access local files and processes; the loopback boundary is not protection from malware or a compromised account.

## Uploaded documents

- Only PDF and DOCX extensions are accepted; content signatures are checked and uploads are limited to 15 MB.
- The original name is reduced to a basename; a UUID filename is used for local storage.
- Files are stored under `OPENAPPLY_HOME/documents/`, never returned by a static route, and are served only through the local document API as attachments.
- DOCX import uses OpenApply's existing parser. Its ZIP reader bounds inflated entry data to 20 MB and validates archive offsets before reading.
- Windows inherits the local directory's access-control list; POSIX creation modes are supplied where supported. The application does not modify Windows ACLs.

## Provider credentials

- The master key is `OPENAPPLY_MASTER_KEY`, a base64-encoded 32-byte value. `npm run setup:security` generates one into ignored `.env.local` without printing it or overwriting an existing key.
- Credentials are encrypted with AES-256-GCM using a fresh 12-byte IV and provider ID as additional authenticated data. SQLite contains the encoded IV, authentication tag, and ciphertext, never the original credential.
- Provider APIs return only whether a credential is configured and a fixed mask. The browser does not persist provider secrets in localStorage or sessionStorage.
- Provider requests run on the server. Response bodies are not copied into logs; stored provider errors are bounded and endpoint URLs are redacted. API keys must not be added to provider names or base URLs.
- The provider model lookup receives a credential only through the local API and forwards it to the selected provider's model-list API; it returns model IDs and pricing labels only. The credential is not saved by lookup and is saved encrypted only when the user saves provider settings.
- The AI Chat page sends profile/resume context only with an explicit opt-in for each request. Job posting context is separately selected. Chat messages remain in page memory; they are not persisted to localStorage or SQLite.
- Chat may create suggested text, but only displays/copies it. It does not update application packs, fill forms, or submit applications.
- Each assigned provider gets at most two attempts with a 25-second timeout before fallback. Failure counts are stored locally. Separate keys do not inherently improve model speed or quality.
- Losing or changing the master key makes existing credentials undecryptable. Key rotation/recovery tooling is not implemented; back up the key separately and keep the backup private.

## Application actions and AI

- OpenApply's existing visible-browser flow and explicit fill approval remain unchanged. No OpportunityOS agent can submit an application; the new orchestrator blocks that action. The existing application gate is still the only submission path.
- Agent workflows are not registered and are shown as planned. Provider adapters are used only when the user explicitly sends a prompt through AI Chat; no background agent calls them.
- Chat sends the user prompt and optional opted-in profile/resume or selected job context to the configured provider. Users should review provider assignments and avoid sending data they do not want that provider to receive.
- No telemetry or account service was added.

## Operational cautions

Keep `.env.local`, `OPENAPPLY_HOME`, and backups private. Do not copy real keys into source files, screenshots, issue reports, or logs. Review any local provider base URL before enabling it.
