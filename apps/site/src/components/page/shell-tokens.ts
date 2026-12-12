export type ShellTokenKind = "prompt" | "operator" | "command" | "flag" | "literal" | "text";

export type ShellToken = { kind: ShellTokenKind; text: string };

// Matches, in order: a quoted string, a URL or absolute path, a flag with its "=", an operator or line continuation, a line's prompt, whitespace, any other word.
const tokenPattern =
  /(?<literal>"[^"]*"|https?:\/\/\S+|\/\S+)|(?<flag>--?[a-z][\w-]*=?)|(?<operator>&&|\||\\$)|(?<prompt>^[$>](?= ))|(?<space>\s+)|(?<word>\S+)/gim;

function wordKind(groups: Record<string, string | undefined>, startsCommand: boolean) {
  if (groups.literal) return "literal";
  if (groups.flag) return "flag";
  if (groups.operator) return "operator";
  if (groups.prompt) return "prompt";
  return groups.word && startsCommand ? "command" : "text";
}

/**
 * @name tokenizeShell
 * @description Splits install commands into coloured parts for display. Joining
 * the token texts gives back the input, so copied commands stay intact.
 *
 * @example
 * tokenizeShell("$ yay -S skriuw-bin").map((token) => token.kind);
 */
export function tokenizeShell(source: string): ShellToken[] {
  let startsCommand = false;

  return Array.from(source.matchAll(tokenPattern), (match) => {
    const text = match[0];
    const kind = wordKind(match.groups ?? {}, startsCommand);

    if (kind === "prompt" || text === "|" || text === "&&") {
      startsCommand = true;
    } else if (kind === "command") {
      startsCommand = text === "sudo";
    }

    return { kind, text };
  });
}
