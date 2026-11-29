# Scanner scope and review contract

## Default workload scan

Every new `agent-plan init` runs a deterministic workload scan during the source
inventory read, before deciding standard/grouped/large-scale fanout. It runs in
both LLM and AST modes without a model session. The model Scanner below remains
conditional on large-scale decomposition.

`source_manifest.json` retains full file lists, bytes/hash bindings and raw LOC.
Its versioned `workload` records each file's category, reason, estimates and
`classification_review_required`; `workload.summary` and `fanout_decision.workload`
expose the scheduling totals. These estimates never remove files from review or
establish coverage, safety, a token allowance, or a severity decision.

| File role | Scheduling estimate | Review treatment |
| --- | --- | --- |
| Runtime code, renderable templates, config/schema/build/deploy inputs | Full file count and LOC | Retain full scope, including HTML under tutorial/docs directories |
| Recognized dependency lock/checksum name and format | One file; at most 200 LOC per file | Dependency inventory/version/provenance checks; JSON lockfiles also expose top-level entry counts |
| Prose formats; test source with both test location/name and framework syntax | 25% of file count and LOC | Lead reviews deployment relevance and embedded examples; all files remain in scope |
| Ambiguous source, unrecognized lock format, generated/minified code | Full file count and LOC | Lead resolves classification using runtime/build provenance; a directory/header alone grants no discount |

Standard automatic routing uses these effective totals: grouped when
`files >= 50 AND LOC >= 10,000`, **or** `LOC >= 30,000`, **or** at least five files
each have effective LOC >= 1,000. Otherwise one VA and one independent Verifier
are planned. Large-scale routing uses effective files >= 500 or LOC >= 100,000,
or the existing five-build-root threshold or explicit `--flow large-scale`.
Small-file collections thus do not trigger four overlapping sessions solely
because they pass 50 files. Explicit parallel overrides remain available.

Lead reads the summary first, checks files needing classification review and
passes neutral scope/reading guidance to both VA and Verifier. Summarize dependency
metadata rather than repeatedly copying entire lockfiles into every group's
context. Required dependency checks and independent verification still apply;
classification is not a finding. Do not rewrite a saved manifest or fanout plan
to alter the estimates in an active run. Legacy policies without `workloadVersion`
retain their original hashes and raw-count routing. New runs record version 1.

Use `native-agent.cjs gate agent-plan workload --review-required true --limit 100`
to page only the classifications needing review. Follow `next_offset` with
`--offset N` until `complete`; omit the filter to inspect all classifications.
The command returns metadata from the saved scan without source bodies or a new
scan. It avoids loading the entire manifest into model context.

## Large-scale model Scanner

New large-scale decisions carry `scanner_contract: unit-scope-v1`. Existing runs
without this marker retain their original protocol; do not rewrite an active
assessment to claim the stronger completion guarantee.

## Inventory and decomposition

Initialize the canonical manifest once, before shared AST. The inventory includes
source, JSON/YAML, schema, SQL, HTML, plist, build/install scripts and dependency
configuration. New default policies also inventory certificate/key/keystore formats
(`.pem`, `.key`, `.crt`, `.cer`, `.der`, `.p12`, `.pfx`, `.jks`, `.keystore`, `.pub`)
for byte/hash binding even when there is no AST parser. Their deployment relevance
still needs review; inclusion is not a vulnerability verdict. Existing runs retain
their recorded extension policy and hashes.
Inspect `policy` and `inventory_exclusions`: ignored directories,
symlinks and unrecognized file types are recorded, not implicitly reviewed.
Verifier `native.scope` is a filtered recorded list, not all repository files;
its fallback response reports `inventory_excluded_count` and `inventory_scope`.
Use `source.inventory` for neutral source filename discovery before asserting that
a key/configuration file is absent. This preserves directory/link exclusions and
does not expose sealed assessment artifacts. File presence, Git tracking and
active deployment use are distinct evidence claims. Do not reproduce private key
bodies in reports; retain paths, fingerprints and relevant call-path evidence.
Use a new run with the corrected policy if an excluded path contains first-party
scope. Release copies and external runtimes need explicit provenance, for example:

```sh
native-agent.cjs gate agent-plan init --analysis-mode ast --flow large-scale \
  --scope-exclusions '[{"path":"release","reason":"packaged copy","evidence":"build script X copies canonical source Y at this commit"}]'
```

These exclusions also apply when AST reuses this manifest. Do not exclude a
directory solely because its name is `resources`, `release` or `build`.

Choose units by **execution/trust boundary → function/data responsibility → call
relationships → analysis workload**, in that order. IDs (including U5d) are stable
labels chosen by Scanner, not predefined security categories. Keep related calls
together unless a trust boundary or workload justifies splitting. Use `paths` as
an array of directory or exact file paths. A comma-joined string is invalid.
Every manifest file has exactly one owner or a justified exclusion. Files >40K
effective LOC require focused follow-up; multi-file units >40K effective LOC must
split. New unit scopes carry a `workload` summary alongside unchanged raw `loc`
and `file_count`; old manifests keep raw LOC thresholds and the original scope shape.

