#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";

const siteRoot = new URL("../../apps/site/", import.meta.url);
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const server = spawn(
  "bun",
  ["x", "next", "start", "--port", String(port), "--hostname", "127.0.0.1"],
  {
    cwd: siteRoot,
    stdio: ["ignore", "ignore", "inherit"],
  },
);
process.on("exit", () => server.kill());
await waitForServer();

const marketingRoutes = [
  {
    path: "/download/",
    heading: "Download Skriuw.",
  },
  {
    path: "/local-first-notes/",
    heading: "Notes stored on your device.",
  },
  {
    path: "/markdown-notes/",
    heading: "Write in rich text or raw Markdown.",
  },
  {
    path: "/import/",
    heading: "Import notes from other apps.",
  },
];

const adrPath = "/docs/adr/0001-standalone-local-first/";
const [
  siteHtml,
  appHtml,
  robots,
  sitemap,
  changelogHtml,
  docHtml,
  adrIndexHtml,
  adrHtml,
  ...routeHtml
] = await Promise.all([
  readRoute("/"),
  readFile(new URL("../../apps/workspace/index.html", import.meta.url), "utf8"),
  readRoute("/robots.txt"),
  readRoute("/sitemap.xml"),
  readRoute("/changelog/"),
  readRoute("/docs/features/"),
  readRoute("/docs/adr/"),
  readRoute(adrPath),
  ...marketingRoutes.map((route) => readRoute(route.path)),
]);
const socialImage = await readFile(new URL("public/og-image.png", siteRoot));
const { default: nextConfig } = await import(new URL("next.config.ts", siteRoot));
const [redirects, headers] = await Promise.all([nextConfig.redirects(), nextConfig.headers()]);

assert.match(siteHtml, /<title>Skriuw: Private, Local-First Notes App<\/title>/u);
assert.match(siteHtml, /<meta\s+name="description"/u);
assert.equal(canonicalUrl(siteHtml), "https://skriuw.com/");
assert.match(siteHtml, /<h1[^>]*>A local-first notes app and journal/u);
assert.doesNotMatch(siteHtml, /href="\/app\/\?_rsc=/u);

const schema = JSON.parse(structuredData(siteHtml));
const website = schema["@graph"].find((entry) => entry["@type"] === "WebSite");
const organization = schema["@graph"].find((entry) => entry["@type"] === "Organization");
const application = schema["@graph"].find((entry) => entry["@type"] === "SoftwareApplication");
assert.equal(website.name, "Skriuw");
assert.equal(website.url, "https://skriuw.com/");
assert.equal(organization.logo.url, "https://skriuw.com/app-icon.png");
assert.equal(application.name, "Skriuw");
assert.equal(application.url, "https://skriuw.com/");

assertOpenGraphImage(siteHtml);
assert.match(siteHtml, /<meta\s+name="twitter:image:alt"/u);
assert.equal(socialImage.subarray(1, 4).toString("ascii"), "PNG");
assert.equal(socialImage.readUInt32BE(16), 1200);
assert.equal(socialImage.readUInt32BE(20), 630);

const pageTitles = new Set([pageTitle(siteHtml)]);
const pageDescriptions = new Set([pageDescription(siteHtml)]);
for (const [index, route] of marketingRoutes.entries()) {
  const html = routeHtml[index];
  assert.equal(canonicalUrl(html), `https://skriuw.com${route.path}`);
  assert.match(html, new RegExp(`<h1[^>]*>[\\s\\S]*?${escapePattern(route.heading)}`, "u"));
  assertOpenGraphImage(html);
  assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/>/u);
  const routeSchema = JSON.parse(structuredData(html));
  assert.equal(routeSchema.url, `https://skriuw.com${route.path}`);
  assert.match(html, /<meta\s+property="og:site_name"\s+content="Skriuw"\s*\/>/u);
  assert.equal(
    twitterTitle(html),
    openGraphTitle(html),
    `${route.path} must tweet with its own title, not the homepage title`,
  );
  pageTitles.add(pageTitle(html));
  pageDescriptions.add(pageDescription(html));
  assert.match(siteHtml, new RegExp(`href="${escapePattern(route.path)}"`, "u"));
  assert.match(
    sitemap,
    new RegExp(`<loc>https://skriuw\\.com${escapePattern(route.path)}</loc>`, "u"),
  );
}
assert.equal(pageTitles.size, marketingRoutes.length + 1, "marketing page titles must be unique");
assert.equal(
  pageDescriptions.size,
  marketingRoutes.length + 1,
  "marketing page descriptions must be unique",
);

assert.equal(canonicalUrl(changelogHtml), "https://skriuw.com/changelog/");
assert.match(sitemap, /<loc>https:\/\/skriuw\.com\/changelog\/<\/loc>/u);
assert.doesNotMatch(sitemap, /<loc>https:\/\/skriuw\.com\/docs\/changelog\/<\/loc>/u);
assert.doesNotMatch(sitemap, /<lastmod>/u);
assert.equal(canonicalUrl(docHtml), "https://skriuw.com/docs/features/");
const docSchema = JSON.parse(structuredData(docHtml));
assert.ok(docSchema["@graph"].some((entry) => entry["@type"] === "BreadcrumbList"));
assert.ok(docSchema["@graph"].some((entry) => entry["@type"] === "TechArticle"));

assert.equal(canonicalUrl(adrIndexHtml), "https://skriuw.com/docs/adr/");
assert.match(sitemap, /<loc>https:\/\/skriuw\.com\/docs\/adr\/<\/loc>/u);
assert.match(sitemap, new RegExp(`<loc>https://skriuw\\.com${escapePattern(adrPath)}</loc>`, "u"));
assert.equal(canonicalUrl(adrHtml), `https://skriuw.com${adrPath}`);
assert.match(adrHtml, /<title>Standalone local-first product \(ADR-0001\) \| Skriuw<\/title>/u);
const adrSchema = JSON.parse(structuredData(adrHtml));
const adrArticle = adrSchema["@graph"].find((entry) => entry["@type"] === "TechArticle");
assert.equal(adrArticle.datePublished, "2026-07-20");
const adrCrumbs = adrSchema["@graph"].find((entry) => entry["@type"] === "BreadcrumbList");
assert.equal(adrCrumbs.itemListElement.length, 4, "ADR breadcrumbs must pass through the index");
assert.match(adrHtml, /href="\/docs\/adr\/"/u);

assert.equal(canonicalUrl(appHtml), "https://skriuw.com/app/");
assert.match(appHtml, /<meta name="robots" content="noindex, follow" \/>/u);
assert.match(robots, /^User-agent: \*$/imu);
assert.doesNotMatch(
  robots,
  /^Disallow: \/s\//mu,
  "noindex on /s/ only works when it stays crawlable",
);
assert.match(robots, /^Sitemap: https:\/\/skriuw\.com\/sitemap\.xml$/mu);
assert.match(sitemap, /<loc>https:\/\/skriuw\.com\/<\/loc>/u);
assert.doesNotMatch(sitemap, /vercel\.app/u);
assert.doesNotMatch(sitemap, /<loc>https:\/\/skriuw\.com\/app\//u);

assertHostRedirect(redirects, "skriuw.vercel.app");
assertHostRedirect(redirects, "www.skriuw.com");
assertHostRedirect(redirects, "docs.skriuw.com");
assert.equal(
  redirects.find((entry) => entry.source === "/" && entry.has?.[0]?.value === "docs.skriuw.com")
    ?.destination,
  "https://skriuw.com/docs/",
  "the docs host must open the documentation",
);
assert.ok(
  redirects.some(
    (entry) =>
      entry.source === "/docs/changelog" && entry.destination === "/changelog/" && entry.permanent,
  ),
  "/docs/changelog/ must redirect to the canonical changelog",
);

const aliasNoIndex = headers.find((entry) =>
  entry.has?.some(
    (condition) => condition.type === "host" && condition.value === "skriuw.vercel.app",
  ),
);
assert.ok(aliasNoIndex, "skriuw.vercel.app must set an indexing header");
assert.ok(
  aliasNoIndex.headers.some(
    (header) => header.key === "X-Robots-Tag" && header.value === "noindex",
  ),
  "skriuw.vercel.app must set X-Robots-Tag: noindex",
);
const sharedNoIndex = headers.find((entry) => entry.source === "/s/:path*");
assert.ok(
  sharedNoIndex?.headers.some(
    (header) => header.key === "X-Robots-Tag" && header.value === "noindex, nofollow",
  ),
  "shared notes must set X-Robots-Tag: noindex, nofollow",
);

process.stdout.write("web SEO configuration passed\n");
process.exit(0);

async function readRoute(path) {
  const response = await fetch(`${origin}${path}`, { redirect: "manual" });
  assert.equal(response.status, 200, `${path} must respond with 200`);
  return response.text();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port: assigned } = probe.address();
      probe.close(() => resolve(assigned));
    });
  });
}

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null)
      throw new Error("apps/site next start exited; run its build first");
    try {
      await fetch(origin);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`apps/site did not start on ${origin} within 30s`);
}

function structuredData(html) {
  const match = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/u)?.[1];
  assert.ok(match, "each marketing page must include JSON-LD structured data");
  return match;
}

function assertOpenGraphImage(html) {
  assert.match(
    html,
    /<meta\s+property="og:image"\s+content="https:\/\/skriuw\.com\/og-image\.png"\s*\/>/u,
  );
  assert.match(html, /<meta\s+property="og:image:width"\s+content="1200"\s*\/>/u);
  assert.match(html, /<meta\s+property="og:image:height"\s+content="630"\s*\/>/u);
}

function canonicalUrl(html) {
  const matches = [...html.matchAll(/<link\s+rel="canonical"\s+href="([^"]+)"\s*\/>/gu)];
  assert.equal(matches.length, 1, "each page must declare exactly one canonical URL");
  return matches[0][1];
}

function pageTitle(html) {
  const title = html.match(/<title>([^<]+)<\/title>/u)?.[1];
  assert.ok(title, "each marketing page must declare a title");
  return title;
}

function twitterTitle(html) {
  const title = html.match(/<meta\s+name="twitter:title"\s+content="([^"]+)"\s*\/>/u)?.[1];
  assert.ok(title, "each marketing page must declare a twitter title");
  return title;
}

function openGraphTitle(html) {
  const title = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"\s*\/>/u)?.[1];
  assert.ok(title, "each marketing page must declare an Open Graph title");
  return title;
}

function pageDescription(html) {
  const description = html.match(/<meta\s+name="description"\s+content="([^"]+)"\s*\/>/u)?.[1];
  assert.ok(description, "each marketing page must declare a description");
  return description;
}

function escapePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function assertHostRedirect(redirects, hostname) {
  const redirect = redirects.find(
    (entry) =>
      entry.source === "/:path*" &&
      entry.has?.some((condition) => condition.type === "host" && condition.value === hostname),
  );
  assert.ok(redirect, `${hostname} must redirect to the canonical host`);
  assert.equal(redirect.permanent, true, `${hostname} redirect must be permanent`);
  assert.equal(redirect.destination, "https://skriuw.com/:path*/");
}
