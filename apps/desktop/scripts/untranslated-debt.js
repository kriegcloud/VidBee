/**
 * Texts that must stay equal to English: product, model and site names, version lines and format
 * examples. No sentence waits for a translation. check-locales.js fails when a locale copies English
 * outside this list, so translate new keys instead of adding them here.
 */
const names = [
  'about.downloadEngine.versions',
  'about.downloadEngine.webVersions',
  'settings.ai.vidbeeCloud',
  'settings.ai.presets.alibaba',
  'settings.asrTier.balanced.title',
  'settings.asrTier.whisper-medium.title',
  'settings.asrTier.whisper-turbo.title',
  'settings.asrTier.sense-voice-2025.title',
  'settings.asrTier.parakeet-v2.title',
  'settings.asrTier.parakeet-v3.title',
  'settings.asrTier.quality.title',
  'settings.asrTier.qwen3-1.7b.title',
  'sites.popular.youtubemusic.label'
]

export const untranslatedDebt = {
  'ar.json': [...names],
  'de.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.downloadMirrorChina',
    'settings.asrTier.fire-red-asr.title'
  ],
  'es.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.downloadMirrorChina',
    'settings.asrTier.fire-red-asr.title',
    'subscriptions.downloadOptions.audioQualityOptions.normal'
  ],
  'fr.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.transcriptionTab',
    'settings.asrTier.fire-red-asr.title'
  ],
  'id.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.asrTier.fire-red-asr.title',
    'subscriptions.downloadOptions.audioQualityOptions.normal'
  ],
  'it.json': [
    ...names,
    'settings.oneClickContainerOptions.auto',
    'settings.asrTier.fire-red-asr.title'
  ],
  'ja.json': [...names, 'settings.asrTier.fire-red-asr.title'],
  'ko.json': [...names, 'settings.asrTier.fire-red-asr.title'],
  'pt.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.downloadMirrorChina',
    'settings.asrTier.fire-red-asr.title',
    'subscriptions.downloadOptions.audioQualityOptions.normal'
  ],
  'ru.json': [
    ...names,
    'settings.oneClickContainerOptions.auto',
    'settings.asrTier.fire-red-asr.title'
  ],
  'tr.json': [
    ...names,
    'settings.oneClickQualityOptions.normal',
    'settings.oneClickContainerOptions.auto',
    'settings.asrTier.fire-red-asr.title',
    'subscriptions.downloadOptions.audioQualityOptions.normal'
  ],
  'zh-TW.json': [...names, 'settings.asrTier.fire-red-asr.title'],
  'zh.json': [...names, 'settings.asrTier.fire-red-asr.title']
}
