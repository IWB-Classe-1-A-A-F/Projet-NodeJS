// Liste des carnets , en deux versions :
// - v1 : forme réduite (id, titre, résumé, date de création, nombre d'étapes) ;
// - v2 : forme détaillée (v1 + auteur, couverture, tags, date de modification).
// Le total des résultats est renvoyé avec la page pour permettre une pagination côté client.
import {
  from,
  readRow,
  type AuthenticatedUser,
  type Database,
  type Handler,
  type SelectQuery,
} from "@projet/framework";
import { json } from "../http/reply.ts";
import { parseListParams, type ListParams } from "./list-params.ts";

export type ApiVersion = "v1" | "v2";

/**
 * Ce que la personne a le droit de voir : les carnets publics, plus ses propres carnets privés
 * si elle est connectée (l'utilisateur sera rempli par le middleware d'authentification).
 */
export const visibleTo = (query: SelectQuery, user: AuthenticatedUser | undefined): SelectQuery =>
  user === undefined
    ? query.where("j.visibility", "=", "public")
    : query.whereAny([
        ["j.visibility", "=", "public"],
        ["j.author_id", "=", Number(user.id)],
      ]);

/** Les filtres sont les mêmes pour la page et pour le total, sinon le total serait faux. */
const filtered = (query: SelectQuery, params: ListParams, user: AuthenticatedUser | undefined): SelectQuery => {
  const withAuthor = params.authorId === undefined ? query : query.where("j.author_id", "=", params.authorId);
  const withVisibility =
    params.visibility === undefined ? withAuthor : withAuthor.where("j.visibility", "=", params.visibility);
  const withSearch =
    params.search === undefined
      ? withVisibility
      : withVisibility.whereTextSearch(["j.title", "j.summary"], params.search);
  return visibleTo(withSearch, user);
};

type JourneyRow = {
  readonly id: number;
  readonly title: string;
  readonly summary: string;
  readonly createdAt: Date;
  readonly stepCount: number;
  readonly commentCount: number;
};

type DetailedRow = JourneyRow & {
  readonly authorId: number;
  readonly authorName: string;
  readonly coverPath: string | null;
  readonly updatedAt: Date;
};

const toJourneyRow = (raw: unknown): JourneyRow => {
  const row = readRow(raw);
  return {
    id: row.number("id"),
    title: row.string("title"),
    summary: row.string("summary"),
    createdAt: row.date("created_at"),
    stepCount: row.number("step_count"),
    commentCount: row.number("comment_count"),
  };
};

const toDetailedRow = (raw: unknown): DetailedRow => {
  const row = readRow(raw);
  return {
    ...toJourneyRow(raw),
    authorId: row.number("author_id"),
    authorName: row.string("author_name"),
    coverPath: row.stringOrNull("cover_path"),
    updatedAt: row.date("updated_at"),
  };
};

/** Requête de la page : nombre d'étapes et de commentaires calculés, triée et paginée. */
const pageQuery = (params: ListParams, user: AuthenticatedUser | undefined, version: ApiVersion): SelectQuery => {
  const base = from("journeys", "j")
    .select("j.id", "j.title", "j.summary", "j.created_at")
    // DISTINCT : avec deux LEFT JOIN, chaque étape est répétée pour chaque commentaire.
    .selectAggregate("COUNT", "s.id", "step_count", true)
    .selectAggregate("COUNT", "c.id", "comment_count", true)
    .leftJoin("steps", "s", "s.journey_id", "j.id")
    // La vue exclut les commentaires supprimés : ils ne sont jamais comptés.
    .leftJoin("visible_comments", "c", "c.journey_id", "j.id");

  const shaped =
    version === "v1"
      ? base.groupBy("j.id")
      : base
          .select("j.cover_path", "j.updated_at")
          .selectAs("u.id", "author_id")
          .selectAs("u.display_name", "author_name")
          .join("users", "u", "u.id", "j.author_id")
          .groupBy("j.id", "u.id");

  return (
    filtered(shaped, params, user)
      .orderBy(params.sortColumn, params.direction)
      // Départage stable : deux carnets à égalité gardent toujours le même ordre entre les pages.
      .orderBy("j.id", params.direction)
      .limit(params.limit)
      .offset(params.offset)
  );
};

/** Tags des carnets de la page, en une seule requête (= ANY sur les identifiants). */
const tagsByJourney = async (db: Database, ids: readonly number[]): Promise<ReadonlyMap<number, string[]>> => {
  const rows = await db.all(
    from("journey_tags").select("journey_id", "tag").whereIn("journey_id", ids).orderBy("tag"),
    (raw) => {
      const row = readRow(raw);
      return { journeyId: row.number("journey_id"), tag: row.string("tag") };
    },
  );
  return rows.reduce((map, { journeyId, tag }) => map.set(journeyId, [...(map.get(journeyId) ?? []), tag]), new Map<number, string[]>());
};

const shortForm = (journey: JourneyRow) => ({
  id: journey.id,
  title: journey.title,
  summary: journey.summary,
  createdAt: journey.createdAt.toISOString(),
  stepCount: journey.stepCount,
});

/** GET /journeys : la même ressource, deux formes selon la version de la route. */
export const listJourneys =
  (db: Database, version: ApiVersion): Handler =>
  async (ctx) => {
    const params = parseListParams(ctx.query);
    const total =
      (await db.first(
        filtered(from("journeys", "j").selectAggregate("COUNT", "*", "total"), params, ctx.user),
        (raw) => readRow(raw).number("total"),
      )) ?? 0;
    const pagination = { total, limit: params.limit, offset: params.offset };

    if (version === "v1") {
      const journeys = await db.all(pageQuery(params, ctx.user, "v1"), toJourneyRow);
      return json(200, { data: journeys.map(shortForm), pagination });
    }

    const journeys = await db.all(pageQuery(params, ctx.user, "v2"), toDetailedRow);
    const tags = await tagsByJourney(db, journeys.map((journey) => journey.id));
    return json(200, {
      data: journeys.map((journey) => ({
        ...shortForm(journey),
        commentCount: journey.commentCount,
        author: { id: journey.authorId, displayName: journey.authorName },
        coverPath: journey.coverPath,
        tags: tags.get(journey.id) ?? [],
        updatedAt: journey.updatedAt.toISOString(),
      })),
      pagination,
    });
  };