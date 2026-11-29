# Claude connection

Read [shared execution](native-execution.md) for role/scope binding and gates.
Root uses native `Agent` with `subagent_type: "ch015-<role>"` and the returned
dispatch message for Lead and specialists as siblings. For new reference JSON,
preserve its fields; the child executes `bind_command` with its own identity
and receives the original task in the bind response. Do not Read its path.
Use a fresh non-fork
agent, not resume, a team session or worktree.
The parent waits for the returned result (or uses its available native result
tool for background work). Do not execute `claude --print` for delegation.
For follow-up on the same permitted task, root uses `SendMessage` to the returned
Lead ID. A returned Lead turn with DELEGATION_REQUIRED is a normal broker handoff,
not completion of the assessment. Do not choose one-shot Explore/Plan for Lead or
close it between handoffs. A new verifier round/group remains a fresh Agent, not resumed VA history.
Profiles use `model: inherit`. User-selected Opus 4.6/4.8 must still be available
on that account; allowlist, host overrides and provider safeguards are independent
of CH015. Record resolved model only from host evidence; never automatically switch.

Follow the [shared broker](native-broker.md). Lead does not need Agent tools or
nested depth even on versions that support them. Check root Agent/SendMessage
availability; do not change depth, model, permissions or concurrency settings.

Global SessionStart/SubagentStart/PreToolUse hooks provide identity. The shared
registry hashes `(host, session_id, agent_id)` to a namespaced native_id;
`agent_id` is absent only in the main conversation. Named specialists without
that field fail closed. CLI helpers do not assume an undocumented environment
variable: use `--identity claude:<native_id>` supplied by the startup hook.
Every helper call is checked against its invoking hook's identity.

Explicit observational transport follows the shared contract. It can tolerate
missing PreToolUse proof, but cannot invent the startup-provided Claude identity.
If startup identity is unavailable, stop; never derive it from another agent's
transcript. Observed binding is not verified hook enforcement.

Acceptance in a disposable workspace: root bind, native Lead, native VA and
fresh root-spawned Verifier, recorded results and same-Lead follow-up; distinct child IDs; normal source read allowed and pre-R0.5 VA
read denied. Check group isolation, stopped-turn accounting, compaction and
actual loaded hooks. A static installer result is not this acceptance test.

Sources: [subagents and follow-up](https://code.claude.com/docs/en/sub-agents),
[hook identity](https://code.claude.com/docs/en/hooks#common-input-fields).
