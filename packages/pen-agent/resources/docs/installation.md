# CH015 CLI installation

## Install and invoke

Requires Node.js 20+, npm, and the selected authenticated CLI. Native Tree-sitter
dependencies may require a compiler/build toolchain. No global npm packages are
installed. Run from the CH015 checkout:

```bash
./install.sh --claude
./install.sh --codex
```

Bare `claude` and `codex` arguments also work. Select one host per command.
No argument defaults to Claude for compatibility. After installation:

| Host | Entry | Registration |
| --- | --- | --- |
| Claude | `/ch015:run <request>` | `~/.claude/commands/ch015`, skills and `agents/ch015-*.md`; settings hooks |
| Codex | `$ch015 <request>` | `~/.agents/skills/ch015*`, `~/.codex/agents/ch015-*.toml`, `~/.codex/hooks.json` |

CISO keeps high-level planning and delegates detailed orchestration to OffSec Lead.
Lead authors VA, Verifier, Pentester (including redteam mode), and feedback/review
tasks. Root CISO physically spawns Lead and specialists as siblings and returns
results to the same Lead using the [broker loop](../scripts/install/native-broker.md).
Lead needs no nested spawn/wait tools. DELEGATION_REQUIRED is normal scheduling,
not an assessment stop. No role is removed or collapsed into CISO. Every command,
split phase reference, knowledge-base rule and template is packaged. Read only
the current role/phase instructions, not all installed documents at startup.

The [runtime contract](../scripts/install/runtime-contract.md) selects native
subagents for Claude and Codex. [Shared execution](../scripts/install/native-execution.md)
owns role, engagement, round/group, immutable claims and existing gates;
`native-hosts.cjs` adapts identity and native tool schemas. No nested CLI dispatch
is supported. Launch the host in your working directory and select source with
`--target /absolute/project` (relative targets resolve from that working directory).
The host cwd and source target may differ; new results live under
`~/.pentester/<target>/<run>/report/`. Strict mode requires
`NATIVE_BOUND`; configured observe accepts `NATIVE_BOUND_OBSERVED` with explicit
unverified-hook status. Codex uses CODEX_THREAD_ID; Claude uses hook session_id/agent_id.
Claude helpers
use startup-provided `--identity HOST:ID`, checked against the invoking hook.
Missing tool identity is a capability blocker, not permission to guess.
This is a transport adapter, not a replacement planner. Agent/process completion
is not proof that an assessment or its gates completed. Results are kept
under the external run's engagement/report directories. See [storage paths](analysis-storage.md).

### Optional transport observation

The shipped `ch015.runtime.executionMode` is `observe`; root prepare may explicitly
select `execution_mode: "strict"`. An explicit prepare mode overrides configuration;
old configurations without the key fall back to strict. State the selected mode,
but do not request observe approval again when configuration already selects it.
Children inherit the immutable mode. Existing strict engagements remain strict.
This is application policy, not an installer trust switch or permission bypass.

