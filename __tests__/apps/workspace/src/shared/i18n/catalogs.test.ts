import assert from "node:assert/strict";
import { test } from "vitest";
import { en } from "@/shared/i18n/en/catalog";
import { nl } from "@/shared/i18n/nl/catalog";
import type { Message, MessageGroups } from "@/shared/i18n/translate";

function entries(groups: MessageGroups): [string, Message][] {
  return Object.entries(groups).flatMap(([area, messages]) =>
    Object.entries(messages).map(([name, message]): [string, Message] => [
      `${area}.${name}`,
      message,
    ]),
  );
}

function forms(message: Message): string[] {
  return message instanceof Object ? Object.values(message) : [message];
}

function placeholders(message: Message): string[] {
  const names = forms(message).flatMap((form) =>
    [...form.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1] ?? ""),
  );
  return [...new Set(names)].sort();
}

const english = entries(en);
const dutch = new Map(entries(nl));

test("Dutch has every English key and no other", () => {
  assert.deepEqual([...dutch.keys()].sort(), english.map(([key]) => key).sort());
});

test("Dutch keeps every placeholder and plural form of the English message", () => {
  for (const [key, message] of english) {
    const translated = dutch.get(key) ?? "";
    assert.deepEqual(placeholders(translated), placeholders(message), key);
    assert.equal(translated instanceof Object, message instanceof Object, key);
  }
});
