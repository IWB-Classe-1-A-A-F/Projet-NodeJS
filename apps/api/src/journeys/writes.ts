// Écritures du métier des carnets . Ces fonctions reçoivent des données DÉJÀ validées
// (le validateur de la partie B s'en chargera dans les routes) et l'utilisateur authentifié :
// l'auteur ou la propriétaire n'est jamais lu depuis le corps de la requête.
// Toute opération en plusieurs requêtes passe par une transaction : tout ou rien.
import {
  DatabaseError,
  deleteFrom,
  from,
  HttpError,
  insertInto,
  PG_ERROR,
  readRow,
  update,
  type AuthenticatedUser,
  type Database,
  type Executor,
} from "@projet/framework";
import { requireOwned, requireReadable, userId, forbidden } from "./access.ts";

export type Visibility = "public" | "private";

export type NewJourney = {
  readonly title: string;
  readonly summary: string;
  readonly visibility: Visibility;
  readonly coverPath?: string | undefined;
  readonly tags?: readonly string[] | undefined;
};

/** Champs absents (undefined) = inchangés. `coverPath: null` retire la couverture. */
export type JourneyChanges = {
  readonly title?: string | undefined;
  readonly summary?: string | undefined;
  readonly visibility?: Visibility | undefined;
  readonly coverPath?: string | null | undefined;
  readonly tags?: readonly string[] | undefined;
};

export type NewStep = {
  readonly title: string;
  readonly description: string;
  /** Format AAAA-MM-JJ. */
  readonly date: string;
  readonly photoPath?: string | undefined;
  /** Position voulue ; absente = à la fin. Les étapes suivantes sont décalées. */
  readonly position?: number | undefined;
};

const idOf = (raw: unknown): number => readRow(raw).number("id");

/** Tags propres : sans espaces autour, en minuscules, sans doublon ni tag vide. */
const cleanTags = (tags: readonly string[]): readonly string[] => [
  ...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== "")),
];

const replaceTags = async (tx: Executor, journeyId: number, tags: readonly string[]): Promise<void> => {
  await tx.run(deleteFrom("journey_tags").where("journey_id", "=", journeyId));
  for (const tag of cleanTags(tags)) {
    await tx.run(insertInto("journey_tags").values({ journey_id: journeyId, tag }));
  }
};

/** Deux réordonnancements simultanés du même carnet : le second échoue au COMMIT (contrainte d'unicité). */
const conflictOnDuplicate = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DatabaseError && error.code === PG_ERROR.uniqueViolation) {
      throw new HttpError(409, "CONFLICT", "Le carnet a été modifié en même temps, réessayez");
    }
    throw error;
  }
};

// ------------------------------------------------------------------ Carnets

/** Crée un carnet appartenant à la personne connectée ; renvoie son identifiant. */
export const createJourney = (db: Database, user: AuthenticatedUser, input: NewJourney): Promise<number> =>
  db.transaction(async (tx) => {
    const id = await tx.first(
      insertInto("journeys")
        .values({
          author_id: userId(user),
          title: input.title,
          summary: input.summary,
          visibility: input.visibility,
          cover_path: input.coverPath,
        })
        .returning("id"),
      idOf,
    );
    if (id === undefined) throw new DatabaseError("Le carnet n'a pas été créé");
    await replaceTags(tx, id, input.tags ?? []);
    return id;
  });

/** Modifie un carnet de la personne connectée ; les tags fournis remplacent les anciens. */
export const updateJourney = (
  db: Database,
  user: AuthenticatedUser,
  journeyId: number,
  changes: JourneyChanges,
): Promise<void> =>
  db.transaction(async (tx) => {
    await requireOwned(tx, journeyId, user);
    const columns = {
      title: changes.title,
      summary: changes.summary,
      visibility: changes.visibility,
      cover_path: changes.coverPath,
    };
    if (Object.values(columns).some((value) => value !== undefined)) {
      await tx.run(update("journeys").set(columns).where("id", "=", journeyId));
    }
    if (changes.tags !== undefined) await replaceTags(tx, journeyId, changes.tags);
  });

/**
 * Supprime un carnet de la personne connectée, avec ses étapes, tags et commentaires (ON DELETE CASCADE).
 * Suppression réelle : ne demande une suppression logique que lorsque l'historique a un sens,
 * comme pour un commentaire resté attaché à un carnet qui, lui, existe encore.
 */
export const deleteJourney = (db: Database, user: AuthenticatedUser, journeyId: number): Promise<void> =>
  db.transaction(async (tx) => {
    await requireOwned(tx, journeyId, user);
    await tx.run(deleteFrom("journeys").where("id", "=", journeyId));
  });

// ------------------------------------------------------------------ Étapes

