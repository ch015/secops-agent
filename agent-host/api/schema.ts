import { RuntimeError } from '../../agent-runtime/execution.ts';
import { ApiError } from '../../packages/agent-protocol/api/errors.ts';
import { validateRequest as validate } from '../../packages/agent-protocol/api/requests.ts';

export function validateRequest(name: Parameters<typeof validate>[0], value: unknown): void {
  try { validate(name, value); } catch (error) {
    if (error instanceof ApiError) throw new RuntimeError(error.code);
    throw error;
  }
}
