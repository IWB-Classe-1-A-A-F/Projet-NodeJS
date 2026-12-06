// Configuration : TOUT ce qui dépend de l'environnement est lu ici, et nulle part ailleurs.
// - `configFromEnv` convertit les variables d'environnement en un objet brut (types « inconnus »),
//   avec des valeurs par défaut sûres ; aucun secret n'a de valeur par défaut ;
// - `validateConfig` vérifie cet objet (le kernel l'appelle au démarrage) et refuse de démarrer
//   en nommant chaque valeur fautive. Les messages ne contiennent jamais la valeur reçue.

import type { AppConfig } from "../contracts.ts";

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Configuration invalide :\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

type ConfigKey = keyof AppConfig;

/** Variable d'environnement de chaque clé de configuration (utilisée dans les messages d'erreur). */
export const ENV_NAMES = {
  nodeEnv: "NODE_ENV",
  host: "HOST",
  port: "PORT",
  databaseUrl: "DATABASE_URL",
  jwtSecret: "JWT_SECRET",
  jwtTtlSeconds: "JWT_TTL_SECONDS",
  bcryptCost: "BCRYPT_COST",
  corsEnabled: "CORS_ENABLED",
  corsOrigins: "CORS_ORIGINS",
  uploadDir: "UPLOAD_DIR",
  uploadMaxBytes: "UPLOAD_MAX_BYTES",
  uploadAllowedTypes: "UPLOAD_ALLOWED_TYPES",
  rateLimitMax: "RATE_LIMIT_MAX",
  rateLimitWindowMs: "RATE_LIMIT_WINDOW_MS",
  compressionMinBytes: "COMPRESSION_MIN_BYTES",
  bodyLimitBytes: "BODY_LIMIT_BYTES",
  securityHeaders: "SECURITY_HEADERS",
  apiDefaultVersion: "API_DEFAULT_VERSION",
} as const satisfies Record<ConfigKey, string>;

export const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

export type Environment = Readonly<Record<string, string | undefined>>;

const present = (value: string | undefined): string | undefined =>
  value === undefined || value === "" ? undefined : value;

const textOr = (value: string | undefined, fallback: string): string => present(value) ?? fallback;

const numberOr = (value: string | undefined, fallback: number): number => {
  const text = present(value);
  return text === undefined ? fallback : Number(text);
};

/** Renvoie un booléen, ou le texte reçu tel quel s'il n'est ni « true » ni « false » (rejeté ensuite). */
const flagOr = (value: string | undefined, fallback: boolean): unknown => {
  const text = present(value);
  if (text === undefined) return fallback;
  if (text === "true") return true;
  return text === "false" ? false : text;
};

const listOr = (value: string | undefined, fallback: readonly string[]): readonly string[] => {
  const text = present(value);
  return text === undefined
    ? fallback
    : text
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
};

