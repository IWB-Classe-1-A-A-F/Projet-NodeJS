import { describe, expect, it } from "vitest";
import { createPauseSwitch } from "../../src/cli/pause.ts";
import type { Context, Reply } from "../../src/contracts.ts";

const ctx = {} as Context;
const ok: Reply = { status: 200, headers: {}, body: "ok", format: "json" };
const next = () => Promise.resolve(ok);

describe("createPauseSwitch", () => {
  it("laisse passer les requêtes tant que le serveur n'est pas en pause", async () => {
    const pause = createPauseSwitch();
    expect(pause.paused).toBe(false);
    await expect(pause.middleware(ctx, next)).resolves.toBe(ok);
  });

  it("répond 503 avec Retry-After pendant la pause, sans appeler la suite", async () => {
    const pause = createPauseSwitch();
    pause.pause();
    let called = false;
    const reply = await pause.middleware(ctx, () => {
      called = true;
      return next();
    });
    expect(pause.paused).toBe(true);
    expect(called).toBe(false);
    expect(reply).toEqual({
      status: 503,
      headers: { "Retry-After": "30" },
      body: { error: { code: "SERVICE_PAUSED", message: "Service suspendu, réessayer plus tard" } },
      format: "json",
    });
  });

  it("reprend le service après resume", async () => {
    const pause = createPauseSwitch();
    pause.pause();
    pause.resume();
    expect(pause.paused).toBe(false);
    await expect(pause.middleware(ctx, next)).resolves.toBe(ok);
  });

  it("accepte un autre délai Retry-After", async () => {
    const pause = createPauseSwitch(5);
    pause.pause();
    const reply = await pause.middleware(ctx, next);
    expect(reply.headers).toEqual({ "Retry-After": "5" });
  });
});