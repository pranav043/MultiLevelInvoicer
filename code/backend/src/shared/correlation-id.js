/**
 * Correlation ID middleware
 * Ensures every request has a unique, traceable ID
 */

import { randomUUID } from 'crypto';

const CORRELATION_ID_HEADER = 'x-correlation-id';

export const correlationIdMiddleware = (req, res, next) => {
  const incomingId = req.get(CORRELATION_ID_HEADER);
  const correlationId = incomingId || randomUUID();

  req.correlationId = correlationId;
  res.set(CORRELATION_ID_HEADER, correlationId);

  next();
};

export const getCorrelationId = (req) => req.correlationId;
