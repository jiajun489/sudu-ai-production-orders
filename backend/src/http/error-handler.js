import { ConflictError, NotFoundError, ValidationError } from '../errors.js';

const STATUS_BY_TYPE = [
  [ValidationError, 400],
  [NotFoundError, 404],
  [ConflictError, 409],
];

export const sendError = (res, status, code, message, details = null) =>
  res.status(status).json({ error: { code, message, details } });

// express.json() (body-parser) errors that are the client's fault, keyed by err.type.
const BODY_ERRORS = {
  'entity.parse.failed': ['INVALID_JSON', 'Request body is not valid JSON'],
  'entity.too.large': ['PAYLOAD_TOO_LARGE', 'Request body is too large'],
  'charset.unsupported': ['UNSUPPORTED_CHARSET', 'Request body charset is not supported'],
  'encoding.unsupported': ['UNSUPPORTED_ENCODING', 'Request body encoding is not supported'],
};

export function notFoundHandler(req, res) {
  sendError(res, 404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`);
}

// eslint-disable-next-line no-unused-vars -- Express identifies error middleware by its 4 parameters
export function errorHandler(err, req, res, next) {
  for (const [Type, status] of STATUS_BY_TYPE) {
    if (err instanceof Type) return sendError(res, status, err.code, err.message, err.details);
  }
  // Body-parser marks client errors with a 4xx status and expose: true. Without this they would
  // all fall through to a 500 (e.g. a body over the 100 kB limit).
  if (err.expose && err.status >= 400 && err.status < 500) {
    const [code, message] = BODY_ERRORS[err.type] ?? ['BAD_REQUEST', err.message];
    return sendError(res, err.status, code, message);
  }
  console.error(err);
  return sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected server error');
}
