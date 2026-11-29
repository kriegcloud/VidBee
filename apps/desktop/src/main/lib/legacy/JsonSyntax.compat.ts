import * as Effect from 'effect/Effect'
import { originalFailure } from '../OriginalFailure.errors.js'
import { parseNativeJson } from './JsonSyntaxHost.entry.js'

/** Named legacy compatibility unit: preserve the native parser exception itself. */
export const NativeJsonSyntaxCompatibility = {
  parse: (source: string) =>
    Effect.try({
      try: (): unknown => parseNativeJson(source),
      catch: (original) =>
        originalFailure({
          original,
          operation: 'JsonSyntax.parse',
          legacyMessage: original instanceof Error ? original.message : String(original)
        })
    })
}
