import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { BrowserWindow } from 'electron'
import { ShareCaptureReadyMessage } from '../../../shared/types/share-card'
import { listenPlayerRpcCommands } from '../../lib/app-icon-menu'
import { carry } from '../../lib/MediaFiles.driver'
import { shareCaptureRpcDelivery } from '../../lib/share-capture-window'
import { CardCommand, MermaidCommand, PlayerCommand } from '../CapabilityDelivery.model'
import { CaptureDelivery, PlayerDelivery } from '../CapabilityDelivery.service'

/** Wire a document's authority to the existing window registry, never to a payload sender. */
export const capabilityDeliveryLayer = Layer.mergeAll(
  Layer.succeed(PlayerDelivery, {
    listen: (document, receive) =>
      listenPlayerRpcCommands((recipient, command) => {
        if (String(recipient) === document.split('/')[0] && S.is(PlayerCommand)(command)) {
          receive(command)
        }
      })
  }),
  Layer.succeed(CaptureDelivery, {
    listenCard: (document, receive) =>
      shareCaptureRpcDelivery.card((sender, message) => {
        const window = BrowserWindow.getAllWindows().find(
          (candidate) => candidate.webContents === sender
        )
        if (
          window &&
          String(window.webContents.id) === document.split('/')[0] &&
          S.is(CardCommand)(message)
        ) {
          receive(message)
        }
      }),
    listenMermaid: (document, receive) =>
      shareCaptureRpcDelivery.mermaid((sender, message) => {
        const window = BrowserWindow.getAllWindows().find(
          (candidate) => candidate.webContents === sender
        )
        if (
          window &&
          String(window.webContents.id) === document.split('/')[0] &&
          S.is(MermaidCommand)(message)
        ) {
          receive(message)
        }
      }),
    ready: (document, message) =>
      Effect.try({
        try: () => {
          const window = BrowserWindow.getAllWindows().find(
            (candidate) => String(candidate.webContents.id) === document.split('/')[0]
          )
          if (window && S.is(ShareCaptureReadyMessage)(message)) {
            shareCaptureRpcDelivery.ready(window.webContents, message)
          }
        },
        catch: (error) => carry('ShareCapture.Ready', error)
      })
  })
)
