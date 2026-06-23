/**
 * Application error classes
 * Provides structured error handling with safe client responses
 */

export class AppError extends Error {
  constructor(message, status = 500, reason = null) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.reason = reason;
    Error.captureStackTrace(this, this.constructor);
  }

  toResponse() {
    return {
      error: this.message,
      status: this.status,
      reason: this.reason,
    };
  }
}

export class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, 'VALIDATION_ERROR');
    this.details = details;
  }

  toResponse() {
    return {
      ...super.toResponse(),
      details: this.details,
    };
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication failed') {
    super(message, 401, 'AUTH_FAILED');
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'Access denied', reason = 'FORBIDDEN') {
    super(message, 403, reason);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message, reason = 'CONFLICT') {
    super(message, 409, reason);
  }
}
