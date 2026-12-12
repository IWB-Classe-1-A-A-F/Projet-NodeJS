import { defineConfig } from "rolldown";

// Tout est regroupé dans dist/main.js (framework et dépendances compris) :
// l'image de production ne contient ni sources TypeScript ni node_modules.
export default defineConfig({
  platform: "node",
  input: {
    main: "src/main.ts",
    migrate: "src/migrate.ts",
  },
  external: ["pg-native"],
  output: {
    dir: "dist",
    format: "esm",
  },
});