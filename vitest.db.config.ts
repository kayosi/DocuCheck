import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

const env = loadEnv("test", process.cwd(), "");
const testDatabaseUrl = process.env.TEST_DATABASE_URL || env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error(
    "Set TEST_DATABASE_URL to a local PostgreSQL superuser connection. See README.md.",
  );
}

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    env: { TEST_DATABASE_URL: testDatabaseUrl },
    include: ["tests/db/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
