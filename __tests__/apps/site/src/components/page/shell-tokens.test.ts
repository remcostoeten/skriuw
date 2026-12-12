import { describe, expect, it } from "vitest";

import { tokenizeShell } from "@/components/page/shell-tokens";
import { packageChannels } from "@/data/downloads";

function textsOf(source: string, kind: string) {
  return tokenizeShell(source)
    .filter((token) => token.kind === kind)
    .map((token) => token.text);
}

describe("tokenizeShell", () => {
  it("keeps every install command intact", () => {
    for (const { lines } of packageChannels) {
      const source = lines.join("\n");
      const joined = tokenizeShell(source)
        .map((token) => token.text)
        .join("");

      expect(joined).toBe(source);
    }
  });

  it("marks the program after a prompt, a pipe, && and sudo", () => {
    const source = "$ curl -fsSL https://a.dev \\\n  | sudo tee /etc/x && yay -S skriuw-bin";

    expect(textsOf(source, "command")).toEqual(["curl", "sudo", "tee", "yay"]);
    expect(textsOf(source, "flag")).toEqual(["-fsSL", "-S"]);
    expect(textsOf(source, "literal")).toEqual(["https://a.dev", "/etc/x"]);
  });

  it("splits a flag from its URL and keeps a multi-line string whole", () => {
    expect(textsOf("$ dnf --from-repofile=https://a.dev/x.repo", "literal")).toEqual([
      "https://a.dev/x.repo",
    ]);
    expect(textsOf('$ echo "deb \\\n  stable main" \\', "literal")).toEqual([
      '"deb \\\n  stable main"',
    ]);
  });
});
