import * as Effect from "effect/Effect";
import { withPartyHost } from "./PartyHost.entry.js";
import { isAgent } from "./PartySession.js";
import { fail } from "./PartyStore.js";
import type { PartyFailure, Request, requests } from "../../../shared/Parties.model.js";
import type { PartyServices } from "./PartyServices.js";

const library = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
  withPartyHost((host) => host.read(run));
const edit = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
  withPartyHost((host) => host.write(run));

/**
 * The Parties method names, one per renderer RPC procedure and MCP tool.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyMethod = keyof typeof requests;

/**
 * Every Parties operation, keyed by its RPC method name. The renderer RPC layer and the MCP adapter both call
 * this table, so an agent always reaches the same host, store and session code as the Desktop window. `client`
 * scopes paging cursors and preview tokens to one caller.
 *
 * **Example** (Read the directory as a caller with its own cursor scope)
 *
 * ```ts
 * import { partyOperations } from "./PartyOperations.js"
 * export const firstPage = partyOperations.Find({ limit: 10 }, -1)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const partyOperations = {
  Status: (input: Request<"Status">, client: number) =>
    withPartyHost((host) => host.currentStatus(client, input.partyId)),
  Health: (input: Request<"Health">, _client: number) => withPartyHost((host) => host.health(input)),
  ScanHealth: (input: Request<"ScanHealth">, _client: number) => withPartyHost((host) => host.scanHealth(input)),
  PreviewRecovery: (input: Request<"PreviewRecovery">, client: number) =>
    withPartyHost((host) => host.previewRecovery(input, client)),
  ApplyRecovery: (input: Request<"ApplyRecovery">, client: number) =>
    withPartyHost((host) => host.applyRecovery(input, client)),
  PreviewDownloads: (input: Request<"PreviewDownloads">, client: number) =>
    withPartyHost((host) => host.previewDownloads(input, client)),
  StartDownloads: (input: Request<"StartDownloads">, client: number) =>
    withPartyHost((host) => host.startDownloads(input, client)),
  DownloadBatches: (input: Request<"DownloadBatches">, _client: number) =>
    withPartyHost((host) => host.downloadBatches(input)),
  ControlDownloads: (input: Request<"ControlDownloads">, _client: number) =>
    withPartyHost((host) => host.controlDownloads(input)),
  RecoverPost: (input: Request<"RecoverPost">, _client: number) => withPartyHost((host) => host.recoverPost(input)),
  MoveMedia: (input: Request<"MoveMedia">, _client: number) => withPartyHost((host) => host.moveMedia(input)),
  Refresh: (_input: Request<"Refresh">, _client: number) =>
    withPartyHost((host) => host.read((app) => Effect.sync(host.schedule).pipe(Effect.andThen(host.status(app))))),
  Find: (input: Request<"Find">, client: number) => library((app) => app.directory.find(client, input)),
  Get: (input: Request<"Get">, _client: number) => library((app) => app.directory.get(input.partyId)),
  Create: (input: Request<"Create">, _client: number) => edit((app) => app.directory.create(input)),
  Rename: (input: Request<"Rename">, _client: number) => edit((app) => app.directory.rename(input)),
  SetPortrait: (input: Request<"SetPortrait">, _client: number) => withPartyHost((host) => host.setPortrait(input)),
  Profiles: (input: Request<"Profiles">, client: number) => library((app) => app.directory.profiles(client, input)),
  SetAccountUpdates: (input: Request<"SetAccountUpdates">, _client: number) =>
    withPartyHost((host) => host.setAccountUpdates(input)),
  ResolveAccounts: (input: Request<"ResolveAccounts">, _client: number) =>
    library((app) => app.db.read(app.directory.resolve(input.urls))),
  DiscoverAccounts: (input: Request<"DiscoverAccounts">, client: number) =>
    edit((app) => app.directory.discovery.discover(client, input)),
  DiscoveryRuns: (input: Request<"DiscoveryRuns">, client: number) =>
    library((app) => app.directory.discovery.runs(client, input)),
  ReviewAccounts: (input: Request<"ReviewAccounts">, client: number) =>
    library((app) => app.directory.discovery.review(client, input)),
  ReviewHistory: (input: Request<"ReviewHistory">, client: number) =>
    library((app) => app.directory.discovery.history(client, input)),
  DecideAccount: (input: Request<"DecideAccount">, client: number) =>
    edit((app) => app.directory.discovery.decide(client, input)),
  PreviewReview: (input: Request<"PreviewReview">, client: number) =>
    library((app) => app.directory.discovery.preview(client, input)),
  WithdrawDiscovery: (input: Request<"WithdrawDiscovery">, _client: number) =>
    edit((app) => app.directory.discovery.withdraw(input)),
  PreviewParticipant: (input: Request<"PreviewParticipant">, client: number) =>
    withPartyHost((host) => host.previewParticipant(client, input)),
  ParticipantRows: (input: Request<"ParticipantRows">, client: number) =>
    library((app) => app.directory.discovery.participantRows(client, input)),
  ImportParticipant: (input: Request<"ImportParticipant">, client: number) =>
    edit((app) => app.directory.discovery.importParticipant(client, input)),
  DiscoveryTools: (input: Request<"DiscoveryTools">, _client: number) =>
    withPartyHost((host) => host.discoveryTools(input)),
  StartDiscoveryJob: (input: Request<"StartDiscoveryJob">, client: number) =>
    withPartyHost((host) => host.startDiscoveryJob(client, input)),
  CancelDiscoveryJob: (input: Request<"CancelDiscoveryJob">, _client: number) =>
    withPartyHost((host) => host.cancelDiscoveryJob(input)),
  DiscoveryCoverage: (input: Request<"DiscoveryCoverage">, _client: number) =>
    library((app) => app.db.read(app.directory.discovery.coverage(input))),
  Connections: (input: Request<"Connections">, client: number) => library((app) => app.connections.list(client, input)),
  FriendSelections: (input: Request<"FriendSelections">, _client: number) =>
    library((app) => app.connections.selections(input.partyId)),
  PreviewFriend: (input: Request<"PreviewFriend">, client: number) =>
    library((app) => app.connections.preview(client, input)),
  PublishFriend: (input: Request<"PublishFriend">, client: number) =>
    edit((app) => app.connections.publish(client, input)),
  ConnectFriend: (input: Request<"ConnectFriend">, _client: number) => edit((app) => app.connections.connect(input)),
  StopFriend: (input: Request<"StopFriend">, _client: number) => edit((app) => app.connections.stop(input)),
  ConnectionPreview: (input: Request<"ConnectionPreview">, _client: number) =>
    library((app) => app.connections.media(input)),
  PreviewAccounts: (input: Request<"PreviewAccounts">, client: number) =>
    withPartyHost((host) => host.previewAccounts(client, input)),
  ApplyAccounts: (input: Request<"ApplyAccounts">, client: number) =>
    withPartyHost((host) => host.applyAccounts(client, input.token)),
  Websites: (input: Request<"Websites">, client: number) => library((app) => app.websites.list(client, input)),
  AddWebsites: (input: Request<"AddWebsites">, _client: number) => edit((app) => app.websites.add(input)),
  RenameWebsite: (input: Request<"RenameWebsite">, _client: number) => edit((app) => app.websites.rename(input)),
  RemoveWebsite: (input: Request<"RemoveWebsite">, _client: number) => edit((app) => app.websites.remove(input)),
  Library: (input: Request<"Library">, client: number) =>
    library((app) => app.library.gallery(client, input, "library")),
  Appearances: (input: Request<"Appearances">, client: number) =>
    library((app) => app.library.gallery(client, input, "appearances")),
  Mapped: (input: Request<"Mapped">, client: number) => library((app) => app.library.mapped(client, input)),
  Post: (input: Request<"Post">, _client: number) => library((app) => app.library.post(input)),
  Sources: (input: Request<"Sources">, client: number) => library((app) => app.library.sources(client, input)),
  Details: (input: Request<"Details">, client: number) => library((app) => app.library.details(client, input)),
  OpenMedia: (input: Request<"OpenMedia">, _client: number) => library((app) => app.media.open(input)),
  ResolveSources: (input: Request<"ResolveSources">, _client: number) =>
    edit((app) => app.library.resolveSources(input)),
  LinkMedia: (input: Request<"LinkMedia">, _client: number) => withPartyHost((host) => host.linkMedia(input)),
  UnlinkMedia: (input: Request<"UnlinkMedia">, _client: number) => edit((app) => app.links.unlink(input)),
  Verify: (input: Request<"Verify">, _client: number) => edit((app) => app.media.verify(input)),
  Judge: (input: Request<"Judge">, _client: number) => edit((app) => app.media.judge(input)),
  SetReference: (input: Request<"SetReference">, _client: number) => edit((app) => app.media.reference(input)),
  SetExcluded: (input: Request<"SetExcluded">, _client: number) => edit((app) => app.media.exclude(input)),
  Exclusions: (input: Request<"Exclusions">, client: number) =>
    library((app) => app.library.gallery(client, input, "exclusions")),
  Unavailable: (input: Request<"Unavailable">, client: number) =>
    library((app) => app.library.gallery(client, input, "unavailable")),
  PreviewForget: (input: Request<"PreviewForget">, client: number) =>
    // The preview holds for one revision, which a later save of listing entries would change.
    library((app) => Effect.andThen(Effect.ignore(app.collections.flush), app.library.previewForget(client, input))),
  Forget: (input: Request<"Forget">, client: number) => withPartyHost((host) => host.forget(client, input.token)),
  ListIgnores: (input: Request<"ListIgnores">, client: number) => library((app) => app.recovery.list(client, input)),
  ClearIgnore: (input: Request<"ClearIgnore">, client: number) =>
    withPartyHost((host) => host.clearIgnore(client, input)),
  Recovery: (input: Request<"Recovery">, _client: number) => withPartyHost((host) => host.recovery(input.action)),
  Collect: (input: Request<"Collect">, _client: number) => withPartyHost((host) => host.collect(input)),
  Collections: (input: Request<"Collections">, client: number) =>
    library((app) => app.collections.history(client, input)),
  CancelCollection: (input: Request<"CancelCollection">, _client: number) =>
    withPartyHost((host) => host.cancelCollection(input)),
  SocialEvidence: (input: Request<"SocialEvidence">, client: number) =>
    library((app) => app.collections.browse(client, input)),
  Curate: (input: Request<"Curate">, _client: number) => withPartyHost((host) => host.curate(input)),
  PreviewCrop: (input: Request<"PreviewCrop">, _client: number) => withPartyHost((host) => host.previewCrop(input)),
  ExportGraph: (_input: Request<"ExportGraph">, _client: number) => withPartyHost((host) => host.exportGraph),
  Folders: (input: Request<"Folders">, _client: number) => withPartyHost((host) => host.folders(input)),
  SetFolder: (input: Request<"SetFolder">, _client: number) => withPartyHost((host) => host.setFolder(input)),
  AddLinks: (input: Request<"AddLinks">, _client: number) => withPartyHost((host) => host.addLinks(input)),
  UpdateParty: (input: Request<"UpdateParty">, client: number) =>
    isAgent(client) && input.action !== "status" ? fail("invalid") : withPartyHost((host) => host.updateParty(input)),
  MapQueue: (input: Request<"MapQueue">, _client: number) => withPartyHost((host) => host.mapQueue(input)),
  ControlMapQueue: (input: Request<"ControlMapQueue">, _client: number) =>
    withPartyHost((host) => host.controlMapQueue(input)),
} satisfies {
  readonly [K in PartyMethod]: (input: Request<K>, client: number) => Effect.Effect<unknown, PartyFailure>;
};
