import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type Rollup } from "vite";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryDirectory = fileURLToPath(new URL("../..", import.meta.url));
const sourceDirectory = fileURLToPath(new URL("./src", import.meta.url));
const deploymentBase = process.env.SKRIUW_WEB_BASE?.trim() || "./";

export default defineConfig({
  base: deploymentBase,
  plugins: [react(), tailwindcss(), stampShellWorker(), bundleExcalidrawFonts()],
  clearScreen: false,
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": sourceDirectory,
    },
  },
  server: {
    port: 5183,
    strictPort: true,
    fs: {
      allow: [repositoryDirectory],
    },
  },
  build: {
    target: "es2023",
    rollupOptions: {
      output: {
        // React 19 is still CommonJS, so rolldown wraps it in a `require_react`
        // interop shim. Left to its own chunking it will place that shim in one
        // chunk and a top-level `require_react()` caller in another, and the
        // caller can execute before the shim's chunk initialises, yielding a
        // null React namespace ("Cannot read properties of null (reading
        // 'useMemo')") and a blank app. The split is not stable across builds,
        // so it reproduces only intermittently in CI/production. Pinning React
        // and its `shared/renderer-core` consumers into one chunk keeps the
        // shim co-located with every top-level caller.
        advancedChunks: {
          groups: [
            {
              name: "react-vendor",
              test: /[\\/](react|react-dom|scheduler)[\\/]|[\\/]packages[\\/]renderer-core[\\/]/,
              priority: 100,
            },
            { name: "shell", tags: ["$initial"], priority: 1 },
          ],
        },
      },
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
      },
    },
  },
});

/**
 * Browsers only install a new service worker when `sw.js` changes byte for
 * byte, so each build stamps a digest of its emitted file names into the
 * worker's cache name. Hashed asset names change with their content, which
 * makes the stamp change exactly when the shipped shell does.
 *
 * The same pass writes the emitted asset list into the worker so it can
 * precache every chunk at install. Lazy surfaces (settings, import, history)
 * then open offline even when this browser never loaded them online.
 *
 * The list is read in `writeBundle` because Vite drops CSS-only chunks during
 * `generateBundle`, and a listed file that 404s fails the whole install.
 *
 * The list is split in two. The entry chunks, their static imports, their CSS
 * and the SQLite WASM must all cache or the install fails, because without them
 * the shell cannot start offline. Every other chunk is cached best effort, so
 * one dropped request on a flaky connection no longer discards the whole install.
 */
function stampShellWorker(): Plugin {
  return {
    name: "skriuw:stamp-shell-worker",
    apply: "build",
    async writeBundle(options, bundle) {
      const names = Object.keys(bundle).sort();
      const digest = createHash("sha256").update(names.join("\n")).digest("hex").slice(0, 12);
      const assets = names.filter(
        (name) => name.startsWith("assets/") && !/\.(map|ttf|woff)$/.test(name),
      );
      const core = shellCoreFiles(bundle);
      const required = assets.filter((name) => core.has(name) || name.endsWith(".wasm"));
      const optional = assets.filter((name) => !required.includes(name));
      const workerPath = join(options.dir ?? "dist", "sw.js");
      const source = await readFile(workerPath, "utf8");
      const cacheName = '"skriuw-shell-v1"';
      const requiredPlaceholder = "const PRECACHE_REQUIRED = [];";
      const optionalPlaceholder = "const PRECACHE_OPTIONAL = [];";
      if (
        !source.includes(cacheName) ||
        !source.includes(requiredPlaceholder) ||
        !source.includes(optionalPlaceholder)
      ) {
        throw new Error(`sw.js placeholders not found in ${workerPath}`);
      }
      const stamped = source
        .replace(cacheName, `"skriuw-shell-${digest}"`)
        .replace(requiredPlaceholder, `const PRECACHE_REQUIRED = ${JSON.stringify(required)};`)
        .replace(optionalPlaceholder, `const PRECACHE_OPTIONAL = ${JSON.stringify(optional)};`);
      await writeFile(workerPath, stamped);
    },
  };
}

function shellCoreFiles(bundle: Rollup.OutputBundle): Set<string> {
  const core = new Set<string>();
  const pending = Object.values(bundle)
    .filter((output): output is Rollup.OutputChunk => output.type === "chunk" && output.isEntry)
    .map((chunk) => chunk.fileName);
  while (pending.length > 0) {
    const fileName = pending.pop();
    const output = fileName === undefined ? undefined : bundle[fileName];
    if (fileName === undefined || core.has(fileName) || output === undefined) {
      continue;
    }
    core.add(fileName);
    if (output.type !== "chunk") {
      continue;
    }
    pending.push(...output.imports);
    output.viteMetadata?.importedCss.forEach((css) => core.add(css));
  }
  return core;
}

const EXCALIDRAW_ASSET_DIRECTORY = "excalidraw-assets";
// Xiaolai is 13 MB of CJK subsets; without it CJK text in a drawing falls back to a system font.
const SKIPPED_EXCALIDRAW_FONTS = new Set(["Xiaolai"]);

async function excalidrawFontFiles(): Promise<{ root: string; files: string[] }> {
  const entry = createRequire(import.meta.url).resolve("@excalidraw/excalidraw");
  const root = join(dirname(entry), "fonts");
  const families = await readdir(root, { withFileTypes: true });
  const files = await Promise.all(
    families
      .filter((family) => family.isDirectory() && !SKIPPED_EXCALIDRAW_FONTS.has(family.name))
      .map(async (family) => {
        const names = await readdir(join(root, family.name));
        return names
          .filter((name) => name.endsWith(".woff2"))
          .map((name) => join(root, family.name, name));
      }),
  );
  return { root, files: files.flat() };
}

// Excalidraw fetches fonts from EXCALIDRAW_ASSET_PATH, falling back to a CDN the desktop CSP blocks.
export function bundleExcalidrawFonts(): Plugin {
  return {
    name: "skriuw:bundle-excalidraw-fonts",
    configureServer(server) {
      const prefix = `/${EXCALIDRAW_ASSET_DIRECTORY}/fonts/`;
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0] ?? "";
        if (!path.startsWith(prefix)) {
          next();
          return;
        }
        excalidrawFontFiles()
          .then(async ({ root, files }) => {
            const wanted = join(root, ...decodeURIComponent(path.slice(prefix.length)).split("/"));
            if (!files.includes(wanted)) {
              response.statusCode = 404;
              response.end();
              return;
            }
            response.setHeader("Content-Type", "font/woff2");
            response.end(await readFile(wanted));
          })
          .catch((error: unknown) => {
            server.config.logger.error(`excalidraw font: ${String(error)}`);
            response.statusCode = 500;
            response.end();
          });
      });
    },
    async generateBundle() {
      const { root, files } = await excalidrawFontFiles();
      for (const file of files) {
        this.emitFile({
          type: "asset",
          fileName: `${EXCALIDRAW_ASSET_DIRECTORY}/fonts/${relative(root, file).split(sep).join("/")}`,
          source: await readFile(file),
        });
      }
    },
  };
}
