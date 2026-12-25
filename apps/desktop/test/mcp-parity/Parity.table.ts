import type { Route } from './Parity.model'
import { argument, internal, protocol, todo, tool, twin, windowOnly } from './Parity.model'

const captureWindow =
  'handshake of the hidden window that draws a card or diagram; the export itself has a tool'
const modelChoice = 'the composer and the settings page change the same setting'

/**
 * Every way in which the window reaches the main process, and the tool with which an agent does the
 * same. The keys are the RPC tags, the older channels without an RPC, and the names of the bridge.
 */
export const parityTable: Record<string, Route> = {
  // Settings
  'Settings.Get': tool('get_setting key'),
  'Settings.GetAll': tool('get_settings get_setting key'),
  'Settings.Set': tool(
    'update_settings set_tiktok_sign_in mode set_extension_source_order sourceIds',
    'the permission for changes by agents and a proxy with a password stay with the person'
  ),
  'Settings.SetAll': tool('update_settings'),
  'Settings.Reset': tool('reset_settings', 'keeps the permission for changes by agents'),
  'Settings.ShouldPromptWhatsNew': todo('the texts of the card', 'get_whats_new_status'),
  'Settings.MarkWhatsNewSeen': tool('mark_whats_new_seen'),
  'Settings.WatchChanged': todo('events with a cursor', 'get_settings'),

  // App
  'App.GetVersion': tool('get_app_status'),
  'App.GetPlatform': tool('get_app_status'),
  'App.GetOsVersion': todo('versions of the system, Electron, Chromium and Node', 'get_app_status'),
  'App.GetSiteIcon': internal('no page asks for a site icon today'),
  'App.GetYtDlpKernelStatus': tool('get_app_status'),
  'App.GetDownloaderStatus': tool('get_app_status inspect_media_engine action=status'),
  'App.RetryYtDlpKernelPreparation': tool('inspect_media_engine action=repair_ytdlp'),
  'App.ShowMessageBox': internal('a system message box that no page opens today'),
  'App.Quit': windowOnly('window chrome', 'it would also end the MCP server'),
  'App.WatchShowHome': windowOnly('navigation'),
  'App.WatchYtDlpKernelStatus': todo('events with a cursor', 'get_app_status'),

  // Window
  'Window.CaptureShareCard': tool('export_skill_result format=png export_caption_share_image'),
  'Window.WriteShareImage': windowOnly('clipboard'),
  'Window.Minimize': windowOnly('window chrome'),
  'Window.Maximize': windowOnly('window chrome'),
  'Window.Close': windowOnly('window chrome'),
  'Window.IsMaximized': windowOnly('window chrome'),

  // Downloads
  'Downloads.StartDownload': todo(
    'one video of a post, and audio added to a chosen video-only format',
    'download_media format audioFormatIds download_batch create_task url'
  ),
  'Downloads.StartPlaylistDownload': todo(
    'the reason of a failure',
    'start_playlist_download entryIds startIndex endIndex'
  ),
  'Downloads.GetActiveDownloads': tool('list_active_downloads'),
  'Downloads.GetQueueStatus': todo(
    'overall progress of the queue',
    'get_download_queue_status get_queue_stats'
  ),
  'Downloads.PauseDownload': tool('manage_task action=pause'),
  'Downloads.ResumeDownload': tool('manage_task action=resume'),
  'Downloads.RetryDownload': todo(
    'present cookies, proxy and TikTok sign-in on a retry, and new posts of a finished collection',
    'manage_task action=retry'
  ),
  'Downloads.CancelDownload': tool('cancel_download'),
  'Downloads.CancelAllDownloads': tool('cancel_all_downloads'),
  'Downloads.GetVideoInfo': todo(
    'picture, page address and the reason of a failure',
    'get_video_info url'
  ),
  'Downloads.GetVideoInfoWithCommand': tool(
    'get_video_info diagnostics=true',
    'the raw command and log can hold sign-ins and stay private'
  ),
  'Downloads.GetPlaylistInfo': todo(
    'address and picture of each entry, and the reason of a failure',
    'get_playlist_info inspect_media_engine action=playlist'
  ),
  'Downloads.ResolveUrl': tool('resolve_download_url'),
  'Downloads.UpdateDownloadInfo': tool('manage_task action=rename name'),
  'Downloads.ListMappingJobs': tool('list_mapping_jobs'),
  'Downloads.CancelMappingJob': tool('cancel_mapping_job'),
  'Downloads.ListSocialProfiles': tool('list_social_profiles'),
  'Downloads.GetSocialProfile': tool('get_social_profile category'),
  'Downloads.MapSocialProfile': tool('map_social_profile category'),
  'Downloads.StopSocialProfile': tool('stop_social_profile'),
  'Downloads.OpenSocialProfileLogin': tool(
    'open_social_profile_login',
    'opens the window; the person signs in'
  ),
  'Downloads.DownloadSocialProfileItems': tool('download_social_profile_items ids destination'),
  'Downloads.InspectSocialMedia': tool('inspect_social_media'),
  'Downloads.DownloadSocialMedia': tool('download_social_media categories options'),
  'Downloads.ListInstagramProfiles': tool('list_instagram_profiles'),
  'Downloads.InspectInstagramProfile': tool('inspect_instagram_profile categories'),
  'Downloads.CancelInstagramProfileMapping': tool('stop_instagram_profile'),
  'Downloads.StartInstagramProfileDownload': todo(
    'only what is new',
    'download_instagram_profile categories itemIds'
  ),
  'Downloads.ListOnlyFansProfiles': tool('list_browser_profiles platform=onlyfans'),
  'Downloads.OnlyFansProfileCommand': tool(
    'browser_profile_command platform=onlyfans action=get|open|map|stop'
  ),
  'Downloads.DownloadOnlyFansProfile': tool('download_browser_profile platform=onlyfans newOnly'),
  'Downloads.ListFanslyProfiles': tool('list_browser_profiles platform=fansly'),
  'Downloads.FanslyProfileCommand': tool(
    'browser_profile_command platform=fansly action=get|open|map|stop'
  ),
  'Downloads.DownloadFanslyProfile': tool('download_browser_profile platform=fansly newOnly'),
  'Downloads.Watch': todo('events with a cursor', 'list_active_downloads get_task'),
  'Downloads.WatchDeeplink': todo('events with a cursor; a missed link is lost'),

  // History
  'History.GetHistory': todo(
    'filters for site and origin, and groups with counts',
    'list_download_history query status list_tasks query kind'
  ),
  'History.GetHistoryById': tool('get_download_history_item'),
  'History.GetHistoryCount': tool('get_download_history_count'),
  'History.AddHistoryItem': internal('does nothing; the queue writes the record'),
  'History.RemoveHistoryItem': tool('remove_download_history_item'),
  'History.RemoveHistoryItems': tool('remove_download_history_items'),
  'History.RemoveHistoryByPlaylistId': tool('remove_download_history_by_playlist'),
  'History.ClearHistory': tool('clear_download_history'),

  // Files
  'Files.GetDefaultDownloadPath': tool('get_default_download_path'),
  'Files.FileExists': tool('file_exists'),
  'Files.DeleteFile': tool('preview_delete_download_file delete_download_file'),
  'Files.OpenFile': tool('open_download_file'),
  'Files.OpenFileLocation': todo('show the file in the file manager; tools only return its path'),
  'Files.OpenExternal': windowOnly('navigation', 'tools return the address'),
  'Files.OpenMacFilesAndFoldersSettings': windowOnly('navigation'),
  'Files.SelectDirectory': argument(
    'update_settings downloadPath set_party_folder directory download_media customDownloadPath create_subscription downloadDirectory',
    'an absolute path'
  ),
  'Files.SelectFile': argument('update_settings cookiesPath configPath', 'an absolute path'),
  'Files.SelectMediaFiles': argument('import_media paths', 'absolute paths'),
  'Files.ReadClipboardFilePaths': windowOnly('clipboard'),
  'Files.CopyFileToClipboard': windowOnly('clipboard'),
  'Files.ValidateCookiesFile': tool('validate_cookies_file'),
  'Files.SaveTextFile': todo(
    'transcript with source link and speaker word, and replies of conversations without a video',
    'export_transcript saveToFile=true directory export_skill_result format=md export_skill_document'
  ),
  'Files.SaveMarkdownPdf': todo(
    'replies of conversations without a video, and stopped or failed replies',
    'export_skill_result format=pdf directory'
  ),
  'Files.SaveBinaryFile': todo(
    'a chosen folder for diagrams, and conversations without a video',
    'export_skill_result format=png export_mermaid_diagram format=png|jpg|svg|mmd'
  ),
  'Files.SaveSplitShareImage': tool(
    'export_caption_share_image imageMode=pages export_skill_result imageMode=pages'
  ),
  'Files.SaveImageCopy': tool('save_edited_image_copy'),
  'Files.ShareFile': todo(
    'share sheet of macOS; the owner decides whether it is a reason to stay in the window',
    'export_skill_result export_caption_share_image'
  ),
  'Files.ShowDownloadCompletedNotification': internal(
    'the window shows it after a completed download'
  ),

  // Player
  'Player.Attach': windowOnly('playback surface'),
  'Player.Detach': windowOnly('playback surface'),
  'Player.SyncIconMenu': windowOnly('playback surface'),
  'Player.WatchIconMenu': windowOnly('playback surface'),

  // Thumbnail
  'Thumbnail.GetThumbnailPath': todo('the cover of a download as a picture'),
  'Thumbnail.GetLocalPoster': todo('the poster of a video file as a picture'),

  // BrowserCookies
  'BrowserCookies.ListInstalledBrowsers': tool('list_installed_browsers'),
  'BrowserCookies.GetExtensionConnection': tool('get_extension_connection'),
  'BrowserCookies.SetExtensionSourceOrder': tool('set_extension_source_order sourceIds'),
  'BrowserCookies.RemoveExtensionSource': tool('remove_extension_source'),
  'BrowserCookies.InspectCookieHealth': tool('inspect_cookie_health'),
  'BrowserCookies.GetBrowserProfilePath': tool('get_browser_profile_path'),
  'BrowserCookies.ValidateBrowserProfilePath': tool('validate_browser_profile_path'),

  // ShareCapture
  'ShareCapture.Watch': internal(captureWindow),
  'ShareCapture.WatchMermaid': internal(captureWindow),
  'ShareCapture.Ready': internal(captureWindow),

  // Subscriptions
  'Subscriptions.List': todo(
    'the newest items of all subscriptions in one list',
    'list_subscriptions get_subscription list_subscription_items subscriptionId'
  ),
  'Subscriptions.Resolve': tool('test_subscription'),
  'Subscriptions.Create': tool('create_subscription'),
  'Subscriptions.Update': tool('update_subscription'),
  'Subscriptions.Remove': tool('remove_subscription'),
  'Subscriptions.Refresh': tool('refresh_subscription'),
  'Subscriptions.QueueItem': tool('queue_subscription_item'),
  'Subscriptions.Changes': todo('events with a cursor', 'list_subscriptions'),

  // Transcript
  'Transcript.GetCloudModels': tool('get_cloud_transcription_models'),
  'Transcript.GetForDownload': tool('prepare_transcript'),
  'Transcript.GetDetail': tool('get_transcript'),
  'Transcript.GetPlaybackCues': tool('get_transcript_playback_cues'),
  'Transcript.GetSourceCues': tool('get_transcript_source_cues key'),
  'Transcript.GetStatusMap': tool('list_transcripts'),
  'Transcript.GetPartials': tool('get_transcript_partials'),
  'Transcript.Start': tool('start_transcription force speakerCount'),
  'Transcript.ImportLocal': tool('import_media paths'),
  'Transcript.Rediarize': tool('manage_transcription action=rediarize speakerCount'),
  'Transcript.SelectSource': tool('manage_transcription action=select_source key'),
  'Transcript.Retry': tool('manage_transcription action=retry'),
  'Transcript.Cancel': tool('manage_transcription action=cancel'),
  'Transcript.Upgrade': tool('manage_transcription action=upgrade tier'),
  'Transcript.UpdateSegment': tool('update_transcript_segment'),
  'Transcript.InsertSegment': tool('insert_transcript_segment'),
  'Transcript.DeleteSegments': tool('delete_transcript_segments'),
  'Transcript.GetModelStatus': tool('manage_asr_model action=status'),
  'Transcript.GetModelPrepStatus': tool('get_transcription_model_prep'),
  'Transcript.RedownloadModels': tool('redownload_transcription_models'),
  'Transcript.EnsureTier': tool('ensure_asr_tier manage_asr_model action=download'),
  'Transcript.SetTier': tool('set_asr_tier manage_asr_model action=select'),
  'Transcript.CancelTier': tool('cancel_asr_tier'),
  'Transcript.DeleteTier': tool('manage_asr_model action=delete'),
  'Transcript.ExportVideo': todo(
    'a file name from the title, and the progress',
    'export_subtitled_video mode=soft|hard directory'
  ),
  'Transcript.CancelVideoExport': tool('cancel_subtitled_video_export'),
  'Transcript.WatchChanges': todo('events with a cursor', 'list_transcripts'),
  'Transcript.WatchModels': todo('events with a cursor', 'get_transcription_model_prep'),
  'Transcript.WatchExportProgress': todo('events with a cursor, or the progress in a tool'),

  // Parties
  'Parties.Status': tool('get_party_status'),
  'Parties.Refresh': tool('refresh_parties'),
  'Parties.Find': tool('find_parties'),
  'Parties.Get': tool('get_party'),
  'Parties.Create': tool('create_party'),
  'Parties.Profiles': tool('list_party_profiles'),
  'Parties.ResolveAccounts': tool('resolve_party_accounts'),
  'Parties.PreviewAccounts': tool('preview_party_accounts'),
  'Parties.ApplyAccounts': tool('apply_party_accounts'),
  'Parties.Library': tool('list_party_library'),
  'Parties.Appearances': tool('list_party_appearances'),
  'Parties.Mapped': tool('list_party_mapped_posts'),
  'Parties.Health': tool('get_party_health'),
  'Parties.ScanHealth': tool('scan_party_health'),
  'Parties.PreviewRecovery': tool('preview_party_recovery'),
  'Parties.ApplyRecovery': tool('apply_party_recovery'),
  'Parties.PreviewDownloads': tool('preview_party_downloads'),
  'Parties.StartDownloads': tool('start_party_downloads'),
  'Parties.DownloadBatches': tool('list_party_download_batches'),
  'Parties.ControlDownloads': tool('control_party_downloads'),
  'Parties.Sources': tool('list_party_sources'),
  'Parties.Details': tool('get_party_item_details'),
  'Parties.OpenMedia': tool('get_party_media'),
  'Parties.ResolveSources': tool('resolve_party_sources'),
  'Parties.Verify': tool('verify_party_item'),
  'Parties.Judge': tool('judge_party_appearance'),
  'Parties.SetReference': tool('set_party_reference'),
  'Parties.SetExcluded': tool('set_party_item_excluded'),
  'Parties.LinkMedia': tool('link_party_media'),
  'Parties.UnlinkMedia': tool('unlink_party_item'),
  'Parties.Exclusions': tool('list_party_exclusions'),
  'Parties.Unavailable': tool('list_party_unavailable'),
  'Parties.PreviewForget': tool('preview_party_forget'),
  'Parties.Forget': tool('forget_party_item'),
  'Parties.ListIgnores': tool('list_party_ignores'),
  'Parties.ClearIgnore': tool('clear_party_ignore'),
  'Parties.Recovery': tool('run_party_recovery action=backup|restore|retry'),
  'Parties.Collect': tool('collect_party_account'),
  'Parties.Collections': tool('list_party_collections'),
  'Parties.CancelCollection': tool('cancel_party_collection'),
  'Parties.SocialEvidence': tool('list_party_social_evidence'),
  'Parties.Curate': tool('get_party_curation save_party_curation publish_party_curation'),
  'Parties.PreviewCrop': tool('preview_party_crop'),
  'Parties.ExportGraph': tool('export_party_graph'),
  'Parties.RecoverPost': tool('recover_party_post'),
  'Parties.MoveMedia': tool('move_party_media'),
  'Parties.SetPortrait': tool('set_party_portrait'),
  'Parties.Folders': tool('get_party_folders'),
  'Parties.SetFolder': tool('set_party_folder moveExisting'),
  'Parties.AddLinks': tool('add_party_links'),
  'Parties.MapQueue': tool('get_map_queue'),
  'Parties.ControlMapQueue': tool(
    'control_map_queue action=start|pause|resume|retry|cancel|set_auto_download'
  ),

  // MCP server
  'mcp.getStatus': windowOnly('sign-in or credentials', 'returns the token of the connection'),
  'mcp.getCapabilities': protocol('tools/list, resources/list and prompts/list'),
  'mcp.setEnabled': windowOnly('MCP server control'),
  'mcp.rotateToken': windowOnly('MCP server control'),

  // Account
  'account.getOverview': todo('who is signed in, and the invitation code and link'),
  'account.getAiCredits': todo('the balance of AI credits by source'),
  'account.getAiCreditSnapshot': todo('the balance and the running reservations'),
  'account.getAiCreditHistory': todo('the history of AI credits, in pages'),
  'account.getAiReservations': todo('the running reservations of AI credits'),
  'account.cancelAiReservation': todo('stop a reservation and its Cloud task'),
  'account.getInvitationOverview': todo('totals of the invitations'),
  'account.getInvitedUsers': todo('the invited people, as the window shows them'),
  'account.getGiftedCreditRecords': todo('the gifted credits'),
  'account.getCacheStats': internal('its panel is mounted nowhere'),
  'Account.WatchCreditsUpdated': todo('events with a cursor'),

  // AI: conversations
  'ai.listAgentHistory': todo(
    'filters for the run status and a waiting approval',
    'list_agent_threads query list_skill_results'
  ),
  'ai.listAgentThreads': todo(
    'filters for the run status and a waiting approval',
    'list_agent_threads downloadId'
  ),
  'ai.getAgentThread': todo(
    'context use, saved thinking level, cause of a failure, and the thread of a skill on a video',
    'get_agent_thread get_agent_message includeThinking'
  ),
  'ai.getAgentEvents': tool('get_agent_events after'),
  'ai.createAgentThread': todo(
    'a conversation without a video, and the one that explains a failed download',
    'create_agent_thread downloadId'
  ),
  'ai.sendAgentMessage': todo(
    'pictures, the answer to a card, and a retry without a text',
    'send_agent_message text thinkingLevel retryMessageId'
  ),
  'ai.decideAgentTool': tool('decide_agent_tool approved remember'),
  'ai.selectAgentImages': todo('attach pictures by absolute path'),
  'ai.removeAgentImage': todo('remove a picture that was not sent'),
  'ai.stopAgentRun': tool('manage_agent_thread action=stop'),
  'ai.selectAgentBranch': tool('manage_agent_thread action=select_branch messageId'),
  'ai.renameAgentThread': tool('manage_agent_thread action=rename title'),
  'ai.deleteAgentThread': tool('manage_agent_thread action=delete'),
  'ai.getAgentUiTasks': tool('get_task list_tasks'),
  'ai.takeAgentNotificationTarget': windowOnly('navigation'),
  'ai.saveAgentArtifact': todo(
    'save a copy to a chosen folder; the path is returned',
    'get_agent_thread'
  ),
  'ai.dislikePrompt': todo('mark a Cloud reply as not helpful'),
  'ai.startPrompt': tool('start_ai_prompt forceRegenerate'),
  'ai.stopPrompt': tool('stop_ai_prompt'),
  'ai.getPromptRun': todo('the thinking text', 'get_ai_prompt_run'),
  'ai.queueYouTubeTranscripts': tool('download_batch options get_social_profile'),
  'Ai.WatchAgentEvents': todo('events of all conversations with a cursor', 'get_agent_events'),

  // AI: models and providers
  'ai.getSnapshot': tool('get_ai_settings', 'without keys'),
  'ai.getAgentComposerOptions': todo(
    'image support and the thinking levels of a Cloud model',
    'get_ai_settings manage_ai_settings action=catalog'
  ),
  'ai.getAgentThinkingOptions': todo('the levels and default of a Cloud model', 'get_ai_settings'),
  'ai.setAgentThinkingLevel': todo(
    'set the saved level without a message',
    'send_agent_message thinkingLevel'
  ),
  'ai.selectAgentComposerModel': tool(
    'manage_ai_settings action=select_provider|select_cloud_model',
    modelChoice
  ),
  'ai.listPresets': tool('manage_ai_settings action=catalog'),
  'ai.listCatalogModels': todo('the models of a preset'),
  'ai.lookupCatalogModel': todo('the capabilities of a catalog model'),
  'ai.listRemoteModels': todo('the models that the key of a saved provider can use'),
  'ai.upsertProvider': todo(
    'several models in one entry, and clearing an optional field',
    'manage_ai_settings action=save_provider|update_provider'
  ),
  'ai.testProvider': todo(
    'test values that are not saved',
    'manage_ai_settings action=test_provider'
  ),
  'ai.deleteProvider': tool('manage_ai_settings action=delete_provider'),
  'ai.setActiveProvider': tool('manage_ai_settings action=select_provider'),
  'ai.getCloudModels': tool('manage_ai_settings action=catalog'),
  'ai.setCloudModel': tool('manage_ai_settings action=select_cloud_model'),
  'ai.checkTubeAlfredKey': todo('status and balance of the saved key'),
  'ai.setTubeAlfredKey': windowOnly('sign-in or credentials'),

  // AI: skills
  'ai.upsertPrompt': todo(
    'rename a skill and keep its other settings',
    'manage_ai_settings action=save_prompt name description content autoRun'
  ),
  'ai.customizeSkill': todo(
    'a copy that does not run by itself',
    'manage_ai_settings action=save_prompt'
  ),
  'ai.importSkillDocument': todo('install a skill from a file'),
  'ai.importSkillUpload': todo('install a skill from a file'),
  'ai.inspectGitHubSkills': todo('find the skills of a GitHub repository'),
  'ai.importGitHubSkill': todo('install a skill from GitHub'),
  'ai.setSkillAutoRun': todo(
    'change it for a built-in skill without a copy',
    'manage_ai_settings action=save_prompt autoRun'
  ),
  'ai.setSkillTranscriptVisibility': todo('show or hide a skill beside the transcript'),
  'ai.exportSkillDocument': tool('export_skill_document'),
  'ai.openSkillDirectory': todo('the folder path of a skill'),
  'ai.deletePrompt': tool('manage_ai_settings action=delete_prompt'),
  'ai.restoreDefaultPrompts': tool('manage_ai_settings action=restore_prompts'),

  // Bridge: events that an RPC stream repeats
  'account:credits-updated': twin('Account.WatchCreditsUpdated'),
  'ai:agent-event': twin('Ai.WatchAgentEvents'),
  'download:cancelled': twin('Downloads.Watch'),
  'download:completed': twin('Downloads.Watch'),
  'download:error': twin('Downloads.Watch'),
  'download:log': twin('Downloads.Watch'),
  'download:progress': twin('Downloads.Watch'),
  'download:queued': twin('Downloads.Watch'),
  'download:removed': twin('Downloads.Watch'),
  'download:started': twin('Downloads.Watch'),
  'download:updated': twin('Downloads.Watch'),
  'download:deeplink': twin('Downloads.WatchDeeplink'),
  'settings:changed': twin('Settings.WatchChanged'),
  'subscriptions:updated': twin('Subscriptions.Changes'),
  'transcript:export-progress': twin('Transcript.WatchExportProgress'),
  'transcript:models': twin('Transcript.WatchModels'),
  'transcript:partial': twin('Transcript.WatchChanges'),
  'transcript:updated': twin('Transcript.WatchChanges'),
  'ytdlp-kernel:status': twin('App.WatchYtDlpKernelStatus'),
  'app:show-home': twin('App.WatchShowHome'),
  'playback:icon-menu': twin('Player.WatchIconMenu'),
  'share-capture:mermaid': twin('ShareCapture.WatchMermaid'),
  'share-capture:ready': twin('ShareCapture.Ready'),
  'share-capture:render': twin('ShareCapture.Watch'),

  // Bridge: everything else
  'ai:settings-changed': todo('events with a cursor', 'get_ai_settings'),
  'media:imported': todo('events with a cursor', 'list_tasks'),
  'ai:open-notification-thread': windowOnly('navigation'),
  'auth:continue': windowOnly('sign-in or credentials'),
  'window-maximized': windowOnly('window chrome'),
  'window-unmaximized': windowOnly('window chrome'),
  'ai:prompt-run': internal('no page listens; get_ai_prompt_run reads the same state'),
  'app:renderer-ready': internal('start of the window'),
  'error:renderer': internal('error report of the window'),
  'vidbee:log': internal('log of the window'),
  'vidbee:rpc:connect:v1': internal('carries the RPCs of this table'),
  'vidbee:rpc:message:v1': internal('carries the RPCs of this table'),
  'vidbee:rpc:end:v1': internal('carries the RPCs of this table'),
  'exposed api': internal('carries the channels of this table'),
  'exposed electron': internal('carries the channels of this table'),
  'exposed vidbeeRpc': internal('carries the RPCs of this table'),
  'protocol agent-artifact': internal(
    'shows a file of a conversation; get_agent_thread returns its path'
  ),
  'protocol vidbee': internal('shows files of the app folder in the window')
}

