import { fileURLToPath } from 'node:url';
import type { AgentProfile } from '../../agent-runtime/profiles.ts';

export function securityProfiles(executionInstructions: string): AgentProfile[] {
  const skill = (name: string) => fileURLToPath(new URL(`./skills/${name}/SKILL.md`, import.meta.url));
  const base = [
    executionInstructions,
    'Use the immutable scope assigned by the parent. For roles with bash, ast-grep/semgrep scans are available via scripts/static-scan.mjs --manifest <assigned-source_manifest.json>; before scanning, if no scope was assigned, establish it with scripts/scan-scope.mjs in your assigned output directory outside the target.',
    'Review recorded inventory exclusions; scope changes require a new snapshot, not edits to the existing one. Preserve coverage.unprocessed separately from coverage.excluded.',
    'Follow up unprocessed files using tools permitted by your role, recording evidence in your own analysis artifacts; a manual review never rewrites a scanner receipt as executed.',
    'Discovery runs without a manifest do not establish scope coverage. A "partial"/"skipped"/"error" result is not a clean zero. Preserve unverified conditions and unfinished scope. Report evidence (file:line), not authority or scores.',
    'Write only your own analysis artifacts at paths assigned in your task; never modify the target source or other agents\' outputs.',
  ].join(' ');
  // Tools mirror the original CH015 role permissions. Role profiles cannot express
  // scoped bash (Bash(node:*) etc.), so each such permission maps to a single `bash`;
  // Glob maps to `find`. ast-grep/semgrep ARE available via scripts/static-scan.mjs
  // (see runtime.md). The node tree-sitter context-builder (call-graph / taint YAML)
  // and the ledger/finalize helpers are NOT ported, so steps needing those stay pending.
  return [
    {
      // VA auditor — original tools: Read, Grep, Glob, Write, Bash(node:*).
      name: 'va-auditor', description: 'Source-based 8-dimension vulnerability assessment; writes its own draft findings.',
      tools: ['read', 'grep', 'find', 'ls', 'write', 'bash'], skills: [skill('pen-agent-va')],
      instructions: `${base} Analyze the assigned scope across the eight security architecture dimensions and record evidence-based draft findings, classified Observed or Unverified. You MAY author candidate PoC or evidence files in your own assigned output path, and MAY run the read-only static scanner (scripts/static-scan.mjs). You must NOT, however, EXECUTE a PoC or exercise the target: no running PoC scripts, no require()/import or invocation of the target's modules or entrypoints, no live probing. Authoring a candidate is allowed; running it against the target is live probing and belongs to the authorized, isolated pentest/verify phase — leave such checks marked NOT executed. A candidate PoC you wrote is an Unverified candidate, never a confirmed finding; do not verify your own findings or judge business risk. "Not found" is not "safe".`,
    },
    {
      // Independent verifier — original tools: Read, Grep, Glob, Write, Bash(node/ast-grep/semgrep).
      name: 'verifier', description: 'Adversarial re-verification of claims in a fresh session; writes its own verdicts.',
      tools: ['read', 'grep', 'find', 'ls', 'write', 'bash'], skills: [skill('pen-agent-verifier')],
      instructions: `${base} You did not participate in the upstream analysis. Independently re-derive each claim from the source; a claim being "right" still needs your own evidence. Distinguish an existing code citation from the claim actually holding, and judge each sub-claim separately. Do not confirm a claim just because another agent asserted it. Collection failure alone is not a FALSE_POSITIVE; leave it as a remaining read. Use scripts/static-scan.mjs (ast-grep/semgrep, incl. taint) for structural and reachability signal; the tree-sitter context-builder and finalize helpers are not ported, so steps needing those stay pending.`,
    },
    {
      // Pentester — original tools: Read, Grep, Glob, Write, Bash(curl/python3/node/jq).
      name: 'pentester', description: 'Attacker-view exploit chains and PoCs. Live actions only within the user-authorized target and scope.',
      tools: ['read', 'grep', 'find', 'ls', 'write', 'bash'], skills: [skill('pen-agent-pentest')],
      instructions: `${base} Start from source-based reasoning and distinguish plan, code-based rationale, and actual execution results. bash is available, but run live requests (network/exec) ONLY against the target and scope the user explicitly authorized in this task; otherwise stay source-based and leave unexecuted checks marked as not executed. Never pivot to out-of-scope hosts.`,
    },
    {
      // Reporter — compiles verified evidence into the final report draft.
      name: 'reporter', description: 'Compile verified evidence into a report draft at its assigned path.',
      tools: ['read', 'grep', 'find', 'ls', 'write'], skills: [skill('pen-agent-report')],
      instructions: `${base} Compile the evidence and status handed to you into a report draft at the path assigned in your task. Reflect unfinished and unverified state as-is; never promote an unverified candidate to a confirmed vulnerability or fabricate ledger/published status.`,
    },
  ];
}
