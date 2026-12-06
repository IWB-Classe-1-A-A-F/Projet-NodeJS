import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PoolLike } from "./database.ts";
import { DatabaseError, pgCode, readRow } from "./rows.ts";

/**
 * Une migration : un fichier SQL écrit par les développeurs et versionné dans le dépôt.
 */
export type Migration = {
  readonly name: string;
  readonly sql: string;
};

// "001_create_users.sql" : trois chiffres pour l'ordre, puis un nom en minuscules.
const MIGRATION_NAME = /^\d{3}_[a-z0-9_]+\.sql$/;

/** Lit les fichiers .sql d'un dossier, triés par nom. Refuse un nom mal formé ou un numéro en double. */
export const loadMigrations = async (directory: string): Promise<readonly Migration[]> => {
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();

  const invalid = files.find((file) => !MIGRATION_NAME.test(file));
  if (invalid !== undefined) {
    throw new DatabaseError(`Nom de migration invalide : "${invalid}" (attendu : 001_description.sql)`);
  }

  const numbers = files.map((file) => file.slice(0, 3));
  const duplicate = numbers.find((number, index) => numbers.indexOf(number) !== index);
  if (duplicate !== undefined) {
    throw new DatabaseError(`Deux migrations portent le numéro ${duplicate}`);
  }

  return Promise.all(
    files.map(async (name) => ({ name, sql: await readFile(join(directory, name), "utf8") })),
  );
};

/**
 * Applique les migrations qui ne l'ont pas encore été, dans l'ordre.
 * Chacune passe dans sa propre transaction : si elle échoue, rien n'est appliqué et on s'arrête.
 * Renvoie les noms des migrations appliquées pendant cet appel.
 */
export const runMigrations = async (pool: PoolLike, migrations: readonly Migration[]): Promise<readonly string[]> => {
  const client = await pool.connect();
  try {
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const { rows } = await client.query("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((row) => readRow(row).string("name")));
    const pending = migrations.filter((migration) => !applied.has(migration.name));

    // Une migration après l'autre, jamais en parallèle : l'ordre compte.
    await pending.reduce(async (previous, migration) => {
      await previous;
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [migration.name]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new DatabaseError(`La migration ${migration.name} a échoué`, pgCode(error), { cause: error });
      }
    }, Promise.resolve());

    return pending.map((migration) => migration.name);
  } finally {
    client.release();
  }
};