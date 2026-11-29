# Shared native execution

This defines the shared transport for Claude and Codex. CISO plans and delegates to an
independent OffSec Lead; Lead owns Recon, fanout, specialist tasks and convergence.
The [root broker](native-broker.md) separates logical delegation from physical
threads: root spawns Lead and specialists as siblings, then routes results back
to Lead. Lead does not need nested spawn/wait tools. Role, scope, claims, gates and accounting
are shared; `native-hosts.cjs` handles only host identity and native tool shapes.
For installed native execution, this contract owns transport, model selection,
output paths, R0.5 finalization and publication mechanics. Older Agent/model/path
examples do not override it; analysis and evidence standards remain.
Read-only status requests do not prepare, bind, spawn or initiate a new assessment.

## Preconditions

The host workspace/cwd is the execution directory; the approved `--target`
directory is independent of it. Resolve a relative `--target` against the host
cwd once, or use that cwd when `--target` is omitted. Keep the host in its original
workspace; pass the canonical target to initialization and preparation. Read exactly the
matching connection reference: [Codex](codex-native.md) or [Claude](claude-native.md).
Check root's native spawn/result/follow-up tools, identity, hook activation and
independent context requirements before analysis. Restart after installation changes
when profiles are not loaded; restart alone is not proof of runtime capabilities.
Run the checkout's `install.sh --<host> --doctor` before a new assessment when
the checkout was updated. A stale snapshot requires explicit reinstallation and
a fresh host session; never continue cached paths from an earlier release.
Never bypass trust, approvals or the sandbox; never parse parent transcripts.
Unsupported root identity/delegation blocks the affected phase. Missing Lead
spawn tools is a normal root-broker handoff, not a blocker. Do not replace
independent analysis with role-play or a nested CLI process.

## Root CISO binding

### Explicit observational transport

The shipped `ch015.runtime.executionMode` is `"observe"`. Root prepare resolves
an explicit `execution_mode` first, then that configuration (absent key: `strict`).
Do not request observe approval again when the configured mode already selects it.
State the selected mode and assurance limit at startup. Explicit `execution_mode:
"strict"` requires matching hook proof. This immutable choice is inherited
by children; a child cannot downgrade a strict parent. Missing hook proof returns
`NATIVE_BOUND_OBSERVED`, never verified proof, and records `would_block` metadata
in `<engagement>/native/observations/`. Existing mismatched proofs, wrong identity,
cross-scope requests and conflicting claims still fail. Missing Codex hook-side
actor environment/startup receipts are also observations; shared `session_id`
is never treated as the child identity. No hook trust, permissions
or provider settings are changed. Without actual native identity, stop.

In this mode accept `NATIVE_BOUND_OBSERVED` for local execution. Use fresh native
children and active gates; Verifier reads must go through `source-tool.cjs` until
R0.5 is complete. Do not expose VA results or old assessment reports during R0.5.
Record real returned child IDs, the autonomous artifact hash and gate exit codes.
Report automatic hook enforcement as **unverified**; do not equate procedural
independent verification or passing active gates with host-wide read interception.
Scope, authorization, OS sandbox, sealed data checks, source freshness, evidence
and publication gates are unchanged. This mode does not authorize live attacks.
Already-bound strict engagements remain strict after a configuration update.

Initialization is subject to the host-specific identity requirements, even before
root binding. `NATIVE_HELPER_IDENTITY_REQUIRED` means the helper invocation omitted
its identity argument; `NATIVE_HELPER_IDENTITY_MISMATCH` means its asserted identity
conflicts with the invoking hook. Both block execution in strict and observe modes.
Report either as a startup failure, not an assessment result or a provider refusal.
Do not claim independent verification from a child launch without a completed result.

1. Establish approved scope through initialization using the matching host connection reference
   and use its returned engagement directory/id. New outputs live under `~/.pentester/`, outside the target.
   Keep execution cwd, target source and report storage separate. Do not create output directories
   in the execution workspace or target. `CH015_STATE_HOME` remains an explicit storage override.
   Follow [analysis storage](../../docs/analysis-storage.md); resume existing runs by their explicit directory.
