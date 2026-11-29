import { z } from 'zod';
import { GetInputSchema, KnowledgeResponseSchema, KnowledgeScopeSchema, PassageSchema, SearchInputSchema, checkKnowledgeStatus, validPassageInterval } from './contract.ts';
import { SourceReferenceSchema, sourceId } from './sources/contract.ts';

export const SearchInputV2Schema = SearchInputSchema.extend({ sourceIds: z.array(sourceId).min(1).max(16)
  .refine(values => new Set(values).size === values.length, 'Duplicate source').optional() }).strict();
export const GetInputV2Schema = GetInputSchema.extend({ sourceId }).strict();
export const PassageV2Schema = z.object({ ...PassageSchema.shape, source: SourceReferenceSchema,
  // DB records and files have native references even when no browser URL exists.
  sourceUri: PassageSchema.shape.sourceUri.optional(),
}).strict().refine(validPassageInterval, 'Invalid validity interval');
const envelope = { version: z.literal(2), requestId: z.uuid(), scope: KnowledgeScopeSchema };
export const SearchRequestV2Schema = z.object({ ...envelope, input: SearchInputV2Schema }).strict();
export const GetRequestV2Schema = z.object({ ...envelope, input: GetInputV2Schema }).strict();
export const KnowledgeResponseV2Schema = z.object({ ...KnowledgeResponseSchema.shape, version: z.literal(2), passages: z.array(PassageV2Schema).max(5) }).strict().superRefine(checkKnowledgeStatus);