/**
 * The actions that agents cannot do yet. The list only gets shorter: close the row in the table and
 * delete its line here. A new action cannot be added.
 */
export const openActions: string[] = [
  'Settings.ShouldPromptWhatsNew',
  'Settings.WatchChanged',
  'App.GetOsVersion',
  'App.WatchYtDlpKernelStatus',
  'Downloads.StartDownload',
  'Downloads.StartPlaylistDownload',
  'Downloads.GetQueueStatus',
  'Downloads.RetryDownload',
  'Downloads.GetVideoInfo',
  'Downloads.GetPlaylistInfo',
  'Downloads.StartInstagramProfileDownload',
  'Downloads.Watch',
  'Downloads.WatchDeeplink',
  'History.GetHistory',
  'Files.OpenFileLocation',
  'Files.SaveTextFile',
  'Files.SaveMarkdownPdf',
  'Files.SaveBinaryFile',
  'Files.ShareFile',
  'Thumbnail.GetThumbnailPath',
  'Thumbnail.GetLocalPoster',
  'Subscriptions.List',
  'Subscriptions.Changes',
  'Transcript.ExportVideo',
  'Transcript.WatchChanges',
  'Transcript.WatchModels',
  'Transcript.WatchExportProgress',
  'account.getOverview',
  'account.getAiCredits',
  'account.getAiCreditSnapshot',
  'account.getAiCreditHistory',
  'account.getAiReservations',
  'account.cancelAiReservation',
  'account.getInvitationOverview',
  'account.getInvitedUsers',
  'account.getGiftedCreditRecords',
  'Account.WatchCreditsUpdated',
  'ai.listAgentHistory',
  'ai.listAgentThreads',
  'ai.getAgentThread',
  'ai.createAgentThread',
  'ai.sendAgentMessage',
  'ai.selectAgentImages',
  'ai.removeAgentImage',
  'ai.saveAgentArtifact',
  'ai.dislikePrompt',
  'ai.getPromptRun',
  'Ai.WatchAgentEvents',
  'ai.getAgentComposerOptions',
  'ai.getAgentThinkingOptions',
  'ai.setAgentThinkingLevel',
  'ai.listCatalogModels',
  'ai.lookupCatalogModel',
  'ai.listRemoteModels',
  'ai.upsertProvider',
  'ai.testProvider',
  'ai.checkTubeAlfredKey',
  'ai.upsertPrompt',
  'ai.customizeSkill',
  'ai.importSkillDocument',
  'ai.importSkillUpload',
  'ai.inspectGitHubSkills',
  'ai.importGitHubSkill',
  'ai.setSkillAutoRun',
  'ai.setSkillTranscriptVisibility',
  'ai.openSkillDirectory',
  'ai:settings-changed',
  'media:imported'
]

