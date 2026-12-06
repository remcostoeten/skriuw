import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const app = resolve(import.meta.dirname, "../..");

export default defineConfig({
  root: app,
  cacheDir: resolve(app, "node_modules/.vite-updates-prototype"),
  plugins: [react(), tailwindcss()],
  define: {
    "import.meta.env.VITE_SKRIUW_CLOUD_URL": JSON.stringify("http://prototype.invalid"),
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "@tauri-apps/api/core", replacement: resolve(app, "e2e/bridge-mock.ts") },
      { find: "@tauri-apps/api/window", replacement: resolve(app, "e2e/window-mock.ts") },
      { find: /^@\//, replacement: `${resolve(app, "src")}/` },
    ],
  },
  server: {
    port: 5198,
    strictPort: true,
    fs: { allow: [resolve(app, "../..")] },
  },
});
