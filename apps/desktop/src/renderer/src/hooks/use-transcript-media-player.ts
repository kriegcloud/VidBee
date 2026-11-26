import { isNativelyPlayableAudio } from "@shared/utils/native-playable";
import * as S from "effect/Schema";
import { useCallback, useEffect, useState } from "react";
import type { TranscriptMediaPlayerPorts, TranscriptMediaPrepareResult } from "./RendererTranscriptPlayback.program";

const MediaPlayerInput = S.Struct({ filePath: S.NullOr(S.String).pipe(S.mutableKey) });
type UseTranscriptMediaPlayerInput = typeof MediaPlayerInput.Type;

const MediaPlayerState = S.Struct({
  error: S.NullOr(S.String).pipe(S.mutableKey),
  playablePath: S.NullOr(S.String).pipe(S.mutableKey),
});
type MediaPlayerStateData = typeof MediaPlayerState.Type;
interface UseTranscriptMediaPlayerResult extends MediaPlayerStateData {
  retry: () => void;
}

/**
 * IPC-backed player operations registered at renderer entry.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptMediaPlayerClients {
  readonly detach: () => Promise<void>;
  readonly prepare: (filePath: string | null) => Promise<TranscriptMediaPrepareResult>;
}

const isRegistrationSlot = (value: unknown): value is { current?: TranscriptMediaPlayerClients } =>
  typeof value === "object" && value !== null;

const registrationSlot = (): { current?: TranscriptMediaPlayerClients } => {
  const key = "__vidbeeTranscriptMediaPlayerClients";
  const slot = Reflect.get(globalThis, key);
  if (!isRegistrationSlot(slot)) {
    const next: { current?: TranscriptMediaPlayerClients } = {};
    Reflect.set(globalThis, key, next);
    return next;
  }
  return slot;
};

/**
 * Register player clients from a legacy composition shell.
 *
 * **Example** (Bind IPC clients)
 *
 * ```ts
 * import { bindTranscriptMediaPlayerClients } from "./use-transcript-media-player.js"
 * bindTranscriptMediaPlayerClients({ prepare: async () => ({ playablePath: null }), detach: async () => undefined })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindTranscriptMediaPlayerClients = (clients: TranscriptMediaPlayerClients): void => {
  registrationSlot().current = clients;
};

/**
 * Drop registered clients for isolated tests.
 *
 * **Example** (Release)
 *
 * ```ts
 * import { releaseTranscriptMediaPlayerClients } from "./use-transcript-media-player.js"
 * releaseTranscriptMediaPlayerClients()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const releaseTranscriptMediaPlayerClients = (): void => {
  delete registrationSlot().current;
};

/**
 * Read the registered player clients, if any.
 *
 * **Example** (Before bind)
 *
 * ```ts
 * import { transcriptMediaPlayerClients } from "./use-transcript-media-player.js"
 * transcriptMediaPlayerClients() // => undefined
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptMediaPlayerClients = (): TranscriptMediaPlayerClients | undefined => registrationSlot().current;

export type { TranscriptMediaPlayerPorts };

/**
 * Prepare a Chromium-playable local path for the in-page Video.js player.
 *
 * **Example** (Attach when needed)
 * ```ts
 * import { useTranscriptMediaPlayer } from "@renderer/hooks/use-transcript-media-player.js";
 * // useTranscriptMediaPlayer({ filePath: "/clip.mp4" }).playablePath
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export const useTranscriptMediaPlayer = ({
  filePath,
}: UseTranscriptMediaPlayerInput): UseTranscriptMediaPlayerResult => {
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [playablePath, setPlayablePath] = useState<string | null>(null);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  useEffect(() => {
    const clients = transcriptMediaPlayerClients();
    if (clients === undefined) {
      setError(null);
      setPlayablePath(null);
      return;
    }

    setError(null);
    if (filePath == null || filePath.length === 0 || attempt < 0) {
      setPlayablePath(null);
      void clients.detach();
      return;
    }
    if (isNativelyPlayableAudio(filePath)) {
      setPlayablePath(filePath);
      void clients.detach();
      return;
    }

    setPlayablePath(null);
    let cancelled = false;
    void clients
      .prepare(filePath)
      .then((result) => {
        if (cancelled) {
          return;
        }
        setPlayablePath(result.playablePath);
        setError(result.error);
      })
      .catch((attachError: unknown) => {
        if (cancelled) {
          return;
        }
        setPlayablePath(null);
        setError(attachError instanceof Error ? attachError.message : String(attachError));
      });

    return () => {
      cancelled = true;
      void clients.detach();
    };
  }, [attempt, filePath]);

  useEffect(() => {
    const clients = transcriptMediaPlayerClients();
    if (clients === undefined) {
      return;
    }
    const onPageHide = (): void => {
      void clients.detach();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  return { error, playablePath, retry };
};
