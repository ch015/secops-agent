# Development contract

## Scope

- This repository develops a standalone agent host/runtime and domain packages. The security methodology in `packages/pen-agent/resources` is vendored from [code-pentester](https://github.com/ch015/code-pentester); its provenance and hashes live in `packages/pen-agent/provenance.json`.
- Read README.md before changing the structure.
- Keep provider calls, native transcripts and tools behind the existing SessionBackend contract. Do not introduce an external agent framework as a runtime or development dependency.
- Keep the CLI and host assembly in root-level `agent-host` and session/delegation mechanics in root-level `agent-runtime`. Register development roles in `packages/dev-agents` and domain roles/skills in their own packages (for example `packages/pen-agent`). Do not hardcode a domain hierarchy in the runtime. Keep validation in code when correctness must be enforced.
- Prioritize the reusable agent platform. `pen-agent` is one workload package alongside `dev-agents` and future packages. Platform completion depends on package-independent loading, execution, recovery, access control and communication contracts.
- Select workload packages at startup and keep their roles, skill definitions and policies fixed for the host lifetime. Package changes require a process restart; model selection and role-model routing remain explicit runtime operations. Preserve saved catalog bindings and never silently rebind existing work to changed package definitions.
- Deployment targets a container image (`docker/`). Container infrastructure owns startup, restart policy and log rotation; the agent owns graceful shutdown, durable recovery and health/status interfaces.
- Secrets are passed only through environment variables. Configuration files name the variable (`apiKeyEnv`, `tokenEnv`, `bearerTokenEnv`, `headersEnv`), never the value. Document every new variable in `.env_template` with a non-working sample value.
- Preserve historical attribution in `docs/pi-decoupling.md`, the MIT notice in `docs/licenses/pi-MIT.txt`, and legacy task/transcript records.

## Existing implementation and state

- Preserve unrelated worktree changes.
- Preserve the vendored resources snapshot and provenance; change host adapters separately. When a vendored file must change, update its hash and list it under `localModifications` in provenance. Record affected contracts and tests.
- Reuse existing evidence, finding, review and publication contracts where appropriate. Do not add competing task state machines, finding ledgers or review loops.
- An unresolved claim is not a confirmed vulnerability. Preserve evidence provenance, completed work, finding versions and usage history when implementing migration or recovery.

## Verification and delivery

- Keep implemented behavior distinct from planned work. Empty directories are scaffolding, not capabilities.
- Run focused checks appropriate to the changed behavior (`npm run typecheck`, `npm test`). Do not invoke paid providers or real targets as incidental test dependencies.
- State whether validation used local fixtures, a real provider, a real target or a database.
- Pin dependencies. Validate a clean install (`npm ci --ignore-scripts`).
- Keep credentials, target source copies, run artifacts, assessment engagements and local environment files (`.env`, `.pentest-agent*.json`) out of Git.
