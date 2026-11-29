# Root-native dispatch handoff

Load for CISO/Lead delegation or recovery. This is the shared Codex/Claude
execution procedure; phase references still own analysis and quality gates.

## Responsibilities versus host threads

Logical responsibility stays **CISO → Lead → specialists**. The physical host
threads are **root CISO → Lead, VA, Verifier, Scanner, Pentester, Review**.
Lead authors each task and evaluates results. Root only transports those requests
and results; it must not substitute its own VA or independent verification.
No nested CLI or child-of-child spawn is required. Legacy nested bindings remain
readable, but new runs use this root-broker path on both hosts.

Before Recon, root checks its actual native spawn, wait/result and follow-up
controls, including direct namespaces and deferred tools. Do not search only
`ALL_TOOLS` when some tools are exposed directly. Optionally check the combined
tool names with `native-agent.cjs capabilities '["spawn_agent","wait_agent","followup_task"]'`.
This is a catalog check, not proof of actual execution. No specialist or Lead
needs its own spawn tool. Preserve the host's limits, model and permissions.

Keep Lead resumable. On Codex use available follow-up/send-input controls (and
resume if the host requires it). On Claude use SendMessage to the returned agent
ID; do not choose one-shot Explore/Plan for Lead. Native IDs come from host tools,
never from a guessed name. See the host connection reference for exact shapes.

## Root loop — do not end on a Lead handoff

All helper paths below mean `<CH015_ROOT>/scripts/install/native-agent.cjs`.
Run helpers in the recorded host execution directory (`context.execution_dir`,
or `context.target` for older bindings). Source comes from `context.target`;
new reports go to `~/.pentester/<target>/<run>/report/` by default.
On Claude place `--identity claude:<own native_id>`
immediately after the script path on every invocation.

1. Prepare/bind root CISO using the shared execution contract. Prepare a fresh
   Lead request with the chosen workflow. Run `dispatch <absolute request_file>`.
2. If status is `READY_TO_SPAWN`, call the root's native spawn with its returned
   **message** and explicit no-history creation. Prefer the suggested profile.
   New messages are `request-ref-v1` JSON containing only `transport`,
   `request_id`, `request_file`, and `bind_command`. The body stays in the
   immutable request; root must not read/reconstruct it or append instructions.
   JSON whitespace, key order and equivalent string escapes are accepted;
   duplicate/unknown fields, changed values and extra prose are rejected.
   For legacy full messages, only end-of-message ASCII whitespace may differ.
   Never normalize task content or repeatedly inspect harmless transport bytes.
   On Codex, if named profiles are unavailable or the host rejects the name
   **before creating a child**, use an available generic native agent with the
   same message, scope, permissions and model. Do not use this for permission,
   authentication or provider-policy refusals. Do not repeat an ambiguous spawn.
3. Record the actual returned **host tool ID/handle**, not a guessed nickname:

   ```sh
   node <CH015_ROOT>/scripts/install/native-agent.cjs record-spawn <request_file> <host_agent_id>
   ```

   Record it as soon as available, before waiting again. For synchronous Claude
   Agent calls the ID may arrive with completion; bind-before-record is supported.
   Keep the Lead ID/handle for later follow-up; do not close Lead on a handoff.
   If Codex returns only `task_name` such as `/root/lead`, record that exact
   canonical handle. Do not invent a UUID or treat it as a filesystem path.
4. Wait/collect the Lead's actual response. When it returns
   `DELEGATION_REQUIRED`, this is **normal internal scheduling**, not PARTIAL,
   a model refusal, a completed audit, or a need for user confirmation. Run
   `queue`, dispatch the referenced pending requests as fresh root children,
   and record each returned host ID. Use smaller batches to fit available slots.
   Lead remains a separate session even though specialists are its host siblings.
