import type { Task } from '@vidbee/task-queue-legacy'
import { resolveLegacySocialMediaFile as resolve } from './legacy/SocialMediaFile.entry'

/** Find one saved post's media through the shared readonly manifest/cache owner. */
export const resolveLegacySocialMediaFile = (task: Readonly<Task>): string | null => resolve(task)
