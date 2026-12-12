// Règles d'accès aux carnets, partagées par toutes les écritures.
// - Carnet invisible pour la personne (inexistant, ou privé d'une autre) : 404, rien n'est révélé.
// - Carnet visible mais appartenant à une autre personne : 403, accès refusé .
import { from, HttpError, readRow, type AuthenticatedUser, type Executor } from "@projet/framework";
import { visibleTo } from "./list.ts";
import { notFound } from "./show.ts";

/** L'identifiant de l'utilisateur vient du jeton (texte) ; les colonnes de la base sont des entiers. */
export const userId = (user: AuthenticatedUser): number => Number(user.id);

export const forbidden = (): HttpError =>
  new HttpError(403, "FORBIDDEN", "Seule la propriétaire du carnet peut faire cette action");

/** Renvoie l'auteur du carnet s'il est visible par cette personne, sinon lève la 404. */
const visibleAuthor = async (tx: Executor, journeyId: number, user: AuthenticatedUser): Promise<number> => {
  const authorId = await tx.first(
    visibleTo(from("journeys", "j").select("j.author_id").where("j.id", "=", journeyId), user),
    (raw) => readRow(raw).number("author_id"),
  );
  if (authorId === undefined) throw notFound();
  return authorId;
};

/** Le carnet doit pouvoir être lu (pour le commenter, par exemple). */
export const requireReadable = async (tx: Executor, journeyId: number, user: AuthenticatedUser): Promise<number> =>
  visibleAuthor(tx, journeyId, user);

/** Le carnet doit appartenir à la personne connectée. */
export const requireOwned = async (tx: Executor, journeyId: number, user: AuthenticatedUser): Promise<void> => {
  if ((await visibleAuthor(tx, journeyId, user)) !== userId(user)) throw forbidden();
};