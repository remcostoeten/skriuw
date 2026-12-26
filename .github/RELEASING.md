# Releasing v2

The maintainer (the repository owner) is the only person who cuts releases. The
version tag publishes: there is no draft to approve by hand.

Signing key custody and rotation are in [UPDATER-KEY.md](UPDATER-KEY.md).

## Before the tag

- [ ] CI v2 is green on `daddy`. `release-v2.yml` refuses a red commit.
- [ ] D1 migrations the release needs are applied to production, then the Worker
      is deployed (`apps/sync`). Apply migrations first: a Worker that reads a
      missing column fails. `release-v2.yml` also refuses a Worker without the
      sync capabilities the clients need.
- [ ] `apps/workspace/src-tauri/tauri.conf.json` carries the new version in a
      commit titled `chore(v2): release v2-vX.Y.Z`. Keep the minor version of
      `@tauri-apps/cli` equal to that of the `tauri` crate, or the updater cannot
      tell which package installed the app.

## Publish

- [ ] Push the tag `v2-vX.Y.Z`. `release-v2.yml` builds macOS (both
      architectures), Linux and Windows, boots the packaged app, publishes the
      release, and starts the channel workflows. It takes about 20 to 25 minutes.
- [ ] Replace the raw commit subjects in the release notes:
      `gh release edit v2-vX.Y.Z --notes-file notes.md`.

## After publishing

- [ ] The channel workflows are green: Linux repositories, AUR, Homebrew, Scoop,
      winget, Flatpak, Nix, Chocolatey and the container image. See
      [the channel list](../tools/packaging/README.md).
- [ ] The winget pull request merged, and Chocolatey left moderation.
- [ ] An installed copy of the previous version updates itself.
- [ ] The site is deployed when download or documentation pages changed. It does
      not deploy on its own unless `SITE_AUTO_DEPLOY` is on; see
      [web deployment](../docs/development.md#web-deployment).

## Mobile stores

Not published yet. See
[the submission checklist](../tools/packaging/mobile/submission-checklist.md).

## Supported platforms

| Platform | Built for | Booted in CI |
| --- | --- | --- |
| Linux | x86_64 with WebKitGTK 4.1 and glibc 2.35 or newer (Ubuntu 22.04, Debian 12, current Fedora and Arch) | yes |
| Windows | x86_64 with WebView2 (Windows 10 and 11) | no |
| macOS | Apple silicon and Intel | no |
| Browser | current Chrome, Edge, Firefox and Safari | Chrome |

## Hotfix

For data loss, a security problem or an app that does not start:

1. Fix on a branch from the last release tag, or from `daddy` when it is
   releasable.
2. Merge to `daddy` and wait for CI v2 to pass.
3. Release a patch version with the steps above. From a green commit to published
   binaries takes about an hour including CI.
4. A published version is never replaced. Release a newer one.

## Support

Skriuw is maintained by one person. Security fixes target the latest v2 release,
so update before reporting. There is no response-time guarantee outside the
acknowledgement in [SECURITY.md](SECURITY.md).
