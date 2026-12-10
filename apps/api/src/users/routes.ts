// Comptes : /auth (public), /me (connecté), /admin (rôle admin). Servis en v1 (version par défaut).
import {
  passwordHasher,
  requireAuth,
  requireRole,
  type AppConfig,
  type Database,
  type Router,
  type Storage,
} from "@projet/framework";
import { login, logout, register } from "./accounts.ts";
import { listUsers, showProfile, updateAvatar, updateProfile } from "./profile.ts";

type Deps = { readonly db: Database; readonly config: AppConfig; readonly storage: Storage };

export const userRoutes = (router: Pick<Router, "group">, { db, config, storage }: Deps): void => {
  const passwords = passwordHasher(config.bcryptCost);

  router.group({ prefix: "/auth", namePrefix: "auth." }, (auth) => {
    auth.post("/register", register({ db, config, passwords })).name("register");
    auth.post("/login", login({ db, config, passwords })).name("login");
    auth.post("/logout", logout).middleware(requireAuth).name("logout");
  });

  router.group({ prefix: "/me", namePrefix: "me.", middlewares: [requireAuth] }, (me) => {
    me.get("/", showProfile({ db, storage })).name("show");
    me.patch("/", updateProfile({ db, storage })).name("update");
    me.put("/avatar", updateAvatar({ db, storage })).name("avatar");
  });

  router.group({ prefix: "/admin", namePrefix: "admin.", middlewares: [requireRole("admin")] }, (admin) => {
    admin.get("/users", listUsers({ db, storage })).name("users.index");
  });
};
