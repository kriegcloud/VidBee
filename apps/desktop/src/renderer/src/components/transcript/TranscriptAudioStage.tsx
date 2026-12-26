import * as Str from "effect/String";
import { FileAudio } from "lucide-react";
import { SpeakerAvatar } from "./SpeakerAvatar.js";
import type { ComponentType, ReactNode } from "react";

interface TranscriptAudioStageProps {
  currentSpeakerName?: string | null | undefined;
  currentSpeakerSortIndex?: number | null | undefined;
  playing?: boolean | undefined;
  ports: {
    readonly RemoteImage: ComponentType<{
      alt: string;
      className: string;
      fallbackIcon?: ReactNode | undefined;
      src?: string | undefined;
    }>;
    readonly TranscriptAudioEqualizer: ComponentType<{ playing: boolean }>;
  };
  subtitle?: string | null | undefined;
  thumbnail?: string | null | undefined;
  title: string;
}

/**
 * Listening artwork for audio-only transcript playback.
 *
 * **Example** (Use the same audio artwork in a standby slot)
 *
 * ```ts
 * import { createElement } from "react"
 * import { TranscriptAudioStage } from "./TranscriptAudioStage.js"
 * export const standby = (ports: Parameters<typeof TranscriptAudioStage>[0]["ports"]) =>
 *   createElement(TranscriptAudioStage, { title: "A recording", ports })
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptAudioStage({
  currentSpeakerName,
  currentSpeakerSortIndex = null,
  playing = false,
  subtitle,
  thumbnail,
  title,
  ports,
}: TranscriptAudioStageProps): ReactNode {
  const { RemoteImage, TranscriptAudioEqualizer } = ports;
  const speaker = Str.trim(currentSpeakerName ?? "");
  const detail = Str.trim(subtitle ?? "");
  return (
    <div className="relative flex min-h-36 flex-1 items-center overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {thumbnail != null && thumbnail.length > 0 ? (
          <RemoteImage alt="" className="h-full w-full scale-110 object-cover opacity-30 blur-2xl" src={thumbnail} />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-primary/25 via-muted to-sky-500/15" />
        )}
      </div>
      <div className="relative flex w-full items-center gap-4 px-4 py-4">
        <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded bg-background/80 shadow-sm">
          <RemoteImage
            alt={title}
            className="h-full w-full object-cover"
            fallbackIcon={<FileAudio className="h-10 w-10 text-primary" />}
            src={thumbnail ?? undefined}
          />
          <TranscriptAudioEqualizer playing={playing} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-semibold text-sm" dir="auto">
            {title}
          </p>
          {speaker.length > 0 ? (
            <div className="mt-2 flex min-w-0 items-center gap-2">
              <SpeakerAvatar current={playing} name={speaker} size="xs" sortIndex={currentSpeakerSortIndex} />
              <span className="truncate text-muted-foreground text-sm">{speaker}</span>
            </div>
          ) : detail.length > 0 ? (
            <p className="mt-2 truncate text-muted-foreground text-sm">{detail}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
