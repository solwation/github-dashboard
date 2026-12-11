import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// Orchestra worktrees live in ./workingtree and Agent-tool checkouts in
// ./.claude/worktrees (both git-ignored). Exclude them so a
// targeted run such as `npx vitest run tests/x.test.ts` never also collects
// another checkout's copy of the same test. Playwright specs in ./e2e run only
// through `playwright test`; vitest must never collect them (#489).
export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: {
      exclude: [...configDefaults.exclude, "e2e/**", "workingtree/**", ".claude/worktrees/**"],
    },
  }),
);
