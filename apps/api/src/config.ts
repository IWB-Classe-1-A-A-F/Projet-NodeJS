import { configFromEnv } from "@projet/framework";

// Seul endroit de l'application qui lit l'environnement ; le kernel valide cette configuration.
export const config = configFromEnv(process.env);