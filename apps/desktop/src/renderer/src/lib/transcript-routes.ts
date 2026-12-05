import type { makeTranscriptBinding } from '../runtime/TranscriptBinding.entry'
import { ipcServices } from './ipc'

type Actions = NonNullable<Awaited<ReturnType<typeof makeTranscriptBinding>>>['actions']
let selected: Actions | undefined

/** Attach the visible document's typed transcript action supplier.
 *
 * **Example** (Select the document actions)
 *
 * ```ts
 * import { bindTranscriptActions } from "./transcript-routes.js"
 * export const select = bindTranscriptActions
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindTranscriptActions = (actions: Actions): (() => void) => {
  selected = actions
  return () => {
    if (selected === actions) {
      selected = undefined
    }
  }
}

/** Use the selected document capability or the positional facade of an unselected document.
 *
 * **Example** (Read the selected model prep status)
 *
 * ```ts
 * import { transcriptActions } from "./transcript-routes.js"
 * export const readStatus = () => transcriptActions().getModelPrepStatus()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptActions = () => selected ?? ipcServices.transcript
