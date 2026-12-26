import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Loader2 } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FilerobotImageEditorConfig } from 'react-filerobot-image-editor'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  EDITED_JPEG_QUALITY,
  editedImageFormat,
  editorImageType
} from '../../lib/ImageEditor.model'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'

const FilerobotImageEditor = lazy(() => import('react-filerobot-image-editor'))

// Filerobot rebuilds its config whenever its element re-renders, and its crop effect then
// saves the crop again: an endless update loop. Keep every prop object stable.
const EDITOR_TABS: FilerobotImageEditorConfig['tabsIds'] = [
  'Adjust',
  'Finetune',
  'Filters',
  'Resize'
]
const CROP_CONFIG: FilerobotImageEditorConfig['Crop'] = { noPresets: true }
const ROTATE_CONFIG: FilerobotImageEditorConfig['Rotate'] = { angle: 90, componentType: 'buttons' }
const skipSaveDialog = () => false

/** Editor text shown by the enabled tabs and tools: the package's key to our translation key. */
const EDITOR_TEXT = {
  actualSize: 'imageDetail.actualSize',
  adjustTab: 'imageDetail.editor.adjust',
  blur: 'imageDetail.editor.blur',
  blurTool: 'imageDetail.editor.blur',
  brightness: 'imageDetail.editor.brightness',
  brightnessTool: 'imageDetail.editor.brightness',
  cancel: 'download.cancel',
  changesLoseWarningHint: 'imageDetail.editor.resetHint',
  confirm: 'imageDetail.editor.confirm',
  contrastTool: 'imageDetail.editor.contrast',
  cropSizeLowerThanResizedWarning: 'imageDetail.editor.cropBelowResize',
  cropTool: 'imageDetail.editor.crop',
  filtersTab: 'imageDetail.editor.filters',
  finetuneTab: 'imageDetail.editor.finetune',
  fitSize: 'imageDetail.fit',
  flipX: 'imageDetail.editor.flipX',
  flipY: 'imageDetail.editor.flipY',
  hsvTool: 'imageDetail.editor.hsv',
  hue: 'imageDetail.editor.hue',
  imageDimensionsHoverTitle: 'imageDetail.editor.savedSize',
  invalidImageError: 'imageDetail.loadFailed',
  redoTitle: 'imageDetail.editor.redo',
  resetOperations: 'imageDetail.editor.reset',
  resetSize: 'imageDetail.editor.resetSize',
  resizeHeightTitle: 'imageDetail.editor.height',
  resizeTab: 'imageDetail.editor.resize',
  resizeWidthTitle: 'imageDetail.editor.width',
  rotateTool: 'imageDetail.editor.rotate',
  saturation: 'imageDetail.editor.saturation',
  save: 'imageDetail.editor.save',
  showImageTitle: 'imageDetail.editor.showOriginal',
  tabsMenu: 'imageDetail.editor.menu',
  toggleRatioLockTitle: 'imageDetail.editor.ratioLock',
  toggleZoomMenuTitle: 'imageDetail.editor.zoomMenu',
  undoTitle: 'imageDetail.editor.undo',
  unFlipX: 'imageDetail.editor.unflipX',
  unFlipY: 'imageDetail.editor.unflipY',
  value: 'imageDetail.editor.value',
  warmthTool: 'imageDetail.editor.warmth',
  warning: 'imageDetail.editor.warning',
  zoomInTitle: 'imageDetail.zoomIn',
  zoomOutTitle: 'imageDetail.zoomOut'
}
const EDITABLE_FIELD = 'input, textarea, select, [contenteditable="true"]'

/** The editor marks the body while one of its menus or its reset question is open. */
const editorOverlayOpen = (): boolean =>
  document.body.classList.contains('Menu-open') || document.body.classList.contains('Modal-open')

const mix = (variable: string, percent: number): string =>
  `color-mix(in oklab, var(${variable}) ${percent}%, transparent)`

