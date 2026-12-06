// Routes des carnets. La même ressource existe en v1 et en v2 :
// « /journeys » sans version est servi en v1 (version par défaut de la configuration).
import type { Database, Router } from "@projet/framework";
import { listComments } from "./comments.ts";
import { listJourneys } from "./list.ts";
import { showJourney } from "./show.ts";

export const journeyRoutes = (router: Pick<Router, "group">, db: Database): void => {
  router.group({ version: "v1", prefix: "/journeys", namePrefix: "v1.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v1")).name("index");
    journeys.get("/{journeyId}", showJourney(db, "v1")).name("show");
    journeys.get("/{journeyId}/comments", listComments(db)).name("comments.index");
  });

  router.group({ version: "v2", prefix: "/journeys", namePrefix: "v2.journeys." }, (journeys) => {
    journeys.get("/", listJourneys(db, "v2")).name("index");
    journeys.get("/{journeyId}", showJourney(db, "v2")).name("show");
    // Même forme dans les deux versions : un client v2 n'a pas à changer de version pour paginer.
    journeys.get("/{journeyId}/comments", listComments(db)).name("comments.index");
  });
};