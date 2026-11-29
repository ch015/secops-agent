import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { parse } from 'yaml';
import { createHash } from 'node:crypto';
import { snapshotSkill, type SkillPolicy, type SkillSnapshot } from './policy.ts';

const skillSource = Symbol('startup skill source');
export interface Skill { name: string; description: string; filePath: string; runtimePolicy?: SkillSnapshot; [skillSource]?: string }
export function sourceForSkill(skill: Skill): string { return skill[skillSource] ?? readFileSync(skill.filePath, 'utf8'); }

export function discoverSkills(directories: string[], trusted: boolean): Skill[] {
  if (!trusted) return [];
  const result: Skill[] = [], names = new Set<string>();
  for (const directory of directories) {
    const root = realpathSync(directory);
    for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const filePath = realpathSync(join(root, entry.name, 'SKILL.md'));
      if (!filePath.startsWith(root + sep) || statSync(filePath).size > 256_000) throw new Error('Skill escapes its package or is too large');
      const source = readFileSync(filePath, 'utf8'), front = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      if (!front) throw new Error(`Missing skill metadata: ${filePath}`);
      const meta = parse(front[1], { maxAliasCount: 0 });
      if (!meta || typeof meta.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.name)
        || typeof meta.description !== 'string' || !meta.description.trim() || names.has(meta.name)) throw new Error(`Invalid or duplicate skill: ${filePath}`);
      let runtimePolicy: SkillSnapshot | undefined;
      if (meta.policy !== undefined) {
        if (typeof meta.policy !== 'string' || !meta.policy.endsWith('.json')) throw new Error(`Skill policy must reference a JSON file: ${filePath}`);
        const policyPath = realpathSync(join(root, entry.name, meta.policy));
        if (!policyPath.startsWith(join(root, entry.name) + sep) || statSync(policyPath).size > 64_000) throw new Error('Skill policy escapes its skill directory or is too large');
        const policy = JSON.parse(readFileSync(policyPath, 'utf8')) as SkillPolicy;
        runtimePolicy = snapshotSkill(meta.name, createHash('sha256').update(source).digest('hex'), policy);
      }
      names.add(meta.name); result.push({ name: meta.name, description: meta.description, filePath, [skillSource]: source, ...(runtimePolicy ? { runtimePolicy } : {}) });
    }
  }
  return result;
}

export function explicitSkill(input: string, skills: Skill[]): Skill | undefined {
  const invocation = input.match(/^\/skill:([a-z0-9-]+)(?:\s+([\s\S]*))?$/);
  if (!invocation) return undefined;
  const skill = skills.find(item => item.name === invocation[1]);
  if (!skill) throw new Error(`Unknown or untrusted skill: ${invocation[1]}`);
  return skill;
}

export function formatSkillsForPrompt(skills: Skill[]): string {
  return 'Available skills (read only when relevant; resolve references against the skill file):\n'
    + skills.map(skill => JSON.stringify(skill)).join('\n');
}

export function expandSkill(input: string, skills: Skill[]): string {
  const invocation = input.match(/^\/skill:([a-z0-9-]+)(?:\s+([\s\S]*))?$/);
  if (!invocation) return input;
  const skill = skills.find(item => item.name === invocation[1]);
  if (!skill) throw new Error(`Unknown or untrusted skill: ${invocation[1]}`);
  return `Skill source: ${skill.filePath}\nResolve relative references against this file.\n`
    + sourceForSkill(skill) + `\n\nUser arguments ($ARGUMENTS):\n${invocation[2] ?? ''}`;
}
