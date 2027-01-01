import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import tsconfig from "./tsconfig.json" with { type: "json" };

const root = import.meta.dirname;
// Angular, or the storage of the browser
const needsBrowser = (file: string) => /"@angular\/|localStorage/.test(readFileSync(join(root, file), "utf8"));

// The tests that Stryker runs (stryker.config.json): those of src/app that need neither Angular nor a browser, so they
// run on Vitest alone, without compiling the application or creating a page for each mutant. pnpm test still runs all of them with ng test
export default defineConfig({
  resolve: {
    // The paths of tsconfig.json (@core/*, @app/*...)
    alias: Object.entries(tsconfig.compilerOptions.paths).map(([name, [path]]) => ({
      find: new RegExp(`^${name.replace("*", "(.*)")}$`),
      replacement: join(root, path.replace("*", "$1")),
    })),
  },
  plugins: [
    {
      // The DLX programs are imported as text, like the loader of angular.json
      name: "dlx-text",
      enforce: "pre",
      load: (id) => (id.endsWith(".s") ? `export default ${JSON.stringify(readFileSync(id, "utf8"))}` : undefined),
    },
  ],
  test: {
    include: readdirSync(join(root, "src/app"), { recursive: true, encoding: "utf8" })
      .map((file) => `src/app/${file.replaceAll("\\", "/")}`)
      .filter((file) => file.endsWith(".spec.ts") && !needsBrowser(file)),
    environment: "node",
    isolate: false,
  },
});
