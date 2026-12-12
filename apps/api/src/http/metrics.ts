import { createMetrics } from "@projet/framework";

// Partagé entre le middleware global (qui mesure) et la route /metrics (qui affiche).
export const metrics = createMetrics();
