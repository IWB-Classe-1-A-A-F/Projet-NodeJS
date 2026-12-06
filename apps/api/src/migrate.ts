// Applique les migrations SQL du dossier apps/api/migrations, puis s'arrête.
// Lancement : `npm run migrate` (dev) ou `node dist/migrate.js` (production).
import { fileURLToPath } from "node:url";
import { loadMigrations, openDatabase, validateConfig } from "@projet/framework";
import { config } from "./config.ts";

// Même chemin relatif depuis src/migrate.ts (dev) et dist/migrate.js (production).
const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

try {
  // L'environnement n'est lu que dans config.ts (§2.2) ; on le valide comme le fait le kernel.
  const { databaseUrl } = validateConfig(config);
  const db = openDatabase({ url: databaseUrl });
  try {
    const applied = await db.migrate(await loadMigrations(directory));
    console.log(applied.length === 0 ? "Base déjà à jour." : `Migrations appliquées : ${applied.join(", ")}`);
  } finally {
    await db.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Échec des migrations");
  // Script d'exploitation, jamais exposé au client : on affiche aussi la cause pour le diagnostic.
  if (error instanceof Error && error.cause instanceof Error) console.error(`Cause : ${error.cause.message}`);
  process.exitCode = 1;
}