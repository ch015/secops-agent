# AST Analysis Mode Setup

CH015 supports an optional AST-based analysis mode that extracts structural data (call graphs, entry points, data flows) and heuristic taint candidates before LLM analysis.

## Prerequisites

### Required

- **Node.js 20+** with native addon support (for tree-sitter bindings)
- **tree-sitter** language packages installed by `install.sh --claude|--codex` using `npm ci` and the packaged `.npmrc`; `--skip-deps` is not runtime-ready. See [installation](installation.md).

### Optional

- **Semgrep**: Adds static pattern matching to the analysis pipeline
  ```bash
  # macOS
  brew install semgrep

  # pip
  pip install semgrep

  ```
  The integrated wrapper invokes the host `semgrep` executable. A separate Docker scan
  does not install that executable. If it is unavailable, tree-sitter evidence is retained
  but the combined analysis is **partial**, not successful. The runner continues with LLM supplementation by default and retains the partial AST status.

## Usage

Claude Code:

```bash
# VA with AST pre-analysis
/ch015:va --mode ast --target /path/to/project

# Full assessment with AST
/ch015:run --mode ast --target /path/to/project

# Default (LLM-only, no change from current behavior)
/ch015:va --target /path/to/project
```

Codex:

```text
# VA with AST pre-analysis
$ch015-va --mode ast --target /path/to/project

# Full assessment with AST
$ch015 --mode ast --target /path/to/project

# Default (LLM-only, no change from current behavior)
$ch015-va --target /path/to/project
```

## Supported Languages

| Language | Tree-sitter Package | Call Graph / Data Flow |
|----------|-------------------|----------------------|
| JavaScript (.js, .jsx, .mjs, .cjs) | tree-sitter-javascript | Included |
| TypeScript (.ts, .tsx) | tree-sitter-typescript | Included |
| Python (.py) | tree-sitter-python | Included |
| Go (.go) | tree-sitter-go | Included |
| Java (.java) | tree-sitter-java | Included (Spring Boot) |
| Rust (.rs) | tree-sitter-rust | Included (Actix/Rocket) |
| C/C++ (.c, .cpp, .h, .hpp, .cc) | tree-sitter-c, tree-sitter-cpp | Included |
| Kotlin (.kt, .kts) | @tree-sitter-grammars/tree-sitter-kotlin | Included (Spring Boot) |
| Swift (.swift) | tree-sitter-swift | Included |
| Objective-C / Objective-C++ (.m, .mm) | tree-sitter-objc | Included (grammar limitations apply) |
| C# (.cs) | tree-sitter-c-sharp | Included (ASP.NET) |
| Ruby (.rb) | tree-sitter-ruby | Included (Rails) |
| PHP (.php) | tree-sitter-php | Included (Laravel) |
| Dart (.dart) | @sengac/tree-sitter-dart | Included |
| Solidity (.sol) | tree-sitter-solidity | Included |
| Elixir (.ex, .exs) | tree-sitter-elixir | Included (Phoenix) |
| Perl (.pl, .pm) | tree-sitter-perl | Included; native loader handles the ESM wrapper |
| HCL/Terraform (.tf, .hcl) | Not enabled | Extractor validation pending |

The installer checks every declared grammar through the same loader used for analysis.
Tree-sitter 0.25 and the maintained Dart/Solidity bindings replace bindings that could be
installed successfully yet fail with `Invalid language object` at parse time.

Parser availability is not a guarantee of equal call-graph or taint-analysis precision.
JS/TS function scopes and named ESM aliases are modeled. Explicit Python project-local
imports are linked only when one project file matches; this does not prove the runtime import path.
Block shadowing, reassignment, branch feasibility, dynamic dispatch, and other alias forms
still require code review.

## Configuration

Example target-project AST settings (the limits are configurable, not performance guarantees):

```json
{
  "ch015": {
    "analysisMode": {
      "default": "llm",
      "ast": {
        "semgrepConfig": ["p/default", "p/secrets"],
        "maxDataFlows": 200,
        "maxTraversalSteps": 50000,
        "maxTaintPaths": 50,
        "maxSemgrepFindings": 100,
        "callGraphDepth": 6,
        "timeout": 120,
        "languages": ["javascript", "typescript", "python", "go", "java",
                      "rust", "c", "cpp", "kotlin", "swift", "c_sharp"],
        "fallbackToLlm": true,
        "batchSize": 500
      }
    }
  }
}
```

`languages` is legacy metadata for routing documentation. The AST file collector uses
`lib/ch015/ast/parser.js#getSupportedExtensions()` as the source of truth, so new parser
targets become active when their extensions are present and dependencies are installed.
The shipped plugin setting uses call depth 6; the builder defaults to 8 when neither target
configuration nor API options supply it. Target AST settings take precedence over the corresponding
API options except for explicit `maxFiles` and `batchSize` options, which take precedence.
The builder processes all eligible files in batches of 500 by default. `maxFiles` is an optional
explicit total-file budget; omitted files remain in `deferred_files`. `semgrep: false` is an API option.
Batch size limits simultaneous parsing work, not the memory needed for one very large syntax tree
or the complete call graph and output index. A large file is not split into invalid syntax fragments.
The pipeline runner consumes its explicit fallback options or plugin `fallbackToLlm` setting;
the standalone builder never switches to LLM mode itself.

For an explicitly requested, local AST-only run, from the CH015 repository:

```bash
node -e 'const {buildAstContext}=require("./lib/ch015/ast/context-builder"); buildAstContext(process.argv[1], {semgrep:false}).then(r=>{console.log(JSON.stringify(r,null,2)); process.exitCode=r.ok?0:1;}).catch(e=>{console.error(e);process.exitCode=1;})' /path/to/project
```

This records Semgrep as `disabled`. To run the scanner without downloading registry rules,
pass local rule paths through `semgrepConfig`. Relative rule paths resolve from the target directory.
Semgrep receives only inventoried source files in bounded argv batches; `timeout` applies to each batch, not the
entire AST pipeline. Missing grammars, unsupported files, and reached limits remain visible.

## Output

AST mode creates an external run when no engagement is supplied. Its logical artifacts are
`<engagement>/ast/ast-context.yaml` and `ast-index.json`, backed by `state.db`.
Use returned `outputPath`/`indexPath` through state-tool or AST query, not raw filesystem reads.
See [analysis storage](analysis-storage.md). Existing explicit file engagements remain readable.
Failed writes retain recovery records or return the computed context; target directories are
never an automatic output fallback.
Existing verifier sealing still applies to engagement artifacts; continue independent
source analysis while a shared artifact is unavailable or sealed.

The context contains:

- `meta.schema_version: 2`
- `analysis_health`: complete/partial/failed state, reasons, scanner and traversal diagnostics
- `source_inventory`: discovered, deferred, unsupported files, errors, and collection policy
- `entry_points`: HTTP routes, CLI entry points, event handlers
- `call_graph`: Function definitions and call relationships
- `data_flows`: Entry point to terminal call chains
- `taint_paths`: Heuristic source-to-sink candidate paths with sanitizer hints for verifier re-check
- `evidence_packets`: Linked entry/call/sink snippets, source hashes, unknown conditions, and next checks
- `semgrep_findings`: Static pattern matching results
- `parse_failures` and `stats.files_recovered`: Errors and explicitly recovered syntax trees

`taint_paths` are candidate signals, not final findings. The VA/Verifier agent must read the referenced code, confirm reachability, validate source/sink semantics, and decide severity.

`confidence_kind: heuristic_priority` is not a vulnerability probability. `source_reaches_sink`
is a heuristic association, and `sanitizers[].effectiveness` remains `unverified`; a name does
not establish protection. Each evidence packet is bounded to 80 lines/12,000 characters by default
and may omit necessary middleware or policy. Read its truncation indicators and follow-up checks.