5. After each specialist actually returns, persist its outcome:

   ```sh
   node <CH015_ROOT>/scripts/install/native-agent.cjs record-result <request_file> '{"host_agent_id":"<returned ID>","status":"completed","summary":"<actual returned summary>","artifacts":["<existing basename>"]}'
   ```

   Allowed statuses: completed, failed, blocked, cancelled. `completed` means the
   child returned a result, not that the diagnosis or phase passed. Include
   `usage` and `resolved_model` only when actually reported by the host. Unknown
   usage stays null. Failure summaries preserve the real error; no fallback model
   or broader permission is authorized. `record-result` does not commit fanout,
   charge usage, run quality gates or issue a report.
   Optional reported usage fields are `input_tokens`, `output_tokens`,
   `cache_read_input_tokens`, `cache_creation_input_tokens`, `cost_usd`, and
   `input_tokens_includes_cache` (boolean only when the host defines that relation).
   Keep cache counters separate; never add them to an input total by assumption.
   For failed/blocked/cancelled outcomes, optional `failure_kind` is one of
   `transport`, `permission`, `authentication`, `provider_policy`, `budget`,
   `artifact`, `unknown`; `failure_code` may retain an actual short host code.
   Do not infer a provider policy failure from a generic interruption or tool denial.
   Bound CISO/Lead can query `state.metrics` for recorded child usage and local
   report timings. Missing usage remains unknown and root usage is outside this view.
   A denied Verifier read before R0.5 (`SEALED_READ_BLOCKED`) is a tool denial,
   not a terminal child result. If the host yielded the child's turn, follow up
   with that same child to continue source-only R0.5 and finalize its own
   round/group artifact. Record a terminal result only after the child actually
   finishes or the host confirms it cannot resume. Never record that denial as
   `ANCHORING_VIOLATION` unless sealed content was actually exposed.
   If the host requires closing finished agents to free slots, close only completed
   specialists after recording their results. Keep Lead available for follow-up;
   do not interrupt an in-flight child merely to satisfy a parallelism example.
6. Follow up with the **same Lead**, passing request IDs and result-file paths
   returned by the helper. Lead processes them, then either yields the next
   requests or returns convergence/report drafts. Root continues this loop
   automatically. A returned Lead turn alone never ends the overall workflow.
7. Only after actual convergence does CISO use the shared `publish` procedure.
   Record/acknowledge Lead's terminal result then. Genuine unresolved limits
   produce an `interim` PARTIAL report; simple dispatch waiting does not.

Never include root/Lead history or VA conclusions in a fresh Verifier prompt.
Root forwards Lead's immutable bounded task without adding context from results.
Verify rounds/groups always get fresh requests and fresh independent threads.
If a Verifier yields after finalizing R0.5 to request an exact report path, treat
that response as an intermediate checkpoint, not a terminal `record-result`.
Route its round/group and gate receipt to the same Lead. After Lead verifies the
gate, relay only the needed artifact paths to that same Verifier with a native
follow-up, then record its final result. Keep the original request and reservation.

## Lead loop — no native child tools needed

Follow the current phase reference for the task itself. In installed native
mode, every illustrative `Agent(...)` in those references means:

1. Reserve the planned agent count with the existing scoped `gate agent-plan`.
2. `prepare` the specialist request with role, target/engagement, phase,
   round/group, a bounded prompt and the existing `reservation_id`. Prepared
   tasks persist the prompt so root never has to reconstruct it from memory.
3. Return a compact handoff to root, ending **this Lead turn only**:

   ```json
   {"status":"DELEGATION_REQUIRED","request_files":["/absolute/engagement/native/requests/<id>.json"],"next":"collect specialist results and resume this Lead"}
   ```

   Do this even if Lead has spawn tools. Do not attempt nested creation, switch
   roles, call interim or ask the user to restart just because those tools are absent.
   A queued request is not a failed invocation and must not consume a replacement.
4. On root follow-up, `queue` recovers the exact requests and returned result
   paths. Read results for your own tasks. Apply existing invariant/evidence gates,
   commit actual phase artifacts and account actual usage exactly once. Root does
   not separately charge the same specialist usage. Check existing invocation/
   phase/fanout records before repeating accounting after an interrupted handoff.
5. Once the returned result has been handled, run `ack-result <request_file>`.
   This marks delivery consumed, not phase success. Already consumed results must
   not be reprocessed or charged. Continue with the next phase/reference.

If a host actually fails/cancels a specialist, apply the existing bounded recovery
and reservation-cancellation rules. Never commit a reservation using the broker's
metadata files instead of real phase artifacts. Provider/permission refusal is
not a generic-profile mismatch and never triggers an automatic retry.

## Recovery and guarantees

New dispatch receipts use schema v3 and persist the reference message and bind
command, with raw-message and canonical-reference hashes. The broker validates
the reference against its persisted receipt and derives the expected path from
the bound engagement and request ID. A raw path/prose prompt cannot skip the
managed root's broker checks. It never trusts a hash supplied by an agent.

