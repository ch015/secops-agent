import { ID_PATTERN, validateExecutionPolicy, type ExecutionPolicy } from './profiles.ts';
import { bodyHash, RuntimeError } from './execution.ts';
import type { RecordData, Task } from './runtime.ts';

export interface ReviewPolicy { producerRole: string; reviewerRole: string; maxRejections: number; maxInitialTasks: number }
export interface SkillPolicy { version: 1; requiredTools?: string[]; allowedTools?: string[]; execution?: ExecutionPolicy; review?: ReviewPolicy }
export interface SkillSnapshot { name: string; sourceHash: string; policy: SkillPolicy; hash: string }
export interface DelegationRecord { parentContextId: string; parentExecutionId?: string; policyHash?: string; reviewRound?: number; previousReviewIds?: string[] }

export function validateSkillPolicy(policy: SkillPolicy): void {
  if (!policy || policy.version !== 1 || Object.keys(policy).some(key => !['version', 'requiredTools', 'allowedTools', 'execution', 'review'].includes(key))) throw new RuntimeError('INVALID_SKILL_POLICY');
  for (const names of [policy.requiredTools, policy.allowedTools]) if (names !== undefined && (!Array.isArray(names)
    || names.some(name => typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)) || new Set(names).size !== names.length)) throw new RuntimeError('INVALID_SKILL_TOOLS');
  if (policy.allowedTools && policy.requiredTools?.some(name => !policy.allowedTools!.includes(name))) throw new RuntimeError('SKILL_TOOL_CONFLICT');
  if (policy.execution) validateExecutionPolicy(policy.execution);
  if (policy.review) {
    const review = policy.review;
    if (Object.keys(review).some(key => !['producerRole', 'reviewerRole', 'maxRejections', 'maxInitialTasks'].includes(key))
      || !ID_PATTERN.test(review.producerRole) || !ID_PATTERN.test(review.reviewerRole) || review.producerRole === review.reviewerRole
      || !Number.isSafeInteger(review.maxRejections) || review.maxRejections < 0 || review.maxRejections > 10
      || !Number.isSafeInteger(review.maxInitialTasks) || review.maxInitialTasks < 1 || review.maxInitialTasks > 12) throw new RuntimeError('INVALID_REVIEW_POLICY');
  }
}
export function snapshotSkill(name: string, sourceHash: string, policy: SkillPolicy): SkillSnapshot {
  validateSkillPolicy(policy);
  const data = { name, sourceHash, policy: structuredClone(policy) };
  return { ...data, hash: bodyHash(data) };
}
export function validateSkillSnapshot(snapshot: SkillSnapshot): void {
  if (!snapshot || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(snapshot.name) || !/^[a-f0-9]{64}$/.test(snapshot.sourceHash)) throw new RuntimeError('INVALID_SKILL_SNAPSHOT');
  const { hash, ...data } = snapshot;
  validateSkillPolicy(snapshot.policy);
  if (hash !== bodyHash(data)) throw new RuntimeError('INVALID_SKILL_SNAPSHOT');
}

/** Enforces session count/freshness using existing child records, never finding status. */
export function authorizeReviewBatch(tasks: (Task & { reviewRound?: number })[], records: RecordData[], contextId: string,
  skill: SkillSnapshot, parentExecutionId?: string): Task[] {
  const policy = skill.policy.review;
  const history = records.filter(record => record.delegation?.parentContextId === contextId && record.delegation.policyHash === skill.hash
    && record.delegation.parentExecutionId === parentExecutionId);
  const planned = [...history];
  return tasks.map(task => {
    const monitored = !!policy && [policy.producerRole, policy.reviewerRole].includes(task.agent);
    if (!monitored && task.reviewRound !== undefined) throw new RuntimeError('REVIEW_ROLE_REQUIRED');
    const round = monitored ? task.reviewRound ?? 0 : undefined;
    const previous = history.find(record => record.id === task.id);
    if (!previous && records.some(record => record.id === task.id)) throw new RuntimeError('DELEGATION_SCOPE_CONFLICT', 'Use a fresh task ID for this execution and policy');
    if (previous) {
      if (previous.agent !== task.agent || previous.delegation?.reviewRound !== round) throw new RuntimeError('DELEGATION_ID_CONFLICT');
      return { ...task, delegation: previous.delegation };
    }
    let previousReviewIds: string[] | undefined;
    if (monitored) {
      if (!Number.isSafeInteger(round) || round! < 0 || round! > policy!.maxRejections) throw new RuntimeError('REJECTION_LIMIT', 'Review round exceeds the configured rejection budget; preserve pending conditions');
      const sameRound = planned.filter(record => record.delegation?.reviewRound === round);
      if (sameRound.filter(record => record.agent === task.agent).length >= (round === 0 ? policy!.maxInitialTasks : 1)) throw new RuntimeError('REVIEW_ROUND_CAPACITY');
      if (task.agent === policy!.producerRole && sameRound.some(record => record.agent === policy!.reviewerRole)) throw new RuntimeError('REVIEW_ROUND_CLOSED');
      if (task.agent === policy!.reviewerRole) {
        const producers = sameRound.filter(record => record.agent === policy!.producerRole);
        if (!producers.length || producers.some(record => record.calls.at(-1)?.result.status !== 'completed')) throw new RuntimeError('PRODUCER_NOT_COMPLETED');
      }
      if (round! > 0) {
        const reviews = history.filter(record => record.agent === policy!.reviewerRole && record.delegation?.reviewRound === round! - 1);
        if (!reviews.length || reviews.some(record => record.calls.at(-1)?.result.status !== 'completed')) throw new RuntimeError('PREVIOUS_REVIEW_NOT_COMPLETED');
        previousReviewIds = reviews.map(record => record.id).sort();
      }
    }
    const delegation: DelegationRecord = { parentContextId: contextId, parentExecutionId, policyHash: skill.hash,
      ...(round !== undefined ? { reviewRound: round } : {}), ...(previousReviewIds ? { previousReviewIds } : {}) };
    // This is validation-only batch state; authoritative history is still task.json.
    planned.push({ id: task.id, agent: task.agent, calls: [], delegation } as unknown as RecordData);
    return { ...task, delegation };
  });
}
