import { randomUUID } from 'node:crypto';
import { ToolError, type Tool } from '../agent-runtime/native/types.ts';
import { validateInputRequest, type InputField } from '../agent-runtime/execution.ts';

/** Only the host adds this tool to a root execution; plugins cannot authorize it. */
export function requestInputTool(timeoutMs = 86_400_000): Tool {
  return {
    name: 'request_input',
    description: 'Pause this execution to obtain required nonsecret information. Ask specific questions with typed fields. Does not authorize new tools, targets or permissions. No other tools in the same response will run after this call.',
    parameters: { type: 'object', additionalProperties: false, required: ['message', 'fields'], properties: {
      message: { type: 'string', minLength: 1, maxLength: 8000 },
      fields: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'object', additionalProperties: false,
        required: ['name', 'label', 'type'], properties: {
          name: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_]{0,63}$' }, label: { type: 'string', minLength: 1, maxLength: 1000 },
          type: { type: 'string', enum: ['string', 'number', 'boolean'] }, required: { type: 'boolean' },
          choices: { type: 'array', minItems: 1, maxItems: 32, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 1000 } },
        } } },
    } },
    async execute(args, context) {
      if (!context.requestInput) throw new Error('Input waiting is unavailable in this execution');
      const request = { id: `input_${randomUUID()}`, message: args.message as string,
        fields: args.fields as InputField[], expiresAt: new Date(Date.now() + timeoutMs).toISOString() };
      try { validateInputRequest(request); } catch (error) { throw new ToolError('INVALID_INPUT_REQUEST', (error as Error).message, 'none'); }
      context.requestInput(request);
      return JSON.stringify({ status: 'input_required', ...request });
    },
  };
}