The child's existing first `bind` verifies the request bytes, identity, parent,
scope and active reservation, then returns the original `task.task_prompt`,
`request_sha256`, `task_sha256`, UTF-8 length, `complete: true`, and execution
instructions. Verifiers receive only their own task; no folder or sealed-report
read exemption is granted. `native-agent.cjs task` has no file/ID argument and
reloads only the current child's bound task. Repeat it or the same bind after
lost/incomplete output, without another spawn or reservation. A successful
delivery records neither model understanding nor completed assessment.

New delegated tasks are bounded to 16 KiB UTF-8 and 32 KiB JSON-encoded text.
Oversized tasks fail with `TASK_TOO_LARGE`; Lead must split their scope. Never
silently truncate or analyze a partially returned task.

Existing v1/v2 receipts keep their original transport. V2 uses a saved full
message and trailing-ASCII-whitespace comparison. Repeated dispatch and spawn
checks use the saved snapshot, not the hook's Node path. Raw task/request hashes
are never normalized. Do not convert an existing receipt into a new transport.

Creation errors distinguish the recovery action:

- `DISPATCH_NOT_PREPARED`: dispatch the existing request before spawning.
- `DISPATCH_REF_INVALID` / `DISPATCH_REF_CHANGED`: fetch the existing dispatch
  reference again; retain its fields and remove extra instructions. A denied
  pre-spawn attempt does not consume the reservation.
- `DISPATCH_TRANSPORT_MISMATCH`: use the transport returned by the existing
  receipt; do not replace a legacy full message with a reference.
- `DISPATCH_MESSAGE_CHANGED`: fetch `dispatch` again and pass its returned
  message without rewriting the body. A pre-spawn denial leaves the existing
  reservation available; retry that request rather than preparing a replacement.
- `DISPATCH_MESSAGE_RECORD_INVALID`: inspect the persisted receipt/snapshot;
  do not overwrite it or bypass the check.
- `DISPATCH_LEGACY_RENDER_MISMATCH`: an older receipt contains only the raw
  message hash and the current runtime cannot reconstruct those exact bytes.
  Dispatch with the original Node/package to recover a verified snapshot, or
  use the exact original message. Whitespace-tolerant comparison is available
  only after the original is recovered. Do not guess or overwrite old hashes.

Legacy receipts remain immutable. When their original message can be recovered
and its raw hash verified, dispatch writes a separate `native/dispatch-message/`
snapshot. Subsequent checks use it across rendering-environment changes. Exact
legacy messages remain accepted by their original raw hash.

`queue` is scoped to the current bound engagement, not the newest directory.
For new large-scale runs, Lead passes `unit_id` to prepare. The runtime loads
Scanner assignments and computes file counts/LOC; it rejects manual scope
overrides and rechecks the unit before dispatch/spawn. The child receives the
first scope page in `task.unit_scope` and uses `native scope OFFSET LIMIT` to
follow `next_offset` until `complete`. See `docs/scanner-contract.md` for the
single Scanner schema and review evidence contract.

Collect each completed child promptly and refill `queue.scheduling.free_slots`
from `next_requests`. Do not wait for every member of a named batch. These are
capacity candidates, and each still passes normal dispatch validation. Result
delivery remains separate from assessment completion.

Its states distinguish QUEUED / DISPATCH_PREPARED / AWAITING_RESULT /
BOUND_AWAITING_RESULT / RESULT_RECORDED / RESULT_CONSUMED / CANCELLED.
Cancelled, unstarted reservations remain visible but are not dispatched or
automatically replaced. Already spawned children must still be collected.
Repeated `dispatch`
after a spawn record or bind claim returns the existing child and no new spawn.
If the host created a child but no ID/claim was recorded, inspect root's actual
host task result before retrying; metadata cannot prove that a lost tool call
never ran. Do not guess IDs or read another thread's private transcript.

Keep `logical_parent_id` (task author) separate from `execution_parent_id`
(root dispatcher), and keep the host's raw `host_agent_id` separate from native
identity. A Codex canonical task handle is mapped to the request's independently
bound CODEX_THREAD_ID, not used as that identity; this is a request-based
association, not host proof that the two identifiers are equivalent. Claude's
raw ID stays separate from its namespaced CH015 native ID.
The immutable request/message hashes prevent silent
task replacement; receipts are local provenance, not tamper-proof OS isolation.
Old requests without persisted prompts need a current Lead-authored request;
preserve their reservation/history instead of rewriting the old file.

Root with no native delegation/follow-up controls, actual sandbox/auth failures,
provider refusals, missing required evidence and denied live-test scope remain
real limits. Neither a restart nor this broker promises to remove them.

Sources: [Codex orchestration](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[Claude follow-up](https://code.claude.com/docs/en/sub-agents#resume-subagents).