/** Identifiants des étapes, dans l'ordre de leur position. */
const orderedStepIds = (tx: Executor, journeyId: number): Promise<readonly number[]> =>
  tx.all(from("steps").select("id").where("journey_id", "=", journeyId).orderBy("position"), idOf);

/** Une position voulue hors limites est ramenée dans [1, max]. */
const clamp = (position: number, max: number): number => Math.min(Math.max(Math.trunc(position), 1), max);

/** Position actuelle de chaque étape : la première de la liste est en 1, la suivante en 2... */
const positionsOf = (ids: readonly number[]): Map<number, number> =>
  new Map(ids.map((id, index) => [id, index + 1]));

/**
 * Donne à chaque étape sa position dans `order` (1, 2, 3...), en ne mettant à jour que celles
 * dont la position change. Pendant la transaction deux étapes peuvent avoir la même position :
 * la contrainte est DEFERRABLE et n'est vérifiée qu'au COMMIT (voir la migration 003).
 */
const applyOrder = async (
  tx: Executor,
  current: ReadonlyMap<number, number>,
  order: readonly number[],
): Promise<void> => {
  for (const [index, stepId] of order.entries()) {
    if (current.get(stepId) !== index + 1) {
      await tx.run(update("steps").set({ position: index + 1 }).where("id", "=", stepId));
    }
  }
};

/** Ajoute une étape à un carnet de la personne connectée ; renvoie son identifiant. */
export const addStep = (db: Database, user: AuthenticatedUser, journeyId: number, input: NewStep): Promise<number> =>
  conflictOnDuplicate(() =>
    db.transaction(async (tx) => {
      await requireOwned(tx, journeyId, user);
      const before = await orderedStepIds(tx, journeyId);
      const position = clamp(input.position ?? before.length + 1, before.length + 1);

      const id = await tx.first(
        insertInto("steps")
          .values({
            journey_id: journeyId,
            title: input.title,
            description: input.description,
            step_date: input.date,
            photo_path: input.photoPath,
            position,
          })
          .returning("id"),
        idOf,
      );
      if (id === undefined) throw new DatabaseError("L'étape n'a pas été créée");

      // La nouvelle étape prend sa place ; celles qui étaient à partir de là reculent d'un rang.
      const current = positionsOf(before).set(id, position);
      await applyOrder(tx, current, [...before.slice(0, position - 1), id, ...before.slice(position - 1)]);
      return id;
    }),
  );

/** Déplace une étape à une nouvelle position ; les autres se décalent. */
export const moveStep = (
  db: Database,
  user: AuthenticatedUser,
  journeyId: number,
  stepId: number,
  newPosition: number,
): Promise<void> =>
  conflictOnDuplicate(() =>
    db.transaction(async (tx) => {
      await requireOwned(tx, journeyId, user);
      const before = await orderedStepIds(tx, journeyId);
      if (!before.includes(stepId)) throw new HttpError(404, "NOT_FOUND", "Étape introuvable");

      const others = before.filter((id) => id !== stepId);
      const target = clamp(newPosition, before.length);
      await applyOrder(tx, positionsOf(before), [...others.slice(0, target - 1), stepId, ...others.slice(target - 1)]);
    }),
  );

// ------------------------------------------------------------------ Commentaires

/** Commente un carnet lisible par la personne connectée ; renvoie l'identifiant du commentaire. */
export const addComment = (db: Database, user: AuthenticatedUser, journeyId: number, content: string): Promise<number> =>
  db.transaction(async (tx) => {
    await requireReadable(tx, journeyId, user);
    const id = await tx.first(
      insertInto("comments").values({ journey_id: journeyId, author_id: userId(user), content }).returning("id"),
      idOf,
    );
    if (id === undefined) throw new DatabaseError("Le commentaire n'a pas été créé");
    return id;
  });

/**
 * Suppression logique d'un commentaire : il reste attaché au carnet, mais n'apparaît plus.
 * Autorisé à l'auteur du commentaire, à la propriétaire du carnet et à un administrateur.
 */
export const deleteComment = (
  db: Database,
  user: AuthenticatedUser,
  journeyId: number,
  commentId: number,
): Promise<void> =>
  db.transaction(async (tx) => {
    const journeyAuthor = await requireReadable(tx, journeyId, user);
    const commentAuthor = await tx.first(
      from("comments")
        .select("author_id")
        .where("id", "=", commentId)
        .where("journey_id", "=", journeyId)
        .whereNull("deleted_at"),
      (raw) => readRow(raw).number("author_id"),
    );
    if (commentAuthor === undefined) throw new HttpError(404, "NOT_FOUND", "Commentaire introuvable");

    const me = userId(user);
    if (me !== commentAuthor && me !== journeyAuthor && user.role !== "admin") throw forbidden();

    await tx.run(update("comments").set({ deleted_at: new Date() }).where("id", "=", commentId));
  });