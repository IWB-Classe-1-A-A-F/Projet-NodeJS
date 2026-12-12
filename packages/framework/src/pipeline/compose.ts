// Pipeline en oignon : chaque middleware reçoit `next`, qui exécute le reste de la chaîne ;
// le contrôle revient ensuite au middleware, qui peut agir sur la réponse.
// - un middleware qui n'appelle pas `next` interrompt la chaîne (sans exception) ;
// - `next` ne peut être appelé qu'une fois : un second appel est une erreur ;
// - la promesse de `next` n'est jamais « perdue » : un middleware qui l'ignore ne provoque pas
//   de rejet non géré.

import type { Handler, Middleware } from "../contracts.ts";

const ignoreRejection = (): void => undefined;

export const compose = (middlewares: readonly Middleware[], handler: Handler): Handler => {
  const [head, ...tail] = middlewares;
  if (head === undefined) return handler;

  const rest = compose(tail, handler);
  return async (ctx) => {
    let called = false;
    return head(ctx, (nextCtx) => {
      if (called) return Promise.reject(new Error("next() appelé plusieurs fois"));
      called = true;

      const pending = rest(nextCtx ?? ctx);
      pending.catch(ignoreRejection);
      return pending;
    });
  };
};