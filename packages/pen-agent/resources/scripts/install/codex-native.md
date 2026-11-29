# Codex connection

Read [shared execution](native-execution.md) for binding, delegation and gates.
Root uses the actual native spawn/wait/follow-up tools for Lead and specialists
as siblings. Lead uses [broker handoffs](native-broker.md), not nested spawn.
Inspect both direct tools and deferred tools; ALL_TOOLS may omit direct namespaces.
Creation must explicitly use
`fork_context: false` or `fork_turns: "none"` according to the available schema.
Select `ch015-<role>`; a generic native agent is allowed when the host has no
named-profile selector, or rejects an unavailable profile before creating a child.
Use the returned dispatch message and execute its bind command. New reference
JSON delivers the original task in the bind response; do not Read its path.
This fallback is
not for permission/authentication/model-policy denial. A bound or recorded child
must be collected rather than spawned again.
Never run nested `codex exec` or widen sandbox/approval policies automatically.

Review and trust changed hooks in `/hooks`, then start a new session. Binding
requires CODEX_THREAD_ID in tool and hook environments and a matching
SubagentStart.agent_id. Hook session_id may be the root, not the child; it is
used only for recorded ancestry, never actor identity. These are strict-mode
requirements, not guarantees made by every Codex hook payload. Configured/requested
observe mode records missing hook-side identity/proof and continues with active gates; missing actual tool identity is
still an error. It is not evidence that Codex executed or trusted the hooks.
Helpers resolve identity from CODEX_THREAD_ID, so no --identity argument is needed.
Native tools may instead return a canonical `task_name` such as `/root/lead` for
follow-up. Record that exact host handle; the child's bind resolves its own
CODEX_THREAD_ID separately. Never export the task path as a session ID.
The global hook is registered once, not duplicated per role. Preserve the user's
selected model (including an explicitly selected gpt-5.5); do not send legacy
Anthropic aliases to Codex. Native model access and provider policy still apply.

Check installed-CLI hook activation, root → Lead → handoff → root-spawned
specialist → Lead follow-up, independent Verifier context, sealed reads and report
gates in a disposable target. Lead's missing spawn tool must not stop this loop. Native
delegation probes and synthetic hook tests alone do not establish CLI readiness.

Sources: [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[hooks](https://learn.chatgpt.com/docs/hooks).
