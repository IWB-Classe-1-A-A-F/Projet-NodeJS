// Registre de routes façon Laravel : Route.get("/journeys/{id}", handler).name("journeys.show").
// - toute route vit dans une version : « /users » déclaré hors groupe versionné est « /v1/users »
//   quand la version par défaut est v1 ; la version est toujours le premier segment du chemin ;
// - routes statiques : table de hachage, coût indépendant du nombre de routes ;
// - routes dynamiques : classées par nombre de segments, la première déclarée qui correspond gagne ;
// - routes de fin de chemin « {nom*} » : essayées en dernier (elles couvrent toutes les longueurs) ;
// - une route statique l'emporte toujours sur une route dynamique de même méthode ;
// - groupes imbriqués : préfixe, middlewares, préfixe de nom, version ;
// - un chemin sans préfixe de version est résolu dans la version par défaut.

import type { Handler, Middleware } from "../contracts.ts";
import {
  compilePattern,
  RoutePatternError,
  type CompiledPattern,
  type RouteParams,
  type UrlParams,
} from "./pattern.ts";

export class RouteRegistrationError extends Error {
  constructor(reason: string) {
    super(`Déclaration de route invalide : ${reason}`);
    this.name = "RouteRegistrationError";
  }
}

export class UrlGenerationError extends Error {
  constructor(reason: string) {
    super(`Génération d'URL impossible : ${reason}`);
    this.name = "UrlGenerationError";
  }
}

const VERSION = /^v\d+$/;

const assertDefaultVersion = (version: string): void => {
  if (!VERSION.test(version)) {
    throw new RouteRegistrationError(
      `version par défaut invalide « ${version} » (attendu : v1, v2...)`,
    );
  }
};

export type RouterOptions = {
  /** Version des routes hors groupe versionné, et version retenue pour un chemin sans préfixe. */
  readonly defaultVersion?: string;
};

export type GroupOptions = {
  readonly prefix?: string;
  readonly middlewares?: readonly Middleware[];
  readonly namePrefix?: string;
  /** Place les routes du groupe sous « /<version> » et leur donne cette version. */
  readonly version?: string;
};

export type RouteScope = {
  readonly prefix: string;
  readonly middlewares: readonly Middleware[];
  readonly namePrefix: string;
  readonly version: string;
  readonly versioned: boolean;
};

export type RouteInit = {
  readonly method: string;
  readonly pattern: CompiledPattern;
  readonly handler: Handler;
  readonly version: string;
  readonly middlewares: readonly Middleware[];
  readonly namePrefix: string;
  readonly claim: (name: string, route: RouteDefinition) => void;
};

export class RouteDefinition {
  readonly method: string;
  readonly pattern: CompiledPattern;
  readonly handler: Handler;
  readonly version: string;
  readonly #namePrefix: string;
  readonly #claim: (name: string, route: RouteDefinition) => void;
  readonly #middlewares: Middleware[];
  #name: string | undefined;

  constructor(init: RouteInit) {
    this.method = init.method;
    this.pattern = init.pattern;
    this.handler = init.handler;
    this.version = init.version;
    this.#namePrefix = init.namePrefix;
    this.#claim = init.claim;
    this.#middlewares = [...init.middlewares];
  }

  get routeName(): string | undefined {
    return this.#name;
  }

  /** Middlewares du groupe (du plus externe au plus interne), puis ceux de la route. */
  get middlewares(): readonly Middleware[] {
    return [...this.#middlewares];
  }

  /** Nomme la route (nom unique dans tout le registre, préfixe de groupe compris) ; chaînable. */
  name(value: string): this {
    if (this.#name !== undefined) {
      throw new RouteRegistrationError(
        `la route ${this.method} ${this.pattern.source} porte déjà le nom « ${this.#name} »`,
      );
    }
    if (value === "") throw new RouteRegistrationError("le nom d'une route ne peut pas être vide");

    const fullName = this.#namePrefix + value;
    this.#claim(fullName, this);
    this.#name = fullName;
    return this;
  }

  /** Ajoute des middlewares propres à cette route (exécutés après ceux du groupe) ; chaînable. */
  middleware(...list: readonly Middleware[]): this {
    this.#middlewares.push(...list);
    return this;
  }
}

export type Resolution =
  | { readonly kind: "found"; readonly route: RouteDefinition; readonly params: RouteParams }
  | { readonly kind: "not-found" }
  | { readonly kind: "method-not-allowed"; readonly allow: readonly string[] };

const segmentCount = (path: string): number => (path === "/" ? 0 : path.split("/").length - 1);

const childScope = (scope: RouteScope, options: GroupOptions): RouteScope => {
  const { prefix = "", middlewares = [], namePrefix = "", version } = options;

  if (prefix !== "" && (!prefix.startsWith("/") || prefix.endsWith("/"))) {
    throw new RouteRegistrationError(
      `préfixe de groupe invalide « ${prefix} » (attendu : « /segment » sans « / » final)`,
    );
  }
  if (version !== undefined) {
    if (!VERSION.test(version)) {
      throw new RouteRegistrationError(`version invalide « ${version} » (attendu : v1, v2...)`);
    }
    if (scope.versioned) {
      throw new RouteRegistrationError(
        `un groupe versionné (${scope.version}) ne peut pas contenir un autre groupe versionné`,
      );
    }
  }

  return {
    prefix: scope.prefix + prefix,
    middlewares: [...scope.middlewares, ...middlewares],
    namePrefix: scope.namePrefix + namePrefix,
    version: version ?? scope.version,
    versioned: scope.versioned || version !== undefined,
  };
};

type Register = (
  method: string,
  path: string,
  handler: Handler,
  scope: RouteScope,
) => RouteDefinition;

/** Déclare des routes dans un périmètre donné (racine ou groupe). */
export class RouteRegistrar {
  readonly #register: Register;
  readonly #scope: RouteScope;

