import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, ErrorCode } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

interface ErrorBody {
  error: { code: ErrorCode; message: string; details?: unknown; request_id: string };
}

function body(code: ErrorCode, message: string, requestId: string, details?: unknown): ErrorBody {
  return {
    error: { code, message, ...(details === undefined ? {} : { details }), request_id: requestId },
  };
}

/** Errors raised by express.json() carry `type` and `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return typeof err === 'object' && err !== null && 'type' in err && 'status' in err;
}

export const notFoundHandler: RequestHandler = (req, res) => {
  res
    .status(404)
    .json(
      body(ErrorCode.NOT_FOUND, `Route ${req.method} ${req.path} does not exist`, String(req.id)),
    );
};

/**
 * Central error translator. Known errors map to stable codes; anything unexpected is
 * logged with full detail but returned to clients as a generic 500 (no stack leaks).
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id);

  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err, requestId }, err.message);
    res.status(err.status).json(body(err.code, err.message, requestId, err.details));
    return;
  }

  if (isBodyParserError(err)) {
    if (err.type === 'entity.too.large') {
      res
        .status(413)
        .json(body(ErrorCode.PAYLOAD_TOO_LARGE, 'Request body is too large', requestId));
      return;
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json(body(ErrorCode.VALIDATION_ERROR, 'Malformed JSON body', requestId));
      return;
    }
    if (err.status >= 400 && err.status < 500) {
      res
        .status(err.status)
        .json(body(ErrorCode.VALIDATION_ERROR, 'Invalid request body', requestId));
      return;
    }
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res
        .status(409)
        .json(
          body(ErrorCode.CONFLICT, 'A resource with the same unique key already exists', requestId),
        );
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json(body(ErrorCode.NOT_FOUND, 'Resource not found', requestId));
      return;
    }
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    logger.error({ err, requestId }, 'database unavailable');
    res
      .status(503)
      .json(body(ErrorCode.SERVICE_UNAVAILABLE, 'Service temporarily unavailable', requestId));
    return;
  }

  logger.error({ err, requestId }, 'unhandled error');
  res.status(500).json(body(ErrorCode.INTERNAL_ERROR, 'An unexpected error occurred', requestId));
};
