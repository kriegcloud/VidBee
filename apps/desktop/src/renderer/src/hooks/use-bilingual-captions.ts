import { useEffect, useMemo, useState } from "react";

/** Existing subtitled words and timings consumed by the alignment program.
 *
 * @category models
 * @since 0.0.0
 */
export interface BilingualCue {
  readonly endMs: number;
  readonly startMs: number;
  readonly text: string;
}

/** The selected document supplies the reader and the update observer. Alignment remains the existing pure operation.
 *
 * @category models
 * @since 0.0.0
 */
export interface BilingualCaptionPorts {
  readonly align: (
    primary: ReadonlyArray<BilingualCue & { readonly id: string }>,
    secondary: ReadonlyArray<BilingualCue>
  ) => Record<string, string>;
  readonly read: (input: { readonly downloadId: string; readonly key: string }) => Promise<ReadonlyArray<BilingualCue>>;
  readonly subscribe: (receive: (downloadId: string | undefined) => void) => () => void;
}

const EMPTY_CAPTIONS: Record<string, string> = {};

/** Read an existing secondary track and ignore late results from superseded attempts.
 *
 * **Example** (Use a selection with an explicit reader)
 *
 * ```ts
 * import { useBilingualCaptions } from "./use-bilingual-captions.js"
 * import type { BilingualCaptionPorts } from "./use-bilingual-captions.js"
 * export const useSecondary = (ports: BilingualCaptionPorts) =>
 *   useBilingualCaptions({ ports, downloadId: "video", primary: [], sourceKey: "es", enabled: true })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const useBilingualCaptions = ({
  ports,
  downloadId,
  primary,
  sourceKey,
  enabled,
}: {
  readonly ports: BilingualCaptionPorts;
  readonly downloadId: string | undefined;
  readonly primary: ReadonlyArray<BilingualCue & { readonly id: string }>;
  readonly sourceKey: string | undefined;
  readonly enabled: boolean;
}) => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    readonly request?: { readonly downloadId: string; readonly sourceKey: string; readonly attempt: number };
    readonly cues: ReadonlyArray<BilingualCue>;
    readonly loading: boolean;
    readonly failed: boolean;
  }>({ cues: [], loading: false, failed: false });

  useEffect(() => {
    if (!enabled || downloadId === undefined || downloadId === "" || sourceKey === undefined || sourceKey === "") {
      return;
    }
    const request = { downloadId, sourceKey, attempt };
    let cancelled = false;
    const unsubscribe = ports.subscribe((updatedId) => {
      if (updatedId === downloadId) setAttempt((previous) => previous + 1);
    });
    setState({ request, cues: [], loading: true, failed: false });
    void ports
      .read({ downloadId, key: sourceKey })
      .then((cues) => {
        if (!cancelled) setState({ request, cues, loading: false, failed: cues.length === 0 });
      })
      .catch(() => {
        if (!cancelled) setState({ request, cues: [], loading: false, failed: true });
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [attempt, downloadId, enabled, ports, sourceKey]);

  const current =
    enabled &&
    state.request !== undefined &&
    state.request.downloadId === downloadId &&
    state.request.sourceKey === sourceKey &&
    state.request.attempt === attempt;
  const captions = useMemo(
    () => (current ? ports.align(primary, state.cues) : EMPTY_CAPTIONS),
    [current, ports, primary, state.cues]
  );
  return {
    captions,
    loading: current && state.loading,
    failed: current && state.failed,
    retry: () => setAttempt((previous) => previous + 1),
  };
};
