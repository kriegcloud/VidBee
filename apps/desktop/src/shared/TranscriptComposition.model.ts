import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import { RpcOptional } from "../renderer/src/transport/RpcField.model.js";
import type * as Effect from "effect/Effect";
import type { ReactNode } from "react";
import type { EnsurePlaybackSessionInput } from "../renderer/src/lib/TranscriptPlaybackSource.model.js";
import type { ImportResult } from "./Transcript.model.js";

const $I = $DesktopId.create("shared/TranscriptComposition.model");

/**
 * Carries the conversation identity when opening another transcript from history.
 *
 * **Example** (Open a specific conversation)
 *
 * ```ts
 * import { ConversationTarget } from "./TranscriptComposition.model.js"
 * ConversationTarget.make({ promptId: "chat", threadId: "thread" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ConversationTarget = S.Struct({
  promptId: S.String,
  threadId: RpcOptional(S.String),
}).pipe($I.annoteSchema("ConversationTarget", { description: "Prompt and optional thread to open." }));

/**
 * Decoded conversation link passed to the existing route.
 *
 * @category models
 * @since 0.0.0
 */
export type ConversationTarget = typeof ConversationTarget.Type;

/**
 * View and actions supplied by the existing player owner to the transcript page.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPlayerPort {
  readonly clock: { readonly currentTime: number; readonly duration: number; readonly playing: boolean };
  readonly ensureSession: (input: EnsurePlaybackSessionInput) => void;
  readonly releaseIdle: (downloadId: string) => void;
  readonly renderSlot: (input: { readonly className?: string | undefined; readonly slot: "page" }) => ReactNode;
  readonly seek: (seconds: number) => void;
  readonly session: { readonly downloadId: string; readonly started: boolean } | null;
  readonly setPresentation: (presentation: {
    readonly currentSpeakerName: string | null;
    readonly currentSpeakerSortIndex: number | null;
  }) => void;
  readonly takeSession: (input: EnsurePlaybackSessionInput & { readonly seekTo?: number | null }) => void;
}

/**
 * Uses the existing picker/import UI owner for result publication and route navigation.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptImportPort {
  readonly applyImportResult: (result: ImportResult, options?: { readonly navigate?: boolean }) => Effect.Effect<void>;
  readonly importMediaPaths: (paths: string[]) => Effect.Effect<void>;
  readonly pickAndImportMedia: Effect.Effect<void>;
}

/**
 * Provides the conversation content and tab/navigation actions to the transcript shell.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptConversationPort {
  readonly content: ReactNode;
  readonly openDownload: (downloadId: string, conversation?: ConversationTarget) => void;
  readonly routeTabChange: (tab: string, threadId: string | null) => void;
}
