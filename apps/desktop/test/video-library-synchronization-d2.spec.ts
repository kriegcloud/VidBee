import { createHash } from 'node:crypto'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import type { TaskQueueEvent } from '@vidbee/task-queue/Events.model'
import type { Task } from '@vidbee/task-queue/Task.model'
import * as A from 'effect/Array'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import { pipe } from 'effect/Function'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Layer from 'effect/Layer'
import * as O from 'effect/Option'
import { Path } from 'effect/Path'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { transformSync } from 'esbuild'
import { parseNativeVideoManifest } from '../src/main/lib/legacy/JsonSyntaxHost.entry'
import { makeLegacyVideoLibraryHost } from '../src/main/lib/legacy/VideoLibraryHost.entry'
import type { MainFailure } from '../src/main/lib/MainFailure.errors'
import { carry, unwrapLegacy } from '../src/main/lib/MediaFiles.driver'
import { sessionItemToTask } from '../src/main/lib/MigrationTask.model'
import { sourceFilesLayer } from '../src/main/lib/SourceFiles.layer'
import { videoLibraryLayer } from '../src/main/lib/VideoLibrary.layer'
import type { VideoSkillDocument } from '../src/main/lib/VideoLibrary.service'
import type { VideoLibraryHost } from '../src/main/lib/VideoLibraryBackfill.program'
import { makeVideoLibraryHost } from '../src/main/lib/VideoLibraryBackfill.program'
import type { VideoGroupingHost } from '../src/main/lib/VideoLibraryGrouping.program'
import type { AgentChatMessage, AgentChatRun, AgentThread } from '../src/shared/agent-chat'
import type { AiPromptRunSnapshot } from '../src/shared/ai-types'

const continuation = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void))
})