/** Renvoie le JSON analysé, ou le texte reçu tel quel s'il n'est pas du JSON (rejeté ensuite). */
const jsonOr = (value: string | undefined, fallback: unknown): unknown => {
  const text = present(value);
  if (text === undefined) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** Seul endroit où l'environnement est lu : l'application passe `process.env` une seule fois. */
export const configFromEnv = (env: Environment): Record<string, unknown> => ({
  nodeEnv: textOr(env["NODE_ENV"], "production"),
  host: textOr(env["HOST"], "0.0.0.0"),
  port: numberOr(env["PORT"], 8000),
  databaseUrl: present(env["DATABASE_URL"]),
  jwtSecret: present(env["JWT_SECRET"]),
  jwtTtlSeconds: numberOr(env["JWT_TTL_SECONDS"], 3600),
  bcryptCost: numberOr(env["BCRYPT_COST"], 12),
  corsEnabled: flagOr(env["CORS_ENABLED"], false),
  corsOrigins: listOr(env["CORS_ORIGINS"], []),
  uploadDir: textOr(env["UPLOAD_DIR"], "./storage/uploads"),
  uploadMaxBytes: numberOr(env["UPLOAD_MAX_BYTES"], 5 * 1024 * 1024),
  uploadAllowedTypes: listOr(env["UPLOAD_ALLOWED_TYPES"], ["image/jpeg", "image/png", "image/webp"]),
  rateLimitMax: numberOr(env["RATE_LIMIT_MAX"], 100),
  rateLimitWindowMs: numberOr(env["RATE_LIMIT_WINDOW_MS"], 60_000),
  compressionMinBytes: numberOr(env["COMPRESSION_MIN_BYTES"], 1024),
  bodyLimitBytes: numberOr(env["BODY_LIMIT_BYTES"], 1024 * 1024),
  securityHeaders: jsonOr(env["SECURITY_HEADERS"], DEFAULT_SECURITY_HEADERS),
  apiDefaultVersion: textOr(env["API_DEFAULT_VERSION"], "v1"),
});

type Parsed<T> = { readonly value: T } | { readonly problem: string };
type Check<T> = (value: unknown) => Parsed<T>;

const ok = <T>(value: T): Parsed<T> => ({ value });
const bad = (problem: string): Parsed<never> => ({ problem });

const text =
  (minLength: number): Check<string> =>
  (value) => {
    if (value === undefined || value === "") return bad("est requis");
    if (typeof value !== "string") return bad("doit être un texte");
    return value.length < minLength ? bad(`doit contenir au moins ${minLength} caractères`) : ok(value);
  };

const matching =
  (pattern: RegExp, expected: string): Check<string> =>
  (value) => {
    const result = text(1)(value);
    if ("problem" in result) return result;
    return pattern.test(result.value) ? result : bad(`doit être ${expected}`);
  };

const integer =
  (min: number, max: number): Check<number> =>
  (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
      ? ok(value)
      : bad(`doit être un entier entre ${min} et ${max}`);

const flag: Check<boolean> = (value) =>
  typeof value === "boolean" ? ok(value) : bad("doit valoir true ou false");

const oneOf =
  <T extends string>(allowed: readonly T[]): Check<T> =>
  (value) => {
    const found = allowed.find((candidate) => candidate === value);
    return found === undefined ? bad(`doit valoir ${allowed.join(", ")}`) : ok(found);
  };

const stringList =
  (itemPattern: RegExp | undefined, expected: string): Check<readonly string[]> =>
  (value) => {
    if (!Array.isArray(value)) return bad("doit être une liste de textes");
    const items = value.filter((item): item is string => typeof item === "string" && item !== "");
    if (items.length !== value.length) return bad("doit être une liste de textes non vides");
    return items.every((item) => itemPattern === undefined || itemPattern.test(item))
      ? ok(items)
      : bad(`contient une valeur invalide (attendu : ${expected})`);
  };

const HEADER_NAME = /^[A-Za-z0-9-]+$/;

const headers: Check<Readonly<Record<string, string>>> = (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return bad("doit être un objet JSON { \"En-tête\": \"valeur\" }");
  }
  const result: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(value)) {
    if (!HEADER_NAME.test(name) || typeof headerValue !== "string" || /[\r\n]/.test(headerValue)) {
      return bad("contient un en-tête invalide");
    }
    result[name] = headerValue;
  }
  return ok(result);
};

const ORIGIN = /^(\*|https?:\/\/[^/\s]+)$/;
const MIME_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/i;

/** Vérifie la configuration brute et renvoie une configuration typée, ou lève `ConfigError`. */
export const validateConfig = (raw: unknown): AppConfig => {
  const record: Record<string, unknown> =
    typeof raw === "object" && raw !== null ? Object.fromEntries(Object.entries(raw)) : {};
  const problems: string[] = [];

  const take = <T>(key: ConfigKey, check: Check<T>, fallback: T): T => {
    const result = check(record[key]);
    if ("problem" in result) {
      problems.push(`${ENV_NAMES[key]} ${result.problem}`);
      return fallback;
    }
    return result.value;
  };

  const config: AppConfig = {
    nodeEnv: take("nodeEnv", oneOf(["development", "production", "test"]), "production"),
    host: take("host", text(1), ""),
    port: take("port", integer(0, 65535), 0),
    databaseUrl: take(
      "databaseUrl",
      matching(/^postgres(ql)?:\/\//, "une URL postgres://..."),
      "",
    ),
    jwtSecret: take("jwtSecret", text(32), ""),
    jwtTtlSeconds: take("jwtTtlSeconds", integer(1, 31_536_000), 0),
    bcryptCost: take("bcryptCost", integer(4, 31), 0),
    corsEnabled: take("corsEnabled", flag, false),
    corsOrigins: take("corsOrigins", stringList(ORIGIN, "* ou http(s)://hôte"), []),
    uploadDir: take("uploadDir", text(1), ""),
    uploadMaxBytes: take("uploadMaxBytes", integer(1, Number.MAX_SAFE_INTEGER), 0),
    uploadAllowedTypes: take("uploadAllowedTypes", stringList(MIME_TYPE, "type/sous-type"), []),
    rateLimitMax: take("rateLimitMax", integer(1, Number.MAX_SAFE_INTEGER), 0),
    rateLimitWindowMs: take("rateLimitWindowMs", integer(1, Number.MAX_SAFE_INTEGER), 0),
    compressionMinBytes: take("compressionMinBytes", integer(0, Number.MAX_SAFE_INTEGER), 0),
    bodyLimitBytes: take("bodyLimitBytes", integer(1, Number.MAX_SAFE_INTEGER), 0),
    securityHeaders: take("securityHeaders", headers, {}),
    apiDefaultVersion: take("apiDefaultVersion", matching(/^v\d+$/, "une version (v1, v2...)"), ""),
  };

  if (config.corsEnabled && config.corsOrigins.length === 0) {
    problems.push(
      `${ENV_NAMES.corsOrigins} doit lister au moins une origine quand ${ENV_NAMES.corsEnabled} vaut true`,
    );
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
};