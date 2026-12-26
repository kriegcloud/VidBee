import { useBilingualCaptions } from "@renderer/hooks/use-bilingual-captions";
import { useStreamingTranscript } from "@renderer/hooks/use-streaming-transcript";
import {
  followResumeDirection,
  followResumeDirectionFromDelta,
  followResumeDirectionFromRange,
  followScrollBehavior,
  followScrollSuppressMs,
  getCenteredScrollTop,
  isScrollbarPointerDown,
  isSeekJump,
  needsFollowScroll,
  prefersReducedMotion,
  scrollListToCenteredNode,
  scrollListToOffset,
  shouldPauseFollowFromWheel,
} from "@renderer/lib/TranscriptFollow.model";
import {
  CAPTION_LIST_ESTIMATE_WIDTH_PX,
  CAPTION_LIST_INITIAL_RECT,
  CAPTION_LIST_OVERSCAN,
  CAPTION_LIST_PADDING_PX,
  estimateCaptionListOffset,
  estimateCaptionRowHeight,
  measureCaptionRow,
  observeCaptionListRect,
} from "@renderer/lib/TranscriptVirtual.model";
import { bilingualCaptionSources, captionLanguageFamily } from "@renderer/lib/transcript-bilingual";
import {
  buildCaptionQuoteBlocks,
  buildCaptionShareQuote,
  CAPTION_SELECT_HOLD_MS,
  CAPTION_SELECT_MOVE_PX,
  captionMarqueeRect,
  captionMarqueeStyle,
  captionSegmentIdsInMarquee,
  formatCaptionQuoteText,
  isCaptionSegmentSelected,
  mergeCaptionSelection,
  toggleCaptionSelection,
} from "@renderer/lib/transcript-caption-selection";
import {
  activeWordIndex,
  endsCaptionSentence,
  seekSecondsForWord,
  wordsForSegment,
} from "@renderer/lib/transcript-karaoke";
import { matchesTranscriptQuery, splitHighlightedParts } from "@renderer/lib/transcript-search";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Languages,
  Loader2,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  Fragment,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { captionDraftEdit, normalizedCaptionSpeaker } from "../../lib/transcript-caption-edit.js";
import type { FollowResumeDirection } from "@renderer/lib/TranscriptFollow.model";
import type { CaptionSource } from "@renderer/lib/transcript-bilingual";
import type { CaptionMarquee, CaptionSelection, CaptionShareQuote } from "@renderer/lib/transcript-caption-selection";
import type { Range } from "@tanstack/react-virtual";
import type { TFunction } from "i18next";
import type {
  ButtonHTMLAttributes,
  ComponentType,
  InputHTMLAttributes,
  PointerEvent,
  ReactNode,
  WheelEvent,
} from "react";
import type { TranscriptCaptionsPaneProps } from "../../pages/TranscriptRoute.props.js";
import type { TranscriptSegmentView, TranscriptSpeakerView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptBilingualPreference, TranscriptCaptionDraft } from "../../store/TranscriptReading.atoms.js";

type Preference = Record<string, TranscriptBilingualPreference>;
type CaptionDrafts = Record<string, TranscriptCaptionDraft | undefined>;
interface CaptionFailure {
  readonly original: unknown;
}
type PaneControl<Props = { className?: string | undefined }> = ComponentType<
  Props & { children?: ReactNode | undefined }
>;
type MenuValue = { value?: string | undefined; onValueChange?: ((value: string) => void) | undefined };
type OpenControl = PaneControl<{ open: boolean; onOpenChange(open: boolean): void }>;
type Trigger = PaneControl<{ asChild?: boolean | undefined }>;
interface CaptionPanePorts {
  readonly Button: PaneControl<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      size?: "icon" | "sm" | "default" | undefined;
      variant?: "ghost" | "outline" | "destructive" | "default" | "secondary" | undefined;
    }
  >;
  readonly bilingualCaptionPorts: Parameters<typeof useBilingualCaptions>[0]["ports"];
  readonly ContextMenu: PaneControl;
  readonly ContextMenuContent: PaneControl<{ onCloseAutoFocus?: ((event: Event) => void) | undefined }>;
  readonly ContextMenuItem: PaneControl<{ onClick?: (() => void) | undefined; variant?: "destructive" | undefined }>;
  readonly ContextMenuRadioGroup: PaneControl<MenuValue>;
  readonly ContextMenuRadioItem: PaneControl<{ value: string; onSelect?: ((event: Event) => void) | undefined }>;
  readonly ContextMenuSeparator: PaneControl;
  readonly ContextMenuSub: PaneControl;
  readonly ContextMenuSubContent: PaneControl;
  readonly ContextMenuSubTrigger: PaneControl;
  readonly ContextMenuTrigger: Trigger;
  readonly cn: (...tokens: Array<string | false | null | undefined>) => string;
  readonly copy: (text: string) => Effect.Effect<void, CaptionFailure>;
  readonly Dialog: OpenControl;
  readonly DialogContent: PaneControl<{ showCloseButton?: boolean | undefined }>;
  readonly DialogDescription: PaneControl;
  readonly DialogFooter: PaneControl;
  readonly DialogHeader: PaneControl;
  readonly DialogTitle: PaneControl;
  readonly DropdownMenu: OpenControl;
  readonly DropdownMenuContent: PaneControl<{ align?: "end" | undefined }>;
  readonly DropdownMenuItem: PaneControl<{
    disabled?: boolean | undefined;
    onSelect?: ((event: Event) => void) | undefined;
  }>;
  readonly DropdownMenuLabel: PaneControl;
  readonly DropdownMenuRadioGroup: PaneControl<MenuValue>;
  readonly DropdownMenuRadioItem: PaneControl<{ value: string; onSelect?: ((event: Event) => void) | undefined }>;
  readonly DropdownMenuSeparator: PaneControl;
  readonly DropdownMenuTrigger: Trigger;
  readonly deleteSegments: (input: {
    readonly downloadId: string;
    readonly segmentIds: string[];
  }) => Effect.Effect<unknown, CaptionFailure>;
  readonly formatClock: (seconds: number) => string;
  readonly Input: PaneControl<InputHTMLAttributes<HTMLInputElement>>;
  readonly insertSegment: (input: {
    readonly afterId: string | null | undefined;
    readonly atMs: number | undefined;
    readonly beforeId: string | null | undefined;
    readonly downloadId: string;
  }) => Effect.Effect<{ readonly segmentId: string }, CaptionFailure>;
  readonly run: (program: Effect.Effect<unknown>) => void;
  readonly SpeakerAvatar: typeof import("@renderer/components/transcript/SpeakerAvatar").SpeakerAvatar;
  readonly shareImageFileName: (title?: string | null) => string;
  readonly Tooltip: PaneControl;
  readonly TooltipContent: PaneControl<{ side?: "top" | "left" | undefined }>;
  readonly TooltipTrigger: Trigger;
  readonly TranscriptProgressThinking: (
    props: Omit<
      Parameters<
        typeof import("@renderer/components/transcript/TranscriptProgressThinking").TranscriptProgressThinking
      >[0],
      "downloadId" | "ports"
    > & {
      readonly downloadId: string | undefined;
    }
  ) => ReactNode;
  readonly TranscriptShareImageDialog: (props: {
    readonly fileName: string;
    readonly onOpenChange: (open: boolean) => void;
    readonly open: boolean;
    readonly payload: {
      readonly coverSrc: string | null | undefined;
      readonly durationMs: number;
      readonly kind: "caption";
      readonly quote: CaptionShareQuote;
      readonly sourceByline: string | null | undefined;
      readonly sourceTitle: string | null | undefined;
      readonly tagline: string;
    };
  }) => ReactNode;
  readonly toast: typeof import("sonner").toast;
  readonly transcriptSourceLabel: (source: CaptionSource, t: TFunction, locale: string) => string;
  readonly transcriptStreamingPorts: Parameters<typeof useStreamingTranscript>[0]["ports"];
  readonly updateSegment: (input: {
    readonly downloadId: string;
    readonly segmentId: string;
    readonly speakerId?: string | null;
    readonly text?: string;
  }) => Effect.Effect<unknown, CaptionFailure>;
  readonly useBilingualPreferences: () => [Preference, (update: (current: Preference) => Preference) => void];
  readonly useCaptionDrafts: () => [CaptionDrafts, (update: (current: CaptionDrafts) => CaptionDrafts) => void];
}

const EMPTY_SPEAKERS: TranscriptSpeakerView[] = [];
const EMPTY_SOURCES: CaptionSource[] = [];

/**
 * True when local ASR failed because the media has no audio track.
 *
 * @param error Worker/task error text from the transcript host.
 */
const isNoAudioTranscriptError = (error: string): boolean => /no audio stream|does not contain any stream/i.test(error);

/**
 * Caption row id under a pointer target, if any.
 *
 * @param target Event target from a pointer or click.
 */
const captionSegmentIdFromTarget = (target: EventTarget | null): string | null => {
  if (!(target instanceof Element)) {
    return null;
  }
  const row = target.closest("[data-segment-id]");
  return row instanceof HTMLElement ? (row.dataset.segmentId ?? null) : null;
};

/**
 * Find a transcript row by segment id inside the captions list.
 */
const querySegmentNode = (list: HTMLElement, segmentId: string): HTMLElement | null => {
  const node = list.querySelector(`[data-segment-id="${segmentId}"]`);
  return node instanceof HTMLElement ? node : null;
};

/**
 * Prefer the spoken token in the playing row, then the row itself.
 */
const queryFollowTarget = (list: HTMLElement, segmentId: string): HTMLElement | null => {
  const row = querySegmentNode(list, segmentId);
  if (row == null) {
    return null;
  }
  const token = row.querySelector('[data-follow-token="true"]');
  return token instanceof HTMLElement ? token : row;
};

/**
 * Ignore user-scroll pauses while a programmatic follow jump is settling.
 */
const markProgrammaticScroll = (
  list: HTMLElement,
  suppressUntilRef: { current: number },
  programmaticRef: { current: boolean },
  behavior: ScrollBehavior
): void => {
  programmaticRef.current = true;
  suppressUntilRef.current = Math.max(suppressUntilRef.current, performance.now() + followScrollSuppressMs(behavior));
  const finish = (): void => {
    programmaticRef.current = false;
    list.removeEventListener("scrollend", finish);
  };
  list.addEventListener("scrollend", finish);
  window.setTimeout(finish, followScrollSuppressMs(behavior));
};