2. Run `node <CH015_ROOT>/scripts/install/native-agent.cjs [IDENTITY] prepare` with JSON on
   stdin: `role: "ciso"`, a bounded `prompt`, and this explicit `context`:

   ```json
   {
     "target": "/absolute/target",
     "engagement_dir": "/home/user/.pentester/target/<timestamp>_<commit>_<run-id>/engagement",
     "engagement_id": "<returned-run-id>",
     "phase": "planning",
     "verify_round": "",
     "verify_group": ""
   }
   ```

   `prepare` records `context.execution_dir` when the host cwd differs from the target.
   Children inherit this directory and bind there. `PROJECT_DIR` always identifies
   the source target; `CH015_EXECUTION_DIR` identifies the host workspace. The bound
   `AGENT_REPORTS_DIR` is the run's `report/` directory. Relative `source-tool.cjs`
   inputs resolve against the target; relative state artifact inputs resolve against
   engagement. Use absolute paths with ordinary host tools and gate arguments.

3. Execute the returned `bind_command` as a **single shell command**, without
   heredocs, chaining or environment overrides. In strict mode continue only on `NATIVE_BOUND`.
   This compares a PreToolUse hook proof with the tool's identity assertion.
   Codex uses its native environment. Claude uses `--identity HOST:ID`
   immediately after the script path on **every** native-agent/source-tool/state-tool call.
   The startup hook supplies ID; PreToolUse checks it against the actual actor.
   A delegated bind template contains `NATIVE_CHILD_ID`: replace only that token
   with the child's own startup identity, never the parent's identity.
   In strict mode, absent proof stops execution; report the missing evidence
   without guessing whether trust, hook loading or payload identity caused it.

Preparation and binding only write local metadata, not model results. They never
launch a CLI, approve a tool, initialize authentication or run a security scan.
Do not present `NATIVE_BOUND` as evidence of completed analysis or full hook coverage.

## Delegation and independent contexts

Read and execute the [root-broker loop](native-broker.md). It applies to run and
direct specialist workflows; native creation is always rooted at CISO, while
specialist task authorship and result review remain with Lead.

1. CISO prepares a Lead request, calls `dispatch`, and uses root's native spawn
   with the returned message and no-history creation. New dispatches use
   `request-ref-v1` JSON: retain every field/value, without extra instructions.
   JSON formatting differences are harmless. Legacy messages still require the
   original body and tolerate only trailing ASCII whitespace differences.
   Record the actual
   returned host ID with `record-spawn` and retain it for Lead follow-up.
2. Lead reserves/prepares specialist requests and returns `DELEGATION_REQUIRED`.
   Root dispatches those same requests, records child IDs, waits for their results,
   calls `record-result`, and resumes the same Lead. Lead acknowledges handled
   results via `ack-result`. This is normal automatic execution, not a user-facing stop.
