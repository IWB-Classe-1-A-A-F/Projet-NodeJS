// Détail d'un carnet , en deux versions  :
// - v1 : le carnet, ses étapes triées par position, son auteur et le nombre de commentaires ;
// - v2 : la même chose, plus les tags et la première page des commentaires, en une seule réponse.
// Un carnet inexistant ET un carnet privé d'une autre personne donnent la même 404 :
// on ne révèle jamais l'existence d'une ressource à quelqu'un qui n'y a pas accès .
import { escapeHtml, from, HttpError, readRow, type Database, type Handler } from "@projet/framework";
import { json } from "../http/reply.ts";
import { visibleTo, type ApiVersion } from "./list.ts";

/** Nombre de commentaires inclus dans le détail v2 ; la suite se lit sur la route des commentaires. */
export const COMMENTS_IN_DETAIL = 20;

export const notFound = (): HttpError => new HttpError(404, "NOT_FOUND", "Carnet introuvable");

/** Plus grande valeur d'une colonne `integer` PostgreSQL. */
const MAX_ID = 2_147_483_647;

/** L'identifiant vient de l'URL : ce qui n'est pas un entier entre 1 et MAX_ID ne peut désigner aucun carnet. */
export const parseJourneyId = (raw: string | undefined): number => {
  const id = Number(raw);
  if (raw === undefined || !/^\d+$/.test(raw) || id < 1 || id > MAX_ID) throw notFound();
  return id;
};

/** Une colonne `date` arrive de pg à minuit, heure locale : on relit donc les champs locaux. */
const isoDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const journeyQuery = (id: number) =>
  from("journeys", "j")
    .select("j.id", "j.title", "j.summary", "j.cover_path", "j.visibility", "j.created_at", "j.updated_at")
    .selectAs("u.id", "author_id")
    .selectAs("u.display_name", "author_name")
    .selectAs("u.avatar_path", "author_avatar")
    .join("users", "u", "u.id", "j.author_id")
    .where("j.id", "=", id);

const toJourney = (raw: unknown) => {
  const row = readRow(raw);
  return {
    id: row.number("id"),
    title: row.string("title"),
    summary: row.string("summary"),
    coverPath: row.stringOrNull("cover_path"),
    visibility: row.string("visibility"),
    createdAt: row.date("created_at").toISOString(),
    updatedAt: row.date("updated_at").toISOString(),
    author: {
      id: row.number("author_id"),
      displayName: row.string("author_name"),
      avatarPath: row.stringOrNull("author_avatar"),
    },
  };
};

const stepsOf = (db: Database, journeyId: number) =>
  db.all(
    from("steps")
      .select("id", "title", "description", "photo_path", "position", "step_date")
      .where("journey_id", "=", journeyId)
      .orderBy("position"),
    (raw) => {
      const row = readRow(raw);
      return {
        id: row.number("id"),
        position: row.number("position"),
        title: row.string("title"),
        description: row.string("description"),
        photoPath: row.stringOrNull("photo_path"),
        date: isoDate(row.date("step_date")),
      };
    },
  );

/** La vue visible_comments exclut les commentaires supprimés . */
export const commentCountOf = async (db: Database, journeyId: number): Promise<number> =>
  (await db.first(
    from("visible_comments").selectAggregate("COUNT", "*", "total").where("journey_id", "=", journeyId),
    (raw) => readRow(raw).number("total"),
  )) ?? 0;

const tagsOf = (db: Database, journeyId: number) =>
  db.all(from("journey_tags").select("tag").where("journey_id", "=", journeyId).orderBy("tag"), (raw) =>
    readRow(raw).string("tag"),
  );

/** Une page de commentaires visibles, du plus ancien au plus récent . */
export const commentsPage = (db: Database, journeyId: number, limit: number, offset: number) =>
  db.all(
    from("visible_comments", "c")
      .select("c.id", "c.content", "c.created_at")
      .selectAs("u.id", "author_id")
      .selectAs("u.display_name", "author_name")
      .join("users", "u", "u.id", "c.author_id")
      .where("c.journey_id", "=", journeyId)
      .orderBy("c.created_at", "ASC")
      .orderBy("c.id", "ASC")
      .limit(limit)
      .offset(offset),
    (raw) => {
      const row = readRow(raw);
      const content = row.string("content");
      return {
        id: row.number("id"),
        // Texte brut tel qu'écrit, et version échappée prête pour un affichage HTML.
        content,
        contentHtml: escapeHtml(content),
        createdAt: row.date("created_at").toISOString(),
        author: { id: row.number("author_id"), displayName: row.string("author_name") },
      };
    },
  );

/** GET /journeys/{journeyId} : le même carnet, deux formes selon la version de la route. */
export const showJourney =
  (db: Database, version: ApiVersion): Handler =>
  async (ctx) => {
    const id = parseJourneyId(ctx.params["journeyId"]);
    const journey = await db.first(visibleTo(journeyQuery(id), ctx.user), toJourney);
    if (journey === undefined) throw notFound();

    // Les requêtes suivantes sont indépendantes : elles partent en même temps.
    const [steps, commentCount] = await Promise.all([stepsOf(db, id), commentCountOf(db, id)]);

    if (version === "v1") {
      return json(200, { data: { ...journey, commentCount, steps } });
    }

    const [tags, comments] = await Promise.all([tagsOf(db, id), commentsPage(db, id, COMMENTS_IN_DETAIL, 0)]);
    return json(200, {
      data: {
        ...journey,
        tags,
        steps,
        comments: {
          data: comments,
          pagination: { total: commentCount, limit: COMMENTS_IN_DETAIL, offset: 0 },
        },
      },
    });
  };