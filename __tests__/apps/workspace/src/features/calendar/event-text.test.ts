import { expect, test } from "vitest";
import { eventTextPieces, referenceTrigger } from "@/features/calendar/event-text";

const tags = [{ id: "t-work", name: "work", color: null }];
const people = [
  { id: "p-jan", name: "Jan", color: "red" },
  { id: "p-jan-j", name: "Jan Jansen", color: null },
];

test("names of existing tags and people become references, the longest name first", () => {
  expect(eventTextPieces("Call $Jan Jansen about #Work.", tags, people)).toEqual([
    { kind: "text", text: "Call " },
    { kind: "person", id: "p-jan-j", text: "$Jan Jansen", color: null },
    { kind: "text", text: " about " },
    { kind: "tag", id: "t-work", text: "#Work", color: null },
    { kind: "text", text: "." },
  ]);
});

test("unknown names, names inside words and partial names stay text", () => {
  expect(eventTextPieces("a#work #workshop $Janet $nobody", tags, people)).toEqual([
    { kind: "text", text: "a#work #workshop $Janet $nobody" },
  ]);
});

test("the trigger before the caret gives what is typed and where it starts", () => {
  expect(referenceTrigger("Call $Sa")).toEqual({ trigger: "$", query: "Sa", from: 5 });
  expect(referenceTrigger("#")).toEqual({ trigger: "#", query: "", from: 0 });
  expect(referenceTrigger("issue#4")).toBeNull();
  expect(referenceTrigger("$Jan done")).toBeNull();
});
