// Interface de commande : npm run console
import { configFromEnv, createKernel, Route, runConsole, type ListenTarget } from "@projet/framework";
import { globalMiddlewares } from "./http/middlewares.ts";
import { pause } from "./http/pause.ts";
import { registerRoutes } from "./routes.ts";

// L'adresse choisie dans la console remplace HOST et PORT ; tout le reste vient de l'environnement.
const environment = ({ host, port }: ListenTarget) => ({
  ...process.env,
  ...(host === undefined ? {} : { HOST: host }),
  ...(port === undefined ? {} : { PORT: String(port) }),
});

await runConsole({
  input: process.stdin,
  output: process.stdout,
  pause,
  reset: Route.clear,
  create: (target) =>
    createKernel({
      config: configFromEnv(environment(target)),
      routes: registerRoutes,
      middlewares: globalMiddlewares,
    }),
});