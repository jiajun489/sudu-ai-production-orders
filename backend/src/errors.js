// Domain errors: no HTTP knowledge here. src/http/error-handler.js maps them to status codes.
export class DomainError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message, details) {
    super('VALIDATION_ERROR', message, details);
  }
}

/** Flattens zod issues into the `details` shape used by ValidationError. */
export const zodIssues = (zodError) =>
  zodError.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));

export class NotFoundError extends DomainError {
  constructor(message, details) {
    super('NOT_FOUND', message, details);
  }
}

/** Base for every 409. */
export class ConflictError extends DomainError {}

export class InvalidTransitionError extends ConflictError {
  constructor(message, details) {
    super('INVALID_TRANSITION', message, details);
  }
}

export class VersionConflictError extends ConflictError {
  constructor(message, details) {
    super('VERSION_CONFLICT', message, details);
  }
}
