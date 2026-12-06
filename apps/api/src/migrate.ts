import { fileURLToPath } from "node:url";
import { loadMigrations, openDatabase } from "@projet/framework";


const url = process.env["DATABASE_URL"];
if (url === undefined || url === "") {
  console.error("DATABASE_URL manquante : impossible d'appliquer les migrations.");
  process.exit(1);
}

const directory = fileURLToPath(new URL("../migrations/", import.meta.url));

const db = openDatabase({ url });
try {
  const applied = await db.migrate(await loadMigrations(directory));
  console.log(applied.length === 0 ? "Base déjà à jour." : `Migrations appliquées : ${applied.join(", ")}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Échec des migrations");
  process.exitCode = 1;
} finally {
  await db.close();
}