# Finding ledger: local snapshots

CH015 saves findings, source provenance and unresolved work locally, including
unfinished assessments. Export does not send network requests, create remote
Finding IDs or update remediation state in another system. The proposed external vulnerability-management
integration has no matching receiver in the inspected consumer; its unused
upload command and token configuration were removed before release.

## Use

Run from the checkout or installed runtime, with an engagement outside that runtime:

```sh
node lib/ch015/finding-ledger-export.js export /absolute/engagement
node lib/ch015/finding-ledger-export.js export /absolute/engagement config.json
```

Without configuration, the exporter records a partial snapshot using the same
ledger selection as publication. A configuration can describe the observation:

```json
{
  "assessment_id": "review-2026-09-18",
  "revision": 1,
  "observed_at": "2026-09-18T09:00:00+09:00",
  "analysis_state": "partial",
  "assessment_type": "full",
  "inputs": {
    "ledgers": ["01_va_raw_findings_ledger-1st.yaml"]
  },
  "repositories": {
    "services/api": {
      "repo_id": "registered-api",
      "repository_url": "https://example.test/team/api",
      "service_name": "API"
    }
  }
}
```

All fields are optional for local preservation. Unknown observation metadata
stays null; missing or invalid analysis state becomes partial. `inputs` can also
select `classification` and `plan` basenames. Path traversal and symlinks are not
followed. Ambiguous selection and unreadable/malformed inputs are recorded as
diagnostics; readable raw inputs and remaining candidates are preserved. A run
with zero exportable candidates and unresolved inputs is not a clean assessment.

To bind a final publication, supply `publication_receipt`, the basename under
`native/publications`, and `analysis_state: "complete"`. Report, manifest and
selected-input hashes must all match, inventory must be complete, and unresolved
export issues must be absent to retain complete status. Changed inputs, an old
receipt without a manifest hash or a missing receipt produce a partial local
snapshot. They do not require discarding results or stopping the main analysis.
Receipt hashes bind content; they do not authenticate the producer or establish
the truth of its findings. `assessment_verified` remains false.

## Saved format and recovery

The returned `ledger-export-<sha256>.json` is a **version 2 local snapshot index**.
It references immutable artifacts in the same engagement. Their storage depends
on the run format:

- **New SQLite runs:** these names are logical artifact keys in `state.db`, not
  ordinary files. Read them through the bound `state-tool.cjs read NAME` or
  `source-tool.cjs read` helper; a returned path is not a `cat`/`cp` export.
- **Legacy file engagements:** the index and referenced shards are physical,
  mode-0600 files. Existing file readers remain supported.

Both formats use these names:

- `ledger-source-<sha256>.data`: exact bytes of available input artifacts,
  including report/receipt and malformed ledgers, for reconstruction and review.
- `ledger-config-<sha256>.data`: the declared configuration, including unsupported
  verification claims. Do not put credentials in export metadata.
- `ledger-findings-<sha256>.jsonl`: findings, original candidates, repository IDs,
  evidence, verification claims and issues. Each line is a JSON record.
- `ledger-diagnostics-<sha256>.jsonl`: input and selection issues.

The index records each artifact's digest and byte count. Keep the index **and
all referenced artifacts** together; they can contain sensitive source and
assessment data. For SQLite runs, use the bound Lead's `state-tool.cjs backup`
and retain `run.json`, pending recovery spool and published reports as well.
Do not copy an open `state.db` without its WAL or assume that copying logical
paths backs up the database. For legacy runs, retain the actual index and shards.
See [storage, artifact access and backup](analysis-storage.md).

The format is not an AppSec import API contract. Export also records local
Finding observations and outbox entries for SQLite runs. The state helper can
record a receiver's receipt, but there is no automatic network sender.
`SAVED` and `delivery_status: LOCAL_ONLY` do not mean remote delivery, completed
analysis or a verified vulnerability. Check returned persistence/issue fields
and storage health for pending recovery or unsaved observations.

Findings and diagnostics are split at targets of 500 records or 4 MiB per shard.
There is no 5,000-finding or 16 MiB total rejection threshold. A single larger
record gets its own shard without truncation. Each original input is parsed in
memory, so available memory and disk still bound the supported size.

Identical inputs/configuration reuse the same artifact names. Completed shards
remain if an output write is interrupted; retrying reuses them and writes the
final index last. SQLite write failures can use the run's recovery spool; check
`health` and run `recover` after storage recovers. Preserve pending spool entries
with the backup. If no durable path is available, local preservation is not
guaranteed; legacy file write failures also require storage repair. Existing
inputs and snapshots are not intentionally replaced. The CLI reports failure
for invalid invocation, denied access or an unsavable output. Recoverable input
and finding issues return a saved partial result with `continue_analysis: true`.
The main analysis runner does not depend on this optional export command.

## Repository and verification meaning

Repository IDs come from `source_manifest.json`, including nested repositories
under a non-Git workspace. Each retains its own commit (if available), branch
and content snapshot hash. Optional repository registration metadata is keyed by
those IDs. Legacy single-repository metadata can use top-level `repo_id`,
`repository_url` and `service_name`. No common parent commit is substituted for
a child repository. Content-only snapshots need no fabricated Git commit.
Evidence files determine ownership; ambiguous or missing attribution is retained
for review rather than silently assigned across repositories.

`bindings` maps candidate IDs to explicitly reviewed existing Finding UUIDs.
`verifications` maps candidate IDs to claims. A `verified_fixed` claim requires:

- A complete, publication-bound assessment and a unique, confirmed candidate.
- An existing Finding binding, a single attributable repository, and the exact
  `snapshot_hash`; for a Git repository, its `commit_sha` must also match.
- Nonempty `method` and `reason`, and file/line `evidence` within the manifest's
  scoped files and recorded line bounds. Any supplied file hash must match.

A claim failing these checks becomes `needs_review`; its original fields and
reasons are preserved. Excluded, missing, ambiguous and partial observations do
not become verified fixes. Passing these mechanical checks records the supplied
verification claim against a snapshot; it does not run a regression test or
independently verify a vulnerability. Raw candidates retain counter-evidence,
reasoning and fold relationships. Similar titles/CWEs do not merge observations.

The command also observes the existing Verifier seal. Local export is for an
authorized operator; it is not a means to bypass independent source analysis.
