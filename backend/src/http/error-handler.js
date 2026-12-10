import { ConflictError, NotFoundError, ValidationError } from '../errors.js';

const STATUS_BY_TYPE = [
  [ValidationError, 400],
  [NotFoundError, 404],
  [ConflictError, 409],
];

const send = (res, status, code, message, details = null) =>
  res.status(status).json({ error: { code, message, details } });

export function notFoundHandler(req, res) {
  send(res, 404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`);
}

// eslint-disable-next-line no-unused-vars -- Express identifies error middleware by its 4 parameters
export function errorHandler(err, req, res, next) {
  for (const [Type, status] of STATUS_BY_TYPE) {
    if (err instanceof Type) return send(res, status, err.code, err.message, err.details);
  }
  if (err.type === 'entity.parse.failed') {
    return send(res, 400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  console.error(err);
  return send(res, 500, 'INTERNAL_ERROR', 'Unexpected server error');
}
