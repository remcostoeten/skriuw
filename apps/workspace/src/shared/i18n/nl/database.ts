import type { database as english } from "../en/database";
import type { Translation } from "../translate";

export const database: Translation<typeof english> = {};