/**
 * Compose the searchable transcript sidebar with its UI and delivery ports.
 *
 * **Example** (Use the caption pane constructor)
 *
 * ```ts
 * import { makeTranscriptCaptionsPane } from "./TranscriptCaptionsPane.js"
 * void makeTranscriptCaptionsPane
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeTranscriptCaptionsPane = ({
  SpeakerAvatar,
  TranscriptProgressThinking,
  TranscriptShareImageDialog,
  transcriptSourceLabel,
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  bilingualCaptionPorts,
  shareImageFileName,
  formatClock,
  deleteSegments,
  insertSegment,
  updateSegment,
  run,
  cn,
  toast,
  transcriptStreamingPorts,
  useBilingualPreferences,
  useCaptionDrafts,
  copy,
}: CaptionPanePorts) => {
  /**
   * Render the searchable transcript sidebar with word-level playback sync.
   */
  function TranscriptCaptionsPane({
    collapsed,
    currentSegmentId,
    currentTimeMs,
    downloadId,
    embedded = false,
    error = null,
    failed = false,
    noSpeech,
    noSpeechDetail,
    noTranscript = false,
    onCancel,
    onRetry,
    onSeek,
    onStart,
    onTranslate,
    ready,
    resolveColorIndex,
    resolveSpeaker,
    running,
    runningLabel,
    stage = null,
    stageHistory = [],
    segments,
    sourceCover,
    sourceDurationMs = 0,
    sourceByline,
    sourceTitle,
    speakers = EMPTY_SPEAKERS,
    streamLive = running,
    sources = EMPTY_SOURCES,
  }: TranscriptCaptionsPaneProps) {
    const { t, i18n } = useTranslation();
    const [bilingualPreferences, setBilingualPreferences] = useBilingualPreferences();
    const bilingualPreference = downloadId != null && downloadId !== "" ? bilingualPreferences[downloadId] : undefined;
    const bilingual = bilingualPreference?.enabled ?? false;
    const secondaryKey = bilingualPreference?.secondaryKey ?? "";
    const [bilingualMenuOpen, setBilingualMenuOpen] = useState(false);
    const secondarySources = useMemo(() => bilingualCaptionSources(sources), [sources]);
    const secondarySource =
      O.getOrUndefined(A.findFirst(secondarySources, (source) => source.key === secondaryKey)) ??
      O.getOrUndefined(
        A.findFirst(
          secondarySources,
          (source) =>
            captionLanguageFamily(source.languageCode || source.language) ===
            captionLanguageFamily(i18n.resolvedLanguage ?? i18n.language)
        )
      ) ??
      secondarySources[0];
    const secondaryLanguage = secondarySource?.languageCode ?? undefined;
    const showBilingual = bilingual && Boolean(secondarySource);
    const bilingualButtonClass = showBilingual
      ? "border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15 hover:text-foreground"
      : "text-muted-foreground";
    const secondary = useBilingualCaptions({
      ports: bilingualCaptionPorts,
      downloadId,
      primary: segments,
      sourceKey: secondarySource?.key,
      enabled: showBilingual,
    });

    /** Remember both reading choices for this video before the current view unmounts. */
    const rememberBilingual = useCallback(
      (preference: TranscriptBilingualPreference): void => {
        if (downloadId != null && downloadId !== "") {
          setBilingualPreferences((current) => ({ ...current, [downloadId]: preference }));
        }
      },
      [downloadId, setBilingualPreferences]
    );

    const listRef = useRef<HTMLDivElement | null>(null);
    const wheelAccumulatedRef = useRef({ value: 0 });
    const lastFollowedSegmentRef = useRef<string | null>(null);
    const lastFollowedTimeRef = useRef<number | null>(null);
    const programmaticScrollRef = useRef(false);
    const wasSearchingRef = useRef(false);
    const pendingCaptionJumpRef = useRef<string | null>(null);
    const suppressFollowPauseUntilRef = useRef(0);
    const [query, setQuery] = useState("");
    const deferredQuery = useDeferredValue(query);
    const [activeMatch, setActiveMatch] = useState(0);
    const [focusedSegmentId, setFocusedSegmentId] = useState<string | null>(null);
    const [followPaused, setFollowPaused] = useState(false);
    const followPausedRef = useRef(false);
    const [resumeDirection, setResumeDirection] = useState<FollowResumeDirection>("up");
    const [selection, setSelection] = useState<CaptionSelection | null>(null);
    const [marquee, setMarquee] = useState<CaptionMarquee | null>(null);
    const [shareDraft, setShareDraft] = useState<CaptionShareQuote | null>(null);
    const [shareOpen, setShareOpen] = useState(false);
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
    const pendingDeleteRef = useRef(pendingDeleteIds);
    pendingDeleteRef.current = pendingDeleteIds;
    const [captionDrafts, setCaptionDrafts] = useCaptionDrafts();
    const focusEditorRef = useRef(false);
    const lastScrollTopRef = useRef(0);
    const followSettledRef = useRef(false);
    const followWindowReadyRef = useRef(false);
    const pendingCenterIdRef = useRef<string | null>(null);
    const pendingCenterBehaviorRef = useRef<ScrollBehavior>("auto");
    const listWidthRef = useRef(CAPTION_LIST_ESTIMATE_WIDTH_PX);
    const suppressSeekRef = useRef(false);
    const selectPointerRef = useRef<{
      baseIds: string[];
      originX: number;
      originY: number;
      pointerId: number;
      segmentId: string | null;
      selecting: boolean;
      startClientX: number;
      startClientY: number;
      x: number;
      y: number;
    } | null>(null);
    const selectHoldTimerRef = useRef<number | null>(null);
    const selectionRef = useRef<CaptionSelection | null>(null);
    selectionRef.current = selection;
    const streamed = useStreamingTranscript({
      segments,
      enabled: streamLive,
      ports: transcriptStreamingPorts,
    });
    const displaySegments = streamed.segments;
    const segmentIds = useMemo(() => A.map(displaySegments, (segment) => segment.id), [displaySegments]);
    const segmentIdsRef = useRef(segmentIds);
    segmentIdsRef.current = segmentIds;
    const storedDraft = downloadId != null && downloadId !== "" ? captionDrafts[downloadId] : undefined;
    // A line that is no longer there has nothing to edit.
    const draft = storedDraft !== undefined && A.contains(segmentIds, storedDraft.segmentId) ? storedDraft : undefined;
    const draftRef = useRef(draft);
    draftRef.current = draft;
    const matches = useMemo(
      () =>
        A.filter(displaySegments, (segment) =>
          matchesTranscriptQuery(
            deferredQuery,
            `${segment.text}\n${secondary.captions[segment.id] ?? ""}`,
            resolveSpeaker(segment.speakerId)
          )
        ),
      [deferredQuery, displaySegments, resolveSpeaker, secondary.captions]
    );
    const hasQuery = Str.trim(deferredQuery).length > 0;
    const visibleSegments = hasQuery ? matches : displaySegments;
    const matchesRef = useRef(matches);
    matchesRef.current = matches;
    const showSearch = ready && !running;
    const showLines = ready || running || displaySegments.length > 0;
    const showAsrIdle =
      Boolean(onStart) && !noTranscript && !ready && !running && !failed && !noSpeech && displaySegments.length === 0;
    const indexById = useMemo(
      () => HashMap.fromIterable(A.map(visibleSegments, (segment, index) => [segment.id, index] as const)),
      [visibleSegments]
    );
    const rowTextLengths = useMemo(
      () =>
        A.map(
          visibleSegments,
          (segment) => segment.text.length + (showBilingual ? (secondary.captions[segment.id]?.length ?? 0) + 40 : 0)
        ),
      [showBilingual, secondary.captions, visibleSegments]
    );
    /**
     * Keep the row-height guess in sync with the actual captions pane width.
     */
    const observeListRect = useCallback(
      (instance: Parameters<typeof observeCaptionListRect>[0], cb: (rect: { height: number; width: number }) => void) =>
        observeCaptionListRect(instance, (rect) => {
          if (rect.width > 0) {
            listWidthRef.current = rect.width;
          }
          cb(rect);
        }),
      []
    );

    const draftIndex = draft === undefined ? undefined : O.getOrUndefined(HashMap.get(indexById, draft.segmentId));
    // The line of the open editor stays in the list when it scrolls away. A removed editor gets no blur, which saves it.
    const captionRange = useCallback(
      (range: Range): Array<number> => {
        const shown = defaultRangeExtractor(range);
        return draftIndex === undefined || A.contains(shown, draftIndex)
          ? shown
          : A.sort(A.append(shown, draftIndex), Order.Number);
      },
      [draftIndex]
    );

    const rowVirtualizer = useVirtualizer({
      count: visibleSegments.length,
      estimateSize: (index) => estimateCaptionRowHeight(rowTextLengths[index] ?? 0, listWidthRef.current),
      getItemKey: (index) => visibleSegments[index]?.id ?? index,
      getScrollElement: () => listRef.current,
      initialOffset: () => {
        if (currentSegmentId == null || currentSegmentId === "") {
          return 0;
        }
        const index = O.getOrUndefined(HashMap.get(indexById, currentSegmentId));
        if (index === undefined) {
          return 0;
        }
        return estimateCaptionListOffset(rowTextLengths, index, CAPTION_LIST_INITIAL_RECT.height, listWidthRef.current);
      },
      initialRect: CAPTION_LIST_INITIAL_RECT,
      measureElement: measureCaptionRow,
      observeElementRect: observeListRect,
      overscan: CAPTION_LIST_OVERSCAN,
      paddingEnd: CAPTION_LIST_PADDING_PX,
      paddingStart: CAPTION_LIST_PADDING_PX,
      rangeExtractor: captionRange,
      // React 19 warns if flushSync runs from measureElement refs during commit.
      useFlushSync: false,
    });

    const captionLayout = showBilingual ? secondarySource?.key : "original";
    const previousCaptionLayoutRef = useRef(captionLayout);
    // Reset single-language measurements when the caption layout changes.
    useLayoutEffect(() => {
      if (previousCaptionLayoutRef.current !== captionLayout) {
        previousCaptionLayoutRef.current = captionLayout;
        rowVirtualizer.measure();
      }
    }, [captionLayout, rowVirtualizer]);

    const playingIndex =
      currentSegmentId != null && currentSegmentId !== ""
        ? O.getOrUndefined(HashMap.get(indexById, currentSegmentId))
        : undefined;
    // Hide estimated rows until the playing line is in the virtual window so
    // enter does not paint the top or bottom while the first jump is settling.
    if (!followWindowReadyRef.current) {
      if (playingIndex === undefined) {
        if (currentSegmentId == null || currentSegmentId === "" || visibleSegments.length > 0) {
          followWindowReadyRef.current = true;
        }
      } else if (A.some(rowVirtualizer.getVirtualItems(), (item) => item.index === playingIndex)) {
        followWindowReadyRef.current = true;
      }
    }

    /**
     * Jump to a caption index when the row is not measured yet.
     *
     * Always instant: smooth `scrollToIndex` on estimated sizes overshoots to
     * the bottom, then snaps after DOM measure — the hitch when opening captions.
     */
    const jumpToUnmeasuredIndex = useCallback(
      (index: number): void => {
        const list = listRef.current;
        if (list == null) {
          return;
        }
        if (list.clientHeight <= 0) {
          scrollListToOffset(
            list,
            estimateCaptionListOffset(rowTextLengths, index, CAPTION_LIST_INITIAL_RECT.height, listWidthRef.current),
            undefined
          );
          return;
        }
        rowVirtualizer.scrollToIndex(index, { align: "center", behavior: "auto" });
      },
      [rowTextLengths, rowVirtualizer]
    );

    /**
     * Scroll the captions list to a segment, used by search match navigation.
     */
    const scrollToSegment = useCallback(
      (segmentId: string, behavior: ScrollBehavior): void => {
        const list = listRef.current;
        if (list == null) {
          return;
        }
        const node = querySegmentNode(list, segmentId);
        const index = O.getOrUndefined(HashMap.get(indexById, segmentId));
        const nextBehavior =
          node != null && list.clientHeight > 0 && behavior === "smooth" && !prefersReducedMotion() ? "smooth" : "auto";
        markProgrammaticScroll(list, suppressFollowPauseUntilRef, programmaticScrollRef, nextBehavior);
        if (node != null && list.clientHeight > 0) {
          scrollListToCenteredNode(list, node, nextBehavior);
          pendingCenterIdRef.current = null;
          return;
        }
        if (index === undefined) {
          return;
        }
        pendingCenterIdRef.current = segmentId;
        pendingCenterBehaviorRef.current = behavior === "smooth" && !prefersReducedMotion() ? "smooth" : "auto";
        jumpToUnmeasuredIndex(index);
      },
      [indexById, jumpToUnmeasuredIndex]
    );

    /**
     * Keep the spoken token (or its segment) in view while follow is active.
     *
     * Estimated and long auto-follow jumps stay instant. Resume / search buttons
     * still ease to a measured row so the click has a visible transition.
     */
    const scrollToFollowTarget = useCallback(
      (segmentId: string, timeMs: number, force: boolean, userInitiated = false): void => {
        const list = listRef.current;
        if (list === null || !Number.isFinite(timeMs)) {
          return;
        }
        const index = O.getOrUndefined(HashMap.get(indexById, segmentId));
        if (index === undefined) {
          return;
        }
        const target = queryFollowTarget(list, segmentId);
        const segmentChanged = lastFollowedSegmentRef.current !== segmentId;
        lastFollowedSegmentRef.current = segmentId;
        if (!(force || segmentChanged || target == null || needsFollowScroll(list, target, undefined))) {
          if (list.clientHeight > 0) {
            followSettledRef.current = true;
          }
          return;
        }
        const measured = Boolean(target && list.clientHeight > 0);
        const distancePx =
          measured != null && target != null ? Math.abs(getCenteredScrollTop(list, target) - list.scrollTop) : 0;
        const behavior = prefersReducedMotion()
          ? "auto"
          : followScrollBehavior({
              distancePx,
              settled: followSettledRef.current,
              targetMeasured: measured,
              userInitiated,
              viewportPx: list.clientHeight,
            });
        markProgrammaticScroll(list, suppressFollowPauseUntilRef, programmaticScrollRef, behavior);
        if (measured != null && target != null) {
          scrollListToCenteredNode(list, target, behavior);
          followSettledRef.current = true;
          pendingCenterIdRef.current = null;
          return;
        }
        pendingCenterIdRef.current = segmentId;
        pendingCenterBehaviorRef.current = userInitiated && !prefersReducedMotion() ? "smooth" : "auto";
        jumpToUnmeasuredIndex(index);
      },
      [indexById, jumpToUnmeasuredIndex]
    );

    useLayoutEffect(() => {
      if (!hasQuery || matches[activeMatch] === undefined) {
        return;
      }
      scrollToSegment(matches[activeMatch].id, prefersReducedMotion() ? "auto" : "smooth");
    }, [activeMatch, hasQuery, matches, scrollToSegment]);

    useLayoutEffect(() => {
      const segmentId = pendingCaptionJumpRef.current;
      if (segmentId == null || segmentId === "" || hasQuery) {
        return;
      }
      pendingCaptionJumpRef.current = null;
      scrollToSegment(segmentId, "auto");
    }, [hasQuery, scrollToSegment]);

    // An editor that a search kept out of view must not take the focus when the search ends.
    useLayoutEffect(() => {
      focusEditorRef.current = false;
    }, [hasQuery]);

    useEffect(() => {
      if (hasQuery) {
        wasSearchingRef.current = true;
        return;
      }
      if (wasSearchingRef.current) {
        wasSearchingRef.current = false;
        lastFollowedSegmentRef.current = null;
      }
    }, [hasQuery]);

    const followJumpRef = useRef({
      currentSegmentId,
      currentTimeMs,
      followPaused,
      hasQuery,
      ready,
      running,
      scrollToFollowTarget,
    });
    followJumpRef.current = {
      currentSegmentId,
      currentTimeMs,
      followPaused,
      hasQuery,
      ready,
      running,
      scrollToFollowTarget,
    };

    /**
     * Retry the enter jump once the scroller has a real height so we do not
     * clamp `scrollToIndex` to the bottom while clientHeight is still 0.
     */
    useLayoutEffect(() => {
      if (collapsed) {
        return;
      }
      const list = listRef.current;
      if (list == null) {
        return;
      }
      let hadLayout = list.clientHeight > 0;
      const observer = new ResizeObserver(() => {
        const hasLayout = list.clientHeight > 0;
        const gainedLayout = hasLayout && !hadLayout;
        hadLayout = hasLayout;
        if (!gainedLayout) {
          return;
        }
        const jump = followJumpRef.current;
        if (
          jump.hasQuery ||
          jump.followPaused ||
          jump.currentSegmentId == null ||
          jump.currentSegmentId === "" ||
          !(jump.ready || jump.running)
        ) {
          return;
        }
        jump.scrollToFollowTarget(jump.currentSegmentId, jump.currentTimeMs, true);
      });
      observer.observe(list);
      return () => observer.disconnect();
    }, [collapsed]);

    useLayoutEffect(() => {
      const wasPaused = followPausedRef.current;
      followPausedRef.current = followPaused;
      if (hasQuery || currentSegmentId == null || currentSegmentId === "" || !(ready || running)) {
        lastFollowedTimeRef.current = currentTimeMs;
        return;
      }
      const previousTime = lastFollowedTimeRef.current;
      lastFollowedTimeRef.current = currentTimeMs;
      const jumped = previousTime !== null && isSeekJump(previousTime, currentTimeMs, undefined);
      if (jumped) {
        if (followPaused) {
          setFollowPaused(false);
        }
        scrollToFollowTarget(currentSegmentId, currentTimeMs, true);
        return;
      }
      if (followPaused) {
        return;
      }
      // Resume already animated to the playing line; do not snap over that motion.
      if (wasPaused) {
        return;
      }
      scrollToFollowTarget(currentSegmentId, currentTimeMs, false);
    }, [currentSegmentId, currentTimeMs, followPaused, hasQuery, ready, running, scrollToFollowTarget]);

    /**
     * After an estimated jump, center the row once it is actually mounted.
     */
    useLayoutEffect(() => {
      const segmentId = pendingCenterIdRef.current;
      const list = listRef.current;
      if (segmentId == null || segmentId === "" || list === null || list.clientHeight <= 0) {
        return;
      }
      const node = queryFollowTarget(list, segmentId) ?? querySegmentNode(list, segmentId);
      if (node == null) {
        return;
      }
      pendingCenterIdRef.current = null;
      const behavior = prefersReducedMotion() ? "auto" : pendingCenterBehaviorRef.current;
      pendingCenterBehaviorRef.current = "auto";
      markProgrammaticScroll(list, suppressFollowPauseUntilRef, programmaticScrollRef, behavior);
      scrollListToCenteredNode(list, node, behavior);
      followSettledRef.current = true;
    });

    /**
     * Point the resume control the way the jump will scroll.
     */
    const syncResumeDirection = useCallback(
      (fallback?: FollowResumeDirection): void => {
        const list = listRef.current;
        if (list != null && currentSegmentId != null && currentSegmentId !== "") {
          const target = queryFollowTarget(list, currentSegmentId);
          if (target != null && list.clientHeight > 0) {
            const fromJump = followResumeDirection(list, target);
            if (fromJump !== null) {
              setResumeDirection(fromJump);
            }
            return;
          }
          const index = O.getOrUndefined(HashMap.get(indexById, currentSegmentId));
          const items = rowVirtualizer.getVirtualItems();
          const first = items[0]?.index;
          const last = items.at(-1)?.index;
          if (index !== undefined && first !== undefined && last !== undefined) {
            const fromRange = followResumeDirectionFromRange(index, first, last);
            if (fromRange !== null) {
              setResumeDirection(fromRange);
              return;
            }
          }
        }
        if (fallback !== undefined) {
          setResumeDirection(fallback);
        }
      },
      [currentSegmentId, indexById, rowVirtualizer]
    );

    /**
     * Stop auto-follow after a deliberate user scroll.
     */
    const pauseFollow = (fallback?: FollowResumeDirection): void => {
      if (!followPaused) {
        setFollowPaused(true);
      }
      syncResumeDirection(fallback);
    };

    /**
     * Jump back to the playing line and resume auto-follow.
     */
    const resumeFollow = (): void => {
      setFocusedSegmentId(null);
      setFollowPaused(false);
      lastFollowedSegmentRef.current = null;
      if (currentSegmentId != null && currentSegmentId !== "") {
        scrollToFollowTarget(currentSegmentId, currentTimeMs, true, true);
      }
    };

    /**
     * Pause follow after a real wheel flick, ignoring trackpad noise.
     */
    const onListWheel = (event: WheelEvent<HTMLDivElement>): void => {
      if (hasQuery) {
        return;
      }
      const fallback = followResumeDirectionFromDelta(event.deltaY) ?? undefined;
      if (followPaused) {
        syncResumeDirection(fallback);
        return;
      }
      if (shouldPauseFollowFromWheel(event.deltaY, wheelAccumulatedRef.current, undefined)) {
        pauseFollow(fallback);
      }
    };

    /**
     * Pause follow for keyboard and touch scrolls that are not ours.
     */
    const onListScroll = (): void => {
      const list = listRef.current;
      const scrollTop = list?.scrollTop ?? 0;
      const fallback = followResumeDirectionFromDelta(scrollTop - lastScrollTopRef.current) ?? undefined;
      lastScrollTopRef.current = scrollTop;
      if (hasQuery) {
        return;
      }
      if (followPaused) {
        syncResumeDirection(fallback);
        return;
      }
      if (programmaticScrollRef.current || performance.now() < suppressFollowPauseUntilRef.current) {
        return;
      }
      pauseFollow(fallback);
    };

    /**
     * Keep the resume arrow pointed the way the jump will scroll.
     */
    useLayoutEffect(() => {
      if (!followPaused || hasQuery || currentSegmentId == null || currentSegmentId === "") {
        return;
      }
      syncResumeDirection();
    }, [currentSegmentId, followPaused, hasQuery, syncResumeDirection]);

    /**
     * Move the search highlight to the next or previous match.
     */
    const jumpMatch = (delta: number): void => {
      if (matches.length === 0) {
        return;
      }
      setActiveMatch((current) => (current + delta + matches.length) % matches.length);
    };

    /**
     * Leave search and scroll the full transcript to this caption without seeking playback.
     */
    const jumpToSearchMatch = useCallback((segmentId: string): void => {
      pendingCaptionJumpRef.current = segmentId;
      setFocusedSegmentId(segmentId);
      setFollowPaused(true);
      setActiveMatch(0);
      setQuery("");
    }, []);

    const canSelectCaptions = showLines && !hasQuery && !streamLive && draft === undefined;
    const canEditCaptions = Boolean(downloadId) && ready && !running && !streamLive && !hasQuery;
    const quoteBlocks = useMemo(
      () => (selection != null ? buildCaptionQuoteBlocks(displaySegments, selection, resolveSpeaker) : []),
      [displaySegments, resolveSpeaker, selection]
    );
    const shareQuote = useMemo(
      () => (selection != null ? buildCaptionShareQuote(displaySegments, selection) : null),
      [displaySegments, selection]
    );

    /**
     * Drop the caption selection.
     */
    const clearSelection = useCallback((): void => {
      setSelection(null);
      setMarquee(null);
    }, []);

    /**
     * Cancel a pending long-press timer.
     */
    const clearSelectHoldTimer = (): void => {
      if (selectHoldTimerRef.current !== null) {
        window.clearTimeout(selectHoldTimerRef.current);
        selectHoldTimerRef.current = null;
      }
    };

    /**
     * Highlight caption lines whose rows intersect the pointer marquee.
     *
     * @param clientX Pointer x in viewport coordinates.
     * @param clientY Pointer y in viewport coordinates.
     */
    const updateMarqueeSelection = (clientX: number, clientY: number): void => {
      const pointer = selectPointerRef.current;
      const list = listRef.current;
      if (pointer === null || list === null) {
        return;
      }
      const listRect = list.getBoundingClientRect();
      setMarquee({
        x1: pointer.originX,
        x2: clientX - listRect.left,
        y1: pointer.originY,
        y2: clientY - listRect.top,
      });
      const box = captionMarqueeRect(pointer.startClientX, pointer.startClientY, clientX, clientY);
      const rows = A.flatMap([...list.querySelectorAll("[data-segment-id]")], (node) => {
        if (!(node instanceof HTMLElement) || node.dataset.segmentId == null || node.dataset.segmentId === "") {
          return [];
        }
        const rect = node.getBoundingClientRect();
        return [
          {
            id: node.dataset.segmentId,
            rect: { bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top },
          },
        ];
      });
      setSelection(
        mergeCaptionSelection(
          pointer.baseIds.length > 0 ? { ids: pointer.baseIds } : null,
          captionSegmentIdsInMarquee(rows, box),
          segmentIdsRef.current
        )
      );
    };

    /**
     * Start the Finder-style selection rectangle.
     *
     * @param clientX Pointer x in viewport coordinates.
     * @param clientY Pointer y in viewport coordinates.
     */
    const beginMarquee = (clientX: number, clientY: number): void => {
      const pointer = selectPointerRef.current;
      const list = listRef.current;
      if (pointer == null || pointer.selecting) {
        return;
      }
      pointer.selecting = true;
      pointer.baseIds = selectionRef.current?.ids ?? [];
      suppressSeekRef.current = true;
      setFollowPaused(true);
      if (list != null && typeof list.setPointerCapture === "function") {
        try {
          list.setPointerCapture(pointer.pointerId);
        } catch {
          // The pointer may already have been released.
        }
      }
      updateMarqueeSelection(clientX, clientY);
    };

    /**
     * Commit or cancel the current caption pointer gesture.
     */
    const finishSelectPointer = useCallback((): void => {
      if (selectHoldTimerRef.current !== null) {
        window.clearTimeout(selectHoldTimerRef.current);
        selectHoldTimerRef.current = null;
      }
      const pointer = selectPointerRef.current;
      const list = listRef.current;
      if (
        list != null &&
        pointer != null &&
        typeof list.hasPointerCapture === "function" &&
        list.hasPointerCapture(pointer.pointerId)
      ) {
        list.releasePointerCapture(pointer.pointerId);
      }
      selectPointerRef.current = null;
      setMarquee(null);
      if (pointer?.selecting === true) {
        suppressSeekRef.current = true;
        return;
      }
      if (pointer?.segmentId != null && pointer?.segmentId !== "" && selectionRef.current != null) {
        setSelection(toggleCaptionSelection(selectionRef.current, pointer.segmentId, segmentIdsRef.current));
        suppressSeekRef.current = true;
      }
    }, []);

    /**
     * Persist a caption mutation and toast on failure.
     *
     * @param work IPC call that writes the current transcript.
     */
    const persistCaptionEdit = (work: Effect.Effect<unknown, CaptionFailure>) =>
      work.pipe(
        Effect.as(true),
        Effect.catch(() =>
          Effect.sync(() => {
            toast.error(t("transcript.captionSaveFailed"));
            return false;
          })
        )
      );

    /** Keep the open editor of this download, or close it. The next event must already see the change. */
    const writeDraft = useCallback(
      (next: TranscriptCaptionDraft | undefined): void => {
        if (downloadId != null && downloadId !== "") {
          draftRef.current = next;
          setCaptionDrafts((current) => ({ ...current, [downloadId]: next }));
        }
      },
      [downloadId, setCaptionDrafts]
    );

    /** Take over what the user typed. The message about a failed save stays until the next try. */
    const changeDraft = useCallback(
      (text: string): void => {
        if (draftRef.current !== undefined) {
          writeDraft({ ...draftRef.current, text });
        }
      },
      [writeDraft]
    );

    /**
     * A text that is not saved exists only in its open editor. Go back to it instead of closing it. A search can hide
     * its line. The text then stays until the search is over.
     *
     * @returns True while such an editor is open.
     */
    const returnToUnsavedCaption = useCallback((): boolean => {
      const open = draftRef.current;
      if (open === undefined || !(open.status === "failed" || (open.status === "open" && isCaptionChanged(open)))) {
        return false;
      }
      if (!HashMap.has(indexById, open.segmentId)) {
        return true;
      }
      const editor = listRef.current?.querySelector<HTMLElement>("[data-caption-editor]") ?? null;
      if (editor === null) {
        focusEditorRef.current = true;
        setFollowPaused(true);
        scrollToSegment(open.segmentId, "auto");
      } else {
        focusUnlessMenuOpen(editor);
      }
      return true;
    }, [indexById, scrollToSegment]);

    /**
     * Open the inline editor for one caption line.
     *
     * @param segmentId Line to edit.
     */
    const beginEditCaption = useCallback(
      (segmentId: string): void => {
        // Opening another line closes this one, and a running or failed save would lose its text.
        if (!canEditCaptions || draftRef.current?.status === "saving" || returnToUnsavedCaption()) {
          return;
        }
        const segment = A.findFirst(displaySegments, (candidate) => candidate.id === segmentId);
        setSelection(null);
        setFollowPaused(true);
        focusEditorRef.current = true;
        const text = O.match(segment, { onNone: () => "", onSome: (line) => line.text });
        writeDraft({ original: text, segmentId, status: "open", text });
      },
      [canEditCaptions, displaySegments, returnToUnsavedCaption, writeDraft]
    );

    /**
     * Save caption text, deleting the line when it is empty. The editor closes after the save. A failed save keeps
     * the draft for another try.
     *
     * @param text Text to save.
     */
    const commitEditCaption = (text: string): void => {
      const open = draftRef.current;
      // The blur that follows Enter comes while the save runs, or after the editor closed.
      if (downloadId == null || downloadId === "" || open === undefined || open.status === "saving") return;
      const { segmentId } = open;
      const current = O.getOrUndefined(A.findFirst(displaySegments, (segment) => segment.id === segmentId));
      const edit = current === undefined ? undefined : captionDraftEdit(Str.trim(text), current.text);
      // The line can change while its editor is open. An editor that nobody typed in must not bring the old text back.
      const untouched = edit?.kind === "update" && !isCaptionChanged({ ...open, text });
      if (edit === undefined || edit.kind === "unchanged" || untouched) {
        writeDraft(undefined);
        return;
      }
      writeDraft({ ...open, status: "saving" });
      const save: Effect.Effect<unknown, CaptionFailure> =
        edit.kind === "delete"
          ? deleteSegments({ downloadId, segmentIds: [segmentId] })
          : updateSegment({ downloadId, segmentId, text: edit.text });
      run(
        persistCaptionEdit(save).pipe(
          Effect.tap((saved) =>
            Effect.sync(() => {
              setCaptionDrafts((drafts) => ({
                ...drafts,
                [downloadId]: saved ? undefined : { ...open, status: "failed" },
              }));
            })
          )
        )
      );
    };

    /**
     * Give the focus to the caption editor that a menu item opened. A closing menu gives it back to the line, and the
     * question before a delete takes it itself.
     */
    const focusOpenCaptionEditor = useCallback((event: Event): void => {
      const editor = listRef.current?.querySelector<HTMLElement>("[data-caption-editor]");
      if (editor != null && pendingDeleteRef.current === null) {
        event.preventDefault();
        editor.focus();
      }
    }, []);

    /** Insert a caption next to a neighbor or at the playhead, then edit it. */
    const insertCaption = (input: { afterId?: string | null; beforeId?: string | null }): void => {
      if (downloadId == null || downloadId === "" || !canEditCaptions || returnToUnsavedCaption()) return;
      const hasNeighbor =
        (input.afterId != null && input.afterId !== "") || (input.beforeId != null && input.beforeId !== "");
      const insert = insertSegment({
        afterId: input.afterId,
        atMs: hasNeighbor ? undefined : currentTimeMs,
        beforeId: input.beforeId,
        downloadId,
      }).pipe(Effect.tap((next) => Effect.sync(() => beginEditCaption(next.segmentId))));
      run(
        persistCaptionEdit(insert).pipe(
          Effect.tap((saved) =>
            Effect.sync(() => {
              if (saved) setSelection(null);
            })
          )
        )
      );
    };

    /** Delete one caption or the current selection. */
    const deleteCaptions = (segmentIds: string[]): void => {
      if (downloadId == null || downloadId === "" || !canEditCaptions || segmentIds.length === 0) return;
      run(
        persistCaptionEdit(deleteSegments({ downloadId, segmentIds })).pipe(
          Effect.tap((saved) =>
            Effect.sync(() => {
              if (saved) {
                setSelection(null);
                if (draftRef.current !== undefined && A.contains(segmentIds, draftRef.current.segmentId)) {
                  writeDraft(undefined);
                }
                toast.success(t("transcript.captionDeleted", { count: segmentIds.length }));
              }
            })
          )
        )
      );
    };

    /**
     * Ask before removing captions from the toolbar, menu, or Delete key.
     *
     * @param segmentIds Lines the user asked to drop.
     */
    const requestDeleteCaptions = (segmentIds: string[]): void => {
      if (segmentIds.length === 0) {
        return;
      }
      setPendingDeleteIds(segmentIds);
    };

    /**
     * Confirm the pending caption delete.
     */
    const confirmDeleteCaptions = (): void => {
      if (pendingDeleteIds == null) {
        return;
      }
      const ids = pendingDeleteIds;
      setPendingDeleteIds(null);
      void deleteCaptions(ids);
    };

    /**
     * Change the speaker on one caption.
     *
     * @param segmentId Line to relabel.
     * @param speakerId Stored speaker id, or empty to clear.
     */
    const changeCaptionSpeaker = (segmentId: string, speakerId: string): void => {
      if (downloadId == null || downloadId === "") return;
      run(
        persistCaptionEdit(
          updateSegment({
            downloadId,
            segmentId,
            speakerId: normalizedCaptionSpeaker(speakerId),
          })
        )
      );
    };

    /** Copy the selected caption quotes as plain text. */
    const handleCopySelection = (): void => {
      if (quoteBlocks.length === 0) return;
      run(
        copy(formatCaptionQuoteText(quoteBlocks, formatClock)).pipe(
          Effect.matchEffect({
            onFailure: () =>
              Effect.sync(() => {
                toast.error(t("transcript.copyFailed"));
              }),
            onSuccess: () =>
              Effect.sync(() => {
                toast.success(t("transcript.promptCopied"));
              }),
          })
        )
      );
    };

    /**
     * Open the share-image preview for the current caption selection.
     */
    const handleShareSelection = (): void => {
      if (shareQuote == null || quoteBlocks.length === 0) {
        return;
      }
      setShareDraft(shareQuote);
      setShareOpen(true);
    };

    /**
     * Toggle the share preview. Keep the last card mounted so close can animate.
     *
     * @param next Next dialog open state.
     */
    const handleShareDialogOpenChange = (next: boolean): void => {
      setShareOpen(next);
    };

    useEffect(() => {
      if (hasQuery || streamLive) {
        setSelection(null);
        setMarquee(null);
      }
    }, [hasQuery, streamLive]);

    useEffect(() => {
      window.addEventListener("pointerup", finishSelectPointer);
      window.addEventListener("pointercancel", finishSelectPointer);
      return () => {
        window.removeEventListener("pointerup", finishSelectPointer);
        window.removeEventListener("pointercancel", finishSelectPointer);
      };
    }, [finishSelectPointer]);

    useEffect(() => {
      /**
       * Escape clears an in-progress caption selection; Delete removes it.
       */
      const onKeyDown = (event: KeyboardEvent): void => {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.closest('input, textarea, [contenteditable="true"]') !== null ||
            target.closest("[data-caption-editor]") !== null)
        ) {
          return;
        }
        if (pendingDeleteIds != null) {
          return;
        }
        if (event.key === "Escape") {
          // An open menu used this key to close itself.
          if (event.defaultPrevented) {
            return;
          }
          if (draftRef.current !== undefined) {
            if (!returnToUnsavedCaption() && draftRef.current.status === "open") {
              writeDraft(undefined);
            }
            return;
          }
          if (selection != null) {
            setSelection(null);
          }
          return;
        }
        if (
          (event.key === "Delete" || event.key === "Backspace") &&
          selection != null &&
          canEditCaptions &&
          draftRef.current === undefined
        ) {
          event.preventDefault();
          requestDeleteCaptions(selection.ids);
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("keydown", onKeyDown);
      };
    }, [canEditCaptions, pendingDeleteIds, requestDeleteCaptions, returnToUnsavedCaption, selection, writeDraft]);

    /**
     * Start a potential Finder-style marquee on the caption list.
     */
    const onListPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
      // A drag that ends without a click leaves this set, and the next click would be lost.
      suppressSeekRef.current = false;
      const list = listRef.current;
      if (list != null && !followPaused && !hasQuery && isScrollbarPointerDown(list, event.clientX)) {
        pauseFollow();
      }
      if (
        !canSelectCaptions ||
        event.button !== 0 ||
        (event.target instanceof Element && event.target.closest("[data-caption-select-toolbar]") !== null)
      ) {
        return;
      }
      const listRect = list?.getBoundingClientRect();
      if (listRect == null) {
        return;
      }
      clearSelectHoldTimer();
      selectPointerRef.current = {
        baseIds: selectionRef.current?.ids ?? [],
        originX: event.clientX - listRect.left,
        originY: event.clientY - listRect.top,
        pointerId: event.pointerId,
        segmentId: captionSegmentIdFromTarget(event.target),
        selecting: false,
        startClientX: event.clientX,
        startClientY: event.clientY,
        x: event.clientX,
        y: event.clientY,
      };
      const onCaptionControl =
        event.target instanceof Element &&
        Boolean(event.target.closest("button, textarea, input, [data-caption-editor], [data-caption-menu]"));
      if (onCaptionControl) {
        return;
      }
      const startX = event.clientX;
      const startY = event.clientY;
      selectHoldTimerRef.current = window.setTimeout(() => {
        beginMarquee(startX, startY);
      }, CAPTION_SELECT_HOLD_MS);
    };

    /**
     * Grow the selection rectangle while the pointer stays down.
     */
    const onListPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
      const pointer = selectPointerRef.current;
      if (pointer === null || !canSelectCaptions) {
        return;
      }
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!pointer.selecting) {
        const distance = Math.hypot(event.clientX - pointer.startClientX, event.clientY - pointer.startClientY);
        if (distance < CAPTION_SELECT_MOVE_PX) {
          return;
        }
        clearSelectHoldTimer();
        beginMarquee(event.clientX, event.clientY);
        return;
      }
      updateMarqueeSelection(event.clientX, event.clientY);
    };

    /**
     * Seek a karaoke token unless this pointer gesture was a marquee or a
     * selection-mode click that toggles a caption line.
     *
     * @param seconds Playback time to seek to.
     * @param segmentId Caption line that was clicked.
     */
    const onSeekToken = (seconds: number, segmentId: string): void => {
      if (suppressSeekRef.current) {
        suppressSeekRef.current = false;
        return;
      }
      if (selectPointerRef.current?.selecting === true) {
        return;
      }
      if (selection != null) {
        setSelection(toggleCaptionSelection(selection, segmentId, segmentIdsRef.current));
        return;
      }
      if (focusedSegmentId != null && focusedSegmentId !== "") {
        setFocusedSegmentId(null);
      }
      onSeek(seconds);
    };

    const rowHandlers = {
      changeDraft,
      changeSpeaker: changeCaptionSpeaker,
      closeMenu: focusOpenCaptionEditor,
      commitEdit: commitEditCaption,
      delete: (segmentId: string): void =>
        requestDeleteCaptions(
          selection != null && isCaptionSegmentSelected(selection, segmentId) ? selection.ids : [segmentId]
        ),
      edit: beginEditCaption,
      insertAfter: (segmentId: string): void => insertCaption({ afterId: segmentId }),
      insertBefore: (segmentId: string): void => insertCaption({ beforeId: segmentId }),
      seek: onSeekToken,
      selectMatch: jumpToSearchMatch,
    };
    const rowHandlersRef = useRef<CaptionRowActions>(rowHandlers);
    rowHandlersRef.current = rowHandlers;
    // One object for the life of the pane, so a clock tick or a pane state change skips unchanged rows.
    const rowActions = useMemo(
      (): CaptionRowActions => ({
        changeDraft: (text) => rowHandlersRef.current.changeDraft(text),
        changeSpeaker: (segmentId, speakerId) => rowHandlersRef.current.changeSpeaker(segmentId, speakerId),
        closeMenu: (event) => rowHandlersRef.current.closeMenu(event),
        commitEdit: (text) => rowHandlersRef.current.commitEdit(text),
        delete: (segmentId) => rowHandlersRef.current.delete(segmentId),
        edit: (segmentId) => rowHandlersRef.current.edit(segmentId),
        insertAfter: (segmentId) => rowHandlersRef.current.insertAfter(segmentId),
        insertBefore: (segmentId) => rowHandlersRef.current.insertBefore(segmentId),
        seek: (seconds, segmentId) => rowHandlersRef.current.seek(seconds, segmentId),
        selectMatch: (segmentId) => rowHandlersRef.current.selectMatch(segmentId),
      }),
      []
    );

    if (collapsed) {
      return null;
    }

    return (
      <div
        className={
          embedded
            ? "flex h-full min-h-0 flex-col bg-background"
            : "flex h-full min-h-0 flex-col border-border/60 border-t bg-background lg:border-t-0 lg:border-s"
        }
      >
        <div className={embedded ? "px-4" : "border-border/60 border-b px-4"}>
          {embedded ? null : (
            <div className="flex items-end">
              <p className="border-primary border-b-2 py-3 font-medium text-sm">{t("transcript.title")}</p>
            </div>
          )}
          <div className="flex items-center gap-1.5 py-3">
            {running ? (
              <>
                <div
                  aria-live="polite"
                  className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-background px-3 text-sm"
                  data-testid="transcript-header-status"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                  <span className="truncate">{runningLabel}</span>
                </div>
                {onCancel != null ? (
                  <Button
                    aria-label={t("transcript.stop")}
                    className="h-9 shrink-0"
                    data-testid="transcript-cancel"
                    onClick={onCancel}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Square />
                    {t("transcript.stop")}
                  </Button>
                ) : null}
              </>
            ) : showSearch ? (
              <>
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute top-2.5 start-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    aria-label={t("transcript.searchPlaceholder")}
                    className="h-9 ps-8"
                    data-testid="transcript-search"
                    onChange={(event) => {
                      setQuery(event.currentTarget.value);
                      setActiveMatch(0);
                      setFocusedSegmentId(null);
                    }}
                    placeholder={t("transcript.searchPlaceholder")}
                    value={query}
                  />
                </div>
                {hasQuery ? (
                  <>
                    <p className="shrink-0 text-muted-foreground text-xs">
                      {matches.length === 0
                        ? t("transcript.searchNoMatches")
                        : t("transcript.searchMatches", { count: matches.length })}
                    </p>
                    <Button
                      aria-label={t("transcript.searchPrevious")}
                      className="h-8 w-8"
                      disabled={matches.length === 0}
                      onClick={() => jumpMatch(-1)}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      aria-label={t("transcript.searchNext")}
                      className="h-8 w-8"
                      disabled={matches.length === 0}
                      onClick={() => jumpMatch(1)}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <ChevronDown />
                    </Button>
                  </>
                ) : null}
              </>
            ) : (
              <div className="min-w-0 flex-1" />
            )}
            <fieldset aria-label={t("transcript.bilingual")} className="inline-flex shrink-0 -space-x-px">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-busy={secondary.loading}
                    aria-label={t("transcript.bilingual")}
                    aria-pressed={showBilingual}
                    className={cn("h-9 w-9 rounded-e-none focus-visible:z-10", bilingualButtonClass)}
                    data-testid="transcript-bilingual-toggle"
                    onClick={() => {
                      if (secondarySource != null) {
                        rememberBilingual({ enabled: !bilingual, secondaryKey: secondarySource.key });
                      } else {
                        setBilingualMenuOpen(true);
                      }
                    }}
                    size="icon"
                    type="button"
                    variant="outline"
                  >
                    {secondary.loading ? <Loader2 className="animate-spin" /> : <Languages />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {t(secondary.loading ? "transcript.subtitleLoading" : "transcript.bilingual")}
                </TooltipContent>
              </Tooltip>
              <DropdownMenu onOpenChange={setBilingualMenuOpen} open={bilingualMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={t("transcript.secondarySubtitle")}
                    className={cn("h-9 w-7 rounded-s-none px-0 focus-visible:z-10", bilingualButtonClass)}
                    data-testid="transcript-secondary-subtitle"
                    size="icon"
                    type="button"
                    variant="outline"
                  >
                    <ChevronDown className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>
                    {t(
                      secondarySources.length > 0 ? "transcript.secondarySubtitle" : "transcript.noSecondarySubtitles"
                    )}
                  </DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={secondarySource?.key}>
                    {A.map(secondarySources, (source) => (
                      <DropdownMenuRadioItem
                        key={source.key}
                        onSelect={() => rememberBilingual({ enabled: true, secondaryKey: source.key })}
                        value={source.key}
                      >
                        {transcriptSourceLabel(source, t, i18n.language)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  {secondarySources.length > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem disabled={onTranslate == null} onSelect={onTranslate}>
                    <Sparkles />
                    {t("transcript.translateSubtitles")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </fieldset>
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          <div
            className="h-full select-none overflow-y-auto contain-strict"
            data-testid="transcript-captions-list"
            onPointerDown={onListPointerDown}
            onPointerMove={onListPointerMove}
            onPointerUp={finishSelectPointer}
            onScroll={onListScroll}
            onWheel={onListWheel}
            ref={listRef}
          >
            {secondary.failed ? (
              <div className="flex items-center gap-2 px-4 py-2 text-muted-foreground text-xs" role="alert">
                <span>{t("transcript.subtitleLoadFailed")}</span>
                <Button onClick={secondary.retry} size="sm" type="button" variant="ghost">
                  {t("transcript.retry")}
                </Button>
              </div>
            ) : null}
            {running ? (
              <TranscriptProgressThinking
                downloadId={downloadId}
                running={running}
                runningLabel={runningLabel}
                stage={stage}
                stageHistory={stageHistory}
              />
            ) : null}
            {showAsrIdle ? (
              <div
                className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
                data-testid="transcript-asr-idle"
              >
                <p className="max-w-sm text-muted-foreground text-sm">{t("transcript.asrIdle")}</p>
                <Button data-testid="transcript-asr-start" onClick={onStart} size="sm" type="button">
                  <Sparkles />
                  {t("transcript.transcribe")}
                </Button>
              </div>
            ) : null}
            {noTranscript ? (
              <div
                className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center"
                data-testid="transcript-none"
              >
                <div className="flex max-w-sm flex-col gap-1 text-sm">
                  <p className="font-medium">{t("transcript.noTranscript")}</p>
                  {onStart == null ? <p className="text-muted-foreground">{t("transcript.mediaMissing")}</p> : null}
                </div>
                {onStart == null ? null : (
                  <Button onClick={onStart} size="sm" type="button">
                    <Sparkles />
                    {t("transcript.transcribe")}
                  </Button>
                )}
              </div>
            ) : null}
            {noSpeech ? <p className="px-4 pt-4 text-muted-foreground text-sm">{noSpeechDetail}</p> : null}
            {failed && !running ? (
              <div className="flex flex-col items-start gap-3 px-4 pt-4 pb-4" data-testid="transcript-error">
                <p className="font-medium text-destructive text-sm">{t("transcript.error")}</p>
                {isNoAudioTranscriptError(error ?? "") ? (
                  <p className="text-muted-foreground text-sm" data-testid="transcript-error-detail">
                    {t("transcript.errorNoAudio")}
                  </p>
                ) : error !== null && Str.trim(error) !== "" ? (
                  <div className="w-full min-w-0">
                    <p className="mb-1 font-medium text-muted-foreground text-xs">
                      {t("transcript.promptErrorDetails")}
                    </p>
                    <pre
                      className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 text-muted-foreground text-xs"
                      data-testid="transcript-error-detail"
                    >
                      {Str.trim(error)}
                    </pre>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">{t("transcript.errorHint")}</p>
                )}
                {onRetry != null ? (
                  <Button data-testid="transcript-error-retry" onClick={onRetry} size="sm" type="button">
                    <RotateCw />
                    {t("transcript.retry")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {showLines && displaySegments.length === 0 && canEditCaptions && !failed && !noSpeech ? (
              <div className="flex flex-col items-start gap-3 px-4 pt-4" data-testid="transcript-caption-empty">
                <p className="text-muted-foreground text-sm">{t("transcript.captionEmpty")}</p>
                <Button onClick={() => void insertCaption({})} size="sm" type="button" variant="outline">
                  <Plus />
                  {t("transcript.captionAdd")}
                </Button>
              </div>
            ) : null}
            {showLines ? (
              <div
                className="relative w-full"
                data-testid="transcript-captions-virtual"
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  visibility: followWindowReadyRef.current ? "visible" : "hidden",
                }}
              >
                {A.map(rowVirtualizer.getVirtualItems(), (virtualRow) => {
                  const segment = visibleSegments[virtualRow.index];
                  if (segment == null) {
                    return null;
                  }
                  const streamingLine = streamLive && streamed.streamingId === segment.id;
                  const active = currentSegmentId === segment.id;
                  const selected = isCaptionSegmentSelected(selection, segment.id);
                  return (
                    <div
                      className={cn("px-4", selected ? "bg-primary/20" : "")}
                      data-index={virtualRow.index}
                      key={virtualRow.key}
                      ref={rowVirtualizer.measureElement}
                      style={{
                        left: 0,
                        position: "absolute",
                        top: 0,
                        transform: `translateY(${virtualRow.start}px)`,
                        width: "100%",
                      }}
                    >
                      <CaptionRow
                        actions={rowActions}
                        active={active}
                        canEdit={canEditCaptions}
                        currentWord={active ? activeWordIndex(wordsForSegment(segment), currentTimeMs) : null}
                        draft={draft?.segmentId === segment.id ? draft : undefined}
                        focusEditorRef={focusEditorRef}
                        hasQuery={hasQuery}
                        isSearchHit={
                          hasQuery ? matches[activeMatch]?.id === segment.id : focusedSegmentId === segment.id
                        }
                        query={deferredQuery}
                        resolveColorIndex={resolveColorIndex}
                        resolveSpeaker={resolveSpeaker}
                        secondaryLanguage={secondaryLanguage}
                        secondaryText={secondary.captions[segment.id]}
                        segment={segment}
                        selected={selected}
                        speakers={speakers}
                        streaming={streamed.streaming}
                        streamingLine={streamingLine}
                      />
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
          {marquee != null ? <CaptionMarqueeBox marquee={marquee} /> : null}
          {followPaused && !hasQuery && currentSegmentId != null && currentSegmentId !== "" && selection == null ? (
            <div className="absolute end-3 bottom-6 z-10">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={t("transcript.followResume")}
                    className="h-10 w-10 rounded-full bg-background shadow-md"
                    data-direction={resumeDirection}
                    data-testid="transcript-follow-resume"
                    onClick={resumeFollow}
                    size="icon"
                    type="button"
                    variant="outline"
                  >
                    <ChevronUp
                      className={cn("transition-transform duration-200", resumeDirection === "down" && "rotate-180")}
                    />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="left">{t("transcript.followResume")}</TooltipContent>
              </Tooltip>
            </div>
          ) : null}
          <div className="pointer-events-none absolute inset-x-3 bottom-4 z-20 flex justify-center">
            <CaptionSelectToolbar
              canDelete={canEditCaptions}
              onClear={clearSelection}
              onCopy={() => void handleCopySelection()}
              onDelete={() => selection && requestDeleteCaptions(selection.ids)}
              onShare={handleShareSelection}
              open={Boolean(selection)}
            />
          </div>
        </div>
        <Dialog
          onOpenChange={(open) => {
            if (!open) {
              setPendingDeleteIds(null);
            }
          }}
          open={Boolean(pendingDeleteIds)}
        >
          <DialogContent data-testid="transcript-caption-delete-dialog" showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>
                {t("transcript.captionDeleteConfirmTitle", { count: pendingDeleteIds?.length ?? 0 })}
              </DialogTitle>
              <DialogDescription>
                {t("transcript.captionDeleteConfirmDescription", {
                  count: pendingDeleteIds?.length ?? 0,
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                data-testid="transcript-caption-delete-cancel"
                onClick={() => setPendingDeleteIds(null)}
                type="button"
                variant="outline"
              >
                {t("transcript.captionDeleteConfirmCancel")}
              </Button>
              <Button
                data-testid="transcript-caption-delete-confirm"
                onClick={confirmDeleteCaptions}
                type="button"
                variant="destructive"
              >
                {t("transcript.captionDelete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {shareDraft != null ? (
          <TranscriptShareImageDialog
            fileName={shareImageFileName(sourceTitle)}
            onOpenChange={handleShareDialogOpenChange}
            open={shareOpen}
            payload={{
              coverSrc: sourceCover,
              durationMs: sourceDurationMs,
              kind: "caption",
              quote: shareDraft,
              sourceByline,
              sourceTitle,
              tagline: t("transcript.promptShareTagline"),
            }}
          />
        ) : null}
      </div>
    );
  }

  interface CaptionMarqueeBoxProps {
    marquee: CaptionMarquee;
  }

  /**
   * Finder-style selection rectangle over the caption list.
   *
   * @param props.marquee Pointer corners in list-local coordinates.
   */
  function CaptionMarqueeBox({ marquee }: CaptionMarqueeBoxProps) {
    const box = captionMarqueeStyle(marquee);
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute z-20 rounded-sm border border-primary/70 bg-primary/15"
        data-testid="transcript-caption-marquee"
        style={{ height: box.height, left: box.left, top: box.top, width: box.width }}
      />
    );
  }

  interface CaptionSelectIconButtonProps {
    children: ReactNode;
    className?: string;
    label: string;
    onClick: () => void;
    testId: string;
  }

  /**
   * Icon-only selection action with a hover label.
   *
   * @param props.children Button icon.
   * @param props.className Extra button classes.
   * @param props.label Accessible name and tooltip.
   * @param props.onClick Action to run.
   * @param props.testId Stable test id.
   */
  function CaptionSelectIconButton({ children, className, label, onClick, testId }: CaptionSelectIconButtonProps) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={label}
            className={cn("h-8 w-8 rounded-full", className)}
            data-testid={testId}
            onClick={onClick}
            size="icon"
            type="button"
            variant="ghost"
          >
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
    );
  }

  interface CaptionSelectToolbarProps {
    canDelete: boolean;
    onClear: () => void;
    onCopy: () => void;
    onDelete: () => void;
    onShare: () => void;
    open: boolean;
  }

  /**
   * Floating actions for the current caption selection.
   *
   * @param props.canDelete Whether selected lines can be removed.
   * @param props.onClear Drop the selection.
   * @param props.onCopy Copy selected quotes as text.
   * @param props.onDelete Remove the selected lines.
   * @param props.onShare Open the branded share-image preview.
   * @param props.open Whether the selection toolbar is expanded.
   */
  function CaptionSelectToolbar({ canDelete, onClear, onCopy, onDelete, onShare, open }: CaptionSelectToolbarProps) {
    const { t } = useTranslation();
    return (
      <div
        aria-hidden={!open}
        aria-label={t("transcript.captionSelect")}
        className={cn(
          "flex items-center gap-1 rounded-full border border-border/80 bg-background/95 p-1 shadow-lg backdrop-blur-sm",
          "transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          "motion-reduce:transition-[opacity] motion-reduce:duration-150",
          open
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "pointer-events-none translate-y-2 opacity-0 motion-reduce:translate-y-0"
        )}
        data-caption-select-toolbar="true"
        data-state={open ? "open" : "closed"}
        data-testid="transcript-caption-select-toolbar"
        inert={!open || undefined}
        role="toolbar"
      >
        <Button
          className="rounded-full"
          data-testid="transcript-caption-select-share"
          onClick={onShare}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Share2 />
          {t("transcript.promptShareNative")}
        </Button>
        <CaptionSelectIconButton
          label={t("transcript.promptCopy")}
          onClick={onCopy}
          testId="transcript-caption-select-copy"
        >
          <Copy />
        </CaptionSelectIconButton>
        {canDelete ? (
          <CaptionSelectIconButton
            className="text-destructive hover:text-destructive"
            label={t("transcript.captionDeleteSelected")}
            onClick={onDelete}
            testId="transcript-caption-select-delete"
          >
            <Trash2 />
          </CaptionSelectIconButton>
        ) : null}
        <CaptionSelectIconButton
          label={t("transcript.captionSelectClear")}
          onClick={onClear}
          testId="transcript-caption-select-clear"
        >
          <X />
        </CaptionSelectIconButton>
      </div>
    );
  }

  interface CaptionRowActions {
    readonly changeDraft: (text: string) => void;
    readonly changeSpeaker: (segmentId: string, speakerId: string) => void;
    readonly closeMenu: (event: Event) => void;
    readonly commitEdit: (text: string) => void;
    readonly delete: (segmentId: string) => void;
    readonly edit: (segmentId: string) => void;
    readonly insertAfter: (segmentId: string) => void;
    readonly insertBefore: (segmentId: string) => void;
    readonly seek: (seconds: number, segmentId: string) => void;
    readonly selectMatch: (segmentId: string) => void;
  }

  interface CaptionRowProps {
    actions: CaptionRowActions;
    active: boolean;
    canEdit: boolean;
    currentWord: number | null;
    /** Set while this line is open for editing. */
    draft: TranscriptCaptionDraft | undefined;
    focusEditorRef: CaptionTextEditorProps["focusRef"];
    hasQuery: boolean;
    isSearchHit: boolean;
    query: string;
    resolveColorIndex: (speakerId: string | null) => number | null;
    resolveSpeaker: (speakerId: string | null) => string;
    secondaryLanguage?: string | undefined;
    secondaryText?: string | undefined;
    segment: TranscriptSegmentView;
    selected: boolean;
    speakers: TranscriptSpeakerView[];
    streaming: boolean;
    streamingLine: boolean;
  }

  /**
   * Render one caption line with speaker, clock, and playback-synced text.
   */
  const CaptionRow = memo(function CaptionRow({
    actions,
    active,
    canEdit,
    currentWord,
    draft,
    focusEditorRef,
    hasQuery,
    isSearchHit,
    query,
    resolveColorIndex,
    resolveSpeaker,
    segment,
    selected,
    speakers,
    streaming,
    streamingLine,
    secondaryText,
    secondaryLanguage,
  }: CaptionRowProps) {
    const { t } = useTranslation();
    const speakerName = resolveSpeaker(segment.speakerId);
    const words = wordsForSegment(segment);
    const onEdit = (): void => actions.edit(segment.id);
    const onSeek = (seconds: number): void => actions.seek(seconds, segment.id);
    /**
     * From search, jump to this caption in the transcript. Otherwise seek playback.
     */
    const openCaption = (): void => {
      if (hasQuery) {
        actions.selectMatch(segment.id);
        return;
      }
      onSeek(segment.startMs / 1000);
    };
    const body = (
      <article
        aria-current={active ? "true" : undefined}
        aria-live={streamingLine ? "polite" : undefined}
        className={cn(
          "grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 py-2 text-start",
          hasQuery ? "rounded-md hover:bg-muted/50" : "",
          isSearchHit ? "bg-primary/10" : ""
        )}
        data-caption-selected={selected ? "true" : undefined}
        data-jump-focus={isSearchHit && !hasQuery ? "true" : undefined}
        data-segment-id={segment.id}
        data-streaming={streamingLine ? "true" : undefined}
      >
        {/* The name beside the picture does the same, so the keyboard and screen readers pass over the picture. */}
        <button
          aria-hidden="true"
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 leading-none"
          onClick={openCaption}
          tabIndex={-1}
          title={hasQuery ? t("transcript.searchJumpTo") : undefined}
          type="button"
        >
          <SpeakerAvatar
            current={active}
            name={speakerName}
            size="xs"
            sortIndex={resolveColorIndex(segment.speakerId)}
          />
        </button>
        <div className="flex h-5 min-w-0 items-center gap-2">
          <button
            className="cursor-pointer truncate border-0 bg-transparent p-0 font-medium text-foreground text-sm leading-5 hover:underline"
            onClick={openCaption}
            title={hasQuery ? t("transcript.searchJumpTo") : undefined}
            type="button"
          >
            <HighlightedText query={query} text={speakerName} />
          </button>
          <button
            className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-muted-foreground text-xs tabular-nums leading-none hover:underline"
            onClick={openCaption}
            title={hasQuery ? t("transcript.searchJumpTo") : undefined}
            type="button"
          >
            {formatClock(segment.startMs / 1000)}
          </button>
        </div>
        <p
          className="col-start-2 text-start text-sm leading-relaxed [overflow-wrap:anywhere]"
          dir={draft === undefined ? "auto" : undefined}
        >
          {draft !== undefined ? (
            <CaptionTextEditor
              draft={draft}
              focusRef={focusEditorRef}
              onChange={actions.changeDraft}
              onCommit={actions.commitEdit}
              storedText={segment.text}
            />
          ) : streamingLine ? (
            <>
              {segment.text}
              {streaming ? (
                <span
                  className="ms-0.5 inline-block h-[0.9em] w-px translate-y-[0.1em] animate-pulse bg-primary align-middle"
                  data-testid="transcript-stream-caret"
                />
              ) : null}
            </>
          ) : hasQuery ? (
            <button
              className="w-full cursor-pointer text-start"
              data-testid="transcript-search-jump"
              onClick={openCaption}
              title={t("transcript.searchJumpTo")}
              type="button"
            >
              <HighlightedText query={query} text={segment.text} />
            </button>
          ) : (
            <FollowText
              active={active}
              currentIndex={currentWord}
              onDoubleClick={canEdit ? onEdit : undefined}
              onSeek={onSeek}
              segment={segment}
              words={words}
            />
          )}
        </p>
        {secondaryText != null && secondaryText !== "" ? (
          <p
            className="col-start-2 whitespace-pre-line text-muted-foreground text-sm leading-relaxed [overflow-wrap:anywhere]"
            data-testid="transcript-secondary-caption"
            dir="auto"
            lang={secondaryLanguage}
          >
            <button
              className="w-full cursor-pointer text-start"
              onClick={openCaption}
              title={
                hasQuery
                  ? t("transcript.searchJumpTo")
                  : t("transcript.seekAt", { time: formatClock(segment.startMs / 1000) })
              }
              type="button"
            >
              <HighlightedText query={query} text={secondaryText} />
            </button>
          </p>
        ) : null}
      </article>
    );
    if (!canEdit) {
      return body;
    }
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{body}</ContextMenuTrigger>
        <ContextMenuContent data-caption-menu="true" onCloseAutoFocus={actions.closeMenu}>
          <ContextMenuItem onClick={onEdit}>
            <Pencil />
            {t("transcript.captionEdit")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => actions.insertBefore(segment.id)}>
            {t("transcript.captionInsertBefore")}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => actions.insertAfter(segment.id)}>
            {t("transcript.captionInsertAfter")}
          </ContextMenuItem>
          {speakers.length > 0 ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger>{t("transcript.captionSpeaker")}</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup
                  onValueChange={(speakerId) => actions.changeSpeaker(segment.id, speakerId)}
                  value={segment.speakerId ?? ""}
                >
                  <ContextMenuRadioItem value="">{t("transcript.unknownSpeaker")}</ContextMenuRadioItem>
                  {A.map(speakers, (speaker) => (
                    <ContextMenuRadioItem key={speaker.id} value={speaker.id}>
                      {speaker.displayName}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => actions.delete(segment.id)} variant="destructive">
            <Trash2 />
            {t("transcript.captionDelete")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  });

  /** True once the editor holds another text than the one it opened with. An emptied editor holds nothing to lose. */
  function isCaptionChanged({ original, text }: TranscriptCaptionDraft): boolean {
    return captionDraftEdit(Str.trim(text), original).kind === "update";
  }

  /** An open menu keeps the focus to itself, and hands it over to the open editor when it closes. */
  function focusUnlessMenuOpen(editor: HTMLElement | null): void {
    if (document.activeElement?.closest('[role="menu"]') == null) {
      editor?.focus();
    }
  }

  interface CaptionTextEditorProps {
    draft: TranscriptCaptionDraft;
    /** Set by the action that opens the editor. An editor that only comes back into view leaves the focus alone. */
    focusRef: { current: boolean };
    onChange: (text: string) => void;
    onCommit: (text: string) => void;
    storedText: string;
  }

  /**
   * Inline caption editor. Enter saves, Shift+Enter inserts a newline, Escape cancels.
   *
   * @param props.draft Text and state of the editor.
   * @param props.onCommit Persist this text.
   * @param props.storedText Text of the line without the edit.
   */
  function CaptionTextEditor({ draft, focusRef, onChange, onCommit, storedText }: CaptionTextEditorProps) {
    const { t } = useTranslation();
    const errorId = useId();
    const editorRef = useRef<HTMLTextAreaElement>(null);
    const failed = draft.status === "failed";
    const saving = draft.status === "saving";
    useEffect(() => {
      const end = editorRef.current?.value.length ?? 0;
      editorRef.current?.setSelectionRange(end, end);
      if (focusRef.current) {
        focusRef.current = false;
        focusUnlessMenuOpen(editorRef.current);
      }
    }, [focusRef]);
    useEffect(() => {
      // A disabled field drops the focus. Take it back unless it went somewhere else.
      if (!saving && (document.activeElement === null || document.activeElement === document.body)) {
        editorRef.current?.focus();
      }
    }, [saving]);
    return (
      <>
        <textarea
          aria-busy={saving}
          aria-describedby={failed ? errorId : undefined}
          aria-invalid={failed}
          aria-label={t("transcript.captionEdit")}
          ref={editorRef}
          className="field-sizing-content w-full resize-none rounded-sm bg-background/80 p-1 text-sm leading-relaxed outline-none ring-1 ring-primary/40"
          data-caption-editor="true"
          data-testid="transcript-caption-editor"
          dir={draft.text === "" ? undefined : "auto"}
          disabled={saving}
          onBlur={() => onCommit(draft.text)}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              // The stored text changes nothing, and it removes a new line that is still empty.
              onCommit(storedText);
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              onCommit(draft.text);
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          placeholder={t("transcript.captionPlaceholder")}
          rows={2}
          value={draft.text}
        />
        {failed ? (
          <span className="block text-destructive text-xs" data-testid="transcript-caption-error" id={errorId}>
            {t("transcript.captionSaveFailed")}
          </span>
        ) : null}
      </>
    );
  }

  interface FollowTextProps {
    active: boolean;
    currentIndex: number | null;
    onDoubleClick?: (() => void) | undefined;
    onSeek: (seconds: number) => void;
    segment: TranscriptSegmentView;
    words: ReturnType<typeof wordsForSegment>;
  }

  /**
   * Move a leading karaoke gap out of the word button.
   *
   * Browsers collapse whitespace at the start of an inline `<button>`, so English
   * words jam together unless the space is a sibling text node.
   */
  const splitKaraokeGap = (text: string): { gap: boolean; label: string } => {
    const label = Str.trimStart(text);
    return { gap: label.length < text.length, label };
  };

  /**
   * Highlight the spoken token and seek when a word is clicked.
   */
  function FollowText({ active, currentIndex, onDoubleClick, onSeek, segment, words }: FollowTextProps) {
    const { t } = useTranslation();
    if (words.length === 0) {
      return (
        <button
          className="w-full cursor-text border-0 bg-transparent p-0 text-start font-[inherit] text-[length:inherit] leading-[inherit]"
          data-follow-token={active ? "true" : undefined}
          data-testid={active ? "transcript-follow-token" : undefined}
          onClick={() => onSeek(segment.startMs / 1000)}
          onDoubleClick={onDoubleClick}
          type="button"
        >
          {segment.text}
        </button>
      );
    }

    return A.map(words, (word, index) => {
      const current = index === currentIndex;
      const { gap, label } = splitKaraokeGap(word.text);
      const previousEnded = index > 0 && endsCaptionSentence(words[index - 1]?.text ?? "");
      return (
        <Fragment key={`${word.startMs}-${word.endMs}-${word.text}`}>
          {gap && !previousEnded ? " " : null}
          <button
            className={cn(
              "inline cursor-pointer whitespace-normal border-0 bg-transparent p-0 text-start align-baseline font-[inherit] text-[length:inherit] leading-[inherit]",
              current
                ? "-mx-0.5 rounded-sm bg-primary px-0.5 text-primary-foreground"
                : "hover:rounded-sm hover:bg-muted"
            )}
            data-caption-token="true"
            data-follow-token={current ? "true" : undefined}
            data-testid={current ? "transcript-follow-token" : undefined}
            onClick={() => onSeek(seekSecondsForWord(word))}
            onDoubleClick={onDoubleClick}
            title={t("transcript.seekAt", { time: formatClock(word.startMs / 1000) })}
            type="button"
          >
            {label}
          </button>
          {index < words.length - 1 && endsCaptionSentence(label) ? <br /> : null}
        </Fragment>
      );
    });
  }

  interface HighlightedTextProps {
    query: string;
    text: string;
  }

  /**
   * Highlight search hits inside a line of transcript text.
   */
  function HighlightedText({ query, text }: HighlightedTextProps) {
    if (Str.trim(query) === "") {
      return text;
    }
    return A.map(splitHighlightedParts(text, query), (part) =>
      part.match ? (
        <mark className="rounded-sm bg-primary/25 px-0.5 text-inherit" key={`m-${part.start}`}>
          {part.text}
        </mark>
      ) : (
        <span key={`t-${part.start}`}>{part.text}</span>
      )
    );
  }

  return TranscriptCaptionsPane;
};
