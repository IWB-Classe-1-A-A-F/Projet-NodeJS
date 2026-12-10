// Middlewares globaux, du plus externe au plus interne. Tous lisent la configuration validée.
import {
  authenticate,
  compression,
  cors,
  rateLimit,
  requestLogger,
  securityHeaders,
  type Middleware,
  type RoutesContext,
} from "@projet/framework";

export const globalMiddlewares = ({ config }: RoutesContext): readonly Middleware[] => [
  securityHeaders(config),
  requestLogger(),
  cors(config),
  rateLimit(config),
  authenticate(config.jwtSecret),
  compression(config),
];
