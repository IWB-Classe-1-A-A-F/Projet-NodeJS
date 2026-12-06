// Routes des carnets. La même ressource existe en v1 et en v2 :
// « /journeys » sans version est servi en v1 (version par défaut de la configuration).
import type { Database, Router } from "@projet/framework";
import { listJourneys } from "./list.ts";
import { showJourney } from "./show.ts";

export const journeyRoutes = (router: Pick<Router, "group">, db: Database): void => {
  router.group({ version: "v1", prefix: "/journeys", namePrefix: "v1.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v1")).name("index");
    journeys.get("/{journeyId}", showJourney(db, "v1")).name("show");
  });

  router.group({ version: "v2", prefix: "/journeys", namePrefix: "v2.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v2")).name("index");
    journeys.get("/{journeyId}", showJourney(db, "v2")).name("show");
  });
};