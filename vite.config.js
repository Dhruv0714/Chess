import { defineConfig } from "vite";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export default defineConfig({
    envDir: dirname(fileURLToPath(import.meta.url)),
});
