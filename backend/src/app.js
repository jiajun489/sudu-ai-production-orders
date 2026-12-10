import express from 'express';
import { errorHandler, notFoundHandler } from './http/error-handler.js';
import { systemClock } from './lib/clock.js';
import { createOrderRouter } from './orders/order.router.js';
import { createOrderService } from './orders/order.service.js';

export function createApp({ db, clock = systemClock }) {
  const app = express();
  app.use(express.json());
  app.use('/api/orders', createOrderRouter(createOrderService({ db, clock })));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
