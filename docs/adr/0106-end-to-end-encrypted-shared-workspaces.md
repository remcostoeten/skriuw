# ADR-0106: A shared workspace is its own end-to-end encrypted log

- Status: proposed
- Date: 2026-12-26
- Extends: [ADR-0043](0043-end-to-end-encrypted-sync.md),
  [ADR-0046](0046-per-account-local-workspaces.md)

## Context

Each account has one cloud workspace with one ordered log and, when encryption
is on, one content key derived from a recovery code. ADR-0043 states that
inviting others needs a way to distribute keys and leaves it open. Issue #686
asks for roles, per-document access, invitations, presence and shared comments.

The service already stores `owner`, `editor` and `viewer` roles, but creates
only owners. It sends no email.

## Decision

### The unit of sharing is a workspace

A shared workspace has its own log, keys, member list and local database. There
are no per-document or per-folder permissions. One log with a filtered view per
member would break the unbroken sequence that clients require, and the service
would have to know which note each sealed operation touches.

Sharing a folder creates a shared workspace and copies the folder into it. The
original moves to the trash once the copy has uploaded. History stays in the
personal workspace. Links that would cross the boundary are listed before the
user confirms.

### Roles

Owners manage members and write. Editors write. Viewers read. A workspace can
have several owners and always has at least one.

### Keys

- Each account that shares gets an X25519 key to receive keys and an Ed25519
  key to sign. The private halves are sealed under a key derived from a sharing
  recovery code, with the format and derivation of ADR-0043 and a separate
  salt domain. The service stores the sealed bytes, and devices cache the keys.
  It is a separate code because the sync code is never stored and is tied to
  one workspace.
- A shared workspace has random 32-byte content keys, numbered by epoch. An
  owner wraps each one to each member's public key with HPKE (RFC 9180).
  Content is sealed as in ADR-0043, with the epoch added to the bound context.
- Membership is a signed, hash-chained list of creation, additions, removals,
  role changes and new epochs. Clients verify it and wrap keys only for members
  on it. The service's membership table controls access but is not trusted to
  decide who gets a key.
- The author signs every operation inside the sealed payload, including the
  membership list head the author saw. Viewers hold the content key, so
  encryption alone does not prove who may have written. Clients refuse an
  operation whose signer could not write in that epoch.

### Invitations

An owner creates a single-use link that expires after seven days. The URL
fragment holds a random secret and the owner's key fingerprint, so the service
sees neither. The recipient signs in and sends their public keys, authenticated
with the secret. The owner confirms the account, and the owner's device adds
the member and wraps every epoch key for them. The member can join once that
device has been online. New members see everything, including what was written
before they joined.

### Removal and revocation

- The service refuses a removed member's pushes, pulls, chunk and checkpoint
  requests at once and closes their open sockets.
- An owner's device records the removal, starts a new epoch, wraps the new key
  for the remaining members and publishes a checkpoint under it. Demoting a
  writer also starts a new epoch.
- The service refuses writes under an old epoch. A client seals a refused
  operation again under the new key. It never does so after a lost reply,
  because a retry must be byte-identical.
- A removed member keeps what their device already downloaded and the old keys.
  Old content is not encrypted again. Their unsent edits stay on their device
  and are listed as blocked.
- A member who loses a device is removed, gets a new identity and is invited
  again.
- The last owner hands over ownership or deletes the workspace. Deleting an
  account ([ADR-0056](0056-account-deletion.md)) keeps workspaces that have
  another owner and purges the rest, after naming them. Members keep their
  local copies.

### Conflicts

The rules of [ADR-0037](0037-automatic-sync-convergence.md) and
[ADR-0067](0067-field-writes-converge-by-server-order.md) apply unchanged: the
later write in server order wins, and a losing document body is kept in history
on its author's device. There is no live co-editing. Because the loser is now
another person, the author sees in the note that their version was replaced and
can restore it. The
[known divergences](../specs/sync-guarantees.md#known-divergences) are fixed
before editors ship.

### Comments and presence

Comment threads use the existing annotation records, and the author is the
verified signer. A reply does not save the document. Starting a thread adds an
anchor to it, so viewers cannot comment. Presence says who has which note open.
It is sealed, relayed over the existing socket and never stored.

### What the service learns

In addition to the visible list in ADR-0043, the service learns which accounts
are members, their email addresses and roles, their public keys, who was
invited and when, when epochs change, which account and device wrote each
operation and how large it was, and when members are connected. It does not
learn the workspace name, titles, bodies, comments, entity identifiers,
operation types, signatures or which note someone has open.

A malicious service can still withhold, reorder or roll back the log, as in
ADR-0043. It can hide a removal from a member, who then keeps sealing under the
old key. The membership head in each signature exposes that only when members
see each other's later operations.

Locked notes and public links are not offered in shared workspaces.

### Migration

- Personal workspaces do not change. Nothing is encrypted again, and sharing
  works whether personal sync is encrypted or not. Shared workspaces are
  encrypted from their first operation, so they have no plaintext period.
- The service allows one personal workspace per owner plus any number of shared
  ones, with random IDs in the existing `w_` format. It adds storage for
  identities, invitations, wrapped keys and the membership list. The write-once
  encryption record stays for personal workspaces, and shared ones keep a list
  of epochs.
- The local workspace registry maps an account to several workspaces. One is
  open and syncing at a time. Switching restarts the desktop app today, so
  switching without a restart is part of the first phase.
- The Worker deploys before the clients. It accepts a join only from a build
  that reports support
  ([ADR-0070](0070-tolerant-sync-reader.md)).

## Plan

0. Ship the cheaper steps: read-only shared folders and comments on public
   links. Start phase 1 only when demand for more is recorded in #686 and the
   [sync guarantees](../specs/sync-guarantees.md) hold.
1. Identities, the membership list, epochs, invitations, removal, switching
   without a restart and viewers. An external review of the key design is
   required before release.
2. Editors, signed writes, the replaced-version notice and the divergence
   fixes.
3. Comments and presence.

Live co-editing and per-document access each need their own record.

## Consequences

- Sharing is coarse. To give someone one note, a user shares a workspace that
  holds it, or publishes a link.
- Users who lose the sharing code and every signed-in device need a new
  invitation to each workspace.
- Rejected: per-document keys inside the personal workspace, keys held by the
  service, and one code typed by every member, which can neither be revoked nor
  attributed.
