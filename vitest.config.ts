import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Same "@/..." alias as tsconfig.json.
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    include: ["**/*.test.ts"],
    // .claude/ holds tool worktrees (full copies of the repo, with their own
    // node_modules): their tests aren't ours to run.
    exclude: ["**/node_modules/**", ".next/**", ".claude/**"],
    environment: "node",
  },
});
