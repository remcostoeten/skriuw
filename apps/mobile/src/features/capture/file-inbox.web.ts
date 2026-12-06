import { createCaptureInbox, createMemoryInboxFile, type CaptureInbox } from "./inbox";

export function createDeviceCaptureInbox(): CaptureInbox {
  return createCaptureInbox(createMemoryInboxFile());
}
