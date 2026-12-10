import { sendError } from './error-handler.js';

const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

/**
 * After express.json(): a body in any other format, or no body at all, would otherwise reach
 * validation as `undefined` and fail with "expected object, received undefined".
 *   - a body with a non-JSON Content-Type → 415 UNSUPPORTED_MEDIA_TYPE
 *   - no body                             → 400 VALIDATION_ERROR
 */
export function requireJsonBody(req, res, next) {
  if (!METHODS_WITH_BODY.has(req.method)) return next();
  const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
  if (hasBody && !req.is('application/json')) {
    return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request body as JSON (Content-Type: application/json)');
  }
  if (req.body === undefined) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Request body is required', [
      { path: '', message: 'Send a JSON object' },
    ]);
  }
  next();
}
