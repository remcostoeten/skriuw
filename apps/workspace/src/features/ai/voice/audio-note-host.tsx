import { Suspense, lazy, useEffect, useState } from "react";
import type { EditorAssistantHostProps } from "@/features/editor/extensions";
import { type AudioNoteRequest, registerAudioNoteListener } from "./audio-note-controller";

const RecordBar = lazy(async () => {
  const module = await import("./record-bar");
  return { default: module.RecordBar };
});

const TranscriptBar = lazy(async () => {
  const module = await import("./transcript-bar");
  return { default: module.TranscriptBar };
});

type Session = { id: number; request: AudioNoteRequest };

/** Stays tiny until asked: the recorder and transcriber load on first use. */
export function AudioNoteHost({ store, getView, getNoteId }: EditorAssistantHostProps) {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(
    () =>
      registerAudioNoteListener({
        getView,
        open: (request) => setSession((current) => ({ id: (current?.id ?? 0) + 1, request })),
      }),
    [getView],
  );

  if (session === null) return null;
  function close(): void {
    setSession(null);
  }
  const { request } = session;
  return (
    <Suspense fallback={null}>
      {request.kind === "record" ? (
        <RecordBar
          key={session.id}
          store={store}
          getView={getView}
          getNoteId={getNoteId}
          onClose={close}
        />
      ) : (
        <TranscriptBar
          key={session.id}
          store={store}
          recording={request.recording}
          getView={getView}
          getNoteId={getNoteId}
          onClose={close}
        />
      )}
    </Suspense>
  );
}
