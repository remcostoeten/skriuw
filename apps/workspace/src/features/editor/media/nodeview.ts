import type { StoredRecording } from "../extensions";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import { glyphMarkup } from "@/shared/icons/markup";
import { attachmentType } from "@/platform/browser/media-types";
import { revealMediaBlob } from "@/platform/runtime/commands";
import {
  resolveImageBlobUrl,
  resolveMediaPlaybackUrl,
  saveAttachmentCopy,
} from "@/platform/runtime/media-urls";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { showToast } from "@/shared/ui/toast";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { MEDIA_ACCEPT } from "./image-input";
import { mediaUploadState, setMediaUploadState, subscribeMediaUploads } from "./upload-state";
import { createUploadStatus } from "./touch-ui";
import { isMediaKind, mediaTitleFromSource, type MediaKind } from "../schema";
import { t } from "@/shared/i18n/translate";

export type MediaOpenHandler = (src: string) => void;

export type MediaUploadHandler = (file: File, assignedId: string) => void;

export type MediaTranscribeHandler = (recording: StoredRecording) => void;

type VideoPlayerElement = HTMLDivElement & { disposePlayer: () => void };

const videoControlIcons = {
  play: glyphMarkup("play"),
  pause: glyphMarkup("pause"),
  volume: glyphMarkup("speaker_2"),
  muted: glyphMarkup("speaker_mute"),
  loop: glyphMarkup("arrow_repeat_all"),
  popOut: glyphMarkup("picture_in_picture_enter"),
  returnToNote: glyphMarkup("picture_in_picture_exit"),
  fullscreen: glyphMarkup("full_screen_maximize"),
} as const;

const placeholders = {
  video: "editor.videoUrlPlaceholder",
  audio: "editor.audioUrlPlaceholder",
  file: "editor.fileUrlPlaceholder",
} as const satisfies Record<MediaKind, string>;

