// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import { createStore, Provider } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { makeVisibleRendererBinding } from '../../src/renderer/src/legacy/RendererBinding.entry.js'
import { makeTranscriptBinding } from '../../src/renderer/src/runtime/TranscriptBinding.entry.js'
import { bindTranscriptRegistry } from '../../src/renderer/src/store/transcript-map.atom.js'
import { TranscriptOperationError } from '../../src/shared/Transcript.errors.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'
import {
  completion,
  detail,
  hasTag,
  makeBridgeHarness,
  tick,
  until
} from './TranscriptRenderer.fixture.js'

it.live(
  'mounted transcript views preserve partial, detail, cue, edit, bilingual, and dependency delivery order',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const world = makeBridgeHarness()
        yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(world.document.close())))
        const store = createStore()
        const host = window.document.createElement('div')
        window.document.body.append(host)
        const root = createRoot(host)
        const wideLayout = Object.assign(new EventTarget(), { matches: true })
        const matchMedia = window.matchMedia.bind(window)
        vi.stubGlobal('matchMedia', (query) =>
          query === '(min-width: 1024px)' ? wideLayout : matchMedia(query)
        )
        const turnSplit = () => {
          wideLayout.matches = !wideLayout.matches
          wideLayout.dispatchEvent(new Event('change'))
        }
        const legacyTranscriptCalls = []
        const legacyTranscriptEvents = []
        let creditRefreshes = 0
        const invoke = (channel) => {
          if (channel.startsWith('transcript.')) {
            legacyTranscriptCalls.push(channel)
          }
          if (channel === 'account.getAiCredits') {
            creditRefreshes++
            return Promise.resolve({ remaining: creditRefreshes })
          }
          if (channel === 'ai.listAgentHistory') {
            return Promise.resolve([])
          }
          return Promise.resolve(undefined)
        }
        vi.stubGlobal('electron', { ipcRenderer: { invoke } })
        vi.stubGlobal('api', {
          on: (channel) => {
            if (channel.startsWith('transcript:')) {
              legacyTranscriptEvents.push(channel)
            }
            return () => {}
          },
          removeListener: () => {},
          send: () => {}
        })
        vi.stubGlobal('getUser', () => Promise.resolve({ id: 'account' }))
        const boundary = '@renderer/composition/TranscriptCaptions'
        const conversationBoundary = '@renderer/composition/TranscriptConversation'
        // The content of another tab in the side panel, instead of the captions.
        let activePrompt = null
        vi.doMock(conversationBoundary, () => ({
          useTranscriptConversation: () => ({
            activePrompt,
            tabs: null,
            history: null,
            onTranslate: () => {}
          })
        }))
        const iconBoundary = '@renderer/components/settings/asr-family-icon'
        vi.doMock(iconBoundary, () => ({ AsrFamilyIcon: () => null }))
        vi.doMock(boundary, async (importOriginal) => {
          const [{ useTranscriptPlaybackCues }, { TranscriptCaptionsPane }] = await Promise.all([
            import('../../src/renderer/src/store/transcript-playback-cues.clients.js'),
            importOriginal()
          ])
          return {
            TranscriptCaptionsPane: (props) => {
              const cues = useTranscriptPlaybackCues()
              return createElement(
                'section',
                null,
                createElement(
                  'output',
                  {
                    'data-testid': 'visible-caption-workspace',
                    'data-download': props.downloadId,
                    'data-running': props.running
                  },
                  A.map(props.segments, (segment) => segment.text).join(', ')
                ),
                createElement('button', {
                  'data-testid': 'stop-run',
                  onClick: props.onCancel,
                  type: 'button'
                }),
                createElement(
                  'output',
                  { 'data-testid': 'visible-cues' },
                  A.map(cues, (cue) => cue.text).join(', ')
                ),
                (props.ready && !props.running) || props.noTranscript
                  ? createElement(TranscriptCaptionsPane, { ...props, embedded: true })
                  : null
              )
            }
          }
        })
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount()
            host.remove()
            vi.doUnmock(boundary)
            vi.doUnmock(conversationBoundary)
            vi.doUnmock(iconBoundary)
            vi.unstubAllGlobals()
          })
        )
        const [
          ipc,
          typedRoutes,
          router,
          page,
          cloud,
          agent,
          tasks,
          playback,
          reading,
          sonner,
          library,
          downloads
        ] = yield* fromPromise(() =>
          Promise.all([
            import('../../src/renderer/src/lib/ipc.js'),
            import('../../src/renderer/src/lib/transcript-routes.js'),
            import('@tanstack/react-router'),
            import('../../src/renderer/src/composition/TranscriptRoute.js'),
            import('../../src/renderer/src/hooks/use-cloud-account.js'),
            import('../../src/renderer/src/hooks/use-agent-task-events.js'),
            import('../../src/renderer/src/store/agent-tasks.js'),
            import('../../src/renderer/src/store/transcript-playback.js'),
            import('../../src/renderer/src/store/transcript-reading.js'),
            import('sonner'),
            import('../../src/renderer/src/store/transcript-map.atom.js'),
            import('../../src/renderer/src/store/downloads.js'),
            import('../../src/renderer/src/i18n.js')
          ])
        )
        const transcript = yield* fromPromise(() => makeTranscriptBinding(world.document))
        if (transcript === undefined) {
          throw new Error('Mounted transcript routes missing')
        }
        const visible = yield* fromPromise(() => makeVisibleRendererBinding(world.document, store))
        const releaseState = bindTranscriptRegistry({ registry: world.document.registry, store })
        const releaseActions = typedRoutes.bindTranscriptActions(transcript.actions)
        const { facade } = visible.makeSuppliers(ipc.visibleLegacyPorts())
        const releaseIpc = ipc.publishVisibleIpc(facade, visible.events, undefined, transcript)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            releaseIpc()
            releaseActions()
            releaseState()
          })
        )
        const Observers = () => {
          cloud.useCloudAccount()
          agent.useAgentTaskEvents()
          return createElement(router.Outlet)
        }
        const top = router.createRootRoute({ component: Observers })
        const route = router.createRoute({
          getParentRoute: () => top,
          path: '/downloads/$downloadId/transcript',
          validateSearch: () => ({}),
          component: page.TranscriptRoute
        })
        const app = router.createRouter({
          routeTree: top.addChildren([route]),
          history: router.createMemoryHistory({ initialEntries: ['/downloads/a/transcript'] })
        })
        root.render(
          createElement(Provider, { store }, createElement(router.RouterProvider, { router: app }))
        )
        const opened = (index) => world.request('Transcript.GetForDownload', index)
        const watch = 'Transcript.WatchChanges'
        const count = (tag, n = 1) => hasTag({ frames: world.frames, tag, count: n })
        const workspace = () => host.querySelector('[data-testid="visible-caption-workspace"]')
        const caption = () => workspace()?.textContent
        const listed = (id) => store.get(library.transcriptMapAtom)[id]
        yield* until(() => count(watch))
        const changes = world.request(watch)
        const token = changes.register('transcript')
        yield* until(() => count('Transcript.GetForDownload'))
        expect(opened(0).payload).toMatchObject({ downloadId: 'a', token })
        opened(0).reply(completion({ value: { ...detail('a'), listState: 'running' } }))
        yield* until(() => count('Transcript.GetPartials'))
        host.querySelector('[data-testid="stop-run"]').click()
        yield* until(() => count('Transcript.Cancel'))
        yield* fromPromise(() =>
          app.navigate({ to: '/downloads/$downloadId/transcript', params: { downloadId: 'b' } })
        )
        yield* until(() => count('Transcript.GetForDownload', 2))
        expect(opened(1).payload).toMatchObject({ downloadId: 'b', token })
        opened(1).reply(completion({ value: { ...detail('b'), listState: 'running' } }))
        yield* until(() => count('Transcript.GetPartials', 2))
        const partial = (text) => [
          { startMs: 0, endMs: 100, text, speakerKey: null, confidence: null }
        ]
        world
          .request('Transcript.GetPartials', 1)
          .reply(completion({ value: partial('Current B partial') }))
        yield* until(() => caption() === 'Current B partial')
        const linkButton = () => host.querySelector(`[aria-label="${en.partyMedia.link}"]`)
        const setStatus = (status) =>
          store.set(downloads.updateDownloadAtom, { id: 'b', changes: { status } })
        expect(linkButton()).not.toBeNull()
        store.set(downloads.addDownloadAtom, {
          id: 'b',
          url: 'https://example.com/b',
          title: 'B',
          type: 'video',
          status: 'cancelled',
          createdAt: 1
        })
        yield* until(() => linkButton() === null)
        setStatus('downloading')
        yield* until(() => linkButton() !== null)
        setStatus('error')
        yield* until(() => linkButton() === null)
        // Answers for the download before come late. They must not change the page of this one.
        world
          .request('Transcript.GetPartials')
          .reply(completion({ value: partial('Late A partial') }))
        expect(listed('a')?.listState).toBe('running')
        world
          .request('Transcript.Cancel')
          .reply(completion({ value: { ...detail('a'), listState: 'none' } }))
        yield* until(() => listed('a') === undefined, 'stopped run gone from the list')
        yield* tick
        expect(caption()).toBe('Current B partial')
        expect(workspace()?.dataset).toMatchObject({ download: 'b', running: 'true' })

        const compact = (updatedAt) => ({
          ...detail('b'),
          listState: 'completed',
          sourceKind: 'asr',
          transcriptId: 'record-b',
          sources: [
            {
              key: 'asr',
              kind: 'asr',
              selected: true,
              auto: true,
              language: 'English',
              languageCode: 'en'
            },
            {
              key: 'es',
              kind: 'captions',
              selected: false,
              auto: false,
              language: 'Spanish',
              languageCode: 'es'
            }
          ],
          record: {
            id: 'record-b',
            asrTier: null,
            createdAt: 1,
            updatedAt,
            language: 'en',
            modelVersion: 'model',
            resultKind: 'transcript',
            sourceKind: 'asr'
          }
        })
        const line = (id, text, sortIndex) => ({
          id,
          startMs: sortIndex * 100,
          endMs: (sortIndex + 1) * 100,
          text,
          speakerId: null,
          confidence: null,
          words: [],
          sortIndex
        })
        const loaded = (updatedAt, ...texts) => {
          const value = compact(updatedAt)
          return {
            ...value,
            record: {
              ...value.record,
              downloadTaskId: 'b',
              transcriptionTaskId: 'run',
              supersededAt: null,
              sourceFilePath: null,
              speakers: [],
              segments: A.map(texts, (text, index) =>
                line(index === 0 ? 's' : `s${index}`, text, index)
              )
            }
          }
        }
        store.set(playback.playbackClockAtom, (clock) => ({ ...clock, playing: true }))
        changes.observe(token, 1, { kind: 'updated', value: compact(1) })
        yield* until(() => count('Transcript.GetDetail') && count('Transcript.GetPlaybackCues'))
        changes.observe(token, 2, { kind: 'updated', value: compact(2) })
        yield* until(
          () => count('Transcript.GetDetail', 2) && count('Transcript.GetPlaybackCues', 2)
        )
        const cueText = () => host.querySelector('[data-testid="visible-cues"]')?.textContent
        const cues = (updatedAt, text) => ({
          language: 'en',
          sourceKind: 'asr',
          snapshotSourceKind: 'asr',
          transcriptId: 'record-b',
          updatedAt,
          segments: [
            {
              id: 'cue',
              startMs: 0,
              endMs: 100,
              text,
              speakerId: null,
              confidence: null,
              sortIndex: 0
            }
          ]
        })
        world
          .request('Transcript.GetPlaybackCues', 1)
          .reply(completion({ value: cues(2, 'Fresh B cue') }))
        yield* until(() => cueText() === 'Fresh B cue')
        world
          .request('Transcript.GetPlaybackCues')
          .reply(completion({ value: cues(1, 'Stale B cue') }))
        yield* tick
        expect(cueText()).toBe('Fresh B cue')
        world
          .request('Transcript.GetDetail', 1)
          .reply(completion({ value: loaded(2, 'Fresh B body') }))
        yield* until(() => caption() === 'Fresh B body')
        world
          .request('Transcript.GetDetail')
          .reply(completion({ value: loaded(1, 'Stale B body') }))
        yield* tick
        expect(caption()).toBe('Fresh B body')
        // Each word is a button, so without its own direction a caption reads backwards on a page
        // that runs the other way.
        expect(host.querySelector('[data-segment-id="s"] p').dir).toBe('auto')
        const toastError = vi.spyOn(sonner.toast, 'error')
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            toastError.mockRestore()
          })
        )
        const editor = () => host.querySelector('[data-testid="transcript-caption-editor"]')
        const textButton = () =>
          A.findFirst(
            Array.from(host.querySelectorAll('[data-segment-id="s"] button')),
            (button) =>
              button.hasAttribute('data-caption-token') || button.textContent === 'Fresh B body'
          )
        const openEditor = Effect.fnUntraced(function* () {
          yield* until(() => textButton()._tag === 'Some', 'caption edit button')
          const target = textButton()
          if (target._tag === 'None') {
            throw new Error('Missing caption text button')
          }
          target.value.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }))
          yield* until(() => editor() !== null, 'caption editor opened')
        })
        const commit = Effect.fnUntraced(function* (text) {
          const textarea = editor()
          if (textarea === null) {
            throw new Error('Missing caption editor')
          }
          const write = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            'value'
          )?.set
          if (write === undefined) {
            throw new Error('Missing textarea setter')
          }
          write.call(textarea, text)
          textarea.dispatchEvent(new window.Event('input', { bubbles: true }))
          yield* tick
          textarea.dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
          )
          yield* until(() => editor()?.disabled === true, 'caption editor saving')
        })
        // The menu closes after it opened the editor, and the cursor belongs in the editor.
        yield* until(() => textButton()._tag === 'Some', 'caption with a menu')
        textButton().value.focus()
        textButton().value.dispatchEvent(
          new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        )
        const menu = () => document.querySelector('[data-caption-menu]')
        yield* until(() => menu()?.contains(document.activeElement) === true, 'caption menu open')
        menu().querySelector('[role="menuitem"]').click()
        yield* until(() => menu() === null, 'caption menu closed')
        yield* tick
        expect(editor()).not.toBeNull()
        expect(document.activeElement).toBe(editor())
        editor().dispatchEvent(
          new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        )
        yield* until(() => editor() === null, 'caption editor closed by Escape')
        expect(count('Transcript.UpdateSegment')).toBe(false)
        yield* openEditor()
        yield* commit('First caption edit')
        yield* until(() => count('Transcript.UpdateSegment'), 'first edit dispatched')
        const firstEdit = world.request('Transcript.UpdateSegment')
        expect(firstEdit.payload).toMatchObject({
          downloadId: 'b',
          segmentId: 's',
          text: 'First caption edit'
        })
        // A blur while the save runs must not send the edit again.
        editor().dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }))
        yield* tick
        expect(count('Transcript.UpdateSegment', 2)).toBe(false)
        firstEdit.reply({
          exit: {
            _tag: 'Failure',
            error: TranscriptOperationError.make({
              operation: 'updateSegment',
              legacyName: 'Error',
              message: 'first edit failed'
            })
          },
          cuts: []
        })
        yield* until(() => toastError.mock.calls.length === 1)
        // The failed edit stays open with its text, and Enter tries again.
        yield* until(() => editor()?.disabled === false, 'caption editor open after failure')
        expect(editor().value).toBe('First caption edit')
        expect(host.querySelector('[data-testid="transcript-caption-error"]')).not.toBeNull()
        // Another window width turns the split around the same editor, player and tabs.
        const orientation = () =>
          host.querySelector('[data-slot="resizable-handle"]').getAttribute('aria-orientation')
        const before = orientation()
        const openEdit = editor()
        turnSplit()
        yield* until(() => orientation() !== before, 'split turned to the other orientation')
        expect(editor()).toBe(openEdit)
        expect(editor().value).toBe('First caption edit')
        turnSplit()
        yield* until(() => orientation() === before, 'split turned back')
        // Closing the player in the playback bar gives this page its own clip back.
        const player = () => store.get(playback.playbackSessionAtom)
        const playOther = () =>
          store.set(playback.takePlaybackSessionAtom, { ...player(), downloadId: 'other' })
        playOther()
        yield* tick
        expect(player().downloadId).toBe('other')
        // A clip whose file is gone must not push the one that is playing out of the player.
        const mediaText = () => host.querySelector('.transcript-player-host')?.textContent
        const playButton = () => host.querySelector(`[aria-label="${en.transcript.player.play}"]`)
        const setFile = (filePath) =>
          store.set(downloads.updateDownloadAtom, { id: 'b', changes: { filePath } })
        const captionTime = () => host.querySelector('[data-segment-id="s"] button')
        const fileAnswer = Effect.fnUntraced(function* (index, exists) {
          yield* until(() => count('Files.FileExists', index + 1), 'file looked up')
          world.request('Files.FileExists', index).reply(completion({ value: exists }))
        })
        setFile('/gone.mp4')
        yield* fileAnswer(0, false)
        yield* until(() => mediaText() === en.transcript.mediaMissing, 'missing file named')
        expect(playButton()).toBeNull()
        captionTime().click()
        yield* tick
        expect(player().downloadId).toBe('other')
        // The file is back when the user returns to the window.
        window.dispatchEvent(new window.Event('focus'))
        yield* fileAnswer(1, true)
        yield* until(() => playButton() !== null, 'play offered again')
        captionTime().click()
        yield* until(() => player().downloadId === 'b', 'clip taken by its caption')
        playOther()
        store.set(playback.closePlaybackSessionAtom)
        yield* until(() => player()?.downloadId === 'b', 'own clip in the player again')
        expect(player().started).toBe(false)
        yield* commit('Second caption edit')
        yield* until(() => count('Transcript.UpdateSegment', 2), 'second edit dispatched')
        const secondEdit = world.request('Transcript.UpdateSegment', 1)
        expect(secondEdit.payload).toMatchObject({
          downloadId: 'b',
          segmentId: 's',
          text: 'Second caption edit'
        })
        secondEdit.reply(completion({ value: loaded(2, 'Second caption edit') }))
        yield* until(() => editor() === null, 'caption editor closed after the save')
        expect(toastError).toHaveBeenCalledOnce()

        store.set(reading.transcriptBilingualPreferencesAtom, {
          b: { enabled: true, secondaryKey: 'es' }
        })
        yield* until(() => count('Transcript.GetSourceCues'), 'first bilingual read')
        changes.observe(token, 3, { kind: 'updated', value: compact(3) })
        yield* until(() => count('Transcript.GetSourceCues', 2), 'fresh bilingual read')
        const secondaryCaption = () =>
          host.querySelector('[data-testid="transcript-secondary-caption"]')?.textContent
        world
          .request('Transcript.GetSourceCues', 1)
          .reply(completion({ value: [{ startMs: 0, endMs: 100, text: 'Subtítulo nuevo' }] }))
        yield* until(() => secondaryCaption() === 'Subtítulo nuevo', 'fresh bilingual result')
        world
          .request('Transcript.GetSourceCues')
          .reply(completion({ value: [{ startMs: 0, endMs: 100, text: 'Subtítulo anterior' }] }))
        yield* tick
        expect(secondaryCaption()).toBe('Subtítulo nuevo')

        // A text that could not be saved lives only in its editor, so no other line opens over it.
        const sent = (tag) => {
          let total = 0
          while (count(tag, total + 1)) {
            total += 1
          }
          return total
        }
        const change = Effect.fnUntraced(function* (sequence, ...texts) {
          const asked = sent('Transcript.GetDetail')
          changes.observe(token, sequence, { kind: 'updated', value: compact(sequence) })
          yield* until(() => count('Transcript.GetDetail', asked + 1), 'changed captions requested')
          world
            .request('Transcript.GetDetail', asked)
            .reply(completion({ value: loaded(sequence, ...texts) }))
          yield* until(() => caption() === texts.join(', '), 'changed captions shown')
        })
        const refuse = (tag, index) =>
          world.request(tag, index).reply({
            exit: {
              _tag: 'Failure',
              error: TranscriptOperationError.make({
                operation: 'updateSegment',
                legacyName: 'Error',
                message: 'edit failed'
              })
            },
            cuts: []
          })
        const row = (id) => host.querySelector(`[data-segment-id="${id}"]`)
        const press = (key) =>
          editor().dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))
        const chooseInMenu = Effect.fnUntraced(function* (id, label, whileOpen = Effect.void) {
          row(id).dispatchEvent(
            new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })
          )
          const item = () =>
            Array.from(document.querySelectorAll('[role="menuitem"]')).find(
              (entry) => entry.textContent === label
            )
          yield* until(() => item() !== undefined, `caption menu with ${label}`)
          yield* whileOpen
          item().click()
          yield* until(() => menu() === null, 'caption menu closed again')
          yield* tick
        })
        yield* change(4, 'Fresh B body', 'Next line')
        yield* openEditor()
        yield* commit('Unsaved caption edit')
        yield* until(() => count('Transcript.UpdateSegment', 3), 'third edit dispatched')
        refuse('Transcript.UpdateSegment', 2)
        yield* until(() => editor()?.disabled === false, 'caption editor open after a failure')
        // Whatever takes the focus from the editor tries the save again.
        const retryFails = Effect.fnUntraced(function* (total) {
          yield* until(() => count('Transcript.UpdateSegment', total), 'edit tried again')
          refuse('Transcript.UpdateSegment', total - 1)
          yield* until(() => editor()?.disabled === false, 'editor open after another failure')
        })
        for (const [index, label] of [
          en.transcript.captionEdit,
          en.transcript.captionInsertAfter
        ].entries()) {
          yield* chooseInMenu('s1', label, retryFails(index + 4))
          expect(row('s').contains(editor())).toBe(true)
          expect(editor().value).toBe('Unsaved caption edit')
          expect(document.activeElement).toBe(editor())
        }
        expect(sent('Transcript.InsertSegment')).toBe(0)
        const unsaved = () => {
          expect(row('s').contains(editor())).toBe(true)
          expect(editor().value).toBe('Unsaved caption edit')
          expect(editor().getAttribute('aria-invalid')).toBe('true')
        }
        // Escape closes the menu only.
        row('s1').dispatchEvent(
          new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        )
        yield* until(() => menu()?.contains(document.activeElement) === true, 'menu for Escape')
        yield* retryFails(6)
        document.activeElement.dispatchEvent(
          new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
        yield* until(() => menu() === null, 'menu closed by Escape')
        yield* tick
        unsaved()
        // The question before a delete has the focus, not the editor behind it.
        yield* chooseInMenu('s1', en.transcript.captionDelete, retryFails(7))
        const question = () =>
          document.querySelector('[data-testid="transcript-caption-delete-dialog"]')
        yield* until(() => question() !== null, 'question before the delete')
        yield* until(
          () => question().contains(document.activeElement),
          'focus in the question before the delete'
        )
        document.querySelector('[data-testid="transcript-caption-delete-cancel"]').click()
        yield* until(() => question() === null, 'question closed')
        unsaved()
        // A search keeps the text and the focus where the user types.
        editor().focus()
        const search = host.querySelector('[data-testid="transcript-search"]')
        search.focus()
        yield* retryFails(8)
        const searchFor = (text) => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(
            search,
            text
          )
          search.dispatchEvent(new window.Event('input', { bubbles: true }))
        }
        searchFor('Fresh')
        yield* until(() => row('s1') === null, 'only the found line')
        yield* tick
        unsaved()
        expect(document.activeElement).toBe(search)
        searchFor('')
        yield* until(() => row('s1') !== null, 'every line again')
        unsaved()
        // Another tab of the side panel takes the place of the captions.
        activePrompt = createElement('p', null, 'Other tab')
        turnSplit()
        yield* until(() => editor() === null, 'captions gone with their tab')
        activePrompt = null
        turnSplit()
        yield* until(() => editor() !== null, 'captions back')
        unsaved()
        expect(sent('Transcript.UpdateSegment')).toBe(8)
        press('Escape')
        yield* until(() => editor() === null, 'failed edit dropped by Escape')
        expect(sent('Transcript.UpdateSegment')).toBe(8)

        // Escape removes a new line that is still empty. When that fails, the editor stays usable.
        yield* chooseInMenu('s1', en.transcript.captionInsertAfter)
        yield* until(() => count('Transcript.InsertSegment'), 'insert dispatched')
        yield* change(5, 'Fresh B body', 'Next line', '')
        world.request('Transcript.InsertSegment').reply(
          completion({
            value: { segmentId: 's2', snapshot: loaded(5, 'Fresh B body', 'Next line', '') }
          })
        )
        yield* until(() => row('s2')?.contains(editor()) === true, 'editor in the new line')
        press('Escape')
        yield* until(() => count('Transcript.DeleteSegments'), 'empty line removed')
        refuse('Transcript.DeleteSegments', 0)
        yield* until(
          () => host.querySelector('[data-testid="transcript-caption-error"]') !== null,
          'failed removal shown in the editor'
        )
        expect(editor().disabled).toBe(false)
        press('Escape')
        yield* until(() => count('Transcript.DeleteSegments', 2), 'empty line removed again')
        world
          .request('Transcript.DeleteSegments', 1)
          .reply(completion({ value: loaded(5, 'Fresh B body', 'Next line') }))
        yield* until(() => editor() === null, 'editor of the removed line closed')

        yield* until(() => count('Ai.WatchAgentEvents') && count('Account.WatchCreditsUpdated'))
        const agentWatcher = world.request('Ai.WatchAgentEvents')
        const creditsWatcher = world.request('Account.WatchCreditsUpdated')
        const agentToken = agentWatcher.register('ai.agent')
        const accountToken = creditsWatcher.register('account.credits')
        // Once with the page, and once when the window came back into focus.
        yield* until(() => creditRefreshes === 2)
        store.set(tasks.agentTaskMapAtom, {
          thread: {
            threadId: 'thread',
            downloadId: 'b',
            promptId: 'chat',
            status: 'running',
            title: 'Working',
            model: 'model',
            updatedAt: 1
          }
        })
        let delivery
        const forced = typedRoutes
          .transcriptActions()
          .start({ downloadId: 'b', force: true })
          .then(() => {
            delivery = { creditRefreshes, thread: store.get(tasks.agentTaskMapAtom).thread }
          })
        yield* until(() => count('Transcript.Start'))
        world.request('Transcript.Start').reply(
          completion({
            value: loaded(2, 'Forced result'),
            cuts: [
              { token: agentToken, epoch: world.epoch, through: 1 },
              { token: accountToken, epoch: world.epoch, through: 1 }
            ]
          })
        )
        yield* tick
        expect(delivery).toBeUndefined()
        agentWatcher.observe(agentToken, 1, {
          kind: 'event',
          event: {
            threadId: 'thread',
            runId: 'run',
            messageId: null,
            seq: 1,
            type: 'catalog',
            createdAt: 0,
            catalog: { kind: 'remove', id: 'thread', downloadId: 'b', revision: 1 }
          }
        })
        yield* until(() => store.get(tasks.agentTaskMapAtom).thread === undefined)
        expect(delivery).toBeUndefined()
        creditsWatcher.observe(accountToken, 1, undefined)
        yield* fromPromise(() => forced)
        expect(delivery).toEqual({ creditRefreshes: 3, thread: undefined })
        // A download without a transcript says so. It never leaves the pane empty.
        const none = () => host.querySelector('[data-testid="transcript-none"]')
        const { noTranscript, mediaMissing, transcribe } = en.transcript
        const open = Effect.fnUntraced(function* (downloadId, index) {
          yield* fromPromise(() =>
            app.navigate({ to: '/downloads/$downloadId/transcript', params: { downloadId } })
          )
          yield* until(() => count('Transcript.GetForDownload', index + 1))
          yield* tick
          expect(none()).toBeNull()
          return opened(index)
        })
        const missing = yield* open('c', 2)
        missing.reply(completion({ value: detail('c') }))
        yield* until(() => none() !== null, 'pane without a transcript and without a file')
        expect(none().textContent).toBe(noTranscript + mediaMissing)
        // The page starts a transcript by itself. When that fails, the pane offers it again.
        const idle = yield* open('d', 3)
        idle.reply(completion({ value: { ...detail('d'), sourceFilePath: '/clip.mp4' } }))
        yield* until(() => count('Transcript.Start', 2), 'automatic start')
        world.request('Transcript.Start', 1).reply({
          exit: {
            _tag: 'Failure',
            error: TranscriptOperationError.make({
              operation: 'start',
              legacyName: 'Error',
              message: 'start failed'
            })
          },
          cuts: []
        })
        yield* until(() => none() !== null, 'pane with a file and without a transcript')
        expect(none().textContent).toBe(noTranscript + transcribe)
        none().querySelector('button').click()
        yield* until(() => count('Transcript.Start', 3), 'start from the pane')
        expect(world.request('Transcript.Start', 2).payload).toMatchObject({ downloadId: 'd' })
        const { CloudTranscriptionSettings } = yield* fromPromise(
          () => import('../../src/renderer/src/composition/AsrSettings.js')
        )
        root.render(
          createElement(
            Provider,
            { store },
            createElement(CloudTranscriptionSettings, {
              settings: {
                transcriptionProvider: 'cloud',
                cloudTranscriptionModelId: 'fixture-cloud-model'
              },
              onChange: () => Promise.resolve(),
              onOpenAccount: () => {}
            })
          )
        )
        yield* until(() => count('Transcript.GetCloudModels'))
        world.request('Transcript.GetCloudModels').reply(
          completion({
            value: {
              defaultModelId: 'fixture-cloud-model',
              models: [
                {
                  id: 'fixture-cloud-model',
                  name: 'Fixture Cloud model',
                  creditsPerSecond: 0.25
                }
              ]
            }
          })
        )
        yield* until(() => host.textContent.includes('Fixture Cloud model'))
        expect(legacyTranscriptCalls).toEqual([])
        expect(legacyTranscriptEvents).toEqual([])
        expect(count(watch, 2)).toBe(false)
      })
    )
)