## Four Scanner artifacts (schema version 2)

`00_scan_manifest.yaml` is the single assignment source. Counts and LOC are
calculated by the runtime; do not estimate or maintain duplicate file lists.

```yaml
schema_version: 2
units:
  - id: U1
    paths: [src, schemas, package.json]
    rationale: Same server process and authorization boundary
    responsibility: Request authentication and stored project state
  - id: U2
    paths: [scripts, build]
    rationale: Separate installation and packaging execution boundary
    responsibility: Build, install and package permissions
exclusions:
  - paths: [fixtures]
    reason: Test inputs, not deployed code
    evidence: package build inputs and test configuration identify these fixtures
```

`00_security_surface_map.yaml` provides priorities, never an allowlist limiting
review. Include every unit, with `files: []` when no priority is identified.

```yaml
schema_version: 2
units:
  - unit_id: U1
    files: [src/auth.ts]
  - unit_id: U2
    files: [scripts/install.sh]
```

`00_api_inventory.yaml` records neutral interfaces (including IPC/RPC/CLI), with
one `unit_id` and `entries` array per unit; `entries: []` is explicit absence.

```yaml
schema_version: 2
units:
  - unit_id: U1
    entries: [{name: project.create, source: src/routes.ts, auth: session}]
  - unit_id: U2
    entries: []
```

`00_scan_plan.yaml` assigns one owner to each cross-unit authentication, state
transition, package installation or other boundary flow. Each unit participates
in a flow or has an explicit independence rationale. These are architectural
interfaces, not vulnerability hypotheses; preserve verifier independence.

```yaml
schema_version: 2
cross_unit_flows:
  - id: F1
    unit_ids: [U1, U2]
    owner: U2
    description: Installer writes configuration consumed by the server
independent_units: []
```

Save literal YAML with `state-tool.cjs write PATH` via stdin, or use
`state-tool.cjs write-file PATH INPUT_FILE`. `write PATH /tmp/file.yaml` is literal
content and fails validation. Empty/scalar/wrong-shaped Scanner output fails
before saving. The file-input route applies the same read/sealing and write checks.

Lead runs `native-agent.cjs gate agent-plan scan-check`, repairs the exact
violations and commits Scanner output. `prepare` for tier1 VA/Verify takes a
top-level `unit_id` plus the normal role/context/prompt/reservation. The runtime
adds the canonical files, counts, LOC, priorities and interfaces to the immutable
request. Bind/task returns the first scope page; the child calls `native scope
OFFSET LIMIT` (default 100, maximum 200 files) following `next_offset` until
`complete`. This avoids expanding bounded prompts with hundreds of paths.
`verify_group` equals the unit ID. Lead must not retype file lists. Dispatch
and spawn compare the stored unit scope with current Scanner artifacts; changed
units need a new request. Valid unrelated units can continue while global gaps
are repaired; final publication requires all gaps resolved.

## Scheduling and completion

After each returned result, record it, resume Lead and refill the free slots in
`native queue.scheduling`. Batch names describe priority, not a wait-all barrier.
`next_requests` are capacity candidates; each still passes the dispatch gate.
Request, dispatch, spawn and completion records carry timestamps. They measure
orchestration intervals, not model thinking or tool execution time.

`coverage_units.yaml` uses per-file review records:

```yaml
schema_version: 2
unit_reviews:
  - unit_id: U1
    files:
      - path: src/auth.ts
        status: reviewed
        source_sha256: <source_manifest.source_content_hashes entry>
        evidence:
          artifact: 01_va_result-1st-U1.md
          sha256: <SHA-256 of saved artifact bytes>
          note: Authentication and authorization checks, section 2
      - path: src/routes.ts
        status: unreviewed
        reason: Remaining request handlers need review
flow_reviews:
  - id: F1
    owner: U2
    status: reviewed
    evidence:
      artifact: 01_va_result-1st-U2.md
      sha256: <SHA-256 of saved artifact bytes>
      note: Installer-to-server configuration validation, section 3
```

Use `source.read` to create hash-bound read-range observations. `scan-coverage`
computes assigned/read/reviewed/unreviewed counts. Full, contiguous source reads
must match the source hash, VA role and unit; search hits, source snapshots,
Scanner reads and counts alone do not establish review. A reviewed disposition
also needs matching source and saved evidence hashes. Missing files and connection
reviews remain partial; complete requires every assigned file reviewed and every
flow's owner evidence. Read delivery and recorded analyst review cannot prove that
a model understood the code. Independent verification and publication gates still
apply. Existing recurrence checks still apply when sink signatures are supplied.