function normalizeSource(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function clampVolume(value: number): number {
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const wholeSeconds = Math.floor(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainingSeconds = wholeSeconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function createControlButton(label: string, icon: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-video-control";
  button.setAttribute("aria-label", label);
  button.innerHTML = `<span aria-hidden="true">${icon}</span>`;
  return button;
}

function createVideoPlayer(src: string, onFailure?: () => void): VideoPlayerElement {
  const player = document.createElement("div") as VideoPlayerElement;
  const lifecycle = new AbortController();
  player.className = "note-video-player";
  player.dataset.pip = "false";

  const video = document.createElement("video");
  video.className = "note-media note-video-media";
  video.preload = "auto";
  video.playsInline = true;
  video.src = src;
  player.disposePlayer = () => {
    lifecycle.abort();
    video.pause();
  };
  player.append(video);

  const centerPlay = createControlButton(t("editor.playVideo"), videoControlIcons.play);
  centerPlay.classList.add("note-video-center-play");
  player.append(centerPlay);

  const controls = document.createElement("div");
  controls.className = "note-video-controls";
  controls.setAttribute("aria-label", t("editor.videoControls"));

  const play = createControlButton(t("editor.playVideo"), videoControlIcons.play);
  const time = document.createElement("output");
  time.className = "note-video-time";
  time.setAttribute("aria-label", t("editor.playbackTime"));
  const seek = document.createElement("input");
  seek.type = "range";
  seek.className = "note-video-seek";
  seek.min = "0";
  seek.max = "0";
  seek.step = "0.1";
  seek.value = "0";
  seek.setAttribute("aria-label", t("editor.playbackPosition"));

  const volume = document.createElement("div");
  volume.className = "note-video-volume";
  const mute = createControlButton(t("editor.muteVideo"), videoControlIcons.volume);
  const volumeInput = document.createElement("input");
  volumeInput.type = "range";
  volumeInput.className = "note-video-volume-input";
  volumeInput.min = "0";
  volumeInput.max = "1";
  volumeInput.step = "0.01";
  volumeInput.value = String(video.volume);
  volumeInput.setAttribute("aria-label", t("editor.volume"));
  volume.append(mute, volumeInput);
  let lastAudibleVolume = video.volume || 0.5;

  const loop = createControlButton(t("editor.loopOn"), videoControlIcons.loop);
  loop.setAttribute("aria-pressed", String(video.loop));
  const pip = createControlButton(t("editor.keepPlaying"), videoControlIcons.popOut);
  const fullscreen = createControlButton(t("editor.enterFullscreen"), videoControlIcons.fullscreen);
  controls.append(play, time, seek, volume, loop, pip, fullscreen);
  player.append(controls);

  function togglePlayback(): void {
    if (video.paused) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
    }
  }

  function updatePlaybackState(): void {
    const isPlaying = !video.paused && !video.ended;
    const label = isPlaying ? t("editor.pauseVideo") : t("editor.playVideo");
    play.setAttribute("aria-label", label);
    centerPlay.setAttribute("aria-label", label);
    play.firstElementChild!.innerHTML = isPlaying
      ? videoControlIcons.pause
      : videoControlIcons.play;
    centerPlay.firstElementChild!.innerHTML = isPlaying
      ? videoControlIcons.pause
      : videoControlIcons.play;
    centerPlay.hidden = isPlaying;
  }

  function updateTimeline(): void {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    seek.max = String(duration);
    seek.value = String(Math.min(video.currentTime, duration));
    const position = formatPlaybackTime(video.currentTime);
    time.value = `${position} / ${formatPlaybackTime(duration)}`;
    time.textContent = time.value;
    seek.setAttribute(
      "aria-valuetext",
      t("editor.positionOfDuration", { position, duration: formatPlaybackTime(duration) }),
    );
  }

  function updateVolume(): void {
    const value = video.muted ? 0 : clampVolume(video.volume);
    if (!video.muted && value > 0) lastAudibleVolume = value;
    volumeInput.value = String(value);
    volumeInput.setAttribute("aria-valuetext", `${Math.round(value * 100)}%`);
    const isMuted = video.muted || value === 0;
    mute.setAttribute("aria-label", isMuted ? t("editor.unmuteVideo") : t("editor.muteVideo"));
    mute.firstElementChild!.innerHTML = isMuted
      ? videoControlIcons.muted
      : videoControlIcons.volume;
  }

  function updateFullscreen(): void {
    const isFullscreen = document.fullscreenElement === player;
    fullscreen.setAttribute(
      "aria-label",
      isFullscreen ? t("editor.exitFullscreen") : t("editor.enterFullscreen"),
    );
  }

  play.addEventListener("click", togglePlayback);
  centerPlay.addEventListener("click", togglePlayback);
  seek.addEventListener("input", () => {
    video.currentTime = Number(seek.value);
    updateTimeline();
  });
  mute.addEventListener("click", () => {
    if (video.muted || video.volume === 0) {
      video.muted = false;
      video.volume = lastAudibleVolume;
    } else {
      lastAudibleVolume = video.volume;
      video.muted = true;
    }
  });
  volumeInput.addEventListener("input", () => {
    const value = clampVolume(Number(volumeInput.value));
    if (value > 0) lastAudibleVolume = value;
    video.muted = false;
    video.volume = value;
  });
  volumeInput.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const value = clampVolume(video.volume + (event.deltaY < 0 ? 0.01 : -0.01));
      if (value > 0) lastAudibleVolume = value;
      video.muted = false;
      video.volume = value;
    },
    { passive: false },
  );
  loop.addEventListener("click", () => {
    video.loop = !video.loop;
    loop.setAttribute("aria-pressed", String(video.loop));
    loop.setAttribute("aria-label", video.loop ? t("editor.loopOff") : t("editor.loopOn"));
  });
  pip.addEventListener("click", () => {
    const active = player.dataset.pip === "true";
    player.dataset.pip = String(!active);
    pip.setAttribute("aria-label", active ? t("editor.keepPlaying") : t("editor.returnVideo"));
    pip.firstElementChild!.innerHTML = active
      ? videoControlIcons.popOut
      : videoControlIcons.returnToNote;
  });
  fullscreen.addEventListener("click", () => {
    if (document.fullscreenElement === player) {
      void document.exitFullscreen();
    } else {
      void player.requestFullscreen?.();
    }
  });
  video.addEventListener("play", updatePlaybackState);
  video.addEventListener("pause", updatePlaybackState);
  video.addEventListener("ended", updatePlaybackState);
  video.addEventListener("loadedmetadata", updateTimeline);
  video.addEventListener("timeupdate", updateTimeline);
  video.addEventListener("volumechange", updateVolume);
  video.addEventListener("error", () => onFailure?.());
  document.addEventListener("fullscreenchange", updateFullscreen, {
    signal: lifecycle.signal,
  });
  video.addEventListener("loadeddata", () => {
    // WebKitGTK does not paint a poster frame for a paused video until a
    // frame is decoded; seeking after loadeddata forces that first frame.
    if (video.currentTime === 0) video.currentTime = 0.001;
  });
  updatePlaybackState();
  updateTimeline();
  updateVolume();

  return player;
}

