import { PartyRpcs } from "../../shared/Parties.rpc.js";
import { withPartyHost } from "../lib/parties/PartyHost.entry.js";
import { partyOperations as op } from "../lib/parties/PartyOperations.js";

/**
 * Register every Parties method before desktop transport readiness. A failed store open affects only the individual call.
 * Each handler forwards to the shared operation table that the MCP server also calls.
 *
 * **Example** (Merge handlers with the other desktop capabilities)
 *
 * ```ts
 * import { partyHandlers } from "./PartyRpc.layer.js"
 * import * as Layer from "effect/Layer"
 * export const desktop = <A, E, R>(existing: Layer.Layer<A, E, R>) =>
 *   Layer.merge(existing, partyHandlers)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const partyHandlers = PartyRpcs.toLayer(
  PartyRpcs.of({
    "Parties.Status": (input, { client }) => op.Status(input, client.id),
    "Parties.Health": (input, { client }) => op.Health(input, client.id),
    "Parties.ScanHealth": (input, { client }) => op.ScanHealth(input, client.id),
    "Parties.Faces": (input) => withPartyHost((host) => host.faces(input)),
    "Parties.Originals": (input, { client }) => withPartyHost((host) => host.originals(input, client.id)),
    "Parties.FaceMedia": (input) => withPartyHost((host) => host.faceMedia(input.id)),
    "Parties.TilePicture": (input) => withPartyHost((host) => host.tilePicture(input)),
    "Parties.PreviewRecovery": (input, { client }) => op.PreviewRecovery(input, client.id),
    "Parties.ApplyRecovery": (input, { client }) => op.ApplyRecovery(input, client.id),
    "Parties.PreviewDownloads": (input, { client }) => op.PreviewDownloads(input, client.id),
    "Parties.StartDownloads": (input, { client }) => op.StartDownloads(input, client.id),
    "Parties.DownloadBatches": (input, { client }) => op.DownloadBatches(input, client.id),
    "Parties.ControlDownloads": (input, { client }) => op.ControlDownloads(input, client.id),
    "Parties.RecoverPost": (input, { client }) => op.RecoverPost(input, client.id),
    "Parties.MoveMedia": (input, { client }) => op.MoveMedia(input, client.id),
    "Parties.Refresh": (input, { client }) => op.Refresh(input, client.id),
    "Parties.Find": (input, { client }) => op.Find(input, client.id),
    "Parties.Get": (input, { client }) => op.Get(input, client.id),
    "Parties.Create": (input, { client }) => op.Create(input, client.id),
    "Parties.Rename": (input, { client }) => op.Rename(input, client.id),
    "Parties.SetPortrait": (input, { client }) => op.SetPortrait(input, client.id),
    "Parties.Profiles": (input, { client }) => op.Profiles(input, client.id),
    "Parties.SetAccountUpdates": (input, { client }) => op.SetAccountUpdates(input, client.id),
    "Parties.ResolveAccounts": (input, { client }) => op.ResolveAccounts(input, client.id),
    "Parties.DiscoverAccounts": (input, { client }) => op.DiscoverAccounts(input, client.id),
    "Parties.DiscoveryRuns": (input, { client }) => op.DiscoveryRuns(input, client.id),
    "Parties.ReviewAccounts": (input, { client }) => op.ReviewAccounts(input, client.id),
    "Parties.ReviewHistory": (input, { client }) => op.ReviewHistory(input, client.id),
    "Parties.DecideAccount": (input, { client }) => op.DecideAccount(input, client.id),
    "Parties.PreviewReview": (input, { client }) => op.PreviewReview(input, client.id),
    "Parties.WithdrawDiscovery": (input, { client }) => op.WithdrawDiscovery(input, client.id),
    "Parties.PreviewParticipant": (input, { client }) => op.PreviewParticipant(input, client.id),
    "Parties.ParticipantRows": (input, { client }) => op.ParticipantRows(input, client.id),
    "Parties.ImportParticipant": (input, { client }) => op.ImportParticipant(input, client.id),
    "Parties.DiscoveryTools": (input, { client }) => op.DiscoveryTools(input, client.id),
    "Parties.StartDiscoveryJob": (input, { client }) => op.StartDiscoveryJob(input, client.id),
    "Parties.CancelDiscoveryJob": (input, { client }) => op.CancelDiscoveryJob(input, client.id),
    "Parties.DiscoveryCoverage": (input, { client }) => op.DiscoveryCoverage(input, client.id),
    "Parties.Connections": (input, { client }) => op.Connections(input, client.id),
    "Parties.FriendSelections": (input, { client }) => op.FriendSelections(input, client.id),
    "Parties.PreviewFriend": (input, { client }) => op.PreviewFriend(input, client.id),
    "Parties.PublishFriend": (input, { client }) => op.PublishFriend(input, client.id),
    "Parties.ConnectFriend": (input, { client }) => op.ConnectFriend(input, client.id),
    "Parties.StopFriend": (input, { client }) => op.StopFriend(input, client.id),
    "Parties.ConnectionPreview": (input, { client }) => op.ConnectionPreview(input, client.id),
    "Parties.PreviewAccounts": (input, { client }) => op.PreviewAccounts(input, client.id),
    "Parties.ApplyAccounts": (input, { client }) => op.ApplyAccounts(input, client.id),
    "Parties.Websites": (input, { client }) => op.Websites(input, client.id),
    "Parties.AddWebsites": (input, { client }) => op.AddWebsites(input, client.id),
    "Parties.RenameWebsite": (input, { client }) => op.RenameWebsite(input, client.id),
    "Parties.RemoveWebsite": (input, { client }) => op.RemoveWebsite(input, client.id),
    "Parties.Library": (input, { client }) => op.Library(input, client.id),
    "Parties.Appearances": (input, { client }) => op.Appearances(input, client.id),
    "Parties.Mapped": (input, { client }) => op.Mapped(input, client.id),
    "Parties.Post": (input, { client }) => op.Post(input, client.id),
    "Parties.Sources": (input, { client }) => op.Sources(input, client.id),
    "Parties.Details": (input, { client }) => op.Details(input, client.id),
    "Parties.OpenMedia": (input, { client }) => op.OpenMedia(input, client.id),
    "Parties.ResolveSources": (input, { client }) => op.ResolveSources(input, client.id),
    "Parties.LinkMedia": (input, { client }) => op.LinkMedia(input, client.id),
    "Parties.UnlinkMedia": (input, { client }) => op.UnlinkMedia(input, client.id),
    "Parties.Verify": (input, { client }) => op.Verify(input, client.id),
    "Parties.Judge": (input, { client }) => op.Judge(input, client.id),
    "Parties.SetReference": (input, { client }) => op.SetReference(input, client.id),
    "Parties.SetExcluded": (input, { client }) => op.SetExcluded(input, client.id),
    "Parties.Exclusions": (input, { client }) => op.Exclusions(input, client.id),
    "Parties.Unavailable": (input, { client }) => op.Unavailable(input, client.id),
    "Parties.PreviewForget": (input, { client }) => op.PreviewForget(input, client.id),
    "Parties.Forget": (input, { client }) => op.Forget(input, client.id),
    "Parties.ListIgnores": (input, { client }) => op.ListIgnores(input, client.id),
    "Parties.ClearIgnore": (input, { client }) => op.ClearIgnore(input, client.id),
    "Parties.Recovery": (input, { client }) => op.Recovery(input, client.id),
    "Parties.Collect": (input, { client }) => op.Collect(input, client.id),
    "Parties.Collections": (input, { client }) => op.Collections(input, client.id),
    "Parties.CancelCollection": (input, { client }) => op.CancelCollection(input, client.id),
    "Parties.SocialEvidence": (input, { client }) => op.SocialEvidence(input, client.id),
    "Parties.Curate": (input, { client }) => op.Curate(input, client.id),
    "Parties.PreviewCrop": (input, { client }) => op.PreviewCrop(input, client.id),
    "Parties.ExportGraph": (input, { client }) => op.ExportGraph(input, client.id),
    "Parties.Folders": (input, { client }) => op.Folders(input, client.id),
    "Parties.SetFolder": (input, { client }) => op.SetFolder(input, client.id),
    "Parties.AddLinks": (input, { client }) => op.AddLinks(input, client.id),
    "Parties.UpdateParty": (input, { client }) => op.UpdateParty(input, client.id),
    "Parties.MapQueue": (input, { client }) => op.MapQueue(input, client.id),
    "Parties.ControlMapQueue": (input, { client }) => op.ControlMapQueue(input, client.id),
  })
);
