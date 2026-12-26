# ADR-0101: Interface text lives in typed catalogs, English is the source

- Status: accepted
- Date: 2026-12-26

## Context

Every interface string was written inline in the renderer, and most dates were
formatted with the device's locale or a fixed `en`. Skriuw needs Dutch now and
Frisian later, without growing the startup path
([performance contract](../performance-contract.md)) and without a network or
build step that can fail at runtime.

## Decision

A small typed translator of our own, in `apps/workspace/src/shared/i18n`. No
library: the app needs lookup, placeholders and plurals, the platform already
has `Intl` for the rest, and a library would add startup weight and a second
way to type keys.

### Catalogs

`en/<area>.ts` is the source, one file per feature area, so areas can be
translated in parallel. `nl/<area>.ts` is typed as a translation of it, so a
missing or extra key does not compile, and a test checks keys, placeholders and
plural forms. A key is `area.name`; `t` only accepts keys that exist and asks
for exactly the placeholders of the English message.

English ships in the startup bundle and is the fallback. Another language is
one lazy chunk, loaded before the first render when it is the chosen one, and
cached by the service worker like other chunks.

### Calling it

Components take `const t = useT()` and redraw when the language changes. Other
code calls the imported `t` at the moment the text is used. Text in a
module-level table is a getter, because a value computed at import time would
keep the language it was computed in. A memo that stores translated text lists
`t` in its dependencies.

Identifiers stay English: command ids, command and shortcut groups, stored
values and DOM ids. Groups are translated where they are shown.

### Plurals and placeholders

Placeholders are `{{name}}`; single braces appear in TeX examples. A plural
message has `one` and `other` forms chosen by `Intl.PluralRules` from `count`.
The other CLDR forms are accepted for a language that needs them. Whole
sentences are one message; a sentence is not assembled from translated parts.

### Dates and numbers

`formatLocale` and `localDateFormat` give the locale to format with. In English
nothing changes: the device's locale, or `en` where the code used it. In Dutch
it is the device's Dutch locale, such as `nl-BE`, and otherwise `nl`.

### Week start

Weeks start on Monday, as before, in both languages. A language that needs
another day, or a user setting, should read `Intl.Locale` week information and
pass it to `weekStart` in `renderer-core`; the grids already take their first
day from that one function.

### The setting

The `language` workspace setting is `system`, `en` or `nl`, and `system` is the
default. `system` takes the first of the device's languages that Skriuw speaks,
and English otherwise. The choice is mirrored in local storage for the screens
shown before the workspace opens, and `lang` on the document follows it.

### Frisian

Frisian is added as `fy` once a person has written it. Nothing is machine
translated. Until then a device set to Frisian falls through to its next
language. `Intl` support for `fy` varies between engines, so dates should fall
back to Dutch formatting.

### Right to left

Neither language needs it. Adding a right-to-left language would take: `dir` on
the document from the language; logical spacing, position and border utilities
in place of left and right ones; mirrored directional icons; mirrored edge
swipes, panel resize handles, drag offsets and popover placement; and
`dir="auto"` on editor blocks so note text follows its own direction.

## Consequences

The first slice covers the app shell, navigation, sidebar and Settings,
including the shortcut list. Editor, planning, AI, transfer, command palette,
sign-in and other areas are still English and have empty catalogs waiting.
Messages that come from the Rust core, the mobile app, the site and the text in
`index.html` are not covered by these catalogs. Settings search matches the
active language.
