# CH015 CLI execution contract

Read at workflow entry and after compaction. Claude and Codex use
[shared native execution](native-execution.md), followed by **only** the current
host connection reference. Original phase procedures and evidence gates remain
authoritative for analysis. Shared native execution owns transport/model/path,
R0.5 finalization and publication mechanics when older examples conflict.

- CISO plans scope/strategy and delegates execution planning to OffSec Lead.
- Lead owns recon, fanout, specialist task authorship, feedback and convergence.
- Root CISO owns physical native spawn/wait/follow-up for Lead and specialists
  as siblings. Use the [broker loop](native-broker.md); logical role separation
  does not require a child to spawn grandchildren. DELEGATION_REQUIRED is a
  normal internal handoff and must not end the user's run.
- VA, Verifier, Pentester and Review retain their responsibilities. Redteam
  remains Pentester with `context.agent_role: "redteam"`.
- Native names are `ch015-<role>`. Direct specialist workflows also create
  independent native children; never replace verification with role-play.
- `status` is read-only: no prepare/bind/spawn. Use only the selected engagement.

Use `native-agent.cjs` for local prepare/bind/status and allowlisted gate calls.
After binding, use the returned `api.list_command` and `api COMMAND_ID` to look up
the current role's [CLI contracts](api.md) before first use. Do not infer internal
JS exports, asynchronous behavior or return-field names from a module filename.
It does not call a model. Root CISO uses native delegation tools; Lead prepares
requests and consumes recorded results without needing those tools.
`run-agent.cjs` is a rejecting compatibility entry: recursive `codex exec`
and `claude --print` dispatch are no longer supported.

Explicitly pass target, engagement directory/id, role, phase and verification
round/group. Bind before analysis; use separate requests/identities for parallel
groups and new rounds. Verifier receives neutral source/scope inputs, never VA
conclusions or parent history. No newest-engagement guessing or transcript reads.
Only load the active phase references, reading each required reference in full.
The configured/requested observational transport in `native-execution.md` may continue
on `NATIVE_BOUND_OBSERVED` for missing hook proof/attribution, not conflicting identity. Record the limitation and
execute active gates; do not fabricate hook proof or weaken evidence/approval gates.

The shared hook bridge translates native tools into existing invariant/report
gates. When only shell reads are available, use `source-tool.cjs read/search/list/inventory`
with the host's identity arguments. This wrapper rechecks gates before output;
it does not permit arbitrary shell commands or unmapped Verifier MCP tools.

Reserve before spawn, commit real returned phase artifacts, reconcile before
publication. Binding, native completion, stopped turns and install success do
not prove analysis or live verification completed. Missing evidence, denied
permissions and unsupported host capabilities remain explicit/pending.

Keep the user's model/provider, approvals and sandbox settings. Do not silently
change engines, models, permissions, hook trust or tool trust. Permission/auth
failures require user action; no automatic broader-permission retry.
Installing does not authorize live attacks or external-service mutations.

An installed adapter is not proof that the CLI loads its hooks. Run the host
acceptance checks in a disposable target. Hooks and local identity receipts are
guardrails, not tamper-proof OS isolation from arbitrary shared-file access.