/** Scaleflex palette tokens mapped onto the app theme, so light and dark both follow it. */
const buildEditorTheme = () => {
  const palette: Record<string, string> = {}
  const assign = (keys: string[], color: string) => {
    for (const key of keys) {
      palette[key] = color
    }
  }
  assign(['txt-primary'], 'var(--foreground)')
  assign(
    [
      'txt-secondary',
      'txt-secondary-invert',
      'txt-placeholder',
      'icon-primary',
      'icons-primary',
      'icons-primary-opacity-0-6',
      'icons-secondary',
      'icons-placeholder',
      'icons-invert',
      'icons-muted',
      'icons-primary-hover',
      'icons-secondary-hover',
      'btn-disabled-text',
      'btn-secondary-text'
    ],
    'var(--muted-foreground)'
  )
  assign(
    [
      'borders-primary',
      'borders-primary-hover',
      'borders-secondary',
      'borders-strong',
      'borders-invert',
      'border-hover-bottom',
      'border-primary-stateless',
      'borders-button',
      'borders-item',
      'borders-base-light',
      'borders-base-medium'
    ],
    'var(--border)'
  )
  // The editor writes the text and icons of its disabled buttons in this one, not a border.
  assign(['borders-disabled'], mix('--muted-foreground', 60))
  assign(
    [
      'accent-primary',
      'accent-primary-hover',
      'accent-stateless',
      'border-active-bottom',
      'link-primary',
      'link-stateless',
      'link-hover',
      'link-active',
      'link-pressed',
      'active-secondary',
      'active-secondary-hover',
      'modified',
      'link',
      'access-primary'
    ],
    'var(--primary)'
  )
  // Selected tab and tool labels sit on a primary tint, where plain primary is too faint to read.
  assign(['accent-primary-active'], 'color-mix(in oklab, var(--primary) 50%, var(--foreground))')
  assign(['txt-error', 'error', 'error-hover', 'error-active', 'red'], 'var(--destructive)')
  assign(
    [
      'accent-primary-disabled',
      'accent-secondary-disabled',
      'bg-grey',
      'bg-stateless',
      'bg-base-light',
      'bg-base-medium',
      'bg-primary-light',
      'bg-primary-stateless',
      'bg-secondary',
      'bg-tooltip'
    ],
    'var(--card)'
  )
  assign(['bg-primary-hover', 'bg-hover'], 'var(--hover)')
  assign(['bg-primary-active', 'bg-active'], mix('--primary', 18))
  assign(['bg-primary', 'canvas'], 'var(--background)')
  assign(['bg-primary-0-5-opacity'], mix('--card', 50))
  assign(
    ['btn-primary-text', 'btn-primary-text-0-6', 'btn-primary-text-0-4'],
    'var(--primary-foreground)'
  )
  assign(['accent-stateless_0_4_opacity', 'accent_4_0_opacity'], mix('--primary', 40))
  assign(['accent_0_5_opacity'], mix('--primary', 5))
  assign(['accent_1_2_opacity'], mix('--primary', 12))
  assign(['accent_1_8_opacity'], mix('--primary', 18))
  assign(['accent_2_8_opacity'], mix('--primary', 28))
  assign(['extra-0-3-overlay'], mix('--background', 30))
  assign(['extra-0-5-overlay'], mix('--background', 50))
  assign(['extra-0-7-overlay'], mix('--background', 70))
  assign(['extra-0-9-overlay'], mix('--background', 90))
  assign(['light-shadow', 'medium-shadow', 'large-shadow', 'x-large-shadow'], 'var(--shadow-md)')
  return { palette, typography: { fontFamily: 'var(--font-sans)' } }
}

/** Decode the editor's data URL into the bytes the save procedure writes. */
const dataUrlBytes = (dataUrl: string): ArrayBuffer => {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes.buffer
}

const baseName = (filePath: string): string => filePath.split(/[\\/]/).at(-1) ?? filePath

interface ImageEditorDialogProps {
  /** Saved image to edit; the edited copy is written beside it. */
  filePath: string
  /** Address the image loads from. */
  src: string
  title: string
  onClose: () => void
}

/**
 * Full-window image editor (crop, rotate, flip, finetune, filters, resize).
 * Saving writes a new `-edited` copy next to the source; the source is never changed.
 */
export function ImageEditorDialog({ filePath, src, title, onClose }: ImageEditorDialogProps) {
  const { t } = useTranslation()
  const [theme] = useState(buildEditorTheme)
  const savingRef = useRef(false)
  const unsavedRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const [confirmingDiscard, setConfirmingDiscard] = useState(false)
  const translations = useMemo(
    () => Object.fromEntries(Object.entries(EDITOR_TEXT).map(([name, key]) => [name, t(key)])),
    [t]
  )
  const format = editedImageFormat(filePath)

  // A pending save keeps the editor open, so its completion cannot close a later session.
  const requestClose = useCallback(() => {
    if (savingRef.current) {
      return
    }
    if (unsavedRef.current) {
      setConfirmingDiscard(true)
    } else {
      onClose()
    }
  }, [onClose])

  const handleModify = useCallback<NonNullable<FilerobotImageEditorConfig['onModify']>>((state) => {
    // The package reports this flag but leaves it out of its types.
    unsavedRef.current = 'haveNotSavedChanges' in state && state.haveNotSavedChanges === true
  }, [])

  // Modal focus: the app behind the editor leaves the tab order and focus returns on close.
  useEffect(() => {
    const previous = document.activeElement
    const root = document.getElementById('root')
    if (root) {
      root.inert = true
    }
    dialogRef.current?.focus()
    return () => {
      if (root) {
        root.inert = false
      }
      if (previous instanceof HTMLElement) {
        previous.focus()
      }
    }
  }, [])

  const handleSave = useCallback(
    async (imageBase64: string | undefined) => {
      if (savingRef.current) {
        return
      }
      savingRef.current = true
      try {
        if (!imageBase64) {
          throw new Error('The editor produced no image data')
        }
        const saved = await ipcServices.fs.saveImageCopy({
          data: dataUrlBytes(imageBase64),
          extension: format,
          sourcePath: filePath
        })
        if (!saved) {
          throw new Error('The edited copy was not written')
        }
        toast.success(t('imageDetail.editedSaved', { name: baseName(saved.path) }), {
          action: {
            label: t('history.openFileLocation'),
            onClick: () => void ipcServices.fs.openFileLocation(saved.path)
          }
        })
        onClose()
      } catch (error) {
        logger.error('Saving the edited image failed:', error)
        toast.error(t('imageDetail.editSaveFailed'))
      } finally {
        savingRef.current = false
      }
    },
    [filePath, format, onClose, t]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || confirmingDiscard || editorOverlayOpen()) {
        return
      }
      if (event.target instanceof Element && event.target.closest(EDITABLE_FIELD)) {
        return
      }
      event.preventDefault()
      // The question listens on the document. The key that opens it must not reach it and close it.
      event.stopPropagation()
      requestClose()
    }
    // Capture, so an editor menu is still marked open when Escape is about to close it.
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [confirmingDiscard, requestClose])

  // The package draws these buttons as bare icons and offers no text for them.
  const closeLabel = t('transcript.export.close')
  const menuLabel = t('imageDetail.editor.menu')
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    const nameButtons = () => {
      dialog.querySelector('.FIE_topbar-close-button')?.setAttribute('aria-label', closeLabel)
      // Narrow windows only: it opens the drawer that replaces the column of tools.
      dialog.querySelector('.FIE_tabs_toggle_btn')?.setAttribute('aria-label', menuLabel)
    }
    nameButtons()
    const observer = new MutationObserver(nameButtons)
    observer.observe(dialog, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [closeLabel, menuLabel])

  const handleEditorSave = useCallback<NonNullable<FilerobotImageEditorConfig['onSave']>>(
    (imageData) => handleSave(imageData.imageBase64),
    [handleSave]
  )

  return createPortal(
    <div
      aria-label={t('imageDetail.editorLabel', { title })}
      aria-modal="true"
      className="no-drag fixed inset-0 z-50 flex flex-col bg-background text-foreground outline-none [&_.FIE_tools-bar-wrapper_input]:text-foreground"
      onClickCapture={(event) => {
        // Ask with our own dialog instead of the package's one, which also resets the image.
        if (event.target instanceof Element && event.target.closest('.FIE_topbar-close-button')) {
          event.preventDefault()
          event.stopPropagation()
          requestClose()
        }
      }}
      ref={dialogRef}
      role="dialog"
      tabIndex={-1}
    >
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center gap-2 text-muted-foreground text-sm">
            <Loader2 aria-hidden className="size-4 animate-spin" />
            <span role="status">{t('imageDetail.editorLoading')}</span>
          </div>
        }
      >
        <EditorCanvas
          imageType={editorImageType(format)}
          name={`${baseName(filePath).replace(/\.[^.]+$/, '')}-edited`}
          onClose={requestClose}
          onModify={handleModify}
          onSave={handleEditorSave}
          source={src}
          theme={theme}
          translations={translations}
        />
      </Suspense>
      <Dialog onOpenChange={setConfirmingDiscard} open={confirmingDiscard}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('imageDetail.discardTitle')}</DialogTitle>
            <DialogDescription>{t('imageDetail.discardDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setConfirmingDiscard(false)} variant="outline">
              {t('imageDetail.keepEditing')}
            </Button>
            <Button onClick={onClose} variant="destructive">
              {t('imageDetail.discard')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>,
    document.body
  )
}

/** The editor itself, memoized so parent renders never hand it new props. */
const EditorCanvas = memo(function EditorCanvas({
  imageType,
  name,
  onClose,
  onModify,
  onSave,
  source,
  theme,
  translations
}: {
  imageType: 'jpeg' | 'png'
  name: string
  onClose: () => void
  onModify: NonNullable<FilerobotImageEditorConfig['onModify']>
  onSave: NonNullable<FilerobotImageEditorConfig['onSave']>
  source: string
  theme: FilerobotImageEditorConfig['theme']
  translations: Record<string, string>
}) {
  return (
    <FilerobotImageEditor
      // The package would cancel the unload after the app has shut down its data connection.
      avoidChangesNotSavedAlertOnLeave
      Crop={CROP_CONFIG}
      defaultSavedImageName={name}
      defaultSavedImageQuality={EDITED_JPEG_QUALITY}
      defaultSavedImageType={imageType}
      defaultTabId="Adjust"
      defaultToolId="Crop"
      disableSaveIfNoChanges
      observePluginContainerSize
      onBeforeSave={skipSaveDialog}
      onClose={onClose}
      onModify={onModify}
      onSave={onSave}
      previewPixelRatio={1}
      Rotate={ROTATE_CONFIG}
      savingPixelRatio={1}
      source={source}
      tabsIds={EDITOR_TABS}
      theme={theme}
      translations={translations}
      useBackendTranslations={false}
    />
  )
})
