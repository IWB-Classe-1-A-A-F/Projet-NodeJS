// Traitement d'une requête : résolution de la route, puis
// middlewares globaux → middlewares des groupes (du plus externe au plus interne) → middlewares
// de la route → contrôleur. Chaque requête produit exactement une Reply ; seule la couche qui
// écrit dans la socket (le kernel) l'envoie.

import type { Context, Handler, Middleware, Reply } from "../contracts.ts";
import { HttpError } from "../errors.ts";
import { createSerialize, type SerializerMap } from "../response/serializers.ts";
import type { Resolution, RouteDefinition, Router } from "../routing/router.ts";
import { compose } from "./compose.ts";
import { errorReply, toErrorReply } from "./error-handler.ts";

export type RequestBase = Omit<Context, "params" | "route" | "user">;

export type DispatcherOptions = {
  readonly router: Router;
  /** Middlewares globaux, dans leur ordre d'enregistrement. */
  readonly middlewares?: readonly Middleware[];
  readonly production: boolean;
  /** Formats de réponse supplémentaires (en plus de json, text, html et xml). */
  readonly serializers?: SerializerMap;
};

/**
 * `failure` : la requête n'a pas pu être lue (corps trop gros, JSON invalide) ; elle traverse les
 * middlewares globaux comme n'importe quelle autre, puis devient cette erreur au format unique.
 */
export type Dispatcher = (request: RequestBase, failure?: HttpError) => Promise<Reply>;

type Plan = {
  readonly context: Context;
  readonly middlewares: readonly Middleware[];
  readonly terminal: Handler;
};

const routeInfo = (route: RouteDefinition): NonNullable<Context["route"]> =>
  route.routeName === undefined
    ? { version: route.version }
    : { name: route.routeName, version: route.version };

const plan = (
  resolution: Resolution,
  request: RequestBase,
  globals: readonly Middleware[],
): Plan => {
  if (resolution.kind === "found") {
    return {
      context: { ...request, params: resolution.params, route: routeInfo(resolution.route) },
      middlewares: [...globals, ...resolution.route.middlewares],
      terminal: resolution.route.handler,
    };
  }

  const context: Context = { ...request, params: {} };
  if (resolution.kind === "not-found") {
    return {
      context,
      middlewares: globals,
      terminal: async () =>
        errorReply(new HttpError(404, "NOT_FOUND", "Ressource introuvable")),
    };
  }

  const { allow } = resolution;
  return {
    context,
    middlewares: globals,
    terminal: async () =>
      errorReply(new HttpError(405, "METHOD_NOT_ALLOWED", "Méthode non autorisée", { allow }), {
        Allow: allow.join(", "),
      }),
  };
};

export const createDispatcher = (options: DispatcherOptions): Dispatcher => {
  const { router, production } = options;
  const globals = options.middlewares ?? [];
  const serialize = createSerialize(options.serializers);

  // Sérialise la réponse ; si la sérialisation échoue, la réponse devient une erreur 500.
  const finalize = (reply: Reply): Reply => {
    try {
      return serialize(reply);
    } catch (error) {
      return serialize(toErrorReply(error, production));
    }
  };

  return async (request, failure) => {
    const { context, middlewares, terminal } =
      failure === undefined
        ? plan(router.resolve(request.method, request.path), request, globals)
        : {
            context: { ...request, params: {} },
            middlewares: globals,
            terminal: async (): Promise<Reply> => {
              throw failure;
            },
          };

    // Une erreur du contrôleur devient une réponse sérialisée : les middlewares (compression,
    // journalisation) la voient passer au retour, comme n'importe quelle autre réponse.
    const guarded: Handler = async (ctx) => {
      try {
        return finalize(await terminal(ctx));
      } catch (error) {
        return finalize(toErrorReply(error, production));
      }
    };

    // Une exception levée par un middleware (avant ou après `next`) est rattrapée ici ; la
    // réponse d'un middleware qui court-circuite la chaîne est sérialisée ici aussi.
    try {
      return finalize(await compose(middlewares, guarded)(context));
    } catch (error) {
      return finalize(toErrorReply(error, production));
    }
  };
};