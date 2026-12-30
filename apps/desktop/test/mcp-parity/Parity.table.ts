import type { Route } from './Parity.model'
import { argument, internal, protocol, tool, twin, windowOnly } from './Parity.model'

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
  'Settings.ShouldPromptWhatsNew': tool('get_whats_new_status', 'with the texts of the card'),
  'Settings.MarkWhatsNewSeen': tool('mark_whats_new_seen'),
  'Settings.WatchChanged': tool('get_desktop_events kinds=settingsChanged get_settings'),

  // App
  'App.GetVersion': tool('get_app_status'),
  'App.GetPlatform': tool('get_app_status'),
  'App.GetOsVersion': tool(
    'get_app_status report',
    'versions of the system, Electron, Chromium and Node'
  ),
  'App.GetSiteIcon': internal('no page asks for a site icon today'),
  'App.GetYtDlpKernelStatus': tool('get_app_status'),
  'App.GetDownloaderStatus': tool('get_app_status inspect_media_engine action=status'),
  'App.RetryYtDlpKernelPreparation': tool('inspect_media_engine action=repair_ytdlp'),
  'App.ShowMessageBox': internal('a system message box that no page opens today'),
  'App.Quit': windowOnly('window chrome', 'it would also end the MCP server'),
  'App.WatchShowHome': windowOnly('navigation'),
  'App.WatchYtDlpKernelStatus': tool('get_desktop_events kinds=engineChanged get_app_status'),

  // Window
  'Window.CaptureShareCard': tool('export_skill_result format=png export_caption_share_image'),
  'Window.WriteShareImage': windowOnly('clipboard'),
  'Window.Minimize': windowOnly('window chrome'),
  'Window.Maximize': windowOnly('window chrome'),
  'Window.Close': windowOnly('window chrome'),
  'Window.IsMaximized': windowOnly('window chrome'),

  // Downloads
  'Downloads.StartDownload': tool(
    'download_media formatId singleVideo format audioFormatIds download_batch create_task url'
  ),
  'Downloads.StartPlaylistDownload': tool('start_playlist_download entryIds startIndex endIndex'),
  'Downloads.GetActiveDownloads': tool('list_active_downloads'),
  'Downloads.GetQueueStatus': tool('get_queue_stats get_download_queue_status'),
  'Downloads.PauseDownload': tool('manage_task action=pause'),
  'Downloads.ResumeDownload': tool('manage_task action=resume'),
  'Downloads.RetryDownload': tool(
    'manage_task action=retry ids groupId',
    'uses the present cookies, proxy and sign-in, and updates a finished collection'
  ),
  'DownloadGroups.Resume': tool(
    'manage_task action=resume groupId cause list_download_groups',
    'problems in the list are the notices under a group; hiding one only concerns the window'
  ),
  'DownloadGroups.OnlyFansRecovery': tool(
    'get_onlyfans_files file recheck manage_onlyfans_files action=download|restore|cancel itemIds all requestId customDownloadPath',
    'all=true replaces the two buttons that select items'
  ),
  'Downloads.CancelDownload': tool('cancel_download'),
  'Downloads.CancelAllDownloads': tool('cancel_all_downloads'),
  'Downloads.GetVideoInfo': tool('get_video_info url'),
  'Downloads.GetVideoInfoWithCommand': tool(
    'get_video_info diagnostics=true',
    'the raw command and log can hold sign-ins and stay private'
  ),
  'Downloads.GetPlaylistInfo': tool('get_playlist_info inspect_media_engine action=playlist'),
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
  'Downloads.DownloadSocialProfileItems': tool(
    'download_social_profile_items ids newOnly destination'
  ),
  'Downloads.InspectSocialMedia': tool('inspect_social_media'),
  'Downloads.DownloadSocialMedia': tool('download_social_media categories options'),
  'Downloads.ListInstagramProfiles': tool('list_instagram_profiles'),
  'Downloads.InspectInstagramProfile': tool('inspect_instagram_profile categories'),
  'Downloads.CancelInstagramProfileMapping': tool('stop_instagram_profile'),
  'Downloads.StartInstagramProfileDownload': tool(
    'download_instagram_profile categories itemIds newOnly'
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
  'Downloads.Watch': tool(
    'get_desktop_events kinds=taskChanged|taskRemoved|startFailed list_active_downloads get_task'
  ),
  'Downloads.WatchDeeplink': tool('get_desktop_events kinds=deepLink'),

  // History
  'History.GetHistory': tool(
    'list_download_history query status site origin groupId list_download_groups groupId site origin list_tasks query kind'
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
  'Files.OpenFileLocation': tool('open_download_file target=folder'),
  'Files.OpenExternal': windowOnly('navigation', 'tools return the address'),
  'Files.OpenMacFilesAndFoldersSettings': windowOnly('navigation'),
  'Files.SelectDirectory': argument(
    'update_settings downloadPath set_party_folder directory download_media customDownloadPath create_subscription downloadDirectory list_folder_videos path',
    'an absolute path'
  ),
  'Files.SelectFile': argument('update_settings cookiesPath configPath', 'an absolute path'),
  'Files.SelectMediaFiles': argument('import_media paths', 'absolute paths'),
  'Files.ReadClipboardFilePaths': windowOnly('clipboard'),
  'Files.CopyFileToClipboard': windowOnly('clipboard'),
  'Files.ValidateCookiesFile': tool('validate_cookies_file'),
  'Files.SaveTextFile': tool(
    'export_transcript saveToFile directory export_skill_result format=md directory export_skill_document directory'
  ),
  'Files.SaveMarkdownPdf': tool('export_skill_result format=pdf directory'),
  'Files.SaveBinaryFile': tool(
    'export_skill_result format=png directory export_mermaid_diagram format=png|jpg|svg|mmd directory'
  ),
  'Files.SaveSplitShareImage': tool(
    'export_caption_share_image imageMode=pages export_skill_result imageMode=pages'
  ),
  'Files.SaveImageCopy': tool('save_edited_image_copy'),
  'Files.ShareFile': windowOnly(
    'system share menu',
    'a person picks who gets the picture; export_caption_share_image saves the same picture'
  ),
  'Files.ShowDownloadCompletedNotification': internal(
    'the window shows it after a completed download'
  ),

  // Videos of this computer
  'LocalVideos.List': tool('list_folder_videos path recursive'),
  'LocalVideos.Probe': tool('list_folder_videos details=true'),
  'LocalVideos.Poster': windowOnly('playback surface'),
  'LocalVideos.Trash': tool('preview_trash_videos paths trash_videos videos confirm'),
  'LocalVideos.Open': windowOnly('navigation'),
  'LocalVideos.AddToLibrary': tool('import_media transcribe=false'),
  'LocalVideos.Transcribe': tool('import_media paths'),
  'LocalVideos.SaveTranscript': tool(
    'export_transcript saveToFile directory',
    'the gallery chooses the video directory and reuses identical copies'
  ),
  'LocalVideos.ShowTranscript': windowOnly('navigation', 'get_transcript reads it'),

  // Player
  'Player.Attach': windowOnly('playback surface'),
  'Player.Detach': windowOnly('playback surface'),
  'Player.SyncIconMenu': windowOnly('playback surface'),
  'Player.WatchIconMenu': windowOnly('playback surface'),

  // Thumbnail
  'Thumbnail.GetThumbnailPath': tool('get_download_picture downloadId'),
  'Thumbnail.GetLocalPoster': tool('get_download_picture downloadId'),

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
  'Subscriptions.List': tool(
    'list_subscriptions get_subscription list_subscription_items subscriptionId',
    'without subscriptionId it lists the items of all subscriptions together'
  ),
  'Subscriptions.Resolve': tool('test_subscription'),
  'Subscriptions.Create': tool('create_subscription'),
  'Subscriptions.Update': tool('update_subscription'),
  'Subscriptions.Remove': tool('remove_subscription'),
  'Subscriptions.Refresh': tool('refresh_subscription'),
  'Subscriptions.QueueItem': tool('queue_subscription_item'),
  'Subscriptions.Changes': tool('get_desktop_events kinds=subscriptionsChanged list_subscriptions'),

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
  'Transcript.ExportVideo': tool('export_subtitled_video mode=soft|hard directory'),
  'Transcript.CancelVideoExport': tool('cancel_subtitled_video_export'),
  'Transcript.WatchChanges': tool('get_desktop_events kinds=transcriptChanged list_transcripts'),
  'Transcript.WatchModels': tool(
    'get_desktop_events kinds=modelsChanged get_transcription_model_prep'
  ),
  'Transcript.WatchExportProgress': tool(
    'get_subtitled_video_export',
    'the present percentage, also of an export that the window started'
  ),

  // Parties
  'Parties.Status': tool('get_party_status'),
  'Parties.Refresh': tool('refresh_parties'),
  'Parties.Find': tool('find_parties'),
  'Parties.Get': tool('get_party'),
  'Parties.Create': tool('create_party'),
  'Parties.Rename': tool('rename_party partyId name'),
  'Parties.Profiles': tool('list_party_profiles'),
  'Parties.ResolveAccounts': tool('resolve_party_accounts'),
  'Parties.DiscoverAccounts': tool('discover_party_accounts'),
  'Parties.DiscoveryRuns': tool('list_party_discovery_runs'),
  'Parties.ReviewAccounts': tool('review_party_accounts'),
  'Parties.ReviewHistory': tool('get_party_review_history'),
  'Parties.DecideAccount': tool('decide_party_account'),
  'Parties.PreviewReview': tool('preview_party_review'),
  'Parties.WithdrawDiscovery': tool('withdraw_party_discovery'),
  'Parties.PreviewParticipant': tool('preview_party_participant'),
  'Parties.ParticipantRows': tool('list_party_participant_rows'),
  'Parties.ImportParticipant': tool('import_party_participant'),
  'Parties.DiscoveryTools': tool('get_party_discovery_tools'),
  'Parties.StartDiscoveryJob': tool('start_party_discovery_job'),
  'Parties.CancelDiscoveryJob': tool('cancel_party_discovery_job'),
  'Parties.DiscoveryCoverage': tool('get_party_discovery_coverage'),
  'Parties.Connections': tool('list_party_connections'),
  'Parties.FriendSelections': tool('list_party_friend_selections'),
  'Parties.PreviewFriend': tool('preview_party_friend_selection'),
  'Parties.PublishFriend': tool('save_party_friend_selection'),
  'Parties.ConnectFriend': tool('connect_party_friend'),
  'Parties.StopFriend': tool('stop_party_friend'),
  'Parties.ConnectionPreview': tool('get_party_connection_preview'),
  'Parties.PreviewAccounts': tool('preview_party_accounts'),
  'Parties.ApplyAccounts': tool('apply_party_accounts'),
  'Parties.SetAccountUpdates': tool('set_party_account_updates'),
  'Parties.Websites': tool('list_party_websites'),
  'Parties.AddWebsites': tool('add_party_websites'),
  'Parties.RenameWebsite': tool('rename_party_website'),
  'Parties.RemoveWebsite': tool('remove_party_website'),
  'Parties.Library': tool('list_party_library'),
  // The confirmed party-face-recognition brief defers agent access to face data.
  'Parties.Faces': windowOnly(
    'local face review',
    'Review crops and decide identities in Parties.'
  ),
  // Its preview lists local file names, and a repair writes to the archive.
  'Parties.Originals': windowOnly(
    'local originals review',
    'Review and confirm repairs of original files in Library Health.'
  ),
  'Parties.FaceMedia': windowOnly(
    'playback surface',
    'Seek to a reviewed face in the local viewer.'
  ),
  'Parties.TilePicture': windowOnly(
    'playback surface',
    'Smaller copies for the tiles of this window. get_party_picture returns a picture.'
  ),
  'Parties.Appearances': tool('list_party_appearances'),
  'Parties.Mapped': tool('list_party_mapped_posts'),
  'Parties.UpdateParty': tool('get_party_update'),
  'Parties.Post': tool('get_party_mapped_post'),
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
  'Parties.MapQueue': tool(
    'get_map_queue',
    'startFailures are the notices on Home about downloads that did not start; hiding one only concerns the window'
  ),
  'Parties.ControlMapQueue': tool(
    'control_map_queue action=start|pause|resume|retry|cancel|set_auto_download'
  ),

  // MCP server
  'mcp.getStatus': windowOnly('sign-in or credentials', 'returns the token of the connection'),
  'mcp.getCapabilities': protocol('tools/list, resources/list and prompts/list'),
  'mcp.setEnabled': windowOnly('MCP server control'),
  'mcp.rotateToken': windowOnly('MCP server control'),

  // Account
  'account.getOverview': tool('get_account get_invitations section=overview'),
  'account.getAiCredits': tool('get_ai_credits'),
  'account.getAiCreditSnapshot': tool('get_ai_credits'),
  'account.getAiCreditHistory': tool('list_ai_credit_history cursor'),
  'account.getAiReservations': tool('get_ai_credits'),
  'account.cancelAiReservation': tool('cancel_ai_credit_reservation requestId confirm'),
  'account.getInvitationOverview': tool('get_invitations section=overview'),
  'account.getInvitedUsers': tool('get_invitations section=invited_people cursor'),
  'account.getGiftedCreditRecords': tool('get_invitations section=gifted_credits cursor'),
  'account.getCacheStats': internal('its panel is mounted nowhere'),
  'Account.WatchCreditsUpdated': tool('get_desktop_events kinds=creditsChanged get_ai_credits'),

  // AI: conversations
  'ai.listAgentHistory': tool('list_agent_threads query status approvalPending list_skill_results'),
  'ai.listAgentThreads': tool('list_agent_threads downloadId status approvalPending'),
  'ai.getAgentThread': tool('get_agent_thread allBranches get_agent_message includeThinking'),
  'ai.getAgentEvents': tool('get_agent_events after'),
  'ai.createAgentThread': tool(
    'create_agent_thread downloadId promptId troubleshootTaskId',
    'without a field it starts a conversation without a video'
  ),
  'ai.sendAgentMessage': tool(
    'send_agent_message text thinkingLevel imageIds uiResponse retryMessageId'
  ),
  'ai.decideAgentTool': tool('decide_agent_tool approved remember'),
  'ai.selectAgentImages': tool('attach_agent_images paths'),
  'ai.removeAgentImage': tool('manage_agent_thread action=remove_image imageId'),
  'ai.stopAgentRun': tool('manage_agent_thread action=stop'),
  'ai.selectAgentBranch': tool('manage_agent_thread action=select_branch messageId'),
  'ai.renameAgentThread': tool('manage_agent_thread action=rename title'),
  'ai.deleteAgentThread': tool('manage_agent_thread action=delete'),
  'ai.getAgentUiTasks': tool('get_task list_tasks'),
  'ai.takeAgentNotificationTarget': windowOnly('navigation'),
  'ai.saveAgentArtifact': tool('save_agent_file fileId directory'),
  'ai.dislikePrompt': tool('dislike_agent_reply messageId'),
  'ai.startPrompt': tool('start_ai_prompt forceRegenerate'),
  'ai.stopPrompt': tool('stop_ai_prompt'),
  'ai.getPromptRun': tool('get_ai_prompt_run includeThinking'),
  'ai.queueYouTubeTranscripts': tool('download_batch options get_social_profile'),
  'Ai.WatchAgentEvents': tool(
    'get_desktop_events kinds=agentChanged|promptRunChanged get_agent_events'
  ),

  // AI: models and providers
  'ai.getSnapshot': tool('get_ai_settings', 'without keys'),
  'ai.getAgentComposerOptions': tool('get_agent_options'),
  'ai.getAgentThinkingOptions': tool('get_agent_options'),
  'ai.setAgentThinkingLevel': tool('manage_agent_thread action=set_thinking_level thinkingLevel'),
  'ai.selectAgentComposerModel': tool(
    'manage_ai_settings action=select_provider|select_cloud_model',
    modelChoice
  ),
  'ai.listPresets': tool('manage_ai_settings action=catalog'),
  'ai.listCatalogModels': tool('manage_ai_settings action=list_catalog_models presetId'),
  'ai.lookupCatalogModel': tool(
    'manage_ai_settings action=get_model_capabilities presetId modelId'
  ),
  'ai.listRemoteModels': tool('manage_ai_settings action=list_remote_models id baseUrl'),
  'ai.upsertProvider': tool(
    'manage_ai_settings action=save_provider|update_provider|add_model clear'
  ),
  'ai.testProvider': tool('manage_ai_settings action=test_provider id baseUrl modelId'),
  'ai.deleteProvider': tool('manage_ai_settings action=delete_provider'),
  'ai.setActiveProvider': tool('manage_ai_settings action=select_provider'),
  'ai.getCloudModels': tool('manage_ai_settings action=catalog'),
  'ai.setCloudModel': tool('manage_ai_settings action=select_cloud_model'),
  'ai.checkTubeAlfredKey': tool('manage_ai_settings action=tubealfred_status'),
  'ai.setTubeAlfredKey': windowOnly('sign-in or credentials'),

  // AI: skills
  'ai.upsertPrompt': tool('manage_ai_settings action=save_prompt name description content autoRun'),
  'ai.customizeSkill': tool('manage_ai_skills action=customize name'),
  'ai.importSkillDocument': tool('manage_ai_skills action=install_file path'),
  'ai.importSkillUpload': tool('manage_ai_skills action=install_file path'),
  'ai.inspectGitHubSkills': tool('manage_ai_skills action=find_github url'),
  'ai.importGitHubSkill': tool('manage_ai_skills action=install_github repository revision path'),
  'ai.setSkillAutoRun': tool('manage_ai_skills action=set_auto_run enabled'),
  'ai.setSkillTranscriptVisibility': tool('manage_ai_skills action=set_sidebar enabled'),
  'ai.exportSkillDocument': tool('export_skill_document'),
  'ai.openSkillDirectory': tool(
    'manage_ai_skills action=folder name',
    'returns the path instead of opening the file manager'
  ),
  'ai.deletePrompt': tool('manage_ai_settings action=delete_prompt'),
  'ai.restoreDefaultPrompts': tool('manage_ai_settings action=restore_prompts'),

  // Bridge: events that an RPC stream repeats
  'account:credits-updated': twin('Account.WatchCreditsUpdated'),
  'account:tasks-changed': internal(
    'refreshes the credits in an open window after an agent stopped a Cloud task'
  ),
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
  'videos:show-transcript': twin('LocalVideos.ShowTranscript'),
  'app:show-home': twin('App.WatchShowHome'),
  'playback:icon-menu': twin('Player.WatchIconMenu'),
  'share-capture:mermaid': twin('ShareCapture.WatchMermaid'),
  'share-capture:ready': twin('ShareCapture.Ready'),
  'share-capture:render': twin('ShareCapture.Watch'),

  // Bridge: everything else
  'ai:settings-changed': tool('get_desktop_events kinds=aiSettingsChanged get_ai_settings'),
  'media:imported': tool('get_desktop_events kinds=mediaOpened list_tasks'),
  'ai:open-notification-thread': windowOnly('navigation'),
  'auth:continue': windowOnly('sign-in or credentials'),
  'window-maximized': windowOnly('window chrome'),
  'window-unmaximized': windowOnly('window chrome'),
  'app:renderer-ready': internal('start of the window'),
  'vidbeep:clear-voice': windowOnly('playback surface'),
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
 * The actions that agents cannot do yet. None is left, and none may be added: a new action needs a
 * tool or a reason in the table.
 */
export const openActions: string[] = []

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
