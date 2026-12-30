import type { FailureCause } from "@vidbee/downloader-core/DownloadFailure.model";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { DownloadBatch, DownloadReason, PartyFailure } from "../../../shared/Parties.model.js";
import type { PartyServices } from "./PartyServices.js";
/**
 * A category of a mapped profile.
 * @category models
 * @since 0.0.0
 */
export type DownloadPart = { readonly listing: string; readonly profile: string; readonly site: string };
/**
 * One mapped post or recovery receipt with local coverage evidence.
 * @category models
 * @since 0.0.0
 */
export type Candidate = {
  /** The other selected categories that hold this post. The batch downloads it once. */
  readonly also?: ReadonlyArray<DownloadPart>;
  readonly member?: string;
  /** The party update that asked for this post. Without one the download works as it always did. */
  readonly partyUpdateId?: string;
  readonly partial: boolean;
  readonly key: string;
  readonly partyId: string;
  readonly accountId: string;
  readonly mappedId: string;
  readonly site: string;
  readonly profile: string;
  readonly listing: string;
  readonly post: string;
  readonly url: string;
  /** The publication that this post names as the source of its media. The download fetches it from there. */
  readonly link?: { readonly site: string; readonly post: string; readonly url: string };
  readonly media: "image" | "video" | "mixed" | "unknown";
  readonly bytes: number | null;
  readonly receipt: string | null;
  readonly saved: number | null;
  /** Files of the post that are here, that are gone and that its map lists. Unknown for selections of older versions. */
  readonly present?: number | null;
  readonly missing?: number | null;
  readonly expected?: number | null;
  readonly kind: "new" | "missing" | "partial" | "excluded" | "unavailable" | "unknown";
};
/**
 * Destination and observed volume at confirmation.
 * @category models
 * @since 0.0.0
 */
export type Target = { readonly path: string; readonly free: number | null; readonly volume: string };
/**
 * Queue state or a reason to hold further work. `repeated` is a download that waits in the queue, because others of
 * its site failed for the same reason again and again.
 * @category models
 * @since 0.0.0
 */
export type Outcome =
  | "queued"
  | "completed"
  | "failed"
  | "skipped"
  | "storage"
  | "space"
  | "network"
  | "session"
  | "rate"
  | "repeated"
  | "unavailable";
/**
 * Why a preview has to approve a download again, before it can start.
 * @category models
 * @since 0.0.0
 */
export type Hold = "wider" | "source" | "account" | "files" | "destination";
/**
 * An outcome, or why a reviewed download was not handed over. `present` needs no transfer, the holds need a new
 * preview. A target says that the queue took it for a folder that its party got after the preview.
 * @category models
 * @since 0.0.0
 */
export type Admission = Outcome | "present" | DownloadReason | Target;
/**
 * What the preview approved. A download may fetch at most `files` files, repeats files that are here only with
 * `gallery`, and with `fixed` never follows a party to another folder.
 * @category models
 * @since 0.0.0
 */
export type Approval = { readonly files: number | null; readonly gallery: boolean; readonly fixed: boolean };
/**
 * What the queue recorded about the files of a finished download.
 * @category models
 * @since 0.0.0
 */
export type Receipt = {
  readonly created: number;
  readonly completed: number;
  readonly primary: string | undefined;
  readonly paths: ReadonlyArray<string>;
  /** The number of files that the downloader reported. */
  readonly count: number | null;
};
/**
 * Read-only eligibility and capacity snapshot.
 * @category models
 * @since 0.0.0
 */
export type Prepared = {
  /** At most this many files are transferred by one download. Null or left out when the number is unknown. */
  readonly files?: number | null;
  readonly members?: ReadonlyArray<string>;
  readonly state: "eligible" | "duplicate" | "unavailable";
  readonly target: Target;
};
/**
 * Adapter to the desktop queue and physical storage.
 * @category models
 * @since 0.0.0
 */
export type DownloadPort = {
  readonly begin?: () => void;
  /** Hear that a batch entered another phase. It must not throw. */
  readonly changed?: (batchId: string, phase: DownloadBatch["phase"]) => void;
  readonly prepare: (app: PartyServices, row: Candidate) => Effect.Effect<Prepared, PartyFailure>;
  readonly admit: (
    app: PartyServices,
    row: Candidate,
    target: Target,
    taskId: string,
    retry: boolean,
    approval: Approval
  ) => Effect.Effect<Admission, PartyFailure>;
  /** A drive or space problem at the reviewed folder. It pauses the batch before any item is held. */
  readonly blocked?: (row: Candidate, target: Target) => Effect.Effect<"storage" | "space" | undefined>;
  /** The files of a finished download. Null when the queue no longer has it, undefined while it cannot tell. */
  readonly receipt?: (taskId: string) => Receipt | null | undefined;
  /** Keep a live queue task under its original id, even if the saved post has changed since handoff. */
  readonly continueExisting?: (taskId: string) => Effect.Effect<Outcome | undefined, PartyFailure>;
  readonly status: (taskId: string) => Outcome;
  /** Why a download failed, when other posts of its site can fail for the same reason. */
  readonly cause: (taskId: string) => Option.Option<FailureCause>;
  /** The user goes on with these downloads, so what the queue counted for their groups no longer holds. */
  readonly startOver?: (taskIds: ReadonlyArray<string>) => Effect.Effect<void>;
  /** The queue took a download of this part, so what Home says about earlier ones that did not start is solved. */
  readonly started?: (part: DownloadPart) => Effect.Effect<void>;
};
