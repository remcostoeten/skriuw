import { createCn } from "cnfast";

/**
 * @name cn
 * @description Joins conditional class names and resolves conflicting Tailwind utilities, keeping the last one. Register theme names that reuse a Tailwind prefix in the `createCn` config.
 * @example
 * ```ts
 * import { cn } from "@skriuw/shared/helpers/cn";
 *
 * cn("px-2 py-1", isActive && "bg-accent", "px-4"); // "py-1 bg-accent px-4"
 * ```
 */
export const cn = createCn({});
