// Compilation des motifs de route : "/journeys/{id}", "/files/{name}.json", "/range/{from}-{to}",
// "/files/{path*}" (fin de chemin entière, séparateurs compris).
// Le motif est analysé une seule fois, au démarrage ; la résolution ne fait ensuite que comparer.
// Le motif doit couvrir le chemin en entier (jamais un préfixe) ; une erreur de motif est une
// erreur de programmation : elle est levée au démarrage, avant d'accepter la moindre requête.
// Les littéraux n'utilisent que des caractères sûrs en URL (lettres, chiffres, - . _ ~) : ce que
// le routeur compare et ce que la génération d'URL produit sont ainsi toujours identiques.

export class RoutePatternError extends Error {
  constructor(pattern: string, reason: string) {
    super(`Motif de route invalide « ${pattern} » : ${reason}`);
    this.name = "RoutePatternError";
  }
}

export type RouteParams = Record<string, string>;
export type UrlParams = Readonly<Record<string, string | number>>;

export type FormatFailure = {
  readonly ok: false;
  readonly param: string;
  readonly reason: "manquant" | "vide";
};

export type FormatResult = { readonly ok: true; readonly url: string } | FormatFailure;

export type CompiledPattern = {
  readonly source: string;
  readonly paramNames: readonly string[];
  /** Vrai si le motif ne contient aucun paramètre (résolution directe par table). */
  readonly isStatic: boolean;
  /** Vrai si le dernier segment est un paramètre de fin de chemin « {nom*} ». */
  readonly isCatchAll: boolean;
  /** Renvoie les paramètres décodés, ou null si le chemin ne correspond pas entièrement. */
  match(path: string): RouteParams | null;
  /** Construit l'URL encodée ; chaque valeur reste dans son segment (sauf « {nom*} »). */
  format(params: UrlParams): FormatResult;
};

type Piece = { readonly literal: string } | { readonly param: string };

type LiteralSegment = { readonly kind: "literal"; readonly value: string };
type TemplateSegment = {
  readonly kind: "template";
  readonly pieces: readonly Piece[];
  readonly regex: RegExp;
};
type RestSegment = { readonly kind: "rest"; readonly name: string };
type Segment = LiteralSegment | TemplateSegment | RestSegment;

const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const SAFE_LITERAL = /^[A-Za-z0-9._~-]*$/;

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const decode = (part: string): string | null => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

const parseSegment = (pattern: string, text: string, names: string[]): Segment => {
  if (text === "") throw new RoutePatternError(pattern, "segment vide");

  const parts = text.split(/(\{[^{}]*\})/);
  const pieces: Piece[] = [];
  let source = "";
  let restName: string | undefined;

  for (const [index, part] of parts.entries()) {
    if (index % 2 === 0) {
      if (/[{}]/.test(part)) throw new RoutePatternError(pattern, "accolade non appariée");
      if (!SAFE_LITERAL.test(part)) {
        throw new RoutePatternError(
          pattern,
          `caractère non autorisé dans le littéral « ${part} » (lettres, chiffres, - . _ ~)`,
        );
      }
      if (part === "" && index > 0 && index < parts.length - 1) {
        throw new RoutePatternError(pattern, "deux paramètres doivent être séparés par un littéral");
      }
      source += escapeRegExp(part);
      pieces.push({ literal: part });
      continue;
    }

    const raw = part.slice(1, -1);
    const isRest = raw.endsWith("*");
    const name = isRest ? raw.slice(0, -1) : raw;
    if (!PARAM_NAME.test(name)) {
      throw new RoutePatternError(pattern, `nom de paramètre invalide « ${name} »`);
    }
    if (names.includes(name)) {
      throw new RoutePatternError(pattern, `paramètre « ${name} » en double`);
    }
    names.push(name);

    if (isRest) {
      if (parts.length !== 3 || parts[0] !== "" || parts[2] !== "") {
        throw new RoutePatternError(pattern, `« {${name}*} » doit occuper un segment entier`);
      }
      restName = name;
    }
    pieces.push({ param: name });
    source += `(?<${name}>.+?)`;
  }

  if (restName !== undefined) return { kind: "rest", name: restName };
  return parts.length === 1
    ? { kind: "literal", value: text }
    : { kind: "template", pieces, regex: new RegExp(`^${source}$`, "s") };
};

const matchSegment = (
  segment: LiteralSegment | TemplateSegment,
  value: string,
  params: RouteParams,
): boolean => {
  if (segment.kind === "literal") return segment.value === value;

  const found = segment.regex.exec(value);
  if (found === null) return false;
  Object.assign(params, found.groups);
  return true;
};

const readParam = (params: UrlParams, name: string): string | FormatFailure => {
  const raw = Object.hasOwn(params, name) ? params[name] : undefined;
  if (raw === undefined) return { ok: false, param: name, reason: "manquant" };

  const value = String(raw);
  return value === "" ? { ok: false, param: name, reason: "vide" } : value;
};

const formatSegment = (segment: Segment, params: UrlParams): string | FormatFailure => {
  if (segment.kind === "literal") return segment.value;

  if (segment.kind === "rest") {
    const value = readParam(params, segment.name);
    if (typeof value !== "string") return value;

    const parts = value.split("/");
    return parts.includes("")
      ? { ok: false, param: segment.name, reason: "vide" }
      : parts.map(encodeURIComponent).join("/");
  }

  let out = "";
  for (const piece of segment.pieces) {
    if ("literal" in piece) {
      out += piece.literal;
      continue;
    }
    const value = readParam(params, piece.param);
    if (typeof value !== "string") return value;
    out += encodeURIComponent(value);
  }
  return out;
};

export const compilePattern = (pattern: string): CompiledPattern => {
  if (!pattern.startsWith("/")) {
    throw new RoutePatternError(pattern, "doit commencer par « / »");
  }

  const names: string[] = [];
  const segments: readonly Segment[] =
    pattern === "/"
      ? []
      : pattern
          .slice(1)
          .split("/")
          .map((text) => parseSegment(pattern, text, names));

  const restIndex = segments.findIndex((segment) => segment.kind === "rest");
  if (restIndex !== -1 && restIndex !== segments.length - 1) {
    throw new RoutePatternError(pattern, "un paramètre « {nom*} » doit être le dernier segment");
  }

  return {
    source: pattern,
    paramNames: names,
    isStatic: names.length === 0,
    isCatchAll: restIndex !== -1,
    match(path: string): RouteParams | null {
      if (!path.startsWith("/")) return null;

      const remaining = (path === "/" ? [] : path.slice(1).split("/")).values();
      const params: RouteParams = {};

      for (const segment of segments) {
        const first = remaining.next();
        if (first.done) return null;

        if (segment.kind === "rest") {
          const rest = [first.value, ...remaining];
          const decoded = rest.map(decode);
          if (rest.includes("") || decoded.includes(null)) return null;
          params[segment.name] = decoded.join("/");
          return params;
        }

        const value = decode(first.value);
        if (value === null || !matchSegment(segment, value, params)) return null;
      }

      return remaining.next().done ? params : null;
    },
    format(params: UrlParams): FormatResult {
      const out: string[] = [];
      for (const segment of segments) {
        const part = formatSegment(segment, params);
        if (typeof part !== "string") return part;
        out.push(part);
      }
      return { ok: true, url: `/${out.join("/")}` };
    },
  };
};