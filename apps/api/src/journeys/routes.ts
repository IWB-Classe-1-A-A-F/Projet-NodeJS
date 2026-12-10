// Routes des carnets. La même ressource existe en v1 et en v2 (§2.4, §3.3) :
// « /journeys » sans version est servi en v1 (version par défaut de la configuration).
// Lecture : publique (un carnet privé n'est visible que par sa propriétaire connectée).
// Écriture : connexion obligatoire (requireAuth → 401), puis contrôle de la propriétaire (403 / 404).
import { requireAuth, type Database, type RouteRegistrar, type Router, type Storage } from "@projet/framework";
import { listComments } from "./comments.ts";
import { listJourneys, type ApiVersion } from "./list.ts";
import { showJourney } from "./show.ts";
import {
  addCommentHandler,
  addStepHandler,
  createJourneyHandler,
  deleteCommentHandler,
  deleteJourneyHandler,
  moveStepHandler,
  updateCoverHandler,
  updateJourneyHandler,
  type WriteDeps,
} from "./write-handlers.ts";

const versionRoutes = (journeys: RouteRegistrar, version: ApiVersion, deps: WriteDeps): void => {
  const { db } = deps;

  // Lecture : la forme dépend de la version.
  journeys.get("/", listJourneys(db, version)).name("index");
  journeys.get("/{journeyId}", showJourney(db, version)).name("show");
  journeys.get("/{journeyId}/comments", listComments(db)).name("comments.index");

  // Écriture : identique dans les deux versions.
  journeys.post("/", createJourneyHandler(deps)).middleware(requireAuth).name("store");
  journeys.patch("/{journeyId}", updateJourneyHandler(deps)).middleware(requireAuth).name("update");
  journeys.delete("/{journeyId}", deleteJourneyHandler(deps)).middleware(requireAuth).name("destroy");
  journeys.put("/{journeyId}/cover", updateCoverHandler(deps)).middleware(requireAuth).name("cover");
  journeys.post("/{journeyId}/steps", addStepHandler(deps)).middleware(requireAuth).name("steps.store");
  journeys
    .patch("/{journeyId}/steps/{stepId}/position", moveStepHandler(deps))
    .middleware(requireAuth)
    .name("steps.move");
  journeys.post("/{journeyId}/comments", addCommentHandler(deps)).middleware(requireAuth).name("comments.store");
  journeys
    .delete("/{journeyId}/comments/{commentId}", deleteCommentHandler(deps))
    .middleware(requireAuth)
    .name("comments.destroy");
};

export const journeyRoutes = (router: Pick<Router, "group">, deps: { readonly db: Database; readonly storage: Storage }): void => {
  router.group({ version: "v1", prefix: "/journeys", namePrefix: "v1.journeys." }, (journeys) =>
    versionRoutes(journeys, "v1", deps),
  );
  router.group({ version: "v2", prefix: "/journeys", namePrefix: "v2.journeys." }, (journeys) =>
    versionRoutes(journeys, "v2", deps),
  );
};