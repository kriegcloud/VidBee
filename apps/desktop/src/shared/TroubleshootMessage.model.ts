/** Request that starts a conversation about a download problem.
 * @packageDocumentation
 * @since 0.0.0
 */
/** The message that asks the Agent to look into a download task with the built-in skill for it.
 *
 * **Example** (Name the skill before the request)
 *
 * ```ts
 * import { strictEqual } from 'node:assert'
 * import { troubleshootMessage } from './TroubleshootMessage.model.js'
 * strictEqual(troubleshootMessage('Check task 1'), '$diagnose-task Check task 1')
 * ```
 *
 * @param request What the user wants to know, in the language of the window.
 * @category utilities
 * @since 0.0.0
 */
export const troubleshootMessage = (request: string): string => `$diagnose-task ${request}`
