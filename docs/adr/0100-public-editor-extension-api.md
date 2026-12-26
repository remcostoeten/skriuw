# ADR-0100: A public extension renders one kind of fenced block in a sandbox

- Status: proposed
- Date: 2026-12-26

## Context

Features plug into the editor through `EditorExtension` in
`features/editor/extensions.ts`: node views, plugins, opening a selected node,
a writing assistant and image dialogs. It exists for module boundaries
([ADR-0055](0055-workspace-module-boundaries.md)). Its types are ProseMirror
and the renderer store, extensions are registered at build time, and it can
still change.

Opening it to third parties as it is would give their code every note in the
store, including unlocked locked notes, and access to the desktop commands. A
custom schema node would also break documents on every device without the
extension, because ProseMirror refuses unknown node types.

## Decision

Keep `EditorExtension` internal. The public API is a versioned message
protocol, not TypeScript types from the app.

### Scope

An extension renders fenced code blocks of one language. It receives the block
source, theme values, width and whether the note is read-only. It returns its
height and, after user input inside its frame, new source for that same block,
applied as one undoable edit with a size limit.

It gets nothing else: no editor, React or store, no other text or notes, no
commands or menus, no schema nodes, no network, files or storage. It cannot
claim a language that Skriuw renders itself.

The note stores an ordinary fence. Without the extension, on another device,
on mobile, on a public page or in an export, the block shows as code, and
search indexes it as code.

### Trust and sandbox

All extensions are untrusted.

- Each runs in a frame with `sandbox="allow-scripts"` and no
  `allow-same-origin`, in a host document whose content policy allows its
  script and no network. The app's policy stops the frame from navigating
  elsewhere.
- Every message is validated and bounded. A frame that fails or does not answer
  shows the source with an error.
- Blocks in locked notes are never given to an extension.
- Tauri
  [cannot tell an iframe's request from the window's](https://v2.tauri.app/security/capabilities/)
  on Linux and Android. A test on each platform must prove that a frame cannot
  reach desktop commands, the network or the parent page. A platform that fails
  loads no extensions.
- A frame may share the interface thread, so a looping script can freeze the
  window. A safe start with extensions off is required.

### Distribution

A user installs a local folder holding a manifest (identifier, name, version,
protocol version, fence language) and one script, then turns it on. There is no
marketplace, remote loading or automatic update. Extensions are installed per
device and do not sync.

### Stability

The protocol has an integer version. Within a version there are only additions,
and both sides ignore unknown fields. A breaking change is a new version, and
the old one keeps working for at least six months. A security fix may break it
at once. Until version 1 is declared there is no promise. Internal code never
carries one.

### Performance

The [performance contract](../performance-contract.md) still applies. Opening a
note paints the source at once. Frames are created when the app is idle, never
in the navigation task, reuse the block's last height and do not remount the
editor. Installed extensions are read after first paint. This allows one
exception to the rule against loading code after startup: the user's own
extensions. Measurements with and without an extension must meet the budgets.

## Plan

0. Publish nothing until this record is accepted, there is demand, and
   `features/editor/extensions.ts` has gone three months without a breaking
   change.
1. Prove the sandbox on desktop with one sample extension behind a developer
   setting, including the isolation, hang and performance tests.
2. Release local installs as experimental, protocol version 0.
3. Declare version 1 and publish the protocol and a template.

Web and mobile support, and any further thing an extension may contribute, each
need their own record.

## Consequences

- Extensions can add charts, custom diagrams and small interactive blocks. They
  cannot add commands, inline syntax, importers or themes.
- A block renders slightly after its note does.
- The internal contract can keep changing without breaking anyone.
