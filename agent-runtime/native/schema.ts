import { Ajv, type ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';

const draft7 = new Ajv({ strict: true, allErrors: true });
const draft2020 = new Ajv2020({ strict: true, allErrors: true });
/** Schemas are compiled locally. Remote references/dialects never trigger fetching. */
export function compileSchema(schema: Record<string, unknown>, defaultDialect: 'draft7' | '2020' = 'draft7'): ValidateFunction {
  const dialect = schema.$schema;
  if (dialect !== undefined && !['http://json-schema.org/draft-07/schema#', 'https://json-schema.org/draft/2020-12/schema'].includes(dialect as string)) throw new Error('Unsupported JSON Schema dialect');
  return (dialect === 'https://json-schema.org/draft/2020-12/schema' || dialect === undefined && defaultDialect === '2020' ? draft2020 : draft7).compile(schema);
}
export const schemaErrors = (validate: ValidateFunction) => draft7.errorsText(validate.errors);
