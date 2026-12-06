import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { writeReply, type Reply, type ReplyTarget } from "../../src/index.ts";

type Recorded = {
  readonly target: ReplyTarget & { destroyed: boolean };
  readonly calls: string[];
  readonly emitter: EventEmitter;
};

const makeTarget = (
  state: Partial<{ headersSent: boolean; writableEnded: boolean; destroyed: boolean; backpressure: boolean }> = {},
): Recorded => {
  const calls: string[] = [];
  const emitter = new EventEmitter();
  const target = {
    headersSent: state.headersSent ?? false,
    writableEnded: state.writableEnded ?? false,
    destroyed: state.destroyed ?? false,
    writeHead: (status: number, headers: Readonly<Record<string, string>>) => {
      calls.push(`head:${status}:${JSON.stringify(headers)}`);
    },
    write: (chunk: string | Uint8Array) => {
      calls.push(`write:${String(chunk)}`);
      if (state.backpressure === true) setImmediate(() => emitter.emit("drain"));
      return state.backpressure !== true;
    },
    end: (chunk?: string | Uint8Array) => {
      calls.push(chunk === undefined ? "end" : `end:${String(chunk)}`);
    },
    destroy: () => {
      calls.push("destroy");
      target.destroyed = true;
    },
    once: (event: "drain", listener: () => void) => emitter.once(event, listener),
  };
  return { target, calls, emitter };
};

const reply = (body: unknown, headers: Record<string, string> = {}): Reply => ({
  status: 200,
  headers,
  body,
  format: "raw",
});

async function* chunks(...items: string[]): AsyncGenerator<string> {
  for (const item of items) yield item;
}

describe("writeReply", () => {
  it("écrit le statut, les en-têtes et un corps texte ou binaire en une seule fois", async () => {
    const text = makeTarget();
    const bytes = makeTarget();

    await writeReply(text.target, reply("salut", { "Content-Type": "text/plain" }));
    await writeReply(bytes.target, reply(new Uint8Array([104, 105])));

    expect(text.calls).toEqual(['head:200:{"Content-Type":"text/plain"}', "end:salut"]);
    expect(bytes.calls).toEqual(["head:200:{}", "end:104,105"]);
  });

  it("n'écrit rien si la réponse est déjà partie ou terminée (réponse unique)", async () => {
    const sent = makeTarget({ headersSent: true });
    const ended = makeTarget({ writableEnded: true });

    await writeReply(sent.target, reply("x"));
    await writeReply(ended.target, reply("x"));

    expect(sent.calls).toEqual([]);
    expect(ended.calls).toEqual([]);
  });

  it("termine proprement quand le corps n'est ni un texte, ni des octets, ni un flux", async () => {
    const empty = makeTarget();

    await writeReply(empty.target, reply(null));
    await writeReply(makeTarget().target, reply(42));

    expect(empty.calls).toEqual(["head:200:{}", "end"]);
  });

  it("diffuse un flux morceau par morceau", async () => {
    const { target, calls } = makeTarget();

    await writeReply(target, reply(chunks("a", "b")));

    expect(calls).toEqual(["head:200:{}", "write:a", "write:b", "end"]);
  });

  it("attend l'évacuation du tampon quand l'écriture est saturée", async () => {
    const { target, calls } = makeTarget({ backpressure: true });

    await writeReply(target, reply(chunks("a", "b")));

    expect(calls).toEqual(["head:200:{}", "write:a", "write:b", "end"]);
  });

  it("arrête de lire le flux quand le client est parti", async () => {
    const { target, calls } = makeTarget({ destroyed: true });

    await writeReply(target, reply(chunks("a", "b")));

    expect(calls).toEqual(["head:200:{}"]);
  });

  it("coupe la connexion si le flux échoue en cours de route", async () => {
    async function* failing(): AsyncGenerator<string> {
      yield "a";
      throw new Error("boom");
    }
    const { target, calls } = makeTarget();

    await writeReply(target, reply(failing()));

    expect(calls).toEqual(["head:200:{}", "write:a", "destroy"]);
  });
});