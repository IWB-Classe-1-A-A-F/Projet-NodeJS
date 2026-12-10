// En-têtes d'une Reply, comparés sans tenir compte de la casse (« Vary » et « vary » sont le même).

type Headers = Readonly<Record<string, string>>;

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const headerOf = (headers: Headers, name: string): string | undefined =>
  Object.entries(headers).find(([key]) => same(key, name))?.[1];

export const withoutHeader = (headers: Headers, name: string): Headers =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => !same(key, name)));

export const withHeader = (headers: Headers, name: string, value: string): Headers => ({
  ...withoutHeader(headers, name),
  [name]: value,
});

/** Ajoute `value` à l'en-tête Vary, sans doublon. */
export const withVary = (headers: Headers, value: string): Headers => {
  const current = headerOf(headers, "Vary");
  const values = current === undefined ? [] : current.split(",").map((item) => item.trim());
  return values.some((item) => same(item, value)) ? headers : withHeader(headers, "Vary", [...values, value].join(", "));
};
