import { listSharedImageIds, pruneSharedImages } from "./note-share-images";

type TakedownReply = { error: string } | { disabled: string; imagesLeft: number };

type TakedownDependencies = {
  database: D1Database;
  images: R2Bucket;
  operatorToken: string | undefined;
  nowEpochSeconds(): number;
};

/**
 * @name handleShareTakedownRequest
 * @description Operator route that removes one shared page without touching its
 * account. The text and images are deleted at once; the row stays so the same
 * note cannot be published again. Without an operator secret the route does not
 * exist.
 *
 * @example
 * return handleShareTakedownRequest(request, { database, images, operatorToken, nowEpochSeconds });
 */
export async function handleShareTakedownRequest(
  request: Request,
  dependencies: TakedownDependencies,
): Promise<Response> {
  const match = /^\/v1\/operator\/shares\/([A-Za-z0-9_-]{22})$/.exec(new URL(request.url).pathname);
  const token = dependencies.operatorToken;
  if (!match || !token || token.length < 32 || request.method !== "DELETE") {
    return reply(404, { error: "not_found" });
  }
  if (!(await sameSecret(request.headers.get("Authorization") ?? "", `Bearer ${token}`))) {
    return reply(401, { error: "credential_invalid" });
  }
  const shareId = match[1]!;
  const result = await dependencies.database
    .prepare(`UPDATE note_share SET title = '', markdown = '', disabled_at = ?1 WHERE id = ?2`)
    .bind(dependencies.nowEpochSeconds(), shareId)
    .run();
  if (result.meta.changes === 0) return reply(404, { error: "share_not_found" });
  await pruneSharedImages(dependencies.images, shareId, new Set());
  const left = await listSharedImageIds(dependencies.images, shareId);
  return reply(200, { disabled: shareId, imagesLeft: left.length });
}

async function sameSecret(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function reply(status: number, body: TakedownReply): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
