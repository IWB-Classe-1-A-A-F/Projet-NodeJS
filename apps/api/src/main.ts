import { ConfigError, stopOnSignals } from "@projet/framework";
import { kernel } from "./kernel.ts";

stopOnSignals(kernel);

try {
  await kernel.start();
  const { host, port } = kernel.address();
  console.log(`API à l'écoute sur http://${host}:${port}`);
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}