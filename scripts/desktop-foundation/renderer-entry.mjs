import path from 'node:path'
import * as asar from '@electron/asar'

const rootMount=/\(0,\s*import_client\.createRoot\)\(/

/** Finds the file and the position where the compiled renderer mounts React, for a CDP breakpoint.
 * The build is minified, so several statements share one line and the column matters. The local names
 * used here and by the callers are kept by `rendererHarnessNames` in electron.vite.config.ts.
 * **Example** (Stop before the renderer mounts)
 * ```js
 * import { rendererEntry } from './renderer-entry.mjs'
 * export const stopAtMount = (archive, command) => {
 *   const entry = rendererEntry(archive)
 *   return entry && command('Debugger.setBreakpointByUrl', entry.breakpoint)
 * }
 * ```
 * @category testing
 * @since 0.0.0
 */
export function rendererEntry(archive,pattern=rootMount) {
  for(const file of asar.listPackage(archive).filter(file=>file.includes('/renderer/assets/')&&file.endsWith('.js'))) {
    const code=asar.extractFile(archive,file.slice(1)).toString()
    const position=positionOf(code,pattern)
    if(position)return {file,code,breakpoint:{url:'vidbee://renderer/assets/'+path.basename(file),...position}}
  }
  return undefined
}

/** Gives the zero-based line and column of the first match, as the debugger protocol wants them.
 * **Example** (Find a statement on a shared line)
 * ```js
 * import { positionOf } from './renderer-entry.mjs'
 * positionOf('a();\nb();c()', /c\(/) // { lineNumber: 1, columnNumber: 4 }
 * ```
 * @category testing
 * @since 0.0.0
 */
export function positionOf(code,pattern) {
  const offset=code.search(pattern)
  if(offset<0)return undefined
  const lines=code.slice(0,offset).split('\n')
  return {lineNumber:lines.length-1,columnNumber:lines.at(-1).length}
}
