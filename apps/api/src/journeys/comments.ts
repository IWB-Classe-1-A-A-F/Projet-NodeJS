// Liste des commentaires d'un carnet : paginée, du plus ancien au plus récent,
// sans les commentaires supprimés , avec le texte échappé pour l'affichage.
// Le carnet doit être accessible en lecture : sinon, la même 404 que pour le détail .
import { from, HttpError, readRow, type Database, type FieldError, type Handler } from "@projet/framework";
import { json } from "../http/reply.ts";
import { visibleTo } from "./list.ts";
import { PAGE_SIZE } from "./list-params.ts";
import { commentCountOf, commentsPage, notFound, parseJourneyId } from "./show.ts";

const INTEGER = /^\d+$/;

/** limit et offset ; une taille au-delà du maximum est ramenée au maximum, pas rejetée . */
const parsePagination = (query: ReadonlyMap<string, string>): { readonly limit: number; readonly offset: number } => {
  const errors: FieldError[] = [];
  const read = (field: string, fallback: number, min: number): number => {
    const raw = query.get(field);
    if (raw === undefined) return fallback;
    if (!INTEGER.test(raw) || Number(raw) < min) {
      errors.push({ field, message: `doit être un entier supérieur ou égal à ${min}` });
      return fallback;
    }
    return Number(raw);
  };

  const limit = read("limit", PAGE_SIZE.default, 1);
  const offset = read("offset", 0, 0);
  if (errors.length > 0) {
    throw new HttpError(422, "VALIDATION_FAILED", "Paramètres de requête invalides", errors);
  }
  return { limit: Math.min(limit, PAGE_SIZE.max), offset };
};

/** GET /journeys/{journeyId}/comments */
export const listComments =
  (db: Database): Handler =>
  async (ctx) => {
    const id = parseJourneyId(ctx.params["journeyId"]);
    const { limit, offset } = parsePagination(ctx.query);

    const visible = await db.first(
      visibleTo(from("journeys", "j").select("j.id").where("j.id", "=", id), ctx.user),
      (raw) => readRow(raw).number("id"),
    );
    if (visible === undefined) throw notFound();

    const [total, comments] = await Promise.all([commentCountOf(db, id), commentsPage(db, id, limit, offset)]);
    return json(200, { data: comments, pagination: { total, limit, offset } });
  };