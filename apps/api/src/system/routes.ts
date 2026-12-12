// Route d'état (l'API et sa base répondent-elles ?) et route de métriques, pour montrer
// l'effet de la compression et de la limitation de débit pendant la démonstration.
import type { Router, RoutesContext } from "@projet/framework";
import { json } from "../http/reply.ts";
import { metrics } from "../http/metrics.ts";

const PING_TIMEOUT_MS = 2000;

/** Une base qui ne répond plus ne doit pas bloquer la route d'état. */
const pingWithin = async (ping: () => Promise<boolean>, ms: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([ping(), late]);
  } finally {
    clearTimeout(timer);
  }
};

export const systemRoutes = (router: Pick<Router, "get">, { ping }: RoutesContext): void => {
  router
    .get("/status", async (ctx) => {
      const database = await pingWithin(ping, PING_TIMEOUT_MS);
      return json(database ? 200 : 503, {
        status: database ? "ok" : "degraded",
        database: database ? "up" : "down",
        version: ctx.route?.version,
        uptimeSeconds: Math.floor(process.uptime()),
      });
    })
    .name("status");

  router.get("/metrics", async () => json(200, metrics.snapshot())).name("metrics");
};
