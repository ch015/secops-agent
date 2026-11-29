import { Ajv } from 'ajv';
import { ApiError } from './errors.ts';
import { THINKING_LEVELS, MODEL_ALIAS, ID_PATTERN } from './types.ts';

const id = { type: 'string', pattern: ID_PATTERN.source };
const model = { type: 'string', pattern: MODEL_ALIAS.source };
const revision = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const selection = { role: id, modelAlias: model, thinking: { type: 'string', enum: THINKING_LEVELS }, skill: id };
const object = (properties: object, required: string[] = []) => ({ type: 'object', additionalProperties: false, properties, required });
const ajv = new Ajv({ strict: true, allErrors: false });
const schemas = {
  context: object(selection),
  routing: object({ roles: { type: 'object', minProperties: 1, maxProperties: 100, propertyNames: id, additionalProperties: { anyOf: [model, { type: 'null' }] } }, expectedRevision: revision }, ['roles', 'expectedRevision']),
  model: { ...object({ modelAlias: model, thinking: selection.thinking, expectedRevision: revision }, ['expectedRevision']), anyOf: [{ properties: { modelAlias: model }, required: ['modelAlias'] }, { properties: { thinking: selection.thinking }, required: ['thinking'] }] },
  execution: { ...object({ ...selection, contextId: id, contextRevision: revision, message: { type: 'string', minLength: 1, maxLength: 100000 },
    continuesExecutionId: id, artifactIds: { type: 'array', maxItems: 32, uniqueItems: true, items: id } }, ['message']),
    dependencies: { contextId: ['contextRevision'], contextRevision: ['contextId'] } },
  input: object({ inputRequestId: id, answers: { type: 'object', maxProperties: 16, additionalProperties: { anyOf: [{ type: 'string', maxLength: 16000 }, { type: 'number' }, { type: 'boolean' }] } } }, ['inputRequestId', 'answers']),
  cancel: object({}),
};
const compiled = Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, ajv.compile(schema)]));
export function validateRequest(name: keyof typeof schemas, value: unknown): void {
  const validate = compiled[name];
  if (!validate(value)) throw new ApiError(validate.errors?.some(error => error.keyword === 'additionalProperties') ? 'UNKNOWN_FIELD' : 'INVALID_REQUEST');
}
