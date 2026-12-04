import { AsyncLocalStorage } from 'node:async_hooks';

// Node.js equivalent of MDC: isolated across concurrent asynchronous requests.
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();
