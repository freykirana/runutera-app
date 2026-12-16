import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Lightweight ESM hook for running extensionless `.ts` imports directly
 * on Node 24 (`node --import ./tests/ai/_loader.mjs --test ...`)
 * without modifying shared `package.json` or `tsconfig.json`.
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL
      ) {
        for (const suffix of [".ts", "/index.ts"]) {
          const candidate = new URL(specifier + suffix, context.parentURL);
          if (existsSync(fileURLToPath(candidate))) {
            return nextResolve(candidate.href, context);
          }
        }
      }
      throw err;
    }
  },
});
