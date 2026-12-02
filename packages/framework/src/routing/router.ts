// Registre de routes façon Laravel : Route.get("/journeys/{id}", handler).name("journeys.show").
// - routes statiques : table de hachage, coût indépendant du nombre de routes ;
// - routes dynamiques : classées par nombre de segments, la première déclarée qui correspond gagne ;
// - une route statique l'emporte toujours sur une route dynamique de même méthode.

import type { Handler } from "../contracts.ts";
import { compilePattern, type CompiledPattern, type RouteParams } from "./pattern.ts";

export class RouteRegistrationError extends Error {
  constructor(reason: string) {
    super(`Déclaration de route invalide : ${reason}`);
    this.name = "RouteRegistrationError";
  }
}

export class RouteDefinition {
  readonly method: string;
  readonly pattern: CompiledPattern;
  readonly handler: Handler;
  readonly #claim: (name: string, route: RouteDefinition) => void;
  #name: string | undefined;

  constructor(
    method: string,
    pattern: CompiledPattern,
    handler: Handler,
    claim: (name: string, route: RouteDefinition) => void,
  ) {
    this.method = method;
    this.pattern = pattern;
    this.handler = handler;
    this.#claim = claim;
  }

  get routeName(): string | undefined {
    return this.#name;
  }

  /** Nomme la route (nom unique dans tout le registre) ; chaînable. */
  name(value: string): this {
    if (this.#name !== undefined) {
      throw new RouteRegistrationError(
        `la route ${this.method} ${this.pattern.source} porte déjà le nom « ${this.#name} »`,
      );
    }
    this.#claim(value, this);
    this.#name = value;
    return this;
  }
}

export type Resolution =
  | { readonly kind: "found"; readonly route: RouteDefinition; readonly params: RouteParams }
  | { readonly kind: "not-found" }
  | { readonly kind: "method-not-allowed"; readonly allow: readonly string[] };

const segmentCount = (path: string): number => (path === "/" ? 0 : path.split("/").length - 1);

export class Router {
  readonly #routes: RouteDefinition[] = [];
  readonly #shapes = new Set<string>();
  readonly #names = new Map<string, RouteDefinition>();
  readonly #statics = new Map<string, Map<string, RouteDefinition>>();
  readonly #dynamics = new Map<number, RouteDefinition[]>();

  get(path: string, handler: Handler): RouteDefinition {
    return this.#register("GET", path, handler);
  }

  post(path: string, handler: Handler): RouteDefinition {
    return this.#register("POST", path, handler);
  }

  put(path: string, handler: Handler): RouteDefinition {
    return this.#register("PUT", path, handler);
  }

  patch(path: string, handler: Handler): RouteDefinition {
    return this.#register("PATCH", path, handler);
  }

  delete(path: string, handler: Handler): RouteDefinition {
    return this.#register("DELETE", path, handler);
  }

  all(): readonly RouteDefinition[] {
    return [...this.#routes];
  }

  named(name: string): RouteDefinition | undefined {
    return this.#names.get(name);
  }

  /** Vide le registre (utile entre deux tests). */
  clear(): void {
    this.#routes.length = 0;
    this.#shapes.clear();
    this.#names.clear();
    this.#statics.clear();
    this.#dynamics.clear();
  }

  /** `path` est le chemin sans la query string. */
  resolve(method: string, path: string): Resolution {
    const verb = method.toUpperCase();
    const exact = this.#statics.get(path);
    const direct = exact?.get(verb);
    if (direct !== undefined) return { kind: "found", route: direct, params: {} };

    const allowed = new Set(exact?.keys());
    for (const route of this.#dynamics.get(segmentCount(path)) ?? []) {
      const params = route.pattern.match(path);
      if (params === null) continue;
      if (route.method === verb) return { kind: "found", route, params };
      allowed.add(route.method);
    }

    return allowed.size === 0
      ? { kind: "not-found" }
      : { kind: "method-not-allowed", allow: [...allowed].sort() };
  }

  #register(method: string, path: string, handler: Handler): RouteDefinition {
    const pattern = compilePattern(path);
    const shape = `${method} ${pattern.source.replace(/\{[^{}]*\}/g, "{}")}`;
    if (this.#shapes.has(shape)) {
      throw new RouteRegistrationError(`route déjà déclarée : ${method} ${path}`);
    }
    this.#shapes.add(shape);

    const route = new RouteDefinition(method, pattern, handler, (name, owner) =>
      this.#claimName(name, owner),
    );
    this.#routes.push(route);

    if (pattern.isStatic) {
      const methods = this.#statics.get(path) ?? new Map<string, RouteDefinition>();
      methods.set(method, route);
      this.#statics.set(path, methods);
    } else {
      const size = segmentCount(path);
      const bucket = this.#dynamics.get(size) ?? [];
      bucket.push(route);
      this.#dynamics.set(size, bucket);
    }
    return route;
  }

  #claimName(name: string, route: RouteDefinition): void {
    if (name === "") throw new RouteRegistrationError("le nom d'une route ne peut pas être vide");
    if (this.#names.has(name)) {
      throw new RouteRegistrationError(`le nom « ${name} » est déjà utilisé`);
    }
    this.#names.set(name, route);
  }
}

const defaultRouter = new Router();

/** Façade statique sur le registre global de l'application. */
export const Route = {
  get: (path: string, handler: Handler) => defaultRouter.get(path, handler),
  post: (path: string, handler: Handler) => defaultRouter.post(path, handler),
  put: (path: string, handler: Handler) => defaultRouter.put(path, handler),
  patch: (path: string, handler: Handler) => defaultRouter.patch(path, handler),
  delete: (path: string, handler: Handler) => defaultRouter.delete(path, handler),
  all: () => defaultRouter.all(),
  named: (name: string) => defaultRouter.named(name),
  resolve: (method: string, path: string) => defaultRouter.resolve(method, path),
  clear: () => defaultRouter.clear(),
};