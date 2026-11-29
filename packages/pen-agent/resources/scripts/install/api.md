# CH015 agent execution API

CH015 exposes CLI helpers to its agents. These are distinct from host tools
such as Agent, Read and Bash, and from internal JavaScript module exports.
Use the CLI contracts below before first use; never invent a function name,
assume a Promise return, or guess a result field from the task description.

## Discovery

The first delegated tool call remains the supplied `bind` command. Its response
contains `api.list_command`, with the actual package path and Claude identity
when required. Execute it for a compact list of your role's command IDs. Append
an ID for details, for example `gate.agent-plan.init`, `source.read`, or `state.write`.
`task` also returns discovery commands when recovering a lost bind response.

```text
node <CH015_ROOT>/scripts/install/native-agent.cjs api
node <CH015_ROOT>/scripts/install/native-agent.cjs api gate.agent-plan.init
node <CH015_ROOT>/scripts/install/native-agent.cjs api source.read
```

Claude requires `--identity claude:<own-native-id>` immediately after the script.
Use the returned command instead of reconstructing the identity. Command details
include an `argv_prefix`, argument syntax, role applicability, input descriptions,
output fields/formats, effects, constraints and relevant references. Fill the
documented arguments; never execute placeholder syntax literally. JSON payloads
must be quoted as one argument or supplied through the documented stdin route.

The three helpers also accept `--help` for static usage without opening a run.
Static help is not role authorization. Bound `api` discovery does not execute a
gate, read task/report contents, create a reservation, or grant a new permission.
Runtime scope, phase, source sealing and artifact checks remain authoritative.
An unbound delegated agent must bind before using discovery, including help.

Coverage: native-agent orchestration/publication, source-tool reads/inventory,
state-tool artifact/storage operations, and the allowlisted orchestration gates.
AST builder/query invocation remains in the linked phase instructions; this
catalog does not advertise every internal JS export as an agent-callable API.

## Manifest workflow

Lead uses `gate.agent-plan.init` once in a new engagement. It generates and saves
the source manifest, fanout decision and reservation state together, taking the
target and engagement from the current binding. Pass the user's analysis mode,
verification mode and repository scope explicitly. Perform requested shared AST
after this initialization and before specialist fanout. Read existing artifacts
on resume; `FANOUT_REINIT_CONFLICT` is not an instruction to retry initialization.

For implementation maintenance, `api library.source-manifest` describes the
three relevant internal exports and their synchronous return values. In particular,
`createSourceManifest` returns an object without saving it, `writeSourceManifest`
saves it, and LOC is `loc_estimate`. Agents do not need direct `node -e require(...)`
calls to perform the supported initialization workflow.

## Maintaining contracts

- Edit `api-specs.cjs` for command names, gate script routes, signatures, roles,
  inputs, output fields and effects. Native/source/state command validation,
  source/state hook command lists and gate routing consume this registry.
- `api-catalog.cjs` renders compact discovery, per-command details and usage
  directly from it. Do not maintain a second manually copied command table.
- Keep operation-specific identity, scope and evidence checks in their existing
  implementations. The registry describes intended role usage; it is not an
  authorization engine or JSON Schema validator.
- When changing a contract, update its behavior test. Tests execute catalog
  examples through the real CLI, verify returned fields and persisted artifacts,
  exercise both host identities/storage modes, and check first-bind/sealing rules.
- Package the registry with the runtime. Versioned installs must be reinstalled
  and opened in a new host session to receive updated contracts and prompts.
