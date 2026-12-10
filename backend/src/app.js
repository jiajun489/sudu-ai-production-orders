import express from 'express';
import { errorHandler, notFoundHandler } from './http/error-handler.js';
import { requireJsonBody } from './http/json-body.js';
import { systemClock } from './lib/clock.js';
import { createOrderRouter } from './orders/order.router.js';
import { createOrderService } from './orders/order.service.js';
import { createRuleBasedScorer } from './orders/scorer.js';

/** `clock` and `scorer` are injectable for tests, and `scorer` is the swap point for a real model. */
export function createApp({ db, clock = systemClock, scorer = createRuleBasedScorer() }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(requireJsonBody);
  app.use('/api/orders', createOrderRouter(createOrderService({ db, clock, scorer })));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