  constructor(register: Register, scope: RouteScope) {
    this.#register = register;
    this.#scope = scope;
  }

  get(path: string, handler: Handler): RouteDefinition {
    return this.#register("GET", path, handler, this.#scope);
  }

  post(path: string, handler: Handler): RouteDefinition {
    return this.#register("POST", path, handler, this.#scope);
  }

  put(path: string, handler: Handler): RouteDefinition {
    return this.#register("PUT", path, handler, this.#scope);
  }

  patch(path: string, handler: Handler): RouteDefinition {
    return this.#register("PATCH", path, handler, this.#scope);
  }

  delete(path: string, handler: Handler): RouteDefinition {
    return this.#register("DELETE", path, handler, this.#scope);
  }

  /** Groupe de routes : préfixe, middlewares, préfixe de nom et version ; imbriquable. */
  group(options: GroupOptions, define: (group: RouteRegistrar) => void): void {
    define(new RouteRegistrar(this.#register, childScope(this.#scope, options)));
  }
}

export class Router {
  #defaultVersion: string;
  #root: RouteRegistrar;
  readonly #routes: RouteDefinition[] = [];
  readonly #shapes = new Set<string>();
  readonly #names = new Map<string, RouteDefinition>();
  readonly #statics = new Map<string, Map<string, RouteDefinition>>();
  readonly #dynamics = new Map<number, RouteDefinition[]>();
  readonly #catchAlls: RouteDefinition[] = [];

  constructor(options: RouterOptions = {}) {
    const defaultVersion = options.defaultVersion ?? "v1";
    assertDefaultVersion(defaultVersion);
    this.#defaultVersion = defaultVersion;
    this.#root = this.#createRoot(defaultVersion);
  }

  /**
   * Change la version par défaut (le kernel applique celle de la configuration). Possible
   * uniquement tant qu'aucune route n'est déclarée : les routes déjà déclarées sont rangées
   * sous la version qui était par défaut au moment de leur déclaration.
   */
  setDefaultVersion(version: string): void {
    assertDefaultVersion(version);
    if (version === this.#defaultVersion) return;
    if (this.#routes.length > 0) {
      throw new RouteRegistrationError(
        "la version par défaut ne peut plus changer : des routes sont déjà déclarées",
      );
    }
    this.#defaultVersion = version;
    this.#root = this.#createRoot(version);
  }

  get(path: string, handler: Handler): RouteDefinition {
    return this.#root.get(path, handler);
  }

  post(path: string, handler: Handler): RouteDefinition {
    return this.#root.post(path, handler);
  }

  put(path: string, handler: Handler): RouteDefinition {
    return this.#root.put(path, handler);
  }

  patch(path: string, handler: Handler): RouteDefinition {
    return this.#root.patch(path, handler);
  }

  delete(path: string, handler: Handler): RouteDefinition {
    return this.#root.delete(path, handler);
  }

  group(options: GroupOptions, define: (group: RouteRegistrar) => void): void {
    this.#root.group(options, define);
  }

  all(): readonly RouteDefinition[] {
    return [...this.#routes];
  }

  named(name: string): RouteDefinition | undefined {
    return this.#names.get(name);
  }

  /** URL (version comprise) d'une route nommée ; erreur nommant la route et le paramètre fautif. */
  url(name: string, params: UrlParams = {}): string {
    const route = this.#names.get(name);
    if (route === undefined) throw new UrlGenerationError(`route « ${name} » inconnue`);

    const built = route.pattern.format(params);
    if (!built.ok) {
      throw new UrlGenerationError(`route « ${name} » : paramètre « ${built.param} » ${built.reason}`);
    }
    return built.url;
  }

  /** Vide le registre (utile entre deux tests). */
  clear(): void {
    this.#routes.length = 0;
    this.#shapes.clear();
    this.#names.clear();
    this.#statics.clear();
    this.#dynamics.clear();
    this.#catchAlls.length = 0;
  }

  /**
   * `path` est le chemin sans la query string. Si rien ne correspond tel quel, le chemin est
   * retenté dans la version par défaut (« /journeys » devient « /v1/journeys »).
   */
  resolve(method: string, path: string): Resolution {
    const direct = this.#lookup(method, path);
    if (direct.kind === "found") return direct;

    const prefixed = path === "/" ? `/${this.#defaultVersion}` : `/${this.#defaultVersion}${path}`;
    const fallback = this.#lookup(method, prefixed);
    if (fallback.kind === "found") return fallback;

    const allow = new Set<string>();
    for (const result of [direct, fallback]) {
      if (result.kind === "method-not-allowed") result.allow.forEach((verb) => allow.add(verb));
    }
    return allow.size === 0
      ? { kind: "not-found" }
      : { kind: "method-not-allowed", allow: [...allow].sort() };
  }

  #createRoot(version: string): RouteRegistrar {
    return new RouteRegistrar(
      (method, path, handler, scope) => this.#register(method, path, handler, scope),
      { prefix: "", middlewares: [], namePrefix: "", version, versioned: false },
    );
  }

  #lookup(method: string, path: string): Resolution {
    const verb = method.toUpperCase();
    const exact = this.#statics.get(path);
    const direct = exact?.get(verb);
    if (direct !== undefined) return { kind: "found", route: direct, params: {} };

    const allowed = new Set(exact?.keys());
    const candidates = (this.#dynamics.get(segmentCount(path)) ?? []).concat(this.#catchAlls);
    for (const route of candidates) {
      const params = route.pattern.match(path);
      if (params === null) continue;
      if (route.method === verb) return { kind: "found", route, params };
      allowed.add(route.method);
    }

    return allowed.size === 0
      ? { kind: "not-found" }
      : { kind: "method-not-allowed", allow: [...allowed].sort() };
  }

  #register(method: string, path: string, handler: Handler, scope: RouteScope): RouteDefinition {
    if (!path.startsWith("/")) throw new RoutePatternError(path, "doit commencer par « / »");

    const tail = path === "/" ? scope.prefix : scope.prefix + path;
    const fullPath = `/${scope.version}${tail}`;
    const pattern = compilePattern(fullPath);
    const shape = `${method} ${pattern.source.replace(/\{[^{}]*?(\*?)\}/g, "{$1}")}`;
    if (this.#shapes.has(shape)) {
      throw new RouteRegistrationError(`route déjà déclarée : ${method} ${fullPath}`);
    }
    this.#shapes.add(shape);

    const route = new RouteDefinition({
      method,
      pattern,
      handler,
      version: scope.version,
      middlewares: scope.middlewares,
      namePrefix: scope.namePrefix,
      claim: (name, owner) => this.#claimName(name, owner),
    });
    this.#routes.push(route);

    if (pattern.isStatic) {
      const methods = this.#statics.get(fullPath) ?? new Map<string, RouteDefinition>();
      methods.set(method, route);
      this.#statics.set(fullPath, methods);
    } else if (pattern.isCatchAll) {
      this.#catchAlls.push(route);
    } else {
      const size = segmentCount(fullPath);
      const bucket = this.#dynamics.get(size) ?? [];
      bucket.push(route);
      this.#dynamics.set(size, bucket);
    }
    return route;
  }

  #claimName(name: string, route: RouteDefinition): void {
    if (this.#names.has(name)) {
      throw new RouteRegistrationError(`le nom « ${name} » est déjà utilisé`);
    }
    this.#names.set(name, route);
  }
}

/** Registre global de l'application, utilisé par la façade `Route` et par le kernel. */
export const appRouter = new Router();

/** Façade statique sur le registre global de l'application. */
export const Route = {
  get: (path: string, handler: Handler) => appRouter.get(path, handler),
  post: (path: string, handler: Handler) => appRouter.post(path, handler),
  put: (path: string, handler: Handler) => appRouter.put(path, handler),
  patch: (path: string, handler: Handler) => appRouter.patch(path, handler),
  delete: (path: string, handler: Handler) => appRouter.delete(path, handler),
  group: (options: GroupOptions, define: (group: RouteRegistrar) => void) =>
    appRouter.group(options, define),
  all: () => appRouter.all(),
  named: (name: string) => appRouter.named(name),
  url: (name: string, params?: UrlParams) => appRouter.url(name, params),
  resolve: (method: string, path: string) => appRouter.resolve(method, path),
  clear: () => appRouter.clear(),
};