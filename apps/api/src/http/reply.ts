import type { Reply } from "@projet/framework";

/** Réponse JSON (format par défaut du framework). */
export const json = (status: number, body: unknown): Reply => ({ status, headers: {}, body, format: "json" });