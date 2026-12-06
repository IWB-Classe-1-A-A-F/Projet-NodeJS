import { describe, expect, it } from "vitest";
import {
  createDispatcher,
  HttpError,
  Router,
  type Handler,
  type Middleware,
  type RequestBase,
} from "../../src/index.ts";

const request: RequestBase = {
  method: "POST",
  path: "/v1/journeys",
  query: new Map(),
  body: undefined,
  headers: {},
  ip: "127.0.0.1",
};

describe("dispatcher : requête illisible", () => {
  it("répond avec l'erreur au format unique, sans appeler le contrôleur", async () => {
    let handled = false;
    const handler: Handler = async () => {
      handled = true;
      return { status: 201, headers: {}, body: null, format: "json" };
    };
    const router = new Router();
    router.post("/journeys", handler);
    const dispatch = createDispatcher({ router, production: true });

    const result = await dispatch(request, new HttpError(413, "PAYLOAD_TOO_LARGE", "Trop gros"));

    expect(result.status).toBe(413);
    expect(JSON.parse(String(result.body))).toEqual({
      error: { code: "PAYLOAD_TOO_LARGE", message: "Trop gros" },
    });
    expect(handled).toBe(false);
  });

  it("traverse quand même les middlewares globaux (journalisation, CORS...)", async () => {
    let status: number | undefined;
    const observe: Middleware = async (_ctx, next) => {
      const result = await next();
      status = result.status;
      return result;
    };
    const dispatch = createDispatcher({ router: new Router(), middlewares: [observe], production: true });

    await dispatch(request, new HttpError(400, "INVALID_JSON", "Corps JSON invalide"));

    expect(status).toBe(400);
  });
});