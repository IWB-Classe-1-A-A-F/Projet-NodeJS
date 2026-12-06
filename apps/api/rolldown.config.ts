import { defineConfig } from "rolldown";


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