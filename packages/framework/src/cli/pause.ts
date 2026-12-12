// Interrupteur de pause : le serveur reste lancé et la base ouverte, mais toute requête
// reçoit 503 Service Unavailable avec un en-tête Retry-After, jusqu'à la reprise.
import type { Middleware, Reply } from "../contracts.ts";

export type PauseSwitch = {
  /** À placer dans les middlewares globaux de l'application. */
  readonly middleware: Middleware;
  readonly paused: boolean;
  pause(): void;
  resume(): void;
};

const DEFAULT_RETRY_AFTER_SECONDS = 30;

export const createPauseSwitch = (retryAfterSeconds = DEFAULT_RETRY_AFTER_SECONDS): PauseSwitch => {
  let paused = false;
  const unavailable: Reply = {
    status: 503,
    headers: { "Retry-After": String(retryAfterSeconds) },
    body: {
      error: { code: "SERVICE_PAUSED", message: "Service suspendu, réessayer plus tard" },
    },
    format: "json",
  };

  return {
    middleware: (_ctx, next) => (paused ? Promise.resolve(unavailable) : next()),
    get paused() {
      return paused;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
  };
};