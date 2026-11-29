# Coverage at Scale

This document describes the repository-independent coverage controls used by
CH015 for large source trees. It intentionally contains no engagement-specific
paths, customer identifiers, findings, or measurements.

## Objective

Large assessments must demonstrate that the analyzed units cover the source
manifest, that oversized units are decomposed, and that exclusions are
explicitly justified. Coverage metadata is an integrity input to report
publication rather than a substitute for evidence-based review.

## Inputs

- `source_manifest.json` records the bound target, source files, units, and LOC.
- `fanout_decision.json` records the selected analysis flow.
- `coverage_units.yaml` records defined units, executed audit units, exclusions,
  examined-file counts, and optional recurring sink signatures.

## Enforced checks

1. Oversized units require enough distinct sub-units to remain reviewable.
2. Every source file in the manifest must belong to an audit or explicit exclusion; every defined unit must be executed or explicitly excluded. Duplicate/overlapping audit paths cannot simulate decomposition.
3. Examined-file coverage must satisfy the configured minimum ratio.
4. Excluding security-relevant source requires a written justification.
5. Recurring sink signatures must have every matching instance classified.

## Safety requirements

- Resolve all target and artifact paths canonically and keep them inside their
  declared roots.
- Reject malformed, non-finite, negative, or internally inconsistent counts.
- Treat coverage artifacts as untrusted inputs. Parse/tool errors produce partial
  coverage and follow-up work; keep analyzing other units. Incomplete coverage
  cannot be presented as a completed assessment.
- Do not place customer data, local absolute paths, live findings, credentials,
  or private benchmark results in this document.

## Verification

The deterministic checks live in `lib/ch015/coverage-gate.js` and are wired into
final-report publication by `hooks/report-gate-hook.js`. Regression coverage is
maintained in `hooks/test/report-gate-hook.test.js` and the coverage-gate
self-test.
