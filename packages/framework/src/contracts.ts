// Format d'erreur unique : { "error": { "code", "message", "details"? } } (voir errors.ts).

export { HttpError, isHttpError } from "./errors.ts";
export type { ErrorBody } from "./errors.ts";

/** Réponse produite par un handler ou un middleware. Seul le kernel écrit dans la socket. */
export type Reply = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  /** Nom du sérialiseur à appliquer (« json » par défaut, ouvert à xml/html/text/stream). */
  readonly format: string;
};

export type RouteInfo = {
  readonly name?: string;
  readonly version: string;
};

export type AuthenticatedUser = {
  readonly id: string;
  readonly role: string;
};

export type Context<P = Record<string, string>, B = unknown> = {
  readonly method: string;
  readonly path: string;
  readonly params: P;
  readonly query: ReadonlyMap<string, string>;
  readonly body: B;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly ip: string;
  readonly user?: AuthenticatedUser;
  readonly route?: RouteInfo;
};

export type Handler<P = Record<string, string>, B = unknown> = (
  ctx: Context<P, B>,
) => Promise<Reply>;

/**
 * Un middleware renvoie une Reply : testable comme une simple fonction (faux contexte, faux next).
 * `next(ctx)` transmet un contexte enrichi à la suite (ex. l'utilisateur authentifié).
 */
export type Middleware = (ctx: Context, next: (ctx?: Context) => Promise<Reply>) => Promise<Reply>;

export type FieldError = {
  readonly field: string;
  readonly message: string;
};

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly FieldError[] };

/** Le type de sortie du schéma est le type d'entrée du contrôleur. */
export interface Schema<T> {
  parse(input: unknown): ParseResult<T>;
}

/** Configuration validée au démarrage (clés de .env.example). */
export type AppConfig = {
  readonly nodeEnv: "development" | "production" | "test";
  readonly host: string;
  readonly port: number;
  readonly databaseUrl: string;
  readonly jwtSecret: string;
  readonly jwtTtlSeconds: number;
  readonly bcryptCost: number;
  readonly corsEnabled: boolean;
  readonly corsOrigins: readonly string[];
  readonly uploadDir: string;
  readonly uploadMaxBytes: number;
  readonly uploadAllowedTypes: readonly string[];
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
  readonly compressionMinBytes: number;
  readonly bodyLimitBytes: number;
  readonly apiDefaultVersion: string;
  readonly securityHeaders: Readonly<Record<string, string>>;

};