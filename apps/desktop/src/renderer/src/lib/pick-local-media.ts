import { runPick } from './LocalFiles.model'

/**
 * Open a media picker and import the selected files.
 *
 * @param input File-dialog and import callbacks.
 * @returns Whether any files were imported.
 */
export const pickAndImportLocalMedia = (input: {
  importMediaPaths: (paths: string[]) => Promise<void>
  selectMediaFiles: () => Promise<string[]>
}): Promise<boolean> => runPick(input.selectMediaFiles, input.importMediaPaths)
