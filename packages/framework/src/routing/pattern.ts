// Compilation des motifs de route : "/journeys/{id}", "/files/{name}.json", "/range/{from}-{to}".
// Le motif est analysé une seule fois, au démarrage ; la résolution ne fait ensuite que comparer.
// Le motif doit couvrir le chemin en entier (jamais un préfixe) ; une erreur de motif est une
// erreur de programmation : elle est levée au démarrage, avant d'accepter la moindre requête.

export class RoutePatternError extends Error {
  constructor(pattern: string, reason: string) {
    super(`Motif de route invalide « ${pattern} » : ${reason}`);
    this.name = "RoutePatternError";
  }
}

export type RouteParams = Record<string, string>;

export type CompiledPattern = {
  readonly source: string;
  readonly paramNames: readonly string[];
  /** Vrai si le motif ne contient aucun paramètre (résolution directe par table). */
  readonly isStatic: boolean;
  /** Renvoie les paramètres décodés, ou null si le chemin ne correspond pas entièrement. */
  match(path: string): RouteParams | null;
};

type Segment =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "template"; readonly regex: RegExp };

const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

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
  let source = "";

  parts.forEach((part, index) => {
    if (index % 2 === 0) {
      if (/[{}]/.test(part)) throw new RoutePatternError(pattern, "accolade non appariée");
      if (part === "" && index > 0 && index < parts.length - 1) {
        throw new RoutePatternError(pattern, "deux paramètres doivent être séparés par un littéral");
      }
      source += escapeRegExp(part);
      return;
    }

    const name = part.slice(1, -1);
    if (!PARAM_NAME.test(name)) {
      throw new RoutePatternError(pattern, `nom de paramètre invalide « ${name} »`);
    }
    if (names.includes(name)) {
      throw new RoutePatternError(pattern, `paramètre « ${name} » en double`);
    }
    names.push(name);
    source += `(?<${name}>.+?)`;
  });

  return parts.length === 1
    ? { kind: "literal", value: text }
    : { kind: "template", regex: new RegExp(`^${source}$`, "s") };
};

const matchSegment = (segment: Segment, value: string, params: RouteParams): boolean => {
  if (segment.kind === "literal") return segment.value === value;

  const found = segment.regex.exec(value);
  if (found === null) return false;
  Object.assign(params, found.groups);
  return true;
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

  return {
    source: pattern,
    paramNames: names,
    isStatic: names.length === 0,
    match(path: string): RouteParams | null {
      if (!path.startsWith("/")) return null;

      const parts = path === "/" ? [] : path.slice(1).split("/");
      const expected = segments.values();
      const params: RouteParams = {};

      for (const part of parts) {
        const next = expected.next();
        if (next.done) return null;

        const value = decode(part);
        if (value === null || !matchSegment(next.value, value, params)) return null;
      }

      return expected.next().done ? params : null;
    },
  };
};