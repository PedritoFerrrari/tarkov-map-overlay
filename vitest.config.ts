import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Testes que precisam de DOM declaram `// @vitest-environment happy-dom` no topo.
    environment: "node",
  },
});
