import { createStorage, Route, type RoutesContext } from "@projet/framework";
import { journeyRoutes } from "./journeys/routes.ts";
import { userRoutes } from "./users/routes.ts";

// Appelée par le kernel au démarrage, une fois la configuration validée et la base ouverte.
export function registerRoutes(context: RoutesContext): void {
  Route.get("/health", async () => ({
    status: 200,
    headers: {},
    body: { status: "ok" },
    format: "json",
  })).name("health");

  const storage = createStorage(context.config);
  Route.get("/files/{path*}", storage.serve("path")).name("files.show");

  userRoutes(Route, { db: context.database, config: context.config, storage });
  journeyRoutes(Route, context.database);
}