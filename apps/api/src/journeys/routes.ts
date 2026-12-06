// Routes des carnets. La même ressource existe en v1 et en v2:
// « /journeys » sans version est servi en v1 (version par défaut de la configuration).
import type { Database, Router } from "@projet/framework";
import { listJourneys } from "./list.ts";

export const journeyRoutes = (router: Pick<Router, "group">, db: Database): void => {
  router.group({ version: "v1", prefix: "/journeys", namePrefix: "v1.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v1")).name("index");
  });

  router.group({ version: "v2", prefix: "/journeys", namePrefix: "v2.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v2")).name("index");
  });
};