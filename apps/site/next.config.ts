import { execSync } from "node:child_process";
import type { NextConfig } from "next";

const canonicalHost = "https://skriuw.com";
const aliasHosts = ["skriuw.vercel.app", "www.skriuw.com", "docs.skriuw.com"];
const immutable = "public, max-age=31536000, immutable";
const cloudOrigins = [
  "https://skriuw-v2-cloud.remcostoeten.workers.dev",
  "https://skriuw-v2-cloud-preview.remcostoeten.workers.dev",
];
const cloudSockets = cloudOrigins.map((origin) => origin.replace("https://", "wss://"));

// One hash per inline script in apps/workspace/index.html; the policy test recomputes them.
const appInlineScripts = [
  "'sha256-fRkdihNcvkFPzjb5HxfqWyccYRpnMQW3O64/dbNlWiw='",
  "'sha256-eWVzi49unXHe6+lsSsZbIHsPyb7+M89oEAKFwouMaSE='",
  "'sha256-taxxQi99v36/WLOW+LcxeUtuIvSV9PClTwG5oWJZvRs='",
];

const sharedDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' blob: data: https:",
  "media-src 'self' blob: data: https:",
  "font-src 'self' blob: data:",
];

const sitePolicy = [
  ...sharedDirectives,
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `connect-src 'self' ${cloudOrigins.join(" ")} https://api.analytics.remcostoeten.nl`,
].join("; ");

const appPolicy = [
  ...sharedDirectives,
  `script-src 'self' 'wasm-unsafe-eval' ${appInlineScripts.join(" ")} https://accounts.google.com/gsi/client`,
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  `connect-src 'self' blob: data: ${[...cloudOrigins, ...cloudSockets].join(" ")} https://kv.better-auth.com https://accounts.google.com/gsi/ https://www.googleapis.com https://login.microsoftonline.com https://graph.microsoft.com`,
  "worker-src 'self' blob:",
  "frame-src https://accounts.google.com/gsi/",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: sitePolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

// The development server needs eval and a socket for hot reload, so only builds send these.
function securityRules() {
  if (process.env.NODE_ENV === "development") return [];
  const appHeaders = [{ key: "Content-Security-Policy", value: appPolicy }];
  return [
    { source: "/:path*", headers: securityHeaders },
    ...["/app", "/app/", "/app/:path*"].map((source) => ({ source, headers: appHeaders })),
  ];
}

function onHost(value: string) {
  return [{ type: "host" as const, value }];
}

function releaseName() {
  try {
    return execSync("git rev-parse --short=7 HEAD").toString().trim();
  } catch {
    return "";
  }
}

const config: NextConfig = {
  env: {
    NEXT_PUBLIC_SPOAR_RELEASE: process.env.NEXT_PUBLIC_SPOAR_RELEASE || releaseName(),
  },
  trailingSlash: true,
  images: { unoptimized: true },
  cacheComponents: true,
  outputFileTracingIncludes: {
    "/docs/**": ["../../docs/adr/*.md"],
    "/docs": ["../../docs/adr/*.md"],
    "/sitemap.xml": ["../../docs/adr/*.md"],
  },
  async redirects() {
    return [
      {
        source: "/",
        has: onHost("docs.skriuw.com"),
        destination: `${canonicalHost}/docs/`,
        permanent: true,
      },
      ...aliasHosts.map((host) => ({
        source: "/:file(.*\\..+)",
        has: onHost(host),
        destination: `${canonicalHost}/:file`,
        permanent: true,
      })),
      ...aliasHosts.map((host) => ({
        source: "/:path*",
        has: onHost(host),
        destination: `${canonicalHost}/:path*/`,
        permanent: true,
      })),
      { source: "/docs/changelog", destination: "/changelog/", permanent: true },
    ];
  },
  async headers() {
    return [
      ...securityRules(),
      {
        source: "/:path*",
        has: onHost("skriuw.vercel.app"),
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
      {
        source: "/s/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/:file(favicon.ico|app-icon.png|og-image.png|demo.gif|preview.png)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
      { source: "/app/assets/:path*", headers: [{ key: "Cache-Control", value: immutable }] },
      { source: "/app/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
  async rewrites() {
    return { beforeFiles: [{ source: "/app/", destination: "/app/index.html" }] };
  },
};

export default config;
