import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as S from "effect/Schema";
import * as M from "./Parties.model.js";
import * as C from "./PartyConnections.model.js";
import { Dashboard, Preview } from "./PartyCuration.model.js";
import * as D from "./PartyDiscovery.model.js";
import { FaceCommand, FaceLookup, FaceMedia, FacePage } from "./PartyFaces.model.js";
import { FolderResult, PartyFolders } from "./PartyFolders.model.js";
import { MapQueueReading, MapQueueResult } from "./PartyMapQueue.model.js";
import { PartyUpdate } from "./PartyUpdate.model.js";

const operation = <K extends keyof typeof M.requests, A extends S.Top>(name: K, success: A) =>
  Rpc.make(`Parties.${name}` as const, { payload: M.requests[name], success, error: M.PartyFailure });

/**
 * Desktop party-directory and local-library procedures. The host requires the Parties capability for the calling document and reports application failures as PartyFailure.
 *
 * **Example** (Validate a lookup against the registered RPC procedure)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import * as S from "effect/Schema"
 * import { PartyRpcs } from "./Parties.rpc.js"
 *
 * const find = PartyRpcs.requests.get("Parties.Find")
 * if (find === undefined || find._tag !== "Parties.Find") {
 *   throw new Error("Parties.Find is missing from the group")
 * }
 *
 * export const directoryLookup = Effect.gen(function* () {
 *   const query = yield* S.decodeEffect(find.payloadSchema)({ search: "Quartz", limit: 12 })
 *   const response = yield* S.decodeEffect(find.successSchema)({
 *     rows: [{ id: "party-quartz", name: "Quartz Demo Studio", kind: "organization", accounts: 1, items: 3, waiting: 1, unavailable: 0, cover: null, confirmed: 1 }],
 *     total: 1,
 *     next: null,
 *     revision: 8,
 *     partial: false,
 *   })
 *   return { query, response }
 * })
 * ```
 *
 * @category rpc
 * @since 0.0.0
 */
export const PartyRpcs = RpcGroup.make(
  operation("Status", M.Status),
  operation("Health", M.HealthReport),
  operation("ScanHealth", M.HealthScan),
  Rpc.make("Parties.Faces", { payload: FaceCommand, success: FacePage, error: M.PartyFailure }),
  Rpc.make("Parties.Originals", { payload: M.OriginalCommand, success: M.OriginalReport, error: M.PartyFailure }),
  Rpc.make("Parties.FaceMedia", { payload: FaceLookup, success: FaceMedia, error: M.PartyFailure }),
  Rpc.make("Parties.TilePicture", { payload: M.TileRequest, success: M.TilePicture, error: M.PartyFailure }),
  operation("PreviewRecovery", M.HealthPreview),
  operation("ApplyRecovery", M.HealthResult),
  operation("PreviewDownloads", M.DownloadPreview),
  operation("StartDownloads", M.DownloadBatch),
  operation("DownloadBatches", S.Array(M.DownloadBatch)),
  operation("ControlDownloads", M.DownloadBatch),
  operation("RecoverPost", S.Int),
  operation(
    "MoveMedia",
    S.Struct({
      moved: S.Int,
      cancelled: S.Boolean,
      incomplete: S.optionalKey(S.Int),
      // Names of the first incomplete files.
      left: S.String.pipe(S.Array, S.optionalKey),
      // Selected items whose content is no longer the reviewed one. Then nothing was moved.
      changed: S.String.pipe(S.Array, S.optionalKey),
    })
  ),
  operation("Refresh", M.Status),
  operation("Find", M.page(M.Summary)),
  operation("Get", M.Party),
  operation("Create", M.Party),
  operation("Rename", M.Party),
  operation("SetPortrait", S.NullOr(M.Delta)),
  operation("Profiles", M.page(M.Profile)),
  operation("SetAccountUpdates", M.Delta),
  operation("ResolveAccounts", S.Array(M.Profile).check(S.isMaxLength(100))),
  operation("DiscoverAccounts", D.DiscoveryRun),
  operation("DiscoveryRuns", M.page(D.DiscoveryRun)),
  operation("ReviewAccounts", M.page(D.ReviewRow)),
  operation("ReviewHistory", M.page(D.ReviewDecision)),
  operation("DecideAccount", M.Delta),
  operation("PreviewReview", M.AccountPreview),
  operation("WithdrawDiscovery", M.Delta),
  operation("PreviewParticipant", D.ParticipantPreview),
  operation("ParticipantRows", M.page(D.ParticipantRow)),
  operation("ImportParticipant", D.DiscoveryRun),
  operation("DiscoveryTools", D.DiscoveryTools),
  operation("StartDiscoveryJob", D.DiscoveryRun),
  operation("CancelDiscoveryJob", D.DiscoveryRun),
  operation(
    "DiscoveryCoverage",
    S.Struct({ run: D.DiscoveryRun, rows: S.Array(D.CoverageRow).check(S.isMaxLength(4)) })
  ),
  operation("Connections", M.page(C.Connection)),
  operation("FriendSelections", S.Array(C.FriendSelection).check(S.isMaxLength(32))),
  operation(
    "PreviewFriend",
    S.Struct({ token: S.NonEmptyString, view: C.SharedView, omitted: S.Array(S.String).check(S.isMaxLength(50)) })
  ),
  operation("PublishFriend", C.FriendSelection),
  operation("ConnectFriend", C.FriendSelection),
  operation("StopFriend", M.Delta),
  operation("ConnectionPreview", S.Struct({ preview: S.NonEmptyString.check(S.isMaxLength(65536)) })),
  operation("PreviewAccounts", M.AccountPreview),
  operation("ApplyAccounts", M.Delta),
  operation("Websites", M.page(M.PartyWebsite)),
  operation("AddWebsites", M.AddWebsitesResult),
  operation("RenameWebsite", M.PartyWebsite),
  operation("RemoveWebsite", M.Delta),
  operation("Library", M.page(M.Tile)),
  operation("Mapped", M.page(M.Post)),
  operation("Post", M.PostDetail),
  operation("Appearances", M.page(M.Tile)),
  operation("Sources", M.SourcePage),
  operation("Details", M.page(M.Detail)),
  operation("OpenMedia", M.Media),
  operation("ResolveSources", M.CorrectionResult),
  operation("LinkMedia", M.LinkResult),
  operation("UnlinkMedia", M.Delta),
  operation("Verify", M.Tile),
  operation("Judge", M.Delta),
  operation("SetReference", M.Delta),
  operation("SetExcluded", M.Delta),
  operation("Exclusions", M.page(M.Tile)),
  operation("Unavailable", M.page(M.Tile)),
  operation("PreviewForget", M.ForgetPreview),
  operation("Forget", M.Delta),
  operation("ListIgnores", M.page(M.Ignore)),
  operation("ClearIgnore", M.Delta),
  operation("Recovery", M.Status),
  operation("Collect", M.Delta),
  operation("Collections", M.page(M.Collection)),
  operation("CancelCollection", M.Delta),
  operation("SocialEvidence", M.page(M.SocialRecord)),
  operation("Curate", Dashboard),
  operation("PreviewCrop", Preview),
  operation("ExportGraph", S.Struct({ saved: S.Boolean, nodes: S.Int })),
  operation("Folders", PartyFolders),
  operation("SetFolder", FolderResult),
  operation("AddLinks", M.AddLinksResult),
  operation("UpdateParty", S.NullOr(PartyUpdate)),
  operation("MapQueue", MapQueueReading),
  operation("ControlMapQueue", MapQueueResult)
);