/** Tools for which the window has no action of its own. */
export const toolOnly: Record<string, string> = {
  check_party_curation_quality: 'checks a whole library; the window checks one picture at a time',
  configure_queue_group: 'limits the running tasks of one group',
  get_party_picture: 'returns the picture that the window draws itself',
  map_party_account: 'maps one account; the window uses the shared queue'
}

/**
 * Places where the name of a channel is computed, so that the scan cannot read it. The names that
 * such a place can carry have rows of their own.
 */
export const knownComputed: Record<string, string> = {
  'src/main/ipc/ElectronRpcServer.layer.ts wire.send(client.session)':
    'not a channel: the first value is the session of the RPC server',
  'src/main/ipc/index.ts passes ipcMain': 'replaces a handler on a hot reload',
  'src/main/ipc/index.ts passes ipcMain.handle': 'replaces a handler on a hot reload',
  'src/main/legacy/foundation-boot.ts passes ipcMain':
    'the RPC server registers its three channels',
  'src/main/lib/DesktopNotifications.service.ts target.send(input.channel)':
    'generic sender without a caller in the app',
  'src/main/lib/share-capture-window.ts passes ipcMain': 'listens to share-capture:ready',
  'src/preload/index.ts ipcRenderer.on(channel)': 'the bridge itself; both ends are scanned',
  'src/preload/index.ts ipcRenderer.send(channel)': 'the bridge itself; both ends are scanned',
  'src/renderer/src/components/agent/AgentUiCards.tsx ipcEvents.on(channel)':
    'a fixed list of download and transcript events',
  'src/renderer/src/legacy/RendererBinding.entry.ts api.on(channel)':
    'a fixed list of download events',
  'src/renderer/src/lib/ipc.ts window.api.on(channel)': 'the bridge itself; both ends are scanned',
  'src/renderer/src/lib/ipc.ts window.api.send(channel)': 'the bridge itself; both ends are scanned'
}
