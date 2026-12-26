# Skriuw Web Clipper

A browser extension that saves a page or a selection as a note in the Skriuw desktop app on the same computer, with its address and pictures. See [ADR-0099](../../docs/adr/0099-web-clipper-loopback-bridge.md) for how the two talk.

## Install

There is no build step and no store listing yet.

1. Open `chrome://extensions` in Chrome, Edge or Brave and turn on developer mode.
2. Choose **Load unpacked** and select this folder.
3. In Skriuw, open **Settings → Agents**, turn on **Let the web clipper add notes** and copy the clipper token.
4. Paste the token into the extension's options.

## Use

Click the toolbar button and choose **Clip page** or **Clip selection**, use the context menu, or press `Alt+Shift+S`. Skriuw has to be open.

Chromium browsers only. Firefox needs a different background entry in the manifest.
