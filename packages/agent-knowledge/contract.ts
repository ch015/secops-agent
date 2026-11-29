import { z } from 'zod';

export const KNOWLEDGE_CONTRACT = 'agent-knowledge-v1';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const timestamp = z.iso.datetime({ offset: true });
const collections = z.array(id).min(1).max(16).refine(values => new Set(values).size === values.length, 'Duplicate collection');
export const KnowledgeSettingsSchema = z.object({
  connection: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  collections,
  apiVersion: z.union([z.literal(1), z.literal(2)]).default(1),
  timeoutMs: z.number().int().min(1).max(10_000).default(8000),
}).strict();
export type KnowledgeSettings = z.input<typeof KnowledgeSettingsSchema>;
export const CallerSchema = z.object({ principalId: id, workspaceId: id }).strict();
export const KnowledgeScopeSchema = CallerSchema.extend({ tenantId: id, collections }).strict();
export const SearchInputSchema = z.object({
  query: z.string().trim().min(1).max(1000), collections: collections.optional(),
  asOf: timestamp.optional(), docType: id.optional(), limit: z.number().int().min(1).max(5).default(3),
}).strict();
export const GetInputSchema = z.object({ collection: id, documentId: id, passageId: id, snapshotId: id }).strict();
/** Runtime AJV has no optional format plugin; Zod still validates dates before execution. */
export const knowledgeInputSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input',
  override: ({ jsonSchema }) => { if (jsonSchema.format === 'date-time') delete jsonSchema.format; },
}) as Record<string, unknown>;
const envelope = { version: z.literal(1), requestId: z.uuid(), scope: KnowledgeScopeSchema };
export const SearchRequestSchema = z.object({ ...envelope, input: SearchInputSchema }).strict();
export const GetRequestSchema = z.object({ ...envelope, input: GetInputSchema }).strict();
export const validPassageInterval = (value: { validFrom: string; validTo: string | null }) => value.validTo === null || Date.parse(value.validFrom) < Date.parse(value.validTo);
export const PassageSchema = z.object({
  collection: id, documentId: id, passageId: id, snapshotId: id,
  title: z.string().min(1).max(200),
  sourceUri: z.url().max(1000).refine(value => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'Use an HTTPS source URI without credentials'),
  location: z.string().min(1).max(200), text: z.string().min(1).max(1500),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), sourceUpdatedAt: timestamp,
  validFrom: timestamp, validTo: timestamp.nullable(),
}).strict().refine(validPassageInterval, 'Invalid validity interval');
export function checkKnowledgeStatus(value: { status: string; passages: unknown[]; freshness: string; limitations: string[] }, ctx: z.RefinementCtx) {
  if (value.status === 'ok' && !value.passages.length
    || ['no_results', 'unavailable'].includes(value.status) && value.passages.length
    || ['partial', 'unavailable'].includes(value.status) && !value.limitations.length
    || value.status === 'no_results' && (value.freshness !== 'current' || value.limitations.length)) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent knowledge result status' });
  }
}
export const KnowledgeResponseSchema = z.object({
  ...envelope, status: z.enum(['ok', 'no_results', 'partial', 'unavailable']),
  retrievedAt: timestamp, asOf: timestamp.optional(), freshness: z.enum(['current', 'stale', 'unknown']),
  passages: z.array(PassageSchema).max(5), limitations: z.array(z.string().min(1).max(300)).max(8),
}).strict().superRefine(checkKnowledgeStatus);
