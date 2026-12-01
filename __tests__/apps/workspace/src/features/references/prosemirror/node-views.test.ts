import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { createInitialState, createRendererStore } from "@skriuw/renderer-core/store/store";
import { productSchema } from "@/features/editor/schema";
import { createReferenceNodeViews } from "@/features/references/prosemirror/node-views";
import { navigateBack } from "@/features/references/navigation/navigate";
import { referenceFixture, tag } from "../fixtures";

type TokenEvent = { button: number; preventDefault: () => void };

type MentionAttrs = { kind: string; id: string; label: string };

class FakeToken {
  className = "";
  dataset: Record<string, string> = {};
  writes = 0;
  private text = "";
  private attributes = new Map<string, string>();
  readonly style = {
    values: new Map<string, string>(),
    setProperty: (name: string, value: string) => {
      this.writes += 1;
      this.style.values.set(name, value);
    },
    removeProperty: (name: string) => {
      this.writes += 1;
      this.style.values.delete(name);
    },
  };

  get textContent(): string {
    return this.text;
  }

  set textContent(value: string) {
    this.writes += 1;
    this.text = value;
  }

  setAttribute(name: string, value: string): void {
    this.writes += 1;
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  private listeners = new Map<string, (event: TokenEvent) => void>();

  addEventListener(name: string, listener: (event: TokenEvent) => void): void {
    this.listeners.set(name, listener);
  }

  fire(name: string): void {
    this.listeners.get(name)?.({ button: 0, preventDefault: () => undefined });
  }

  removeEventListener(): void {}
}

const previousDocument = globalThis.document;

afterEach(() => {
  globalThis.document = previousDocument;
});

function mountTagToken() {
  const created: FakeToken[] = [];
  globalThis.document = Object.assign(Object.create(null), {
    createElement: () => {
      const token = new FakeToken();
      created.push(token);
      return token;
    },
  });
  const { snapshot, references } = referenceFixture();
  const store = createRendererStore(createInitialState(snapshot, undefined, references));
  const views = createReferenceNodeViews(store);
  const node = productSchema.node("tag_ref", { id: "tag-alpha", label: "alpha" });
  views.nodeViews.tag_ref?.(node);
  const token = created[0];
  assert.ok(token);
  return { store, views, token };
}

test("a save that renames nothing leaves reference tokens untouched", () => {
  const { store, views, token } = mountTagToken();
  const text = token.textContent;
  const writes = token.writes;
  store.update((state) => ({ ...state, sourceNodes: new Map(state.sourceNodes) }));
  assert.equal(token.writes, writes);
  assert.equal(token.textContent, text);
  views.destroy();
});

test("renaming a tag repaints its token", () => {
  const { store, views, token } = mountTagToken();
  store.update((state) => ({
    ...state,
    tags: new Map(state.tags).set("tag-alpha", tag("tag-alpha", "renamed")),
  }));
  assert.equal(token.textContent, "#renamed");
  assert.equal(token.getAttribute("aria-label")?.includes("renamed"), true);
  views.destroy();
});

function mountMention(attrs: MentionAttrs, calendarMentions: "open" | "inert" = "open") {
  const token = new FakeToken();
  globalThis.document = Object.assign(Object.create(null), { createElement: () => token });
  const { snapshot, references } = referenceFixture();
  const store = createRendererStore(createInitialState(snapshot, undefined, references));
  const views = createReferenceNodeViews(store, calendarMentions);
  views.nodeViews.mention_ref?.(productSchema.node("mention_ref", attrs));
  return { store, views, token };
}

function withLocation(run: (location: { hash: string }) => void): void {
  const previous = globalThis.window;
  const location = { hash: "#/tasks" };
  globalThis.window = Object.assign(Object.create(null), { location });
  try {
    run(location);
  } finally {
    globalThis.window = previous;
  }
}

const DAY = { kind: "day", id: "2026-11-30", label: "2026-11-30" };

test("a day token opens the journal day and pushes the back stack", () => {
  withLocation((location) => {
    const { store, token } = mountMention(DAY);
    token.fire("mouseenter");
    token.fire("click");
    assert.equal(location.hash, "#/journal/2026-11-30");
    assert.equal(navigateBack(store), true);
    assert.equal(location.hash, "#/tasks");
  });
});

test("a day token is inert in the standalone editor", () => {
  withLocation((location) => {
    const { token } = mountMention(DAY, "inert");
    token.fire("click");
    assert.equal(location.hash, "#/tasks");
    assert.equal(token.dataset.refAvailability, "inert");
  });
});

test("an event token is inert and has an accessible name", () => {
  withLocation((location) => {
    const { token } = mountMention({ kind: "event", id: "dentist", label: "Dentist" });
    token.fire("click");
    assert.equal(location.hash, "#/tasks");
    assert.equal(token.getAttribute("aria-label"), "Event Dentist");
    assert.equal(token.className, "reference-token reference-token-event");
  });
});

test("an unknown kind shows its label and never acts as a person", () => {
  withLocation((location) => {
    const { token } = mountMention({ kind: "later", id: "person-ada", label: "Later" });
    token.fire("click");
    assert.equal(token.textContent, "Later");
    assert.equal(token.className, "reference-token reference-token-unknown");
    assert.equal(location.hash, "#/tasks");
  });
});