`NATIVE_BOUND_OBSERVED` records `NATIVE_HOOK_UNVERIFIED` / `would_block: true`
in `native/observations/`; missing hook-side actor metadata is also recorded without
attributing a parent's session ID to a child. No hook-proof receipt is manufactured. Native tool identity,
scope, conflicting claims, existing mismatched proofs, OS/user approvals,
source sealing and report gates still apply. Verifiers use the guarded source
helper before R0.5. Reports must distinguish active gate results from unverified
automatic hook coverage. See [the exact execution contract](../scripts/install/native-execution.md#explicit-observational-transport).

Kiro installation and execution support has been removed. Only the
[retired registration cleanup](#retired-kiro-registration-cleanup) remains.

## Snapshots, development and dependencies

Default installs create a content-versioned runtime beneath
`~/.local/share/ch015/releases/`. Discovery entries are symlinks to generated
host adapters; those adapters refer to the fixed runtime version. All hosts can
share the same package snapshot. It includes both package lockfiles; `npm ci`
runs in the snapshot root and, only with MCP enabled, the MCP server directory. Existing checkouts are not
modified by default, and dependency failure does not publish new registrations.

```bash
./install.sh --codex --dry-run
./install.sh --codex --doctor
./install.sh --codex --dev
./install.sh --codex --skip-deps
```

`--dev` points runtime references at the checkout; it is not version-isolated.
Dependency installation in this mode affects that checkout. `--skip-deps` is
explicitly incomplete and is intended for packaging tests, not live assessments.
`--doctor` is read-only; it does not repair settings or call a model.
When the recorded source checkout is available, it also compares its package
inventory with the installed snapshot. `checkout freshness: FAILED` means the
checkout changes have not been installed. Run that checkout's installer for the
selected host, review changed hooks, and open a new session; old session paths
still refer to the old release. Do not resolve stale dispatch by widening permissions.

### Runtime failure regression checks

The package is a read-only code source during assessments. Phase logs, budget,
invocation accounting and phase state belong to the explicit engagement.
Before a full assessment, test Lead startup, a DELEGATION_REQUIRED handoff, a
root-spawned specialist and same-Lead follow-up in a disposable target. Also check
the wrapper/gate handoff. Lead's missing spawn tools must not stop this test.
If root startup really fails, stop the fanout rather than
repeat identical calls. Installation/unit-test success does not establish live
native hook activation or independent verification.

### Recovery and completion contracts

`native-agent.cjs queue` recovers scoped requests, returned host IDs and result
receipts. `dispatch` returns an already started child instead of spawning it again;
`ack-result` marks handled delivery, not analysis success. Root must continue on
Lead handoffs and must not reprocess/charge consumed results. Exact commands and
ambiguous-spawn recovery are in the [broker contract](../scripts/install/native-broker.md).

Same-root prepare with the same context reuses its request; it does not reset the
assessment. For a failed reservation, preserve the error, confirm any required
environment/approval change, then use `gate agent-plan cancel --reservation ID
--reason REASON` and a traced `reserve ... --replacement-for ID`. A provider refusal
is not an automatic retry case. A new assessment/scope requires a new root thread.

New native engagements use R0.5 `.draft.md` files and `finalize-autonomous` receipts.
Verifier source inventory/read helpers prevent premature sealed reads while
reporting pagination explicitly. Partial files are not completion. The exact
commands are in [shared execution](../scripts/install/native-execution.md).

`publish publication-draft.md security-report.md` rechecks the same final gate
used by the automatic hook, then saves a report/receipt. `interim` records PARTIAL
progress when required phases cannot finish; it does not issue a score or clean
security verdict. For ambiguous input names, `publication-inputs.json` schema v1
selects `ledgers: [{file, sha256}]`, optional `classification: {file, sha256}`, and
optional `plan: {file, sha256}`. Paths are engagement basenames, hashes must match,
and Lead must account for all current candidates before selecting an authoritative snapshot.
Without an index, deterministic stage/round selection is used and recorded.

`--doctor` reports capability checks as NOT_PROBED until live host acceptance.
Model, root spawn/wait/follow-up, hook attribution and account permissions are not certified
by file registration. Profiles inherit the user's host model; no model/provider
fallback is installed. Requested and host-reported models are separate evidence.

`agent-wrapper` charges each supplied usage delta; call it once per returned
result and do not charge the same delta separately with `budget-tracker`.
Explicit failed/blocked/unknown status cannot complete a phase. Preserve the
original failed engagement; a new assessment uses a new directory, not a reset
of its manifest and reservations. See the [execution contract](../scripts/install/native-execution.md).

Re-run the selected install command after updating source. Older snapshots and
configuration backups are retained; running engagements keep their fixed paths.
There is no automatic recursive pruning or deletion of package directories.

## External integrations and permissions

All MCP code is packaged; MCP dependencies are installed/checked only when enabled. Registration defaults on only when
`MCP_SLACK_BOT_TOKEN` is already present; otherwise it stays off to avoid an MCP
startup failure. Use `--with-mcp` to register explicitly, or `--without-mcp` to
keep it off. Inherit credentials from the CLI's environment; the installer never
copies tokens into generated files. Slack, Confluence and Jira each still need
their applicable credentials/configuration from `.env.example`.

Installation does not authorize external messages, tickets, report publication,
live attacks, or changes to a target. Scope and approval remain workflow inputs.
Models and permission settings are not silently replaced. Native tool calls can
require approval; surface the blocker to the user without a nested CLI fallback.

Codex requires review/trust of non-managed hooks with `/hooks`, including after
hook changes. The installer never sets a trust bypass. Restart the selected CLI
and inspect its hooks before assessment. Static hook tests do not prove that
host policy enabled the hook or that every tool path is covered. Existing shell
report-write limitations remain; hooks are not an OS isolation boundary.

## Safety, removal and legacy migration

```bash
./install.sh --claude --uninstall
./install.sh --codex --uninstall
```

Removal affects only unchanged registrations recorded by this installer.
Unrelated settings, runtime versions, backups and engagement results remain.
Modified/unowned files and dangling foreign symlinks are conflicts, not stale
garbage. Resolve them explicitly; no `--force` option is provided. Backup
journals record the exact modified paths under the installation root's `backups`.

### Retired Kiro registration cleanup

Kiro is no longer a supported CH015 host. `--kiro` installation, reinstallation,
`--doctor` and runtime/profile generation are rejected before changes. The
uninstall-only compatibility path remains for registrations created by this
installer; it does not invoke Kiro or install dependencies:

```bash
./install.sh --kiro --uninstall --dry-run
./install.sh --kiro --uninstall
```

The dry-run lists exact destinations. Cleanup requires the original
`installed-kiro.json` receipt and matching owned symlinks; missing/modified links,
foreign receipts or unexpected settings claims abort without partial removal.
Use the original `--home`, `--root` and `--config-dir` if customized.
`--kiro-uninstall` is an alias. Install-only options are not supported here.

Only recorded CH015 discovery links and the installation receipt are removed,
with recoverable backups. Runtime snapshots, generated files inside those old
snapshots, the `kiro-cli` application, personal agents, user settings and target
assessment results remain. No receipt means no automatic cleanup; older plugin
installations require separate inspection. Repeated cleanup is a no-op.

Older symlink/plugin installations are not automatically adopted. The narrow
opt-in migrations below cover recognized historical layouts. First inspect
their recorded source and CLI plugin enablement. Back up or move only the
confirmed old CH015 commands/skills/agents entries and remove only confirmed
CH015 hook/plugin registrations using the host's configuration interface. Do
not delete an old plugin directory based on its name or manifest alone. The new
installer deliberately refuses a conflicting old registration. Previously
enabled marketplace plugins must be disabled to prevent duplicate discovery.

### Old Codex `skills/ch015` symlink

For the `Legacy Codex skills/ch015 exists` error, inspect the old link and use
the explicit, limited migration option:

```bash
./install.sh --codex --migrate-legacy --dry-run
./install.sh --codex --migrate-legacy
./install.sh --codex --doctor
```

`--dry-run` reports `legacy_migrations` with the exact link, original target,
and whether that target exists, without changing anything. Migration accepts
only the deprecated `<codex-config>/skills/ch015` symlink: a live target must
have the CH015 package/skill/agent layout; a broken target must have the historical
`ch015-pentester/skills/ch015` or `code-pentester/skills/ch015` suffix. For a broken link this is a layout check,
not proof of ownership; inspect the dry-run before opting in.

The exact link is backed up under the reported `backup` directory; its original
path and backup location are in `journal.json`. Link removal and new registration
publication share one transaction, after successful dependency setup. Ordinary
transaction failures restore the old link. The target directory is never deleted.
Uninstall does not reactivate the obsolete link; the backup remains available.
Subsequent installs work without the migration flag (leaving it on is harmless).

For Codex this option is install-only, including `--dry-run`. Its Codex branch
does not migrate real directories, arbitrary links, hooks, MCP settings or marketplace plugins.
Those conflicts still require explicit inspection; an enabled old plugin must
be disabled separately. It is not a general `--force` or crash-recovery option.
New skill registrations remain in `~/.agents/skills`, following the
[official Codex skill locations](https://learn.chatgpt.com/docs/build-skills#where-to-save-skills).

### Old Claude `skills/ch015` directory or link

Older installers assembled a plugin directory at `~/.claude/skills/ch015` with
links to a checkout, plus `commands/ch015`, `agents/ch015` and `plugins/ch015`
registrations. Moving the checkout can leave every link broken. The former
`Refusing non-file destination` error did not explain this migration case.

```bash
./install.sh --claude --migrate-legacy --dry-run
./install.sh --claude --migrate-legacy
./install.sh --claude --doctor
```

Dry-run lists the exact legacy directory/link, source, companion links and
settings entries to change; it makes no changes or dependency calls. Migration
accepts only the historical symlink-assembled layout or a recognized skill/plugin
source link. Directory anchors must resolve to one CH015 checkout, every child
must match the historical allowlist, and companion links must match that source.
Broken links require the `ch015-pentester` or `code-pentester` source layout; this is
structural identification, not proof of ownership. Inspect the dry-run first.
Extra user files, mixed sources, arbitrary directories, modified hook commands
and redirected registration parents are preserved, not force-replaced.

After dependency setup succeeds, one transaction:

1. Moves the original directory intact to the reported backup; it does not follow
   or delete its link targets. Original links and `settings.json` are also backed up.
2. Publishes the new skill/command/agent registrations and removes only the
   confirmed obsolete `agents/ch015` and `plugins/ch015` discovery links.
3. Replaces exact old CH015 hook commands pointing to the identified source,
   preserving other hooks even within the same matcher group. It sets only the
   corresponding local-path plugin enablement entries to `false` to avoid duplicate
   loading; model, permissions, MCP, other plugins and marketplace settings remain.

The enabled-plugin setting follows [Claude's settings contract](https://code.claude.com/docs/en/settings).
This edits only the selected user configuration; project/managed overrides or a
separately installed marketplace plugin require separate inspection, not blanket disabling.
Caught transaction failures restore the prior directory/links/settings. Abrupt
process termination is not automatic crash recovery: inspect the retained
`backup/journal.json` and install lock before restarting a failed migration.
Directory backup uses same-filesystem rename; a cross-device backup root is not
handled by recursive copy/delete. Uninstall removes current owned registrations,
not backups, and does not reactivate the obsolete plugin. Subsequent installations
work without `--migrate-legacy`; repeating the flag is harmless after successful migration.

Legacy `--cursor` and `--no-hooks` are no longer supported; they fail without
writes. Existing Cursor integrations are not removed. Legacy environment knobs
for materialized plugin destinations are not used by this new standalone layout.
`--claude-uninstall` and `--codex-uninstall` remain aliases. The retired Kiro
uninstall alias is limited to the cleanup procedure above.

For isolated packaging tests use `--home <temporary-directory>`; it does not
change the process HOME or CLI authentication. `--root` changes package storage,
and `--config-dir` changes the selected host's registration directory. For real
use, the host itself must be configured to load a non-default config directory.
Claude's `CLAUDE_CONFIG_DIR`/legacy `CLAUDE_HOME` and Codex's `CODEX_HOME` are
honored when `--home` is not an isolated override. Never install into the source,
a source ancestor, a home root, or a configuration root shared with package storage.

## Acceptance: installed is not execution-verified

After upgrading an adapter, rerun its `./install.sh --<host>`, start a new
host session and review the changed hooks. Existing release snapshots and failed
engagement evidence are not patched in place. A failed run with stale source
manifest or missing phase artifacts must not be resumed as if analysis completed.

Installation reports asset/dependency checks separately from
`runtime_verified: false`. No installer mode consumes model tokens or attacks a
target. Tests use disposable fixtures, synthetic host hook payloads and actual
local Node helpers. Native delegation and hook activation require separate
runtime acceptance on every CLI; fixture success is not a real-CLI certification.
`native_connection` is `REQUIRES_LIVE_ACCEPTANCE` for both supported hosts.

Before calling a host fully operational, run a user-authorized test engagement:

1. Confirm CH015 discovery, hook activation/trust and MCP startup when enabled.
2. Ask CISO for a bounded assessment; inspect a real Lead invocation and its
   specialist invocations, not only model-written plans.
3. Verify fresh Verifier context, blocked sealed reads before R0.5, and permitted
   own-output/source reads, including grouped rounds.
4. Confirm every split phase reference and actual handoff artifact is accessible.
5. Exercise feedback and gate rejection of an incomplete final report, then
   demonstrate successful publication with complete evidence.
6. Test authorized live verification separately against an isolated target.
   Missing URL/accounts/approval must remain visibly unexecuted, not passed.

Official adapter references (consulted 2026-09-07):
[Claude subagents](https://code.claude.com/docs/en/sub-agents),
[Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[Codex hooks](https://learn.chatgpt.com/docs/hooks).
