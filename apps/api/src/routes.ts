import { Route, type RoutesContext } from "@projet/framework";

// Appelée par le kernel au démarrage, une fois la configuration validée et la base ouverte.
export function registerRoutes(_context: RoutesContext): void {
  Route.get("/health", async () => ({
    status: 200,
    headers: {},
    body: { status: "ok" },
    format: "json",
  })).name("health");
}