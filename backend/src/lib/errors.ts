/**
 * Consistent API error model (docs/API_CONTRACT.md -> "Error Handling").
 * Every error leaving the API has the shape:
 *   { "error": { "code", "message", "details"?, "request_id" } }
 */
export const ErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  GUARDRAIL_BLOCKED: 'GUARDRAIL_BLOCKED',
  TOOL_EXECUTION_FAILED: 'TOOL_EXECUTION_FAILED',
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
  AI_PROVIDER_TIMEOUT: 'AI_PROVIDER_TIMEOUT',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: unknown) {
    super(400, ErrorCode.VALIDATION_ERROR, message, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, ErrorCode.UNAUTHENTICATED, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(403, ErrorCode.FORBIDDEN, message);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    super(
      404,
      ErrorCode.NOT_FOUND,
      id ? `${resource} '${id}' was not found` : `${resource} not found`,
    );
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(409, ErrorCode.CONFLICT, message, details);
  }
}

export class RateLimitedError extends AppError {
  constructor(message = 'Too many requests, please retry later') {
    super(429, ErrorCode.RATE_LIMITED, message);
  }
}

/** The model provider failed (HTTP error, safety block, malformed or invalid output). */
export class AiProviderError extends AppError {
  constructor(message: string, details?: unknown) {
    super(502, ErrorCode.AI_PROVIDER_ERROR, message, details);
  }
}

/** The model provider did not answer within the configured timeout. */
export class AiTimeoutError extends AppError {
  constructor(message = 'The AI provider timed out', details?: unknown) {
    super(504, ErrorCode.AI_PROVIDER_TIMEOUT, message, details);
  }
}

/** The provider refused to answer for content-safety reasons (handled as a guardrail event). */
export class AiContentBlockedError extends AiProviderError {
  constructor(reason: string) {
    super('The AI provider blocked the content', { reason });
  }
}

/** A guardrail refused the operation (policy, catalog or payload rule). */
export class GuardrailBlockedError extends AppError {
  constructor(message: string, details?: unknown) {
    super(422, ErrorCode.GUARDRAIL_BLOCKED, message, details);
  }
}

/** An idempotency key was reused for a different request. */
export class IdempotencyConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(409, ErrorCode.IDEMPOTENCY_CONFLICT, message, details);
  }
}

/** A tool connector failed while executing an approved action. */
export class ToolExecutionError extends AppError {
  constructor(message: string, details?: unknown) {
    super(502, ErrorCode.TOOL_EXECUTION_FAILED, message, details);
  }
}
