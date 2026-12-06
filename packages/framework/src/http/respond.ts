// Écriture d'une Reply dans la réponse Node. C'est le seul endroit qui écrit dans la socket,
// et une réponse n'est écrite qu'une seule fois.

import type { Reply } from "../contracts.ts";

export type ReplyTarget = {
  readonly headersSent: boolean;
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  writeHead(status: number, headers: Readonly<Record<string, string>>): unknown;
  write(chunk: string | Uint8Array): boolean;
  end(chunk?: string | Uint8Array): unknown;
  destroy(): unknown;
  once(event: "drain", listener: () => void): unknown;
};

const isStream = (body: unknown): body is AsyncIterable<string | Uint8Array> =>
  typeof body === "object" && body !== null && Symbol.asyncIterator in body;

const drained = (target: ReplyTarget): Promise<void> =>
  new Promise((resolve) => target.once("drain", resolve));

export const writeReply = async (target: ReplyTarget, reply: Reply): Promise<void> => {
  if (target.headersSent || target.writableEnded) return;

  target.writeHead(reply.status, reply.headers);

  const { body } = reply;
  if (typeof body === "string" || body instanceof Uint8Array) {
    target.end(body);
    return;
  }
  if (!isStream(body)) {
    target.end();
    return;
  }

  try {
    for await (const chunk of body) {
      if (target.destroyed) return;
      if (!target.write(chunk)) await drained(target);
    }
    target.end();
  } catch {
    target.destroy();
  }
};