import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import config from "../../../apps/site/next.config";

function read(path: string): string {
  return readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
}

const headerFile = read("apps/site/public/_headers");

function fileRule(source: string): Map<string, string> {
  const block = headerFile.split(/\n\n+/).find((part) => part.split("\n")[0] === source);
  const entries = (block ?? "")
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("!"))
    .map((line): [string, string] => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon), line.slice(colon + 1).trim()];
    });
  return new Map(entries);
}

async function configHeader(source: string, key: string): Promise<string | undefined> {
  const rules = (await config.headers?.()) ?? [];
  return rules
    .filter((rule) => rule.source === source)
    .flatMap((rule) => rule.headers)
    .find((header) => header.key === key)?.value;
}

function directive(policy: string, name: string): string[] {
  const found = policy.split("; ").find((part) => part.split(" ")[0] === name);
  return found?.split(" ").slice(1) ?? [];
}

const sitePolicy = fileRule("/*").get("Content-Security-Policy") ?? "";
const appPolicy = fileRule("/app/*").get("Content-Security-Policy") ?? "";

describe("security headers", () => {
  it("sends the same policy from the asset layer and from the Worker", async () => {
    expect(sitePolicy).not.toBe("");
    expect(appPolicy).not.toBe("");
    expect(await configHeader("/:path*", "Content-Security-Policy")).toBe(sitePolicy);
    for (const source of ["/app", "/app/", "/app/:path*"]) {
      expect(await configHeader(source, "Content-Security-Policy")).toBe(appPolicy);
    }
    for (const [key, value] of fileRule("/*")) {
      expect(await configHeader("/:path*", key)).toBe(value);
    }
  });

  it("keeps every line inside the Cloudflare limit", () => {
    for (const line of headerFile.split("\n")) {
      expect(line.length).toBeLessThan(2000);
    }
  });

  it("detaches the site policy before adding the app policy", () => {
    expect(headerFile).toContain("/app/*\n  ! Content-Security-Policy\n");
  });

  it("allows exactly the inline scripts the web app ships", () => {
    const html = read("apps/workspace/index.html");
    const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
      .filter(([, attributes]) => !/\ssrc=/.test(attributes ?? ""))
      .map(([, , body]) => `'sha256-${createHash("sha256").update(body!).digest("base64")}'`);
    const allowed = directive(appPolicy, "script-src").filter((value) =>
      value.startsWith("'sha256-"),
    );
    expect(allowed).toEqual(hashes);
  });

  it("refuses injected script and embedding in the web app", () => {
    const scripts = directive(appPolicy, "script-src");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(scripts).toContain("'wasm-unsafe-eval'");
    expect(directive(appPolicy, "object-src")).toEqual(["'none'"]);
    expect(directive(appPolicy, "frame-ancestors")).toEqual(["'none'"]);
  });

  it("reaches every Worker the wrangler config deploys", () => {
    const workers = [
      ...read("apps/sync/wrangler.jsonc").matchAll(/"BETTER_AUTH_URL": "([^"]+)"/g),
    ].map(([, url]) => url!);
    expect(workers).toHaveLength(2);
    for (const worker of workers) {
      expect(directive(appPolicy, "connect-src")).toContain(worker);
      expect(directive(appPolicy, "connect-src")).toContain(worker.replace("https:", "wss:"));
      expect(directive(sitePolicy, "connect-src")).toContain(worker);
    }
  });

  it("lets the web app load what its features use", () => {
    expect(directive(appPolicy, "worker-src")).toEqual(["'self'", "blob:"]);
    expect(directive(appPolicy, "img-src")).toContain("https:");
    expect(directive(appPolicy, "media-src")).toContain("blob:");
    for (const origin of [
      "https://kv.better-auth.com",
      "https://www.googleapis.com",
      "https://login.microsoftonline.com",
      "https://graph.microsoft.com",
    ]) {
      expect(directive(appPolicy, "connect-src")).toContain(origin);
    }
  });
});
