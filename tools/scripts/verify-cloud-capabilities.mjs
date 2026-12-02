#!/usr/bin/env node

// Reads the unauthenticated capability report a Skriuw cloud deployment
// serves on GET /health and fails when it cannot serve what current clients
// require. Run it against any deployment:
//
//   node tools/scripts/verify-cloud-capabilities.mjs
//   node tools/scripts/verify-cloud-capabilities.mjs https://skriuw-v2-cloud-preview.remcostoeten.workers.dev

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PRODUCTION_CLOUD_URL = "https://skriuw-v2-cloud.remcostoeten.workers.dev";
const REQUIRED_SYNC_PROTOCOL_VERSION = 2;
const root = fileURLToPath(new URL("../..", import.meta.url));
const workerContracts = readFileSync(`${root}/apps/sync/src/contracts.ts`, "utf8");
const REQUIRED_DURABLE_OBJECT_SCHEMA_VERSION = numberConstant(
  "WORKSPACE_DURABLE_OBJECT_SCHEMA_VERSION",
);
const REQUIRED_WORKER_CONTRACT = numberConstant("WORKER_CONTRACT");
const REQUIRED_ARCHIVE_VERSIONS = listConstant("SUPPORTED_ARCHIVE_VERSIONS");
const REQUIRED_OPERATION_TYPES = JSON.parse(
  readFileSync(`${root}/contracts/generated/workspace-operation-sync-policy-v1.json`, "utf8"),
).map(({ operationType }) => operationType);
const REQUIRED_ROUTES = [
  "push",
  "pull",
  "chunk",
  "checkpoint",
  "encryption",
  "acknowledge",
  "events",
];

const baseUrl = new URL(process.argv[2] ?? PRODUCTION_CLOUD_URL);

try {
  const report = await readCapabilityReport(baseUrl);
  verifyCapabilities(report);
  process.stdout.write(
    `cloud capabilities verified: ${baseUrl.origin} serves sync protocol ${report.syncProtocolVersions.join(", ")}, workspace schema ${report.durableObjectSchemaVersion}, routes ${report.routes.join(", ")}\n`,
  );
} catch (failure) {
  process.stderr.write(`cloud capability check FAILED for ${baseUrl.origin}: ${failure.message}\n`);
  process.exitCode = 1;
}

function numberConstant(name) {
  // Matches `export const NAME = 5;` in the Worker's contract module.
  const match = workerContracts.match(new RegExp(`export const ${name} = (\\d+);`));
  if (!match) throw new Error(`apps/sync/src/contracts.ts has no number ${name}`);
  return Number(match[1]);
}

function listConstant(name) {
  // Matches `export const NAME: readonly number[] = [1, 2];`.
  const match = workerContracts.match(new RegExp(`export const ${name}[^=]*= \\[([^\\]]*)\\];`));
  if (!match) throw new Error(`apps/sync/src/contracts.ts has no list ${name}`);
  return match[1].split(",").map((value) => Number(value.trim()));
}

function absentFrom(served, required, noun) {
  if (!Array.isArray(served)) {
    return [`no ${noun} list is reported: this deployment predates it`];
  }
  return required
    .filter((value) => !served.includes(value))
    .map((value) => `${noun} ${value} is not accepted`);
}

async function readCapabilityReport(url) {
  const response = await fetch(new URL("/health", url));
  if (!response.ok) {
    throw new Error(`/health returned HTTP ${response.status}`);
  }
  const report = await response.json();
  if (report === null || typeof report !== "object") {
    throw new Error("/health did not return a capability report");
  }
  return report;
}

function verifyCapabilities(report) {
  const missing = [];

  const versions = Array.isArray(report.syncProtocolVersions) ? report.syncProtocolVersions : null;
  if (versions === null) {
    missing.push("syncProtocolVersions is absent: this deployment predates the capability report");
  } else if (!versions.includes(REQUIRED_SYNC_PROTOCOL_VERSION)) {
    missing.push(
      `sync protocol ${REQUIRED_SYNC_PROTOCOL_VERSION} is not served (serves ${versions.join(", ")})`,
    );
  }

  const schema = report.durableObjectSchemaVersion;
  if (typeof schema !== "number") {
    missing.push("durableObjectSchemaVersion is absent");
  } else if (schema < REQUIRED_DURABLE_OBJECT_SCHEMA_VERSION) {
    missing.push(
      `workspace schema ${REQUIRED_DURABLE_OBJECT_SCHEMA_VERSION} is not applied (reports ${schema})`,
    );
  }

  const routes = Array.isArray(report.routes) ? report.routes : null;
  if (routes === null) {
    missing.push("routes is absent");
  } else {
    for (const route of REQUIRED_ROUTES) {
      if (!routes.includes(route)) {
        missing.push(`the ${route} route is not served`);
      }
    }
  }

  if (report.noteShares !== true) {
    missing.push("public note shares are not served");
  }

  if (report.clientCapabilityReport !== true) {
    missing.push("acknowledgements do not report client capabilities");
  }

  const contract = report.workerContract;
  if (typeof contract !== "number" || contract < REQUIRED_WORKER_CONTRACT) {
    missing.push(
      `worker contract ${REQUIRED_WORKER_CONTRACT} is not reached (reports ${contract ?? "none"})`,
    );
  }

  missing.push(...absentFrom(report.archiveVersions, REQUIRED_ARCHIVE_VERSIONS, "archive version"));
  missing.push(...absentFrom(report.operationTypes, REQUIRED_OPERATION_TYPES, "operation"));

  if (missing.length > 0) {
    throw new Error(`missing capabilities:\n  - ${missing.join("\n  - ")}`);
  }
}