function disposePlayer(element: HTMLElement | null): void {
  if (element instanceof HTMLDivElement && "disposePlayer" in element) {
    (element as VideoPlayerElement).disposePlayer();
  }
}

function createPlayer(
  kind: MediaKind,
  src: string,
  title: string,
  onOpen?: MediaOpenHandler,
  onFailure?: () => void,
) {
  if (kind === "video") {
    return createVideoPlayer(src, onFailure);
  }
  if (kind !== "file") {
    const player = document.createElement(kind);
    player.className = "note-media";
    player.controls = true;
    player.preload = "metadata";
    if (onFailure) {
      player.addEventListener("error", onFailure);
    }
    player.src = src;
    return player;
  }
  const link = document.createElement("a");
  link.className = "note-media note-media-file";
  link.dataset.mediaFile = "true";
  link.href = src;
  link.textContent = title || mediaTitleFromSource(src);
  link.addEventListener("click", (event) => {
    event.preventDefault();
    onOpen?.(src);
  });
  return link;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Attachment = {
  contentHash: string;
  mimeType: string;
  byteSize: number;
};

function attachmentFileName(title: string, mimeType: string): string {
  const extension = attachmentType(mimeType)?.extension;
  const name = title || "attachment";
  if (!extension || name.toLowerCase().endsWith(`.${extension}`)) return name;
  return `${name}.${extension}`;
}

function reportAttachmentFailure(message: string, detail: string): void {
  console.error("attachment action failed", detail);
  showToast({ message, description: detail });
}

function createAttachmentCard(
  attachment: Attachment,
  title: string,
  onLeave: () => void,
): HTMLElement {
  const { contentHash, mimeType, byteSize } = attachment;
  const card = document.createElement("div");
  card.className = "note-attachment";
  const name = document.createElement("span");
  name.className = "note-attachment-name";
  name.textContent = title || t("editor.untitledFile");
  const facts = document.createElement("span");
  facts.className = "note-attachment-facts";
  facts.textContent = `${attachmentType(mimeType)?.label ?? t("editor.file")} · ${formatByteSize(byteSize)}`;
  const save = document.createElement("button");
  save.type = "button";
  save.className = "note-media-submit";
  save.textContent = t("editor.saveCopy");
  save.addEventListener("click", () => {
    saveAttachmentCopy(contentHash, mimeType, attachmentFileName(title, mimeType)).catch((error) =>
      reportAttachmentFailure(t("editor.saveFileFailed"), String(error)),
    );
  });
  card.append(name, facts, save);
  if (!isBrowserRuntime()) {
    const reveal = document.createElement("button");
    reveal.type = "button";
    reveal.className = "note-media-submit";
    reveal.textContent = t("editor.showInFolder");
    reveal.addEventListener("click", () => {
      revealMediaBlob(contentHash, mimeType).catch((error) =>
        reportAttachmentFailure(t("editor.showFileFailed"), String(error)),
      );
    });
    card.append(reveal);
  }
  card.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onLeave();
  });
  return card;
}