const absent = (): never => {
  throw new Error('Immutable library export missing')
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'connected ownership, active-agent guard, grouping, transcript compensation and publication match immutable base',
    () =>
      Effect.fnUntraced(function* () {
        const paths = yield* Path
        const spawner = yield* ChildProcessSpawner
        const load = (file: string) =>
          spawner.string(
            ChildProcess.make('git', ['show', `1427e7aa:apps/desktop/src/main/lib/${file}.ts`])
          )
        const hostSource = yield* load('video-library-host')
        const filesSource = yield* load('video-library-files')
        const sourceSource = yield* load('source-file')
        const chatSource = yield* spawner.string(
          ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/shared/agent-chat.ts'])
        )
        const chatStart = chatSource.indexOf('export function selectedAgentMessages(')
        const chatEnd = chatSource.indexOf('\n/**', chatStart)
        expect(chatStart).toBeGreaterThan(-1)
        expect(chatEnd).toBeGreaterThan(chatStart)
        const selectedModule: {
          exports: { selectedAgentMessages: (thread: AgentThread) => AgentChatMessage[] }
        } = { exports: { selectedAgentMessages: absent } }
        vm.runInNewContext(
          transformSync(chatSource.slice(chatStart, chatEnd), { loader: 'ts', format: 'cjs' }).code,
          {
            module: selectedModule,
            exports: selectedModule.exports,
            HashMap,
            HashSet,
            A,
            O,
            pipe
          }
        )
        for (const scenario of [
          'startup-event-video',
          'startup-event-concurrent-prompt',
          'startup-event-concurrent-prompt-rows-error',
          'startup-event-concurrent-prompt-relocate-error',
          'startup-event-transcription',
          'startup-event-missing',
          'startup-event-get-error',
          'startup-event-orphan',
          'startup-event-empty-parent',
          'startup-event-paused',
          'startup-event-removed',
          'startup-event-rows-error',
          'startup-success',
          'startup-repeat',
          'startup-no-queue',
          'startup-no-tasks',
          'startup-store-error',
          'startup-database-error',
          'startup-subscribe-error',
          'startup-list-error',
          'startup-rows-error',
          'startup-headers-error',
          'startup-get-thread-error',
          'startup-relocate-error',
          'startup-warning-error',
          'success',
          'no-queue',
          'missing-task',
          'audio',
          'unfinished',
          'missing-source',
          'empty-root',
          'numeric-root',
          'outside',
          'same-root',
          'dotdot-name',
          'running',
          'root-error',
          'realpath-error',
          'database-error',
          'running-error',
          'relocate-error',
          'transcript-error',
          'compensation-error',
          'publication-error',
          'log-error',
          'blank-document',
          'agent-admission-mutation',
          'prompt-admission-mutation',
          'agent-markdown-error',
          'agent-relocate-error',
          'agent-transcript-error',
          'agent-log-error',
          'agent-warning-error',
          'prompt-relocate-error',
          'prompt-transcript-error',
          'prompt-log-error',
          'prompt-warning-error',
          'agent-concurrent-prompt',
          'agent-concurrent-prompt-abandoned',
          'agent-concurrent-prompt-mutated',
          'agent-concurrent-prompt-markdown-error',
          'agent-concurrent-prompt-warning-error',
          'agent-root',
          'agent-await-mutation',
          'agent-chat',
          'agent-followup',
          'agent-incomplete',
          'agent-blank',
          'agent-off-branch',
          'agent-cycle',
          'agent-missing-parent',
          'agent-duplicate-message',
          'agent-duplicate-run',
          'agent-empty-title',
          'agent-missing-task',
          'agent-last-root',
          'agent-empty-leaf',
          'agent-null-leaf',
          'agent-older-completed',
          'prompt-many-companions',
          'prompt-completed',
          'prompt-edited',
          'agent-edited',
          'prompt-incomplete',
          'prompt-blank',
          'prompt-empty-title',
          'prompt-missing-task'
        ]) {
          const original = Object.assign(new Error(scenario), { code: 'EIO' })
          const secondary = Object.assign(new Error(`compensation:${scenario}`), { code: 'EBUSY' })
          const fixture = () => {
            const inputThread = structuredClone(thread)
            const trace: unknown[] = []
            const warnings: unknown[] = []
            const timelineEvents: string[] = []
            const listeners: Array<(event: TaskQueueEvent) => void> = []
            const files: Record<string, string> = {
              '/library/video.mp4': 'media',
              '/library/video.en.vtt': 'caption',
              '/library/unrelated.txt': 'unrelated'
            }
            if (scenario === 'prompt-many-companions') {
              for (let index = 0; index < 1000; index++) {
                files[`/library/video.${index}.vtt`] = 'caption'
              }
            }
            const directories: Record<string, boolean> = { '/library': true }
            if (scenario.endsWith('-edited')) {
              directories['/library/video'] = true
              files[`/library/video/${scenario.startsWith('agent-') ? 'summary' : 'notes'}.md`] =
                'Owner-edited answer'
            }
            let sequence = 0
            let moves = 0
            const step = (stage: string, ...args: unknown[]) => {
              trace.push([stage, ...args])
              timelineEvents.push(`io:${stage}`)
              if (
                scenario === `${stage}-error` ||
                scenario.replace(/^(agent|prompt)-/, '') === `${stage}-error` ||
                (scenario.endsWith('-warning-error') && stage === 'relocate') ||
                scenario.replace('startup-event-', 'startup-').replace('concurrent-prompt-', '') ===
                  `startup-${stage}-error` ||
                (scenario === 'startup-warning-error' && stage === 'relocate')
              ) {
                throw original
              }
            }
            const fs = {
              existsSync: (file: string) => {
                step('exists', file)
                return scenario !== 'missing-source' && (file in files || file in directories)
              },
              statSync: (file: string) => {
                step('stat', file)
                return { size: files[file]?.length ?? 0 }
              },
              lstatSync: (file: string) => {
                step('lstat', file)
                return { isFile: () => file in files, isDirectory: () => file in directories }
              },
              readdirSync: (directory: string) => {
                step('names', directory)
                return Object.keys(files)
                  .filter((file) => paths.dirname(file) === directory)
                  .map((file) => paths.basename(file))
              },
              mkdirSync: (file: string, options: unknown) => {
                step('mkdir', file, options)
                directories[file] = true
              },
              rmdirSync: (file: string) => {
                step('rmdir', file)
                delete directories[file]
              },
              linkSync: (from: string, to: string) => {
                step('link', from, to)
                files[to] = files[from] ?? ''
              },
              unlinkSync: (file: string) => {
                step('unlink', file)
                delete files[file]
              },
              readFileSync: (file: string, encoding: string) => {
                step('read', file, encoding)
                return files[file] ?? ''
              },
              writeFileSync: (file: string, text: string, options: unknown) => {
                step('write', file, text, options)
                if (scenario === 'publication-error') {
                  throw original
                }
                files[file] = text
              },
              renameSync: (from: string, to: string) => {
                step('rename', from, to)
                files[to] = files[from] ?? ''
                delete files[from]
              },
              realpathSync: (file: string) => {
                step('realpath', file)
                if (scenario === 'outside' && file.endsWith('.mp4')) {
                  return '/elsewhere/video.mp4'
                }
                if (scenario === 'same-root' && file.endsWith('.mp4')) {
                  return '/library'
                }
                if (scenario === 'dotdot-name' && file.endsWith('.mp4')) {
                  return '/library/..hidden/video.mp4'
                }
                return file
              }
            }
            const converted = sessionItemToTask(
              {
                id: 'video',
                options: { url: 'https://example.com/video', type: 'video' },
                item: {
                  id: 'video',
                  url: 'https://example.com/video',
                  type: scenario === 'audio' ? 'audio' : 'video',
                  status: 'completed',
                  savedFileName: '/library/video.mp4',
                  createdAt: 1
                }
              },
              2,
              { join: paths.join, host: () => 'example.com' }
            )
            const task: Task = {
              ...converted,
              status: scenario === 'unfinished' ? 'queued' : converted.status
            }
            const queue = {
              subscribe: (listener: (event: TaskQueueEvent) => void) => {
                step('subscribe')
                listeners.push(listener)
              },
              list: (query: unknown): { tasks: Task[] } => {
                step('list', query)
                return {
                  tasks:
                    scenario === 'startup-no-tasks' || scenario.startsWith('startup-event-')
                      ? []
                      : [
                          { ...task, id: 'skip-audio', kind: 'audio' },
                          { ...task, id: 'skip-queued', status: 'queued' },
                          task
                        ]
                }
              },
              get: (id: string): Task | undefined => {
                step('get', id)
                if (id === 'child') {
                  return { ...task, id, kind: 'transcription', parentId: 'video' }
                }
                if (id === 'orphan') {
                  return { ...task, id, kind: 'transcription', parentId: null }
                }
                if (id === 'empty-parent') {
                  return { ...task, id, kind: 'transcription', parentId: '' }
                }
                if (id === 'missing') {
                  return undefined
                }
                return ['missing-task', 'agent-missing-task', 'prompt-missing-task'].includes(
                  scenario
                )
                  ? undefined
                  : {
                      ...task,
                      input: {
                        ...task.input,
                        title: scenario.endsWith('empty-title') ? '' : task.input.title
                      }
                    }
              },
              relocateFileReferences: async (from: string, to: string) => {
                step('relocate', from, to)
                if (task.output?.filePath === from) {
                  task.output.filePath = to
                }
                if (scenario === 'compensation-error' && ++moves === 2) {
                  throw secondary
                }
              }
            }
            const peek = () => {
              step('queue')
              return scenario === 'no-queue' || scenario === 'startup-no-queue' ? undefined : queue
            }
            const root = () => {
              step('root')
              return scenario === 'empty-root' ? '' : scenario === 'numeric-root' ? 7 : '/library'
            }
            const database = () => {
              step('database')
              return {
                sqlite: {
                  prepare: (sql: string) => {
                    step('prepare', sql)
                    return {
                      get: (id: string) => {
                        step('running', id)
                        return scenario === 'running' ? { one: 1 } : undefined
                      },
                      all: (id: string) => {
                        step('rows', id)
                        return [
                          {
                            download_id: 'ignored',
                            prompt_id: 'notes',
                            text: 'Stored notes',
                            updated_at: 100
                          },
                          {
                            download_id: 'also-ignored',
                            prompt_id: 'summary',
                            text: '  ',
                            updated_at: 200
                          },
                          {
                            download_id: 'ignored',
                            prompt_id: 'notes',
                            text: 'Updated notes',
                            updated_at: 300
                          }
                        ]
                      },
                      run: (to: string, from: string) => {
                        step('transcript', to, from)
                        if (scenario === 'compensation-error') {
                          throw original
                        }
                      }
                    }
                  }
                }
              }
            }
            const info = (message: string, metadata: unknown) => step('log', message, metadata)
            const warn = (message: string, metadata: { downloadId?: string; error: unknown }) => {
              warnings.push(metadata.error)
              step('warn', message, metadata)
              if (scenario.endsWith('-warning-error')) {
                throw secondary
              }
            }
            const store = () => {
              step('store')
              return {
                listVideoThreads: (id: string) => {
                  step('headers', id)
                  return [{ id: 'missing' }, { id: 'thread' }]
                },
                get: (id: string, options: unknown) => {
                  step('get-thread', id, options)
                  return id === 'missing' ? null : inputThread
                }
              }
            }
            const markdown = async (text: string, threadId: string) => {
              step('markdown', text, threadId)
              if (
                scenario === 'agent-concurrent-prompt-markdown-error' ||
                scenario === 'agent-concurrent-prompt-warning-error'
              ) {
                throw original
              }
              if (scenario === 'agent-await-mutation') {
                inputThread.promptId = 'changed-during-markdown'
                const first = inputThread.runs[0]
                if (first) {
                  first.model = 'changed-during-markdown'
                }
              }
              return `embedded:${text}`
            }
            const uuid = () => {
              step('uuid')
              return `uuid-${++sequence}`
            }
            const digest = (text: string) => {
              step('digest', text)
              return createHash('sha256').update(text).digest('hex')
            }
            return {
              trace,
              warnings,
              timelineEvents,
              listeners,
              inputThread,
              inputSnapshot: structuredClone(snapshot),
              files,
              directories,
              fs,
              queue,
              peek,
              root,
              database,
              info,
              uuid,
              digest,
              markdown,
              store,
              warn
            }
          }
          const documents: VideoSkillDocument[] = [
            {
              skill: 'summary',
              title: 'Title',
              text: scenario === 'blank-document' ? '  ' : 'First answer',
              sourceUrl: 'https://example.com/video',
              model: 'model',
              runId: 'run-1',
              createdAt: 1000
            },
            {
              skill: 'notes',
              title: 'Notes',
              text: 'Second answer',
              runId: 'run-2',
              createdAt: 2000
            }
          ]
          const message = (
            id: string,
            parentId: string | null,
            role: 'user' | 'assistant',
            runId: string | null,
            text: string
          ): AgentChatMessage => ({ id, parentId, role, runId, text, thinking: '', createdAt: 1 })
          const run = (id: string, status: AgentChatRun['status']): AgentChatRun => ({
            id,
            messageId: 'answer',
            status,
            error: null,
            model: `model:${id}`,
            instruction: '',
            createdAt: 13,
            updatedAt: 14,
            rawMessages: [],
            tools: []
          })
          const thread: AgentThread = {
            id: 'thread',
            downloadId: 'video',
            promptId: scenario === 'agent-chat' ? 'chat' : 'summary',
            leafId: 'answer',
            seq: 1,
            artifacts: [],
            messages: [
              message('user', null, 'user', null, 'Question'),
              message(
                'answer',
                'user',
                'assistant',
                'run',
                scenario === 'agent-blank' ? ' \n ' : ' Root answer '
              )
            ],
            runs: [run('run', scenario === 'agent-incomplete' ? 'running' : 'completed')]
          }
          if (scenario === 'agent-followup') {
            thread.messages[0] = message('user', 'older', 'user', null, 'Followup')
          }
          if (scenario === 'agent-off-branch') {
            thread.messages.push(message('other', null, 'assistant', 'run', 'Not selected'))
          }
          if (scenario === 'agent-cycle') {
            thread.messages[0] = message('user', 'answer', 'user', null, 'Cycle')
          }
          if (scenario === 'agent-missing-parent') {
            thread.messages[1] = message('answer', 'absent', 'assistant', 'run', 'Orphan')
          }
          if (scenario === 'agent-duplicate-message') {
            thread.messages.push(message('answer', 'user', 'assistant', 'run', 'Last duplicate'))
          }
          if (scenario === 'agent-duplicate-run') {
            thread.runs.unshift({
              ...run('run', 'running'),
              model: 'first-duplicate-model',
              createdAt: 7
            })
          }
          if (scenario === 'agent-empty-leaf') {
            thread.leafId = ''
          }
          if (scenario === 'agent-null-leaf') {
            thread.leafId = null
          }
          if (scenario === 'agent-last-root' || scenario === 'agent-older-completed') {
            thread.messages.push(
              message('user2', 'answer', 'user', null, 'Followup'),
              message('answer2', 'user2', 'assistant', 'run2', 'Followup answer')
            )
            thread.runs.push(run('run2', 'completed'))
            thread.leafId = 'answer2'
            if (scenario === 'agent-last-root') {
              thread.messages[2] = message('user2', '', 'user', null, 'New root')
            }
          }
          const snapshot: AiPromptRunSnapshot = {
            downloadId: 'video',
            promptId: 'notes',
            status: scenario === 'prompt-incomplete' ? 'running' : 'completed',
            text: scenario === 'prompt-blank' ? ' \n ' : ' Legacy answer ',
            thinking: '',
            thinkingMs: 0,
            error: null,
            errorCode: null,
            updatedAt: 2345
          }
          const event: TaskQueueEvent =
            scenario === 'startup-event-removed'
              ? { type: 'task-removed', taskId: 'video', at: 1 }
              : {
                  type: 'transition',
                  taskId:
                    scenario === 'startup-event-transcription'
                      ? 'child'
                      : scenario === 'startup-event-orphan'
                        ? 'orphan'
                        : scenario === 'startup-event-empty-parent'
                          ? 'empty-parent'
                          : scenario === 'startup-event-missing'
                            ? 'missing'
                            : 'video',
                  from: 'running',
                  to: scenario === 'startup-event-paused' ? 'paused' : 'completed',
                  reason: null,
                  attempt: 0,
                  at: 1
                }
          for (const compatibility of scenario.startsWith('agent-') ||
          scenario.startsWith('prompt-') ||
          scenario.startsWith('startup-')
            ? [false, true]
            : [false]) {
            const before = fixture()
            const filesModule = {
              exports: { groupVideoFiles: absent, writeVideoSkillDocument: absent }
            }
            const sourceModule = { exports: { resolveTaskSourceFile: absent } }
            const hostModule: {
              exports: {
                synchronizeVideo: (id: string, docs: VideoSkillDocument[]) => Promise<void>
                startVideoLibraryFiles: () => Promise<void>
                saveVideoAgentResults: (thread: AgentThread) => Promise<void>
                saveVideoPromptResult: (snapshot: AiPromptRunSnapshot) => Promise<void>
              }
            } = {
              exports: {
                synchronizeVideo: absent,
                startVideoLibraryFiles: absent,
                saveVideoAgentResults: absent,
                saveVideoPromptResult: absent
              }
            }
            const evaluate = (
              source: string,
              module: object,
              exports: object,
              require: (id: string) => unknown
            ) => {
              const execute: (
                module: object,
                exports: object,
                require: (id: string) => unknown
              ) => void = vm.runInThisContext(
                `(function(module, exports, require) {${
                  transformSync(source, {
                    loader: 'ts',
                    format: 'cjs',
                    supported: { 'dynamic-import': false }
                  }).code
                }\n})`
              )
              execute(module, exports, require)
            }
            evaluate(filesSource, filesModule, filesModule.exports, (id) => {
              if (id === 'node:fs') {
                return before.fs
              }
              if (id === 'node:path') {
                return paths
              }
              if (id === 'node:crypto') {
                return {
                  randomUUID: before.uuid,
                  createHash: () => ({
                    update: (text: string) => ({ digest: () => before.digest(text) })
                  })
                }
              }
              throw new Error(`Unexpected immutable files dependency: ${id}`)
            })
            evaluate(sourceSource, sourceModule, sourceModule.exports, (id) => {
              if (id === 'node:fs') {
                return before.fs
              }
              if (id === 'node:path') {
                return paths
              }
              if (id === './social-media-file') {
                return { resolveLegacySocialMediaFile: absent }
              }
              throw new Error(`Unexpected immutable source dependency: ${id}`)
            })
            evaluate(
              `${hostSource}\nexport { synchronizeVideo }`,
              hostModule,
              hostModule.exports,
              (id) => {
                if (id === 'node:fs') {
                  return before.fs
                }
                if (id === 'node:path') {
                  return paths
                }
                if (id === '../../shared/agent-chat') {
                  return selectedModule.exports
                }
                if (id === '../settings.compatibility') {
                  return { settingsManager: { get: before.root } }
                }
                if (id === '../utils/logger') {
                  return { scopedLoggers: { ai: { info: before.info, warn: before.warn } } }
                }
                if (id === './agent-chat-store') {
                  return { getAgentChatStore: before.store }
                }
                if (id === './database') {
                  return { getDatabaseConnection: before.database }
                }
                if (id === './markdown-export') {
                  return { markdownWithEmbeddedImages: before.markdown }
                }
                if (id === './queue-ref') {
                  return { peekDesktopTaskQueueRef: before.peek }
                }
                if (id === './source-file') {
                  return sourceModule.exports
                }
                if (id === './video-library-files') {
                  return filesModule.exports
                }
                throw new Error(`Unexpected immutable host dependency: ${id}`)
              }
            )
            const beforeTimeline = before.timelineEvents
            const timeline = (events: string[], action: () => Promise<void>) => {
              events.push('call')
              const work = action()
              events.push('returned')
              void work.then(
                () => events.push('fulfilled'),
                () => events.push('rejected')
              )
              let turn = 0
              const pulse = () => {
                events.push(`microtask-${turn++}`)
                if (turn < 64) {
                  queueMicrotask(pulse)
                }
              }
              queueMicrotask(pulse)
              return work
            }
            const baseExit = yield* Effect.exit(
              Effect.tryPromise({
                try: () =>
                  timeline(beforeTimeline, () => {
                    if (scenario.startsWith('agent-concurrent-prompt')) {
                      const first = hostModule.exports.saveVideoAgentResults(before.inputThread)
                      const second = hostModule.exports.saveVideoPromptResult(before.inputSnapshot)
                      if (scenario === 'agent-concurrent-prompt-mutated') {
                        before.inputSnapshot.status = 'running'
                        before.inputSnapshot.text = ''
                        before.inputSnapshot.promptId = 'changed-in-queue'
                      }
                      return Promise.allSettled([first, second]).then((settled) => {
                        // Keep both original rejections observed, including an abandoned caller.
                        for (const outcome of settled) {
                          if (outcome.status === 'rejected') {
                            throw outcome.reason
                          }
                        }
                      })
                    }
                    if (scenario === 'agent-admission-mutation') {
                      const work = hostModule.exports.saveVideoAgentResults(before.inputThread)
                      before.inputThread.promptId = 'chat'
                      return work
                    }
                    if (scenario === 'prompt-admission-mutation') {
                      const work = hostModule.exports.saveVideoPromptResult(before.inputSnapshot)
                      before.inputSnapshot.status = 'running'
                      before.inputSnapshot.text = ''
                      return work
                    }
                    return scenario.startsWith('startup-')
                      ? hostModule.exports.startVideoLibraryFiles().then(async () => {
                          if (scenario === 'startup-repeat') {
                            await hostModule.exports.startVideoLibraryFiles()
                          }
                          if (scenario.startsWith('startup-event-')) {
                            expect(before.listeners).toHaveLength(1)
                            for (const listener of before.listeners) {
                              expect(listener(event), scenario).toBeUndefined()
                            }
                            if (scenario.startsWith('startup-event-concurrent-prompt')) {
                              await hostModule.exports.saveVideoPromptResult(before.inputSnapshot)
                            }
                            // Every provider here settles synchronously. Drain the detached
                            // callback's bounded Promise chain without timers or trace filtering.
                            for (let turn = 0; turn < 256; turn++) {
                              await Promise.resolve()
                            }
                          }
                        })
                      : scenario.startsWith('agent-')
                        ? hostModule.exports.saveVideoAgentResults(before.inputThread)
                        : scenario.startsWith('prompt-')
                          ? hostModule.exports.saveVideoPromptResult(snapshot)
                          : hostModule.exports.synchronizeVideo('video', documents)
                  }),
                catch: (error) => carry('base', error)
              })
            )
            const baseError = Exit.isFailure(baseExit)
              ? unwrapLegacy(Cause.squash(baseExit.cause))
              : undefined
            const after = fixture()
            const observe = <A>(run: () => A) =>
              Effect.try({ try: run, catch: (error) => carry('library.test', error) })
            const sourceLayer = sourceFilesLayer({
              exists: after.fs.existsSync,
              size: (file) => after.fs.statSync(file).size,
              extension: paths.extname,
              join: paths.join,
              social: () => Effect.die('Unexpected social source')
            })
            const libraryLayer = (relocated?: VideoGroupingHost['relocated']) =>
              videoLibraryLayer({
                grouping: {
                  ...(relocated === undefined ? {} : { relocated }),
                  paths,
                  exists: after.fs.existsSync,
                  isDirectory: (file) => after.fs.lstatSync(file).isDirectory(),
                  isFile: (file) => after.fs.lstatSync(file).isFile(),
                  link: after.fs.linkSync,
                  unlink: after.fs.unlinkSync,
                  rmdir: after.fs.rmdirSync,
                  mkdir: (file) => after.fs.mkdirSync(file, { recursive: true }),
                  names: after.fs.readdirSync,
                  refused: (message) => carry('library.refused', new Error(message))
                },
                publication: {
                  paths,
                  exists: after.fs.existsSync,
                  isFile: (file) => after.fs.lstatSync(file).isFile(),
                  read: (file) => after.fs.readFileSync(file, 'utf8'),
                  write: (file, text) =>
                    after.fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }),
                  rename: after.fs.renameSync,
                  unlink: after.fs.unlinkSync,
                  uuid: after.uuid,
                  digest: after.digest,
                  isoDate: (time) => new Date(time).toISOString(),
                  parse: (text) => observe(() => parseNativeVideoManifest(text)),
                  refused: (message) => carry('library.refused', new Error(message))
                }
              })
            const listeners: Array<(event: TaskQueueEvent) => Effect.Effect<void, MainFailure>> = []
            const afterTimeline = after.timelineEvents
            const host: VideoLibraryHost = {
              synchronization: {
                grouped: continuation,
                paths,
                queue: () => {
                  const queue = after.peek()
                  return queue === undefined
                    ? undefined
                    : {
                        get: queue.get,
                        relocate: (from, to) =>
                          Effect.tryPromise({
                            try: () => queue.relocateFileReferences(from, to),
                            catch: (error) => carry('library.relocate', error)
                          })
                      }
                },
                root: after.root,
                realpath: after.fs.realpathSync,
                database: () => {
                  const { sqlite } = after.database()
                  return {
                    running: (id) =>
                      sqlite
                        .prepare(
                          `SELECT 1 FROM agent_runs r JOIN agent_threads t ON t.id = r.thread_id\n    WHERE t.download_id = ? AND json_extract(r.data, '$.status') = 'running' LIMIT 1`
                        )
                        .get(id),
                    relocateTranscript: (from, to) => {
                      sqlite
                        .prepare(
                          'UPDATE transcripts SET source_file_path = ? WHERE source_file_path = ?'
                        )
                        .run(to, from)
                    }
                  }
                },
                saved: (downloadId, skill, file) =>
                  after.info('Saved video skill Markdown', { downloadId, skill, file })
              },
              results: {
                task: (id) => observe(() => after.peek()?.get(id)),
                markdown: (text, id) =>
                  Effect.tryPromise({
                    try: () => after.markdown(text, id),
                    catch: (error) => carry('markdown', error)
                  })
              },
              chains: {
                warn: (downloadId, failure) =>
                  observe(() =>
                    after.warn('Video folder/Markdown save failed; retrying on next startup', {
                      downloadId,
                      error: failure.original
                    })
                  )
              },
              backfill: {
                rejected: continuation,
                queue: () => {
                  const queue = after.peek()
                  return queue === undefined
                    ? undefined
                    : {
                        get: queue.get,
                        list: queue.list,
                        subscribe: (listener) => {
                          queue.subscribe(listener)
                          listeners.push(listener)
                        }
                      }
                },
                store: observe(after.store),
                database: () => {
                  const { sqlite } = after.database()
                  return {
                    rows: (id) =>
                      sqlite
                        .prepare(`SELECT download_id, prompt_id, text, updated_at FROM transcript_prompt_runs
      WHERE download_id = ? AND status = 'completed' AND text != ''`)
                        .all(id)
                  }
                },
                warn: (failure) =>
                  observe(() =>
                    after.warn('Video library backfill failed', { error: failure.original })
                  )
              }
            }
            const application =
              compatibility &&
              (scenario.startsWith('agent-') ||
                scenario.startsWith('prompt-') ||
                scenario.startsWith('startup-'))
                ? Effect.acquireUseRelease(
                    Effect.sync(() =>
                      makeLegacyVideoLibraryHost({
                        layer: (relocated) => Layer.merge(sourceLayer, libraryLayer(relocated)),
                        backfill: {
                          queue: after.peek,
                          database: host.backfill.database,
                          store: () =>
                            Promise.resolve().then(() => ({ getAgentChatStore: after.store })),
                          warn: (error) => after.warn('Video library backfill failed', { error })
                        },
                        synchronization: host.synchronization,
                        results: host.results,
                        warn: (downloadId, error) =>
                          after.warn(
                            'Video folder/Markdown save failed; retrying on next startup',
                            { downloadId, error }
                          )
                      })
                    ),
                    (owner) =>
                      Effect.tryPromise({
                        try: () =>
                          timeline(afterTimeline, () => {
                            if (scenario.startsWith('startup-')) {
                              return owner.start().then(async () => {
                                if (scenario === 'startup-repeat') {
                                  await owner.start()
                                }
                                if (scenario.startsWith('startup-event-')) {
                                  expect(after.listeners).toHaveLength(1)
                                  for (const listener of after.listeners) {
                                    expect(listener(event), scenario).toBeUndefined()
                                  }
                                  if (scenario.startsWith('startup-event-concurrent-prompt')) {
                                    await owner.prompt(after.inputSnapshot)
                                  }
                                  for (let turn = 0; turn < 256; turn++) {
                                    await Promise.resolve()
                                  }
                                }
                              })
                            }
                            if (scenario.startsWith('agent-concurrent-prompt')) {
                              const first = owner.agent(after.inputThread)
                              const second = owner.prompt(after.inputSnapshot)
                              if (scenario === 'agent-concurrent-prompt-mutated') {
                                after.inputSnapshot.status = 'running'
                                after.inputSnapshot.text = ''
                                after.inputSnapshot.promptId = 'changed-in-queue'
                              }
                              return Promise.allSettled([first, second]).then((settled) => {
                                for (const outcome of settled) {
                                  if (outcome.status === 'rejected') {
                                    throw outcome.reason
                                  }
                                }
                              })
                            }
                            if (scenario === 'agent-admission-mutation') {
                              const work = owner.agent(after.inputThread)
                              after.inputThread.promptId = 'chat'
                              return work
                            }
                            if (scenario === 'prompt-admission-mutation') {
                              const work = owner.prompt(after.inputSnapshot)
                              after.inputSnapshot.status = 'running'
                              after.inputSnapshot.text = ''
                              return work
                            }
                            return scenario.startsWith('agent-')
                              ? owner.agent(after.inputThread)
                              : owner.prompt(snapshot)
                          }),
                        catch: (error) => carry('library.compatibility', error)
                      }),
                    (owner) => Effect.promise(owner.dispose)
                  )
                : makeVideoLibraryHost(host).pipe(
                    Effect.flatMap(
                      Effect.fnUntraced(function* (owner) {
                        if (scenario.startsWith('startup-')) {
                          const start = owner.start
                          yield* start
                          if (scenario === 'startup-repeat') {
                            yield* start
                          }
                          if (scenario.startsWith('startup-event-')) {
                            expect(listeners).toHaveLength(1)
                            for (const listener of listeners) {
                              if (scenario.startsWith('startup-event-concurrent-prompt')) {
                                const work = yield* Effect.forkChild(listener(event), {
                                  startImmediately: true
                                })
                                yield* owner.prompt(after.inputSnapshot)
                                yield* Fiber.join(work)
                              } else {
                                yield* listener(event)
                              }
                            }
                          }
                          return
                        }
                        if (scenario.startsWith('agent-concurrent-prompt')) {
                          const first = yield* Effect.forkChild(owner.agent(after.inputThread), {
                            startImmediately: true
                          })
                          const abandoned = scenario === 'agent-concurrent-prompt-abandoned'
                          if (abandoned) {
                            yield* Fiber.interrupt(first)
                          }
                          const next = yield* Effect.forkChild(owner.prompt(after.inputSnapshot), {
                            startImmediately: true
                          })
                          if (scenario === 'agent-concurrent-prompt-mutated') {
                            after.inputSnapshot.status = 'running'
                            after.inputSnapshot.text = ''
                            after.inputSnapshot.promptId = 'changed-in-queue'
                          }
                          if (abandoned) {
                            for (let turn = 0; turn < 64; turn++) {
                              yield* Effect.yieldNow
                              yield* Effect.tryPromise({
                                try: () => Promise.resolve(),
                                catch: (error) => carry('library.drain', error)
                              })
                            }
                            expect(
                              next.pollUnsafe(),
                              'admitted work must outlive its waiter'
                            ).toBeDefined()
                          }
                          const second = yield* Fiber.await(next)
                          const firstExit = yield* Fiber.await(first)
                          if (!abandoned && Exit.isFailure(firstExit)) {
                            return yield* Effect.failCause(firstExit.cause)
                          }
                          return yield* second
                        }
                        if (scenario === 'agent-admission-mutation') {
                          const work = yield* Effect.forkChild(owner.agent(after.inputThread), {
                            startImmediately: true
                          })
                          after.inputThread.promptId = 'chat'
                          return yield* Fiber.join(work)
                        }
                        if (scenario === 'prompt-admission-mutation') {
                          const work = yield* Effect.forkChild(owner.prompt(after.inputSnapshot), {
                            startImmediately: true
                          })
                          after.inputSnapshot.status = 'running'
                          after.inputSnapshot.text = ''
                          return yield* Fiber.join(work)
                        }
                        return yield* scenario.startsWith('agent-')
                          ? owner.agent(after.inputThread)
                          : scenario.startsWith('prompt-')
                            ? owner.prompt(snapshot)
                            : owner.synchronize('video', documents)
                      })
                    ),
                    Effect.scoped,
                    Effect.provide(Layer.merge(sourceLayer, libraryLayer()))
                  )
            const exit = yield* Effect.exit(application)
            const nativeError = Exit.isFailure(exit)
              ? unwrapLegacy(Cause.squash(exit.cause))
              : undefined
            expect(nativeError, scenario).toBe(baseError)
            expect(after.warnings.length, scenario).toBe(before.warnings.length)
            for (let index = 0; index < before.warnings.length; index++) {
              expect(after.warnings[index], scenario).toBe(before.warnings[index])
            }
            expect(after.trace, scenario).toEqual(before.trace)
            expect(after.files, scenario).toEqual(before.files)
            expect(after.directories, scenario).toEqual(before.directories)
            if (
              compatibility &&
              (scenario.startsWith('agent-') ||
                scenario.startsWith('prompt-') ||
                scenario.startsWith('startup-'))
            ) {
              // Compare the entire pulse stream, including the settled position.
              for (let turn = 0; turn < 64; turn++) {
                yield* continuation
              }
              expect(afterTimeline, scenario).toEqual(beforeTimeline)
            }
          }
        }
      })()
  )
})
