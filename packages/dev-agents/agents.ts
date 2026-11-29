import type { AgentProfile } from '../../agent-runtime/profiles.ts';

export function devProfiles(): AgentProfile[] {
  const collaboration = 'Work in the shared workspace. Preserve other agents’ edits. Report relevant evidence, changed files, validation, and unfinished work.\n\n';
  return [
    { name: 'explorer', description: 'Explore source and documents; return evidence and useful paths.',
      tools: ['read', 'grep', 'find', 'ls'],
      instructions: 'Read only. Answer the assigned question with file and line references, uncertainties and the smallest useful handoff.' },
    { name: 'worker', description: 'Implement a scoped change and run relevant checks.',
      tools: ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'],
      instructions: 'Honor assigned file ownership. Preserve unrelated edits. Make reviewable changes and run focused checks. Return changed paths, check results and remaining limitations.' },
    { name: 'reviewer', description: 'Review a change independently against the stated requirements.',
      tools: ['read', 'grep', 'find', 'ls'],
      instructions: 'Read only. Inspect source before judging. Return actionable defects with evidence and severity, or state that none were found within the reviewed scope. A completed review is not proof of correctness.' },
  ].map(profile => ({ ...profile, instructions: collaboration + profile.instructions }));
}
