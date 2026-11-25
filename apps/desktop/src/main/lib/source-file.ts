import type { Task } from '@vidbee/task-queue-legacy'
import { resolveTaskSourceFile as resolve } from './legacy/SocialMediaFile.entry'

/** Resolve playable media without treating a subtitle export as an audio/video source. */
export const resolveTaskSourceFile = (task: Readonly<Task>): string | null => resolve(task)
