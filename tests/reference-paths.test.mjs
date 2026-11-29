import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

// Guards the integrity of the vendored CH015 reference graph against the blind spot
// between the two existing checks: skills.test.mjs validates only Markdown links
// `[..](..)`, and the provenance test validates only that LISTED files keep their
// hash. Neither checks that a BARE (non-link) asset path written in prose or a YAML
// block — e.g. `knowledge-base/tier1-dimensions/a1-auth.md`, the VA 8-dimension
// modules — actually resolves. A rename, a re-vendoring drop, or a typo in such a
// path is otherwise silently uncaught (see pi-runtime.md: bare asset paths resolve
// against the resources/ root, i.e. CH015_ROOT).

const project = fileURLToPath(new URL('../', import.meta.url));
const resources = join(project, 'packages/pen-agent/resources');

// Bare references to vendored assets, as written inside the docs (CH015_ROOT-relative).
const REF = /(?<![\w./-])((?:knowledge-base|templates|lib\/ch015|docs|commands|agents)\/[\w./-]+\.(?:md|ya?ml|json|js|cjs|mjs))/g;

// Assets deliberately NOT ported (declared out of scope in pi-runtime.md). References
// to these are an expected "미지원/대기" surface, not a broken graph. Keeping the set
// explicit here makes it the machine-checked mirror of that declared boundary: port
// one of these later and the stale-allowlist assertion flags the entry for removal.
const ABSENT_DOCS = new Set([
  'docs/.ch015-status.json', 'docs/prd-payment.md', 'docs/prd-v2.md', 'docs/prd-wallet.md',
]);
const isKnownAbsent = (ref) => ref.startsWith('lib/ch015/') || ABSENT_DOCS.has(ref);

// The core graph the VA / verifier / pentester actually load during analysis. A ref
// under these prefixes must never be "resolved" by allowlisting it away.
const CORE_PREFIXES = ['knowledge-base/', 'templates/'];

function* textFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    // Engagement run artifacts are local-only (gitignored); they may be absent in a
    // checkout, so neither scan them nor resolve references into them.
    if (relative(resources, full).startsWith('knowledge-base/engagements')) continue;
    if (statSync(full).isDirectory()) { yield* textFiles(full); continue; }
    if (/\.(?:md|ya?ml|json)$/.test(name)) yield full;
  }
}

function collectRefs() {
  const refs = [];
  for (const file of textFiles(resources)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(REF)) {
      const ref = m[1];
      if (ref.startsWith('knowledge-base/engagements/')) continue;
      refs.push({ ref, source: relative(resources, file) });
    }
  }
  return refs;
}

test('every bare asset reference resolves under CH015_ROOT, or is a declared non-port', () => {
  const dangling = collectRefs().filter(
    ({ ref }) => !isKnownAbsent(ref) && !existsSync(join(resources, ref)));
  assert.deepEqual(dangling, [],
    `dangling bare reference(s) — fix the path, or add to ABSENT_DOCS / the lib/ch015 non-port boundary:\n`
    + dangling.map(({ ref, source }) => `  ${ref}  <-  ${source}`).join('\n'));
});

test('no core-graph reference (knowledge-base/ or templates/) is allowlisted as absent', () => {
  // A broken 8-dimension or template pointer must surface as a failure, never be
  // silenced by moving it into the non-port allowlist.
  const silenced = collectRefs().filter(
    ({ ref }) => CORE_PREFIXES.some((p) => ref.startsWith(p)) && isKnownAbsent(ref));
  assert.deepEqual(silenced, [], 'core-graph references must resolve, not be allowlisted');
});

test('the ABSENT_DOCS allowlist has no stale entries', () => {
  // If a listed doc gets ported in, drop it from the allowlist so the graph check
  // starts enforcing it again.
  const stale = [...ABSENT_DOCS].filter((ref) => existsSync(join(resources, ref)));
  assert.deepEqual(stale, [], `ABSENT_DOCS entries that now exist — remove them: ${stale.join(', ')}`);
});
