import { createKernel } from "@projet/framework";
import { config } from "./config.ts";
import { registerRoutes } from "./routes.ts";

// Le kernel est créé et exporté une seule fois.
export const kernel = createKernel({ config, routes: registerRoutes });