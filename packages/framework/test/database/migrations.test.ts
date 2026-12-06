import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDatabase,
  DatabaseError,
  loadMigrations,
  type Migration,
  type PoolClientLike,
  type PoolLike,
} from "../../src/index.ts";

describe("loadMigrations", () => {
  // Un dossier temporaire neuf par test, supprimé ensuite : aucun test ne dépend d'un autre (§2.10).
  let directory = "";
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "migrations-"));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const write = (name: string, sql: string) => writeFile(join(directory, name), sql);

  it("lit les fichiers .sql triés par nom et ignore les autres", async () => {
    await write("002_b.sql", "SELECT 2;");
    await write("001_a.sql", "SELECT 1;");
    await write("README.md", "# notes");

    expect(await loadMigrations(directory)).toEqual([
      { name: "001_a.sql", sql: "SELECT 1;" },
      { name: "002_b.sql", sql: "SELECT 2;" },
    ]);
  });

  it("renvoie une liste vide pour un dossier sans migration", async () => {
    expect(await loadMigrations(directory)).toEqual([]);
  });

  it.each(["1_a.sql", "001-a.sql", "001_A.sql", "abc_a.sql"])("refuse le nom mal formé %s", async (name) => {
    await write(name, "SELECT 1;");

    await expect(loadMigrations(directory)).rejects.toThrow(`Nom de migration invalide : "${name}"`);
  });

  it("refuse deux migrations avec le même numéro", async () => {
    await write("001_a.sql", "SELECT 1;");
    await write("001_b.sql", "SELECT 2;");

    await expect(loadMigrations(directory)).rejects.toThrow("Deux migrations portent le numéro 001");
  });
});

/** Faux pool : simule schema_migrations et peut faire échouer une migration précise. */
const fakePool = (options: { readonly alreadyApplied?: readonly string[]; readonly failOn?: string } = {}) => {
  const calls: string[] = [];
  const state = { released: 0 };

  const query = async (text: string, values?: unknown[]) => {
    calls.push(values === undefined ? text : `${text} ${JSON.stringify(values)}`);
    if (options.failOn !== undefined && text === options.failOn) {
      throw Object.assign(new Error("syntax error at or near ..."), { code: "42601" });
    }
    const rows = text.startsWith("SELECT name") ? (options.alreadyApplied ?? []).map((name) => ({ name })) : [];
    return { rows, rowCount: rows.length };
  };

  const client: PoolClientLike = { query, release: () => void state.released++ };
  const pool: PoolLike = { query, connect: async () => client, end: async () => undefined };
  return { pool, calls, state };
};

const migrations: readonly Migration[] = [
  { name: "001_a.sql", sql: "CREATE TABLE a (id int);" },
  { name: "002_b.sql", sql: "CREATE TABLE b (id int);" },
];

describe("migrate", () => {
  it("crée la table de suivi puis applique chaque migration dans sa transaction", async () => {
    const { pool, calls, state } = fakePool();

    const applied = await createDatabase(pool).migrate(migrations);

    expect(applied).toEqual(["001_a.sql", "002_b.sql"]);
    expect(calls).toEqual([
      expect.stringContaining("CREATE TABLE IF NOT EXISTS schema_migrations"),
      "SELECT name FROM schema_migrations",
      "BEGIN",
      "CREATE TABLE a (id int);",
      'INSERT INTO schema_migrations (name) VALUES ($1) ["001_a.sql"]',
      "COMMIT",
      "BEGIN",
      "CREATE TABLE b (id int);",
      'INSERT INTO schema_migrations (name) VALUES ($1) ["002_b.sql"]',
      "COMMIT",
    ]);
    expect(state.released).toBe(1);
  });

  it("ne rejoue jamais une migration déjà appliquée", async () => {
    const { pool, calls } = fakePool({ alreadyApplied: ["001_a.sql"] });

    expect(await createDatabase(pool).migrate(migrations)).toEqual(["002_b.sql"]);
    expect(calls).not.toContain("CREATE TABLE a (id int);");
  });

  it("ne fait rien quand tout est déjà appliqué", async () => {
    const { pool, calls } = fakePool({ alreadyApplied: ["001_a.sql", "002_b.sql"] });

    expect(await createDatabase(pool).migrate(migrations)).toEqual([]);
    expect(calls).not.toContain("BEGIN");
  });

  it("annule la migration fautive, s'arrête et libère la connexion", async () => {
    const { pool, calls, state } = fakePool({ failOn: "CREATE TABLE a (id int);" });

    const error: unknown = await createDatabase(pool)
      .migrate(migrations)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DatabaseError);
    expect(error).toMatchObject({ message: "La migration 001_a.sql a échoué", code: "42601" });
    expect(calls.slice(-3)).toEqual(["BEGIN", "CREATE TABLE a (id int);", "ROLLBACK"]);
    expect(calls).not.toContain("CREATE TABLE b (id int);");
    expect(state.released).toBe(1);
  });
});