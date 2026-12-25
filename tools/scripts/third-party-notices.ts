#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

type Notice = {
  name: string;
  version: string;
  license: string;
  directory: string;
};

type CargoPackage = {
  name: string;
  version: string;
  license: string | null;
  source: string | null;
  manifest_path: string;
};

type Manifest = {
  name?: string;
  version?: string;
  license?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

const root = path.resolve(import.meta.dirname, "../..");
const cargoManifests = ["Cargo.toml", "apps/workspace/src-tauri/Cargo.toml"];
const shippedPackages = ["apps/workspace", "apps/site", "apps/mobile", "apps/sync"];

function cargoNotices(manifest: string): Notice[] {
  const output = execFileSync(
    "cargo",
    ["metadata", "--format-version=1", "--locked", "--manifest-path", path.join(root, manifest)],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  const { packages } = JSON.parse(output) as { packages: CargoPackage[] };
  return packages
    .filter((entry) => entry.source !== null)
    .map((entry) => ({
      name: entry.name,
      version: entry.version,
      license: entry.license ?? "see license file",
      directory: path.dirname(entry.manifest_path),
    }));
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8")) as Manifest;
}

function resolvePackage(from: string, name: string): string | null {
  let current = from;
  while (current.startsWith(root)) {
    const candidate = path.join(current, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) {
      return candidate;
    }
    current = path.dirname(current);
  }
  return null;
}

function javascriptNotices(): Notice[] {
  const seen = new Set<string>();
  const notices: Notice[] = [];
  const queue = shippedPackages.map((entry) => path.join(root, entry));
  while (queue.length > 0) {
    const directory = queue.pop()!;
    const manifest = readManifest(directory);
    const names = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies });
    for (const name of names) {
      const found = resolvePackage(directory, name);
      if (found === null) {
        continue;
      }
      const dependency = readManifest(found);
      const key = `${name}@${dependency.version}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      queue.push(found);
      if (!name.startsWith("@skriuw/")) {
        notices.push({
          name,
          version: dependency.version ?? "",
          license: dependency.license ?? "see license file",
          directory: found,
        });
      }
    }
  }
  return notices;
}

function licenseText(directory: string): string {
  return readdirSync(directory)
    .filter((file) => /^(licen[cs]e|notice|copying)/i.test(file))
    .sort()
    .map((file) => {
      const target = path.join(directory, file);
      try {
        return readFileSync(target, "utf8").trim();
      } catch {
        return "";
      }
    })
    .filter(Boolean)
    .join("\n\n");
}

function render(title: string, notices: Notice[]): string {
  const unique = new Map(notices.map((notice) => [`${notice.name}@${notice.version}`, notice]));
  const sections = [...unique.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, notice]) => {
      const text = licenseText(notice.directory);
      return `### ${key}\n\nLicense: ${notice.license}\n${text ? `\n\`\`\`\`text\n${text}\n\`\`\`\`\n` : ""}`;
    });
  return `## ${title} (${sections.length})\n\n${sections.join("\n")}`;
}

process.stdout.write(
  [
    "# Third-party notices\n",
    render("Rust crates", cargoManifests.flatMap(cargoNotices)),
    render("JavaScript packages", javascriptNotices()),
  ].join("\n"),
);
