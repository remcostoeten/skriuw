import type { agents as english } from "../en/agents";
import type { Translation } from "../translate";

export const agents: Translation<typeof english> = {
  clipped: '"{{title}}" geknipt',
  clipInvalidAddress: "Het knipsel heeft geen geldig webadres.",
  clipEmpty: "Het knipsel heeft geen inhoud.",
  clipTooLarge: "Het knipsel is te groot. Selecteer een deel van de pagina.",
};
