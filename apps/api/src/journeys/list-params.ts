// Lecture des paramètres de requête de la liste des carnets.
// Rien de ce que le client envoie n'atteint le SQL tel quel :
// - les nombres sont vérifiés, la taille de page est ramenée au maximum (et non rejetée) ;
// - le tri passe par une liste blanche : le client envoie « steps », jamais un nom de colonne .
import { HttpError, type FieldError } from "@projet/framework";

export const PAGE_SIZE = { default: 20, max: 50 } as const;

/** Clé envoyée par le client → colonne (ou alias calculé) réellement triée. */
const SORTS = {
  created: "j.created_at",
  steps: "step_count",
  comments: "comment_count",
} as const;

export type ListParams = {
  readonly limit: number;
  readonly offset: number;
  readonly sortColumn: (typeof SORTS)[keyof typeof SORTS];
  readonly direction: "ASC" | "DESC";
  readonly authorId: number | undefined;
  readonly visibility: "public" | "private" | undefined;
  readonly search: string | undefined;
};

const INTEGER = /^\d+$/;

const isSortKey = (value: string): value is keyof typeof SORTS => Object.hasOwn(SORTS, value);

/** Vérifie les paramètres ; en cas d'erreur, 422 avec le détail champ par champ. */
export const parseListParams = (query: ReadonlyMap<string, string>): ListParams => {
  const errors: FieldError[] = [];

  const integer = (field: string, fallback: number | undefined, min: number): number | undefined => {
    const raw = query.get(field);
    if (raw === undefined) return fallback;
    if (!INTEGER.test(raw) || Number(raw) < min) {
      errors.push({ field, message: `doit être un entier supérieur ou égal à ${min}` });
      return fallback;
    }
    return Number(raw);
  };

  const requestedLimit = integer("limit", PAGE_SIZE.default, 1) ?? PAGE_SIZE.default;
  const offset = integer("offset", 0, 0) ?? 0;
  const authorId = integer("author", undefined, 1);

  const sortKey = query.get("sort") ?? "created";
  if (!isSortKey(sortKey)) errors.push({ field: "sort", message: "doit valoir created, steps ou comments" });

  const order = query.get("order") ?? "desc";
  if (order !== "asc" && order !== "desc") errors.push({ field: "order", message: "doit valoir asc ou desc" });

  const visibility = query.get("visibility");
  if (visibility !== undefined && visibility !== "public" && visibility !== "private") {
    errors.push({ field: "visibility", message: "doit valoir public ou private" });
  }

  if (errors.length > 0) {
    throw new HttpError(422, "VALIDATION_FAILED", "Paramètres de requête invalides", errors);
  }

  const search = query.get("q")?.trim();
  return {
    // une taille au-delà du maximum est ramenée au maximum, pas rejetée.
    limit: Math.min(requestedLimit, PAGE_SIZE.max),
    offset,
    sortColumn: SORTS[isSortKey(sortKey) ? sortKey : "created"],
    direction: order === "asc" ? "ASC" : "DESC",
    authorId,
    visibility: visibility === "public" || visibility === "private" ? visibility : undefined,
    search: search === undefined || search === "" ? undefined : search,
  };
};