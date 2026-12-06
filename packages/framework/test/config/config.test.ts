import { describe, expect, it } from "vitest";
import {
  ConfigError,
  configFromEnv,
  DEFAULT_SECURITY_HEADERS,
  ENV_NAMES,
  validateConfig,
} from "../../src/index.ts";

const SECRET = "s".repeat(40);
const minimalEnv = {
  DATABASE_URL: "postgres://carnet:motdepasse@db:5432/carnet",
  JWT_SECRET: SECRET,
};

const problemsOf = (raw: unknown): readonly string[] => {
  try {
    validateConfig(raw);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  throw new Error("la configuration aurait dû être refusée");
};

describe("configFromEnv", () => {
  it("applique des valeurs par défaut sûres, sans jamais en donner aux secrets", () => {
    const raw = configFromEnv({});

    expect(raw["databaseUrl"]).toBeUndefined();
    expect(raw["jwtSecret"]).toBeUndefined();
    expect(raw).toMatchObject({
      nodeEnv: "production",
      host: "0.0.0.0",
      port: 8000,
      corsEnabled: false,
      corsOrigins: [],
      apiDefaultVersion: "v1",
      securityHeaders: DEFAULT_SECURITY_HEADERS,
    });
  });

  it("convertit les variables d'environnement", () => {
    const raw = configFromEnv({
      ...minimalEnv,
      NODE_ENV: "development",
      HOST: "127.0.0.1",
      PORT: "3000",
      JWT_TTL_SECONDS: "60",
      BCRYPT_COST: "10",
      CORS_ENABLED: "true",
      CORS_ORIGINS: " http://a.test , http://b.test ,, ",
      UPLOAD_DIR: "/data/uploads",
      UPLOAD_MAX_BYTES: "1000",
      UPLOAD_ALLOWED_TYPES: "image/png",
      RATE_LIMIT_MAX: "5",
      RATE_LIMIT_WINDOW_MS: "1000",
      COMPRESSION_MIN_BYTES: "10",
      BODY_LIMIT_BYTES: "2000",
      SECURITY_HEADERS: '{"X-Test":"1"}',
      API_DEFAULT_VERSION: "v2",
    });

    expect(validateConfig(raw)).toEqual({
      nodeEnv: "development",
      host: "127.0.0.1",
      port: 3000,
      databaseUrl: minimalEnv.DATABASE_URL,
      jwtSecret: SECRET,
      jwtTtlSeconds: 60,
      bcryptCost: 10,
      corsEnabled: true,
      corsOrigins: ["http://a.test", "http://b.test"],
      uploadDir: "/data/uploads",
      uploadMaxBytes: 1000,
      uploadAllowedTypes: ["image/png"],
      rateLimitMax: 5,
      rateLimitWindowMs: 1000,
      compressionMinBytes: 10,
      bodyLimitBytes: 2000,
      securityHeaders: { "X-Test": "1" },
      apiDefaultVersion: "v2",
    });
  });

  it("traite une variable vide comme absente", () => {
    expect(configFromEnv({ PORT: "", HOST: "", CORS_ORIGINS: "" })).toMatchObject({
      port: 8000,
      host: "0.0.0.0",
      corsOrigins: [],
    });
  });

  it("garde une valeur illisible telle quelle pour que la validation la nomme", () => {
    const raw = configFromEnv({ ...minimalEnv, PORT: "abc", CORS_ENABLED: "peut-être", SECURITY_HEADERS: "{" });

    expect(raw["port"]).toBeNaN();
    expect(raw["corsEnabled"]).toBe("peut-être");
    expect(raw["securityHeaders"]).toBe("{");
  });

  it("lit false", () => {
    expect(configFromEnv({ CORS_ENABLED: "false" })["corsEnabled"]).toBe(false);
  });
});

describe("validateConfig : démarrage refusé en nommant la valeur fautive", () => {
  it("accepte la configuration par défaut complétée par les deux secrets", () => {
    const config = validateConfig(configFromEnv(minimalEnv));

    expect(config.nodeEnv).toBe("production");
    expect(config.jwtSecret).toBe(SECRET);
  });

  it("nomme les secrets absents", () => {
    expect(problemsOf(configFromEnv({}))).toEqual([
      "DATABASE_URL est requis",
      "JWT_SECRET est requis",
    ]);
  });

  it("rejette un secret trop court sans jamais l'afficher", () => {
    const raw = configFromEnv({ ...minimalEnv, JWT_SECRET: "court" });

    expect(problemsOf(raw)).toEqual(["JWT_SECRET doit contenir au moins 32 caractères"]);
    expect(() => validateConfig(raw)).toThrow(/JWT_SECRET/);
    expect(() => validateConfig(raw)).not.toThrow(/court/);
  });

  it("rejette une URL de base qui n'est pas PostgreSQL", () => {
    expect(problemsOf(configFromEnv({ ...minimalEnv, DATABASE_URL: "mysql://u:p@h/db" }))).toEqual([
      "DATABASE_URL doit être une URL postgres://...",
    ]);
  });

  it("rejette les valeurs numériques hors bornes ou illisibles", () => {
    const problems = problemsOf(
      configFromEnv({
        ...minimalEnv,
        PORT: "abc",
        BCRYPT_COST: "3",
        JWT_TTL_SECONDS: "0",
        RATE_LIMIT_MAX: "-1",
      }),
    );

    expect(problems).toEqual([
      "PORT doit être un entier entre 0 et 65535",
      "JWT_TTL_SECONDS doit être un entier entre 1 et 31536000",
      "BCRYPT_COST doit être un entier entre 4 et 31",
      `RATE_LIMIT_MAX doit être un entier entre 1 et ${Number.MAX_SAFE_INTEGER}`,
    ]);
  });

  it("rejette un environnement, un booléen et une version invalides", () => {
    expect(
      problemsOf(
        configFromEnv({
          ...minimalEnv,
          NODE_ENV: "staging",
          CORS_ENABLED: "peut-être",
          API_DEFAULT_VERSION: "1",
        }),
      ),
    ).toEqual([
      "NODE_ENV doit valoir development, production, test",
      "CORS_ENABLED doit valoir true ou false",
      "API_DEFAULT_VERSION doit être une version (v1, v2...)",
    ]);
  });

  it("exige au moins une origine quand le CORS est actif, et des origines valides", () => {
    expect(problemsOf(configFromEnv({ ...minimalEnv, CORS_ENABLED: "true" }))).toEqual([
      "CORS_ORIGINS doit lister au moins une origine quand CORS_ENABLED vaut true",
    ]);
    expect(problemsOf(configFromEnv({ ...minimalEnv, CORS_ORIGINS: "localhost" }))).toEqual([
      "CORS_ORIGINS contient une valeur invalide (attendu : * ou http(s)://hôte)",
    ]);
    expect(validateConfig(configFromEnv({ ...minimalEnv, CORS_ENABLED: "true", CORS_ORIGINS: "*" })).corsOrigins).toEqual(["*"]);
  });

  it("rejette un type de fichier invalide", () => {
    expect(problemsOf(configFromEnv({ ...minimalEnv, UPLOAD_ALLOWED_TYPES: "png" }))).toEqual([
      "UPLOAD_ALLOWED_TYPES contient une valeur invalide (attendu : type/sous-type)",
    ]);
  });

  it("rejette des en-têtes de sécurité invalides (JSON illisible, CRLF, nom incorrect)", () => {
    for (const value of ["{", "[1]", '{"X-A":1}', '{"X-A":"a\\nb"}', '{"X A":"1"}']) {
      expect(problemsOf(configFromEnv({ ...minimalEnv, SECURITY_HEADERS: value }))).toHaveLength(1);
    }
  });

  it("rejette une liste mal formée venant d'une configuration brute", () => {
    const base = configFromEnv(minimalEnv);

    expect(problemsOf({ ...base, corsOrigins: "http://a.test" })).toEqual([
      "CORS_ORIGINS doit être une liste de textes",
    ]);
    expect(problemsOf({ ...base, uploadAllowedTypes: ["image/png", 3] })).toEqual([
      "UPLOAD_ALLOWED_TYPES doit être une liste de textes non vides",
    ]);
    expect(problemsOf({ ...base, host: 12 })).toEqual(["HOST doit être un texte"]);
  });

  it("rassemble tous les problèmes dans une seule erreur lisible", () => {
    try {
      validateConfig(configFromEnv({ PORT: "abc" }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).message).toBe(
        "Configuration invalide :\n- PORT doit être un entier entre 0 et 65535\n- DATABASE_URL est requis\n- JWT_SECRET est requis",
      );
      expect((error as ConfigError).name).toBe("ConfigError");
    }
  });

  it("refuse une configuration qui n'est pas un objet", () => {
    expect(problemsOf(null)).toContain("DATABASE_URL est requis");
    expect(problemsOf("x")).toContain("JWT_SECRET est requis");
  });

  it("chaque clé de configuration a sa variable d'environnement", () => {
    expect(Object.keys(ENV_NAMES)).toHaveLength(18);
  });
});