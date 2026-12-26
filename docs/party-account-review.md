# Review a Party's accounts

Open a Party, choose **Accounts**, then **Discover accounts**. Open
**Add profiles** to select saved profiles and paste addresses, up to 100
in total. Choose **Review profiles**. This works offline and keeps the
position of every input, including repeats. If you previously joined two
handles, pasting both addresses gives you one account to review. The second
row points back to the first. While both handles identify the same account,
rejecting or unlinking it keeps both names out of the queue. This also
applies if both names were in review before you joined them. An accepted
claim takes precedence. Otherwise the most recent review decision applies.
Undoing the join restores the separate candidates and their evidence.

If a saved profile disappeared, became a former handle or was joined to
another account before you started the batch, that row stays visible as
changed. You can still preview the other rows. To review the current
profile, select it from the updated list.

**Library upgrade.** The first time this version opens an older Parties
library, it checks the database, takes a temporary snapshot and upgrades
the schema. Account review needs version 22 or later. The app removes the
snapshot after reopening and validating the upgraded library. Older versions
of VidBeep cannot open an upgraded library. Switching back to an older
executable leaves the database as it is.

## Decide and correct

1. Open **Why this account?** to compare the source, dates and account IDs.
   The score orders the queue. A declaration found in both an Instagram
   export and a saved copy of that profile counts once. A username, follow
   or mention alone cannot establish who owns an account.
2. Select the eligible rows you want to link. Preview the effect on the
   library, then choose **Accept selected accounts**. Other rows stay
   available for review. Mapping and downloads are separate actions.
3. Use **Defer** to leave an account in the queue or **Reject** to keep it
   out of later suggestions for this Party. **History** lets you reopen it.
   New identity evidence, such as a new provider ID behind a reused handle,
   can also bring it back. Check the old and new IDs before deciding. The
   evidence list keeps the ID each source supplied. A later ID never fills in
   an earlier paste.
4. To correct one acceptance, open it in **History**, choose **Unlink** and
   check the media impact. The rest of the batch stays linked. A withdrawn
   acceptance stays in history and follows the same reopening rule.

For a former handle, compare **Restore** with **Preview separate account**.
If you retire a profile you accepted, its original decision and files stay
with that account. Pasting the address again opens a separate review. A new
current account with that name can prevent a later restore. If several saved
accounts share a handle, inspect the specific saved account separately. Use
the transfer flow to change an existing owner. A rejection or withdrawal
stays with the saved account if another account starts or stops using its
handle. Deferring an ambiguous URL leaves that decision intact. If the
handle becomes unique, review uses the saved account's decision. If it
splits again, the ambiguous URL keeps its own status. Undo Split also keeps
the original account's acceptance and its Unlink action when the owner
stayed the same.

## Bring in more evidence

Under **Add profiles**, choose a vCard, jCard, Instagram JSON file or Instagram
ZIP. Use one Instagram export per participant. If the file contains multiple
profiles, open each export separately. The preview lists profile, connections
and media, including categories that are missing, empty or only partly readable.
Select up to 500 fields that belong to this participant. An import can add
observations and suggestions without moving any accounts or fetching media.

**Connect an account or check a source** offers these one-time checks.

| Source | What to provide | What happens |
| --- | --- | --- |
| Discord | A public Discord application ID with the loopback redirect shown in the window. A configured `VIDBEE_DISCORD_CLIENT_ID` also works. | The system browser handles sign-in. The app reads the profile and declared connections once. Discord supplies no friends list here. |
| GitHub | One login | The app reads the public profile and its declared social links. |
| Saved page | Original page URL and local HTML | The app reads explicit `rel=me` and h-card links offline. |
| Maigret | One handle and your choice of GitHub, Pinterest, TikTok or VSCO | Each chosen site gets one request with an eight-second timeout and a 512 KiB response limit. |
| socid-extractor | Original profile URL and a saved response from GitHub, Pinterest, TikTok or Instagram | The parser works offline. For GitHub, use the saved user API JSON. Unsupported sites are identified before the file picker opens. |

The last two checks use the optional Python readers. To cancel a running
check, open **Sources → View batch** on the Party that started it and choose
**Cancel**. A blocked or partial check leaves a gap. No result starts a
follow-up search. **Withdraw source**
removes its support for suggestions and sharing while preserving history and
reviewed links. If two imports contain the same observation, the remaining
import still supports it. History keeps the batch used to make each decision.
For example, if you accept a link in the second batch, withdrawing the
first leaves the explanation visible. Withdrawing the second removes the
explanation from a friend's next read. Use **Unlink** to change ownership,
even if both batches are gone.

## Preview what a friend's agent can read

Open **Accounts → Connections**. The graph shows one hop for the current page.
Select a point or use the keyboard-accessible list to inspect a record. The
list works without WebGL.

1. In **Friend view**, start a selection and enter a private name. Choose
   each fact, account, media preview, relationship or explanation individually.
   Add the other endpoint for a relationship and the corresponding account for
   an explanation. You can include up to 50 records and three verified media
   previews. Images, video frames and audio waveforms are re-encoded as JPEGs.
   A group photo still shows everyone in the frame. Sharing its preview
   leaves other people's names and relationships out of the record unless
   you select them separately.
2. Choose **Preview friend view**. Review the exact records and identifiers.
   Resolve missing endpoints or remove unavailable records before saving.
   A new selection stays offline until you connect it.
3. With desktop MCP enabled, choose **Start and copy MCP configuration**.
   Give only this selection's configuration to the recipient through a private
   channel. The copied URL ends in `/mcp/parties` and uses loopback. An agent on
   another machine needs a secure connection to that endpoint. The app does
   not set up a tunnel. Keep the owner endpoint and its configuration private.
4. Update the selection or correct a link. The next read reflects the change.
   Replacing the configuration invalidates its previous credential. Closing
   the app, restoring the library, disabling desktop MCP or rotating the MCP
   token ends the connection. Reconnect a saved
   selection to issue a new configuration. **Stop and remove selection**
   disconnects the agent and removes the selection. Copies a recipient already
   saved remain on their machine.

The friend has five read-only tools, `get_shared_party`,
`list_shared_accounts`, `list_shared_media`, `get_shared_evidence` and
`query_shared_neighborhood`. Each accepts an optional visible `id` and
`search` text. A missing record only tells the agent that the record is
absent from the current view.

The library identifier follows a copy of the library. The publisher
identifier belongs to the open session. Two copies opened separately
therefore have distinct publishers. Record IDs are specific to the publisher
and selection. Within that session the revision changes when visible records
change. Editing an unrelated, unselected record does not change it.

See the [owner MCP workflow](mcp-harness-setup.md#party-account-review)
and the [input limits](../explorations/parties-social-footprint/research/01-adapter-boundaries.md).
