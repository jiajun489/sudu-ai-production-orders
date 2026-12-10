import { ValidationError } from '../errors.js';

/**
 * validate({ body, query, params }) -> middleware that puts parsed values on req.valid.
 * Express 5 makes req.query a read-only getter, so results are not written back onto req.
 */
export const validate = (schemas) => (req, res, next) => {
  const issues = [];
  req.valid = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const result = schema.safeParse(req[part]);
    if (result.success) req.valid[part] = result.data;
    else issues.push(...result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  if (issues.length) return next(new ValidationError('Invalid request', issues));
  next();
};
