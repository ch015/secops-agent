import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export interface ExecutionPolicy {
  maxTurns?: number;
  idleTimeoutMs?: number;
  executionTimeoutMs?: number;
  maxToolRequests?: number;
  maxTotalTokens?: number;
  maxConcurrentTools?: number;
  maxCorrections?: number;
  noProgressTurns?: number;
}

export const EXECUTION_POLICY_KEYS = ['maxTurns', 'idleTimeoutMs', 'executionTimeoutMs', 'maxToolRequests', 'maxTotalTokens', 'maxConcurrentTools', 'maxCorrections', 'noProgressTurns'] as const;
export type ResolvedExecutionPolicy = ExecutionPolicy & Required<Pick<ExecutionPolicy, 'maxTurns' | 'idleTimeoutMs' | 'executionTimeoutMs'>>;

export function validateExecutionPolicy(policy: ExecutionPolicy): void {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new Error('Execution policy must be an object');
  for (const [key, value] of Object.entries(policy)) {
    if (!EXECUTION_POLICY_KEYS.includes(key as typeof EXECUTION_POLICY_KEYS[number]) || !Number.isSafeInteger(value) || value < (key === 'maxCorrections' ? 0 : 1)
      || key.endsWith('Ms') && value > 2_147_483_647 || key === 'maxConcurrentTools' && value > 32) {
      throw new Error(`Invalid execution policy: ${key}`);
    }
  }
}

export interface AgentProfile {
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  /** Explicit absolute SKILL.md paths. No ambient skill/context discovery in children. */
  skills?: string[];
  /** Package defaults; host limits remain authoritative. */
  execution?: ExecutionPolicy;
  [skillSources]?: Record<string, string>;
}

// Enumerable symbols survive host profile spreads, but are not advertised as metadata.
const skillSources = Symbol('startup role skills');

export function profileSkillSources(profile: AgentProfile): Record<string, string> {
  if (profile[skillSources]) return profile[skillSources];
  return Object.fromEntries((profile.skills ?? []).map(path => {
    if (!isAbsolute(path)) throw new Error(`Skill path must be absolute: ${path}`);
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 256_000) throw new Error(`Role skill must be a bounded file: ${path}`);
    return [path, readFileSync(path, 'utf8')];
  }));
}

export function snapshotProfile(profile: AgentProfile): AgentProfile {
  const copy = structuredClone(profile);
  return { ...copy, [skillSources]: profileSkillSources(copy) };
}

export const PROFILE_CHANNEL = 'isekai:agents:collect:v1';
export const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/;
export const CONTROL_TOOLS = new Set(['agent_list', 'agent_run', 'agent_continue', 'request_input', 'artifact_register', 'artifact_read']);

/** Minimal registration transport; it does not load or trust plugins by itself. */
export interface ProfileHost {
  events: {
    on(channel: string, listener: (value: unknown) => void): unknown;
    emit(channel: string, value: unknown): unknown;
  };
}

/** Registration is synchronous and order independent. The host owns plugin trust. */
export function registerAgents(host: ProfileHost, profiles: AgentProfile[]): void {
  host.events.on(PROFILE_CHANNEL, (value) => {
    const request = value as { profiles: AgentProfile[] };
    request.profiles.push(...profiles);
  });
}

export function collectAgents(host: ProfileHost): AgentProfile[] {
  const request: { profiles: AgentProfile[] } = { profiles: [] };
  host.events.emit(PROFILE_CHANNEL, request);
  return validateProfiles(request.profiles);
}

export function validateProfiles(profiles: AgentProfile[]): AgentProfile[] {
  const names = new Set<string>();
  for (const profile of profiles) {
    if (!profile || typeof profile.name !== 'string' || !ID_PATTERN.test(profile.name) || names.has(profile.name)) {
      throw new Error(`Invalid or duplicate agent name: ${profile?.name}`);
    }
    if (typeof profile.description !== 'string' || !profile.description.trim() || typeof profile.instructions !== 'string' || !profile.instructions.trim() || !Array.isArray(profile.tools)) {
      throw new Error(`Incomplete profile: ${profile.name}`);
    }
    if (profile.tools.some((name) => typeof name !== 'string' || CONTROL_TOOLS.has(name))) {
      throw new Error(`Recursive delegation is not enabled: ${profile.name}`);
    }
    if (profile.execution !== undefined) validateExecutionPolicy(profile.execution);
    if (profile.skills !== undefined && (!Array.isArray(profile.skills) || profile.skills.some(path => typeof path !== 'string' || !isAbsolute(path)))) throw new Error(`Invalid role skills: ${profile.name}`);
    names.add(profile.name);
  }
  return profiles;
}

export function profilePrompt(profile: AgentProfile): string {
  const sources = profileSkillSources(profile);
  const skills = (profile.skills ?? []).map((path) => {
    return `Skill source: ${path}\nResolve relative references against this file.\n${sources[path]}`;
  });
  return [
    'Work only on the explicit task and authorized scope.',
    'Respect applicable trusted instructions.',
    'Report results, limitations, and unfinished work in the required format. Do not claim actions you did not perform.',
    'Your conversation is separate; only the explicit task and follow-up messages are shared with you.',
    profile.instructions,
    ...skills,
  ].join('\n\n');
}
