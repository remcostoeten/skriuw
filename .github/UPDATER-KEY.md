# Updater signing key

The desktop updater installs only what the key behind
`plugins.updater.pubkey` in `apps/workspace/src-tauri/tauri.conf.json` signed.
Losing the private key or its password strands every installed copy: they keep
running and never update again. A leaked key lets its holder sign an update that
installed copies accept, if they can also replace the download.

## Custody

- `release-v2.yml` reads the private key and its password from the repository
  secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
  GitHub cannot show a secret again, so the secrets are not a backup.
- Keep the key file and its password in the maintainer's password manager, and a
  second copy offline. Never commit either, and never send them over chat or
  mail.
- After changing a copy or a secret, check that the backup still signs:
  `tauri signer sign --private-key-path <key> <any file>`.

## Planned rotation

An installed copy only trusts the public key it was built with, so the change
takes two releases.

1. Generate the new pair: `tauri signer generate -w <new key file>`.
2. Back up the new key and password as above.
3. Release A: put the new public key in `tauri.conf.json` and sign the release
   with the **old** key. Copies that install A trust the new key from then on.
4. Change both secrets to the new key.
5. Release B and later are signed with the new key.
6. Keep the old key. A copy that skipped A rejects B and needs A or a manual
   download. Say so in B's release notes.

## Lost or leaked key

A lost key cannot be replaced for installed copies. Publish a release with a new
public key, and tell users on the download page and in the release notes to
install it by hand.

After a leak, rotate as above if the old key can still sign release A, and
remove any asset you did not publish. State what happened in the release notes.

## Drill

Run a rotation on a test channel: build one app whose updater endpoint points at
a test release, rotate as above, and confirm the installed test app updates
twice.

| Date | Result |
| --- | --- |
| not run yet | |
