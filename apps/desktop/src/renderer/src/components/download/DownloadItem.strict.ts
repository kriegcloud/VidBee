import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

type CancelScope = {
  readonly isHistory: boolean;
  readonly downloadId: string;
  readonly cancelDownload: (id: string) => Effect.Effect<boolean, never>;
  readonly removeDownload: (id: string) => void;
  readonly logError: (message: string, error: unknown) => void;
};

type ControlScope = {
  readonly isHistory: boolean;
  readonly downloadId: string;
  readonly logError: (message: string, error: unknown) => void;
};

const handleCancel = Effect.fn("DownloadItem.strict.handleCancel")(function* (scope: CancelScope) {
  if (scope.isHistory) return;
  const cancel = Effect.fnUntraced(function* () {
    const cancelled = yield* scope.cancelDownload(scope.downloadId);
    if (cancelled) scope.removeDownload(scope.downloadId);
  });
  yield* cancel().pipe(
    Effect.catchCause((cause) => Effect.sync(() => scope.logError("Failed to cancel download:", Cause.squash(cause))))
  );
});

const handlePause = Effect.fn("DownloadItem.strict.handlePause")(function* (
  scope: ControlScope & { readonly pauseDownload: (id: string) => Effect.Effect<void, never> }
) {
  if (scope.isHistory) return;
  yield* scope.pauseDownload(scope.downloadId).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        scope.logError("Failed to pause download:", Cause.squash(cause));
      })
    )
  );
});

const handleResume = Effect.fn("DownloadItem.strict.handleResume")(function* (
  scope: ControlScope & { readonly resumeDownload: (id: string) => Effect.Effect<void, never> }
) {
  if (scope.isHistory) return;
  yield* scope.resumeDownload(scope.downloadId).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        scope.logError("Failed to resume download:", Cause.squash(cause));
      })
    )
  );
});

/**
 * Row control callbacks the characterization oracle loads from `DownloadItem.tsx`.
 *
 * **Example** (History ignores cancel)
 *
 * ```ts
 * import { downloadItemControls } from "./DownloadItem.strict.js"
 * void downloadItemControls.handleCancel
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const downloadItemControls = {
  handleCancel,
  handlePause,
  handleResume,
} as const;
