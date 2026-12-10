import { Router } from 'express';
import { validate } from '../http/validate.js';
import { createOrderBody, listOrdersQuery, orderIdParams, updateStatusBody } from './order.schemas.js';

// Express 5 forwards rejected promises to the error middleware, so no async wrapper is needed.
export function createOrderRouter(service) {
  const router = Router();

  router.get('/', validate({ query: listOrdersQuery }), async (req, res) => {
    res.json(await service.list(req.valid.query));
  });

  router.post('/', validate({ body: createOrderBody }), async (req, res) => {
    res.status(201).json(await service.create(req.valid.body));
  });

  router.patch('/:id', validate({ params: orderIdParams, body: updateStatusBody }), async (req, res) => {
    res.json(await service.updateStatus(req.valid.params.id, req.valid.body));
  });

  return router;
}
