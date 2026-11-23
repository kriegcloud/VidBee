import path from 'node:path'
import { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { app } from 'electron'
import { galleryDlManager } from './gallery-dl-manager.compatibility'
import { sourceAdmission } from './task-queue-host'
import { ytdlpManager } from './ytdlp-manager.compatibility'

let manager: SocialProfileManager | null = null

export const getSocialProfileManager = (): SocialProfileManager => {
  manager ??= new SocialProfileManager({
    storageDir: path.join(app.getPath('userData'), 'social-profiles'),
    resolveYtDlpPath: () => ytdlpManager.getPath(),
    runtime: {
      admission: sourceAdmission,
      resolveBinaryPath: () => galleryDlManager.getPath(),
      resolveExtraArgs: (settings, url) => galleryDlManager.getRuntimeArgs(settings, url)
    }
  })
  return manager
}