function createEmptyState(
  kind: MediaKind,
  onSubmit: (src: string) => void,
  onPickFile?: () => void,
) {
  const form = document.createElement("form");
  form.className = "note-media-empty";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "note-media-input";
  input.placeholder = t(placeholders[kind]);
  input.spellcheck = false;
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "note-media-submit";
  submit.textContent = t("editor.embed");
  form.append(input, submit);
  if (onPickFile) {
    const upload = document.createElement("button");
    upload.type = "button";
    upload.className = "note-media-submit";
    upload.textContent = t("editor.upload");
    upload.addEventListener("click", onPickFile);
    form.append(upload);
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const src = normalizeSource(input.value);
    if (src) onSubmit(src);
  });
  return { form, input };
}

/**
 * Media embeds hold either a URL (`src`) or a workspace blob reference
 * (`refId`). Stored blobs resolve lazily: the view renders a loading shell
 * until the attach operation lands in the store, then upgrades to a player.
 */
export function createMediaNodeView(
  store: RendererStore,
  node: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  onOpen?: MediaOpenHandler,
  onUpload?: MediaUploadHandler,
  onTranscribe?: MediaTranscribeHandler,
): NodeView {
  const dom = document.createElement("div");
  let input: HTMLInputElement | null = null;
  let unsubscribe: (() => void) | null = null;
  let unsubscribeUploads: (() => void) | null = null;
  let resolvedRefId: string | null = null;
  let paintedKey = "";

  function setAttrs(attrs: Record<string, unknown>): void {
    const position = getPos();
    if (position === undefined) return;
    const current = view.state.doc.nodeAt(position);
    if (!current) return;
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...current.attrs, ...attrs }));
    view.focus();
  }

  function setSource(src: string): void {
    setAttrs({ src, title: mediaTitleFromSource(src) });
  }

  function pickStored(kind: MediaKind): void {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = MEDIA_ACCEPT[kind];
    picker.hidden = true;
    document.body.append(picker);
    picker.addEventListener("change", () => {
      const file = picker.files?.[0] ?? null;
      picker.remove();
      if (!file || !onUpload) return;
      const assignedId = crypto.randomUUID();
      setAttrs({ refId: assignedId, title: file.name });
      onUpload(file, assignedId);
    });
    picker.addEventListener("cancel", () => picker.remove());
    picker.click();
  }

  function paintFailure(message: string): void {
    disposePlayer(dom.firstElementChild as HTMLElement | null);
    dom.dataset.mediaState = "missing";
    const notice = document.createElement("p");
    notice.className = "note-media-error";
    notice.textContent = message;
    dom.replaceChildren(notice);
  }

  function removeNode(refId: string): void {
    const position = getPos();
    if (position === undefined) return;
    const current = view.state.doc.nodeAt(position);
    if (!current || current.type.name !== "media") return;
    setMediaUploadState(refId, null);
    view.dispatch(view.state.tr.delete(position, position + current.nodeSize));
  }

  function rerender(): void {
    const position = getPos();
    const current = position === undefined ? null : view.state.doc.nodeAt(position);
    if (current) render(current);
  }

  function stopWatching(): void {
    unsubscribe?.();
    unsubscribe = null;
    unsubscribeUploads?.();
    unsubscribeUploads = null;
  }

  function paintStored(kind: MediaKind, refId: string, title: string): void {
    const image = store.getState().images.get(refId);
    if (!image) {
      const upload = mediaUploadState(refId);
      dom.dataset.mediaState = upload?.status === "failed" ? "failed" : "loading";
      dom.replaceChildren(...(upload ? [createUploadStatus(upload, () => removeNode(refId))] : []));
      unsubscribe ??= store.subscribe((state) => state.images, rerender);
      unsubscribeUploads ??= subscribeMediaUploads(rerender);
      return;
    }
    stopWatching();
    resolvedRefId = refId;
    const { contentHash, mimeType, byteSize } = image;
    if (kind === "file") {
      dom.dataset.mediaState = "ready";
      dom.replaceChildren(
        createAttachmentCard({ contentHash, mimeType, byteSize }, title, () => view.focus()),
      );
      return;
    }
    function mount(player: HTMLElement): void {
      if (kind !== "audio" || !onTranscribe) {
        dom.replaceChildren(player);
        return;
      }
      const transcribe = document.createElement("button");
      transcribe.type = "button";
      transcribe.className = "note-media-submit";
      transcribe.textContent = t("editor.transcribe");
      transcribe.addEventListener("click", () => onTranscribe({ refId, contentHash, mimeType }));
      dom.replaceChildren(player, transcribe);
    }
    resolveMediaPlaybackUrl(contentHash, mimeType)
      .then((url) => {
        if (resolvedRefId !== refId) return;
        dom.dataset.mediaState = "ready";
        function retryWithBlobUrl(): void {
          resolveImageBlobUrl(contentHash, mimeType)
            .then((fallbackUrl) => {
              if (resolvedRefId !== refId) return;
              if (fallbackUrl === url) {
                paintFailure(t("editor.videoUnplayable"));
                return;
              }
              disposePlayer(dom.firstElementChild as HTMLElement | null);
              mount(
                createPlayer(kind, fallbackUrl, title, onOpen, () => {
                  if (resolvedRefId !== refId) return;
                  paintFailure(t("editor.videoUnplayable"));
                }),
              );
            })
            .catch(() => {
              if (resolvedRefId !== refId) return;
              paintFailure(t("editor.videoUnplayable"));
            });
        }
        mount(createPlayer(kind, url, title, onOpen, retryWithBlobUrl));
      })
      .catch(() => {
        if (resolvedRefId !== refId) return;
        paintFailure(t("editor.mediaMissing"));
      });
  }

  function render(current: ProseMirrorNode): void {
    const kind = isMediaKind(current.attrs.kind) ? current.attrs.kind : "video";
    const src = String(current.attrs.src ?? "");
    const refId = String(current.attrs.refId ?? "");
    const title = String(current.attrs.title ?? "");
    const key = `${kind}\0${refId}\0${src}`;
    if (key === paintedKey && dom.dataset.mediaState === "ready") {
      return;
    }
    paintedKey = key;
    disposePlayer(dom.firstElementChild as HTMLElement | null);
    dom.className = "note-media-block";
    dom.dataset.mediaKind = kind;
    input = null;
    if (refId) {
      paintStored(kind, refId, title);
      return;
    }
    resolvedRefId = null;
    dom.dataset.mediaState = src ? "ready" : "empty";
    disposePlayer(dom.firstElementChild as HTMLElement | null);
    dom.replaceChildren();
    if (!src) {
      const upload = onUpload === undefined ? undefined : () => pickStored(kind);
      const empty = createEmptyState(kind, setSource, upload);
      input = empty.input;
      dom.append(empty.form);
      return;
    }
    dom.append(createPlayer(kind, src, title, onOpen));
  }

  render(node);

  return {
    dom,
    update(next) {
      if (next.type.name !== "media") return false;
      render(next);
      return true;
    },
    selectNode() {
      dom.classList.add("is-selected");
      input?.focus();
    },
    deselectNode() {
      dom.classList.remove("is-selected");
    },
    destroy() {
      disposePlayer(dom.firstElementChild as HTMLElement | null);
      stopWatching();
    },
    stopEvent: (event) => event.target instanceof HTMLElement && dom.contains(event.target),
    ignoreMutation: () => true,
  };
}
