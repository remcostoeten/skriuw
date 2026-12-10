import type { ReferenceOperation } from "@skriuw/renderer-core/references/types";

/**
 * @name createEntityOperation
 * @description The operation that creates a tag or a person from a typed name.
 * @example createEntityOperation("tag", crypto.randomUUID(), "work", null, Date.now())
 */
export function createEntityOperation(
  kind: "tag" | "person",
  id: string,
  name: string,
  createdIn: string | null,
  now: number,
): ReferenceOperation {
  if (kind === "tag") {
    return {
      type: "create_tag",
      tag: { id, name, color: null, createdAt: now, updatedAt: now, createdIn },
    };
  }
  return {
    type: "create_person",
    person: {
      id,
      name,
      initials: null,
      color: null,
      note: null,
      createdAt: now,
      updatedAt: now,
      createdIn,
    },
  };
}