`buildAstContext().ok` is true only for `complete`. The CLI returns structured `status`,
`continue_analysis`, and `follow_up` fields without terminating a caller pipeline for partial analysis.
A zero process exit code is not a complete-analysis verdict. Returned failures retain available diagnostics. Neither complete nor an empty
finding list means the target is secure. See the [analysis contract](analysis-contract.md) for
source-manifest v2, reasoning v3 (with historical v1/v2 compatibility), report handling, and limitations.
When a flow cap or traversal budget stops exploration, `analysis_health.traversal.structural|security`
records the zero-based `first_unreviewed_entry_index` and `unreviewed_entry_count`; the CLI also
returns these positions in `follow_up.flow_review`. Review `entry_points` from that index onward,
including the first entry because it may be only partly explored. A cap reached exactly at the end
can conservatively flag the final entry. These positions identify source-review work, not completed coverage.
For large runs, page through the file index and each file's `--entries` records; their
`analysis_order_index` matches the global `entry_points` order. If an older index lacks this field,
review all entries rather than inferring an order from file names.

### File-indexed queries

The same build also stores `<engagement>/ast/ast-index.json` and a generation of compressed JSON
pages. They preserve the structural records produced within the configured analysis
limits. Use these queries instead of loading the whole YAML into a model context.
Use the parent of the returned `indexPath`:

```sh
node lib/ch015/ast/query.js /path/to/run/engagement/ast --batch 0 --size 40 --budget 1048576
node lib/ch015/ast/query.js /path/to/run/engagement/ast --file src/handler.js --offset 0 --limit 50
node lib/ch015/ast/query.js /path/to/run/engagement/ast --body src/handler.js --kind calls --offset 0 --limit 50
node lib/ch015/ast/query.js /path/to/run/engagement/ast --body src/handler.js --kind taint --offset 0 --limit 20
node lib/ch015/ast/query.js /path/to/run/engagement/ast --callers src/handler.js
node lib/ch015/ast/query.js /path/to/run/engagement/ast --gaps --offset 0 --limit 50
```

Paths must exactly match the source inventory. Callers are structurally resolved incoming
calls grouped by definition; an absent resolved caller does not prove unreachability.
Records return `total`, `returned`, `has_more`, `next_offset`, source status/hash, and analysis
health. Follow every needed page; batching the inventory does not mark files reviewed.
`--budget` bounds record payload bytes (source bytes for `--batch`). A single oversized
record is returned with `budget_overflow: true` so it cannot disappear or prevent progress.
Missing indexes/pages, corrupt compressed data, and inconsistent counts/hashes fail explicitly.
Old generations remain valid for readers; this change does not add automatic retention cleanup.

Unparsed, recovered, unsupported and deferred files remain visible. Function-free files
are listed by `--gaps` for source review; this is a structural hint, not a semantic coverage
percentage. Argument previews exceeding 4,096 characters flag partial analysis and retain
their source positions. Exact duplicates may be removed; distinct arguments, controls,
and source attributions remain separate. Public APIs are candidates with unverified external
control. Runtime dispatch and branch feasibility still require the referenced source.

Native sessions enforce the existing read/sealing checks in the query CLI. Claude passes
its own `--identity claude:ID` after the helper name, as with `source-tool.cjs`.

## Verification

```bash
npm run test:ast
node --test lib/ch015/ast/test/security-regressions.test.js
```

Tests disable external registry scans and separately exercise scanner outcomes. The
[implementation record](analysis-reliability-improvements-2026-09-04.md) documents the 669-test
full-suite run and local Semgrep smoke test; neither measures an LLM detection-rate improvement.

On 2026-09-23, a local Node 20 smoke test parsed and extracted a synthetic 300,000-line
JavaScript file (4.5 MB, 300 functions and 300 calls, remaining lines comments) with a 768 MiB
V8 old-space limit. Replacing repeated indexed child lookup with a tree cursor reduced structural
extraction from about 28.9 seconds to 1.0 second; parsing took about 0.15 second in both runs.
The post-change process reported 285 MiB RSS. This measures a wide syntax tree only; it does not
establish memory or recall guarantees for a call-heavy file or an entire 300,000-line project.
