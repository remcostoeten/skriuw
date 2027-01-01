# Startup without the sign-in fingerprint

Date: 2027-01-01

Revisions: `perf/startup-splash` against its base `6e3c53a53` (#766).

Reference machine: Intel Core i7-10700F, 16 logical CPUs, 15.5 GiB RAM, Arch
Linux 7.3.9, WebKitGTK.

## Cause

The auth client was created with Better Auth's Sentinel plugin, which
fingerprints the machine (canvas, audio, fonts) 100 ms after the page loads and
posts the result to `kv.better-auth.com`. It did so on every launch, signed in
or not. In a WebKit profile the work blocked the main thread around the first
paint. It matches the unexplained task of about 250 ms in
[Desktop startup](2026-11-09-desktop-startup.md).

The server reads the fingerprint only on requests that are not GET, and checks
it only on sign-in, sign-up and other sensitive routes. The plugin is now
created by the first such request. A desktop without a stored credential also
answers its own session read, so a signed-out launch sends nothing.

## Real desktop binary, signed out

Two release builds that differ only in the renderer, each with the same timing
script in `index.html`, which is not committed. The script answered external
requests locally. The launches alternated under Xvfb with software rendering,
against a generated workspace of 702 notes, with a warm font cache and no
session bus, at a load average of 9 to 15. Milliseconds after the process
started, median of 11 launches before and 12 after. One launch before the
change reported no timings and is left out.

| Phase | Before | After |
| --- | --- | --- |
| First paint | 1471 | 1141 |
| Responsive | 1716 | 1329 |
| Longest stall after first paint | 457 | 146 |
| External requests | 2 | 0 |

## Renderer only

The production renderer in a bare WebKitGTK window with a mocked backend.
Milliseconds after navigation, median of 14 launches each.

| Phase | Signed out, before | Signed out, after | Signed in, before | Signed in, after |
| --- | --- | --- | --- | --- |
| First paint | 1058 | 773 | 1095 | 783 |
| Responsive | 1235 | 944 | 1252 | 934 |
| Longest stall after first paint | 443 | 146 | 453 | 126 |
| External requests | 2 | 0 | 2 | 1 |

## Tried without a gain

- Skipping the two layouts that the sidebar and the editor force before the
  first paint: 830 ms against 841 ms. The first frame needs that work anyway.
- Startup bundle size: 698 KB of extra minified code in the main chunk moved
  the first paint from 932 to 934 ms, so splitting it further is not worth it.
- Removing the second copy of the Tailwind reset that
  `@remcostoeten/auth-drawer` ships: a full style recalculation stayed at about
  90 ms.
