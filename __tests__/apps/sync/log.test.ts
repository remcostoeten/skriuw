import { describe, expect, it, vi } from "vitest";

import {
  describeError,
  logAuthLibrary,
  logRequest,
  redactMessage,
  routeLabel,
} from "../../../apps/sync/src/log";

describe("routeLabel", () => {
  it("names a route without any identifier in it", () => {
    expect(routeLabel("/health")).toBe("health");
    expect(routeLabel("/v1/workspaces/w_secret/push")).toBe("sync_push");
    expect(routeLabel("/v1/workspaces/w_secret/chunks/abc123")).toBe("sync_chunk");
    expect(routeLabel("/shares/share-secret")).toBe("share_page");
    expect(routeLabel("/shares/share-secret/images/image-secret")).toBe("share_image");
    expect(routeLabel("/v1/shares/share-secret")).toBe("shares");
    expect(routeLabel("/api/auth/sign-in/email")).toBe("auth_sign-in");
    expect(routeLabel("/api/auth/reset-password/token-secret")).toBe("auth_other");
    expect(routeLabel("/anything/secret")).toBe("unknown");
    expect(routeLabel("/v1/workspaces/w_secret/secret")).toBe("unknown");
  });
});

describe("describeError", () => {
  it("keeps the database code and drops the message", () => {
    expect(describeError(new Error("D1_ERROR: value ada@example.com is taken"))).toEqual({
      errorName: "Error",
      errorSource: "d1",
      errorCode: "D1_ERROR",
    });
    expect(describeError(new TypeError("private"))).toEqual({
      errorName: "TypeError",
      errorSource: "other",
    });
    expect(describeError("private")).toEqual({ errorName: "NonError", errorSource: "other" });
  });
});

describe("redactMessage", () => {
  it("removes addresses, quoted values and opaque ids", () => {
    expect(redactMessage("User ada@example.com not found")).toBe("User [email] not found");
    expect(redactMessage("Invalid origin: https://private.example/path?t=1")).toBe(
      "Invalid origin: [url]",
    );
    expect(redactMessage('Role "private" exists')).toBe('Role "[value]" exists');
    expect(redactMessage("Session abcdefghijklmnopqrstuvwxyz012345 expired")).toBe(
      "Session [id] expired",
    );
  });
});

describe("structured lines", () => {
  it("never carries the path, the query or a library argument", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      logRequest(
        new Request("https://cloud.example/v1/workspaces/w_private/pull?afterServerSequence=1"),
        200,
        12,
      );
      logAuthLibrary("error", "User not found", { email: "private@example.com" });
      expect(log).toHaveBeenCalledWith({
        event: "request",
        route: "sync_pull",
        method: "GET",
        status: 200,
        durationMs: 12,
      });
      expect(JSON.stringify([...log.mock.calls, ...error.mock.calls])).not.toContain("private");
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});
