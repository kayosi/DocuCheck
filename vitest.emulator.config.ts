import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Runs against the Firebase emulators. Start them with `npm run test:emulator`.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/emulator/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30000,
  },
});
