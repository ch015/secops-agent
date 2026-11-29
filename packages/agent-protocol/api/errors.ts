export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, message = code) { super(message); this.code = code; }
}