3. Every fresh child's first tool call is the supplied bind command. Strict mode needs
   startup/PreToolUse proof; observe records missing transport evidence while
   still requiring the child's actual tool identity and bound role/scope.
   For `request-ref-v1`, execute the JSON's `bind_command`; on Claude replace
   `NATIVE_CHILD_ID` only when executing it, with your own startup native ID.
   The successful response includes `task.task_prompt`, its request/task hashes,
   UTF-8 length, `complete: true`, and `runtime_instructions`. Use that original
   task only after binding succeeds. Do not Read the request path: SQLite paths
   are logical artifacts, and ordinary verifier reads remain sealed.
   If output is lost or incomplete, repeat this bind or call `native-agent.cjs task`
   (with the current host's identity) in the same child. `task` takes no path/ID:
   it reloads only your bound task. Do not spawn a replacement or mark work complete.
4. Lead still creates Recon/manifest/fanout, determines Scanner/VA/Verifier/
   Pentester/Review work, validates results and converges. Root must not replace
   Lead or specialists with inline role-play. Direct workflows use the same broker.
5. Root collects actual results through native tools. Follow up with the same
   child only for its permitted work. New verification rounds/groups use
   **new agents and requests**, not resumed VA threads or shared mutable slots.
   Respect the host's available concurrent slots. No second-level spawn is needed. Run planned groups in
   smaller batches when necessary; a group count is not a requirement to spawn
   all children in one call. Do not change host limits silently.

Verifier receives neutral scope/source inputs only. Do not include VA conclusions,
parent conversation or sealed result contents in its message. R0.5 source access
and sealed reads remain governed by the original invariant gates. Use the existing
`source-tool.cjs read/search/list/inventory` through a single `node` command when only shell
read access exists; it resolves the same native binding inside the process.
Do not put sealed report/index/ledger paths in the initial Verifier task either.
After its own round/group R0.5 finalization and a passing gate, the same Verifier
may resolve the expected artifact name from the phase naming contract or receive
the exact path through a follow-up. A denied read (`SEALED_READ_BLOCKED`, exit 2)
does not expose content or end the assessment: keep that Verifier session, finish
source-only R0.5, then retry the gate. Actual content exposure requires a fresh
independent Verifier. Do not retry the denied read before the gate passes.
The source-only `inventory TARGET` excludes engagements/runtime/dependencies and
includes prompt/config/infra files; it is not the manifest's source-file count.
First-party code under `vendor/` is included only when Lead explicitly scopes
that repository; use `inventory TARGET/vendor/<scoped-subtree>` to inspect it.
Read output declares `total_lines`, `has_more`, `next_start`, `eof`. Follow
`next_start` for a required full read; exit 0 does not mean the entire file was read.
Do not globally export `AGENT_*`: metadata is keyed by the actual native tool identity.
The explicit `--identity` argument is a lookup assertion, not a credential or an
authorization grant. Strict helpers require hook receipts; observe retains its
unverified binding. When attribution is available, hooks reject
another actor's assertion. This is not process isolation from arbitrary shell code.

Bound metadata is immutable in `state.db` under logical `<engagement>/native/agents/<thread-id>/`;
request records use logical `<engagement>/native/requests/` paths. Use `state-tool.cjs` to read/write
analysis artifacts; direct filesystem writes cannot update DB records. Final report publication uses
`native-agent.cjs publish`. The home registry contains target/thread-to-run pointers. Concurrent groups have
distinct records. Immutable `native/claims/` entries prevent sharing one request
between different child IDs. Broker dispatch/spawn/result/ack records live under
`<engagement>/native/` and distinguish logical parent from execution parent.
Compaction retains the thread binding; `native-agent.cjs status` and `queue`
inspect it without recreating completed children. A new assessment/scope needs a new root thread. Missing, changed,
foreign or cross-scope bindings must not be reconstructed by choosing the newest
engagement, guessing a round or reading another thread's transcript.
The registry is keyed by canonical workspace and native ID. It prevents
rebinding within that workspace; it cannot enforce a new-thread requirement if
the host itself moves the same thread to a different workspace. Do not change
the host workspace mid-assessment. Tool `workdir` changes alone do not change
the hook's workspace, and a mismatched binding request is rejected.
Repeating root prepare with the exact same normalized context resumes its immutable
request (`resumed: true`); it does not reset artifacts or create another binding.

## Model contract

Native default is `inherit`: retain the model selected in the user's host session.
Legacy `agentModel.default/routing` (opus/sonnet/haiku) does not authorize native
model switching. If the user explicitly selects another model, root prepare accepts
`model`; pass the returned `model` to the native spawn tool when supported.
Children cannot change the bound requested-model policy independently.
Host defaults, allowlists or forced-model settings may override it. Record
`requested_model` separately; `resolved_model` stays unknown unless the host reports it.
Hook-reported model evidence lives in `native/models/`. Installation and `--version`
do not prove model access. Provider refusals cannot be solved by this adapter:
record the refusal and partial status; no automatic model/provider fallback.

## R0.5 draft and finalization

New native engagements record `native/policy.json`. Their Verifier writes and edits
`02a_verify_autonomous-<round>[-<group>].draft.md` during independent analysis.
Before R1, run `native-agent.cjs [IDENTITY] finalize-autonomous '<JSON>'` as one
command. At this phase read the metadata contract in
[Verifier autonomous persistence](../../skills/ch015/offsec/verifier/references/autonomous.md#native-r05-finalization).
The helper creates the final `.md` and hash receipt; an empty file, draft, or
unreceipted final never opens the seal. Finals are immutable for every role.
Require `autonomous.ingestion_allowed: true` for the bound round/group in the
finalization response. After lost output or resume, `native-agent.cjs status`
rechecks that same completion predicate without exposing other-agent content.
Verifier does not invoke `gate verify-invariants`: that command is CISO/Lead-only.
Lead retains its independent gate check after receiving the result. Never infer
completion by probing a sealed read, or host-wide hook coverage from one allowed read.
Grouped Verifiers without a scanner unit obtain the recorded file inventory and
`manifest_hash` from `native.scope`; this exposes no report contents. Do not guess
the hash or read sealed engagement files to obtain it. Finalization recomputes the
inventory with the recorded manifest policy, including exclusions and selected
repositories. A missing policy or a real in-scope source change still blocks completion.
The manifest's file count is not all repository files. Its extension filter can
omit security material in older runs. Use neutral `source.inventory` and trace
source references before claiming a file is absent; do not rewrite an active manifest.
Missing metadata means finish the draft, not discard the session. Historical
engagements without this policy retain their nonempty-file contract; do not rewrite
past evidence. WebFetch/WebSearch follow finalization and host permissions.
Bundled CH015 MCP tools mutate external services and are not Verifier read tools.

## Gates, stopping and recovery

New native policies require reasoning contract v3 for final publication. Existing
policies remain unchanged on resume. Record active use, concrete security impact
and version-specific dependency/default evidence as specified in the
[analysis contract](../../docs/analysis-contract.md#4-후보별-reasoning-v3).
Changing the severity or removing the contract version does not relax these checks.

Lead still reserves before spawn, commits only real returned phase artifacts,
records actual usage when supplied (never fabricates it), and reconciles before
publication. A returned agent ID, stopped turn or successful bind is not a commit.
Stop hooks do not automatically reconcile while children may still be running.
Run existing active budget, phase, evidence and report gates at the specified
handoffs. Keep failures/pending reservations visible and use the existing recovery
procedure; do not invent missing VA or Verifier outputs.
Record each child result through `gate agent-wrapper` once, with its actual
`status` and available `usage`. It also updates the budget; do not charge that
same usage again through `gate budget`. Unknown usage is not confirmed zero.
Phase logs and state live in the engagement (`phase_log.jsonl`, `phase_state.json`,
`budget.json`), never in the installed package. A failed/blocked/unknown return
does not add a completed phase. These records are not report approval.
If the host returns a Verifier turn after one denied sealed read, resume that same
child for source-only R0.5 before recording a terminal `blocked` result. If the
host cannot resume it, record the actual blocked status and continue other scoped
work; retain the unfinished verification as pending rather than inventing a pass.
For failures, pass `failure_kind` (transport/permission/authentication/provider_policy/
budget/artifact/unknown), `failure_code`, and a redacted `failure_message` to the
wrapper. Classify from actual host evidence, not guesswork: EPERM is not evidence
of a provider-policy refusal. Never include tokens or credentials in error text.
Unknown cost is `null`, never a model-blind $15/M-token estimate. Budget numeric
totals are known-usage subtotals when `usage_incomplete`/`cost_incomplete` is true.
Checkpoints persist before budget aborts. Known limits still apply.

For existing active gate commands, use the local gate adapter so the called
script receives the bound per-process environment (a prompt block or shell
`export` in a previous tool call does not set later tool environments):

```text
node <CH015_ROOT>/scripts/install/native-agent.cjs api
node <CH015_ROOT>/scripts/install/native-agent.cjs api gate.agent-plan.init
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan init --analysis-mode <llm|ast> --verification-mode <MODE>
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan reserve --phase va --role va-auditor --count 1
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan commit --reservation <id> --artifacts <actual-returned-paths>
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan reconcile
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan cancel --reservation <failed-id> --reason '<diagnosed failure; environment change>'
node <CH015_ROOT>/scripts/install/native-agent.cjs gate agent-plan reserve --phase va --role va-auditor --replacement-for <cancelled-id>
```

On Claude retain `--identity claude:<own-native-id>` immediately after the script.
The bind response's `api.list_command` already contains the correct path/identity.
The [API catalog](api.md) describes inputs, outputs, effects and prerequisites
from the same registry used by helper command lists and gate dispatch. Discovery
is permitted only after a delegated child's first bind; it does not weaken sealing.
`gate agent-plan init` creates and saves both `source_manifest.json` and the
fanout plan. Initialize once before shared AST, forwarding the requested analysis
mode and repository scope; never rerun it in an already initialized engagement.

Keep the methodology's original arguments and sequencing. Gate names are
`agent-plan`, `budget`, `verify-invariants`, `agent-wrapper`, `candidate-ledger`,
`scoring`, `evidence`, `report`. This adapter preserves stdout/stderr/exit status,
does not skip or weaken gates, and only launches the allowlisted local Node
scripts. Before committing, it also rejects absent, empty or out-of-engagement
artifact paths; the existing phase/content/reconcile checks remain necessary.
Other methodology helpers need absolute package paths and explicit
arguments/per-command environment where required; never assume global exports.

For VA/feedback reports and the full convergence draft, follow the default
[report artifact contract](../../skills/ch015/common/report-artifacts.md): compose
authored sections and canonical ledger metadata, save the report/index pair, and
check that pair. For final publication, use the saved `publication-draft.md` and
`publication-findings-index.yaml`, then run (with Claude ID arguments when applicable):

```text
node <CH015_ROOT>/scripts/install/native-agent.cjs gate report --engagement-dir <engagement> --report <engagement>/publication-draft.md
node <CH015_ROOT>/scripts/install/native-agent.cjs publish publication-draft.md security-report.md publication-findings-index.yaml
```

Supply the composed Findings Index's engagement basename as
the third argument: `publish DRAFT FINAL INDEX`. Publication checks the original
pair, appends the existing source provenance, and emits a companion named
`FINAL-without-.md.findings-index.yaml` bound to the final filename and bytes.
The receipt binds both outputs and is written durably after them. Files left by
an interrupted write without that receipt are not a completed publication.
Existing reports without an index keep the two-argument form. This does not
replace any assessment, independent review or publication gate.

The active helper and automatic hook use the same canonical inputs and gates.
The highest full VA round supersedes old rounds; a consolidated ledger supersedes
unit/group copies. Classification/plan selection uses stage/round, not mtime.
Ambiguity requires a hashed `publication-inputs.json` selection or one reconciled
full ledger. Final publication checks score, equivalence/evidence, source freshness,
fanout completion and applicable large-scale coverage. `publish` rechecks before
writing and retains a receipt; it never overwrites a different existing final. It automatically
adds per-repository source versions. When checks are incomplete or unavailable, `publish` returns
`status: PARTIAL`, `continue_analysis: true`, unresolved scopes, and a saved interim record.
This is a recovery result: continue independent units and resolve gaps, without retrying the same
publication unchanged or reporting assessment completion. A report check does not abort analysis.
Standalone `report-gate --ledger ...` is a ledger diagnostic, not publication approval.

If a phase cannot finish, CISO/Lead can run `native-agent.cjs [IDENTITY] interim
'{"reason":"exact unresolved capability or phase"}'`. It writes a versioned
`interim-status-*.md` marked PARTIAL with no issued Findings/Score. This does not
release sealed data, satisfy final gates, or imply the target is safe.

Never widen permissions automatically after a denial. Surface the exact missing
capability/approval. Preserve failed engagements; check source-manifest freshness
before a separately authorized restart. No live attacks or external writes are
authorized by installing this adapter. Hooks are guardrails, not a tamper-proof
boundary against arbitrary processes or mutable shared files.
Perform the first child startup before launching the remaining fanout. A shared
permission/authentication/startup failure defers the affected fanout; do not repeatedly
spawn identical replacements without a verified environment change. Preserve
the failed result and pending reservations. Continue independent available work and collect
existing artifacts into a partial assessment. Do not rerun `agent-plan init` to
erase reservations or refresh a contaminated manifest: use a new engagement for
a new assessment. Source inventories exclude the reserved root namespace
`.ch015-engagement-*` and the explicit engagement directory; ordinary source
YAML/JSON and similarly named nested source directories remain in scope.

Large-scale Tier 1 work has no lifetime 16-unit ceiling. The broker returns
`WAITING_FOR_BATCH` when the configured batch is full; collect pending results and
retry that same dispatch. Completed requests release capacity. Token/cost limits
remain separate. For multiple checkouts, bind their common workspace root and pass
`--repositories frontend,backend` to the manifest/plan and AST collection. Evidence
paths retain their workspace-relative repository prefix.

## Acceptance

Test in a disposable target: root bind -> native Lead -> native VA and fresh
Verifier; distinct IDs, parent-only canary absent, source read allowed, pre-R0.5
VA read denied, completed autonomous output protected, group isolation and missing
hook proof blocked in strict mode (recorded as unverified in explicit observe mode).
Also exercise failure/pending accounting and final report
rejection. Unit tests with synthetic hook payloads and a native delegation probe
do **not** establish that a newly installed CLI actually loads/trusts its hooks.
Report native delegation, hook activation and assessment completion separately.

Host-specific evidence and acceptance conditions are in the two connection
references. Synthetic fixtures do not prove actual CLI support.

For an already bound native ID, an immutable bootstrap receipt under the external `.sessions/`
retains the checked scope and request hash. A database outage can use this receipt for source access;
it neither bypasses the verifier seal nor attests completion. `state-tool health/recover` exposes recovery state.
