import { expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import { localVideosHandlers } from '../../src/main/ipc/LocalVideosRpc.layer.js'
import {
  onlyFansRecovery,
  resumeDownloadGroups
} from '../../src/renderer/src/runtime/DownloadGroupsClient.entry.js'
import { localVideosClient } from '../../src/renderer/src/runtime/LocalVideosClient.entry.js'
import {
  bindPartyDocument,
  isPartyClientAvailable,
  partyClient
} from '../../src/renderer/src/runtime/PartyClient.entry.js'
import {
  DesktopPartiesRpcs,
  DesktopTranscriptRpcs,
  TranscriptCapabilityRpcs
} from '../../src/shared/Desktop.rpc.js'
import { DesktopOperationError } from '../../src/shared/DesktopOperation.errors.js'
import { DownloadGroupsRpcs } from '../../src/shared/DownloadGroups.rpc.js'
import { LocalVideosRpcs } from '../../src/shared/LocalVideos.rpc.js'
import { PartyFailure } from '../../src/shared/Parties.model.js'
import { PartyRpcs } from '../../src/shared/Parties.rpc.js'
import { SubscriptionRpcs } from '../../src/shared/subscriptions/Subscription.rpc.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'
import { makeMergedTransport } from '../RendererI4MergedTransportTest.entry.js'

// Supply the existing groups for startup auditing. A test calling any of
// these fixture handlers fails unless it supplied an explicit implementation.
const handlers = (group, overrides = {}) =>
  group.toLayer(
    Object.fromEntries(
      Array.from(group.requests.keys(), (tag) => [
        tag,
        overrides[tag] ?? (() => Effect.die(new Error(`Unexpected fixture call: ${tag}`)))
      ])
    )
  )

const transcriptMounts = {
  subscriptions: () => handlers(SubscriptionRpcs),
  transcript: () => handlers(TranscriptCapabilityRpcs)
}
const partyTags = [...PartyRpcs.requests.keys()]
// The outer production mount also carries the commands for groups of downloads and the video files.
const OuterRpcs = PartyRpcs.merge(DownloadGroupsRpcs, LocalVideosRpcs)
const outerTags = [...OuterRpcs.requests.keys()]

it('mounts the W1 procedures only in the outer production group', () => {
  expect(partyTags).toEqual(
    expect.arrayContaining([
      'Parties.Status',
      'Parties.Create',
      'Parties.Rename',
      'Parties.Find',
      'Parties.Get'
    ])
  )
  expect([...DesktopPartiesRpcs.requests.keys()].sort()).toEqual(
    [...DesktopTranscriptRpcs.requests.keys(), ...outerTags].sort()
  )
})

it.effect('rejects a production mount whose Parties handlers are missing', () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.scoped(
        makeMergedTransport('visible', undefined, { ...transcriptMounts, parties: Layer.empty })
      )
    )
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
      message: expect.stringMatching(/^Missing capability handler: Parties\./)
    })
  })
)

it.effect(
  'returns native successes and typed unavailable-store failures through the shared client',
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const emptyPage = { rows: [], total: 0, next: null, revision: 0, partial: false }
        const fixture = yield* makeMergedTransport('visible', undefined, {
          ...transcriptMounts,
          parties: handlers(OuterRpcs, {
            'Parties.Status': () => Effect.fail(PartyFailure.make({ code: 'unavailable' })),
            'Parties.Find': () => Effect.succeed(emptyPage)
          })
        })
        const release = bindPartyDocument(fixture.document)
        yield* Effect.addFinalizer(() => Effect.sync(release))
        expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
        const client = yield* fromPromise(partyClient)
        expect(Object.keys(client).sort()).toEqual([...partyTags].sort())
        yield* fromPromise(() =>
          expect(client['Parties.Status']({})).rejects.toMatchObject({
            _tag: 'PartyFailure',
            code: 'unavailable'
          })
        )
        expect(yield* fromPromise(() => client['Parties.Find']({ search: 'fixture' }))).toEqual(
          emptyPage
        )
        expect(
          yield* fromPromise(() => fixture.runFoundation(fixture.document.calls.app.getPlatform))
        ).toBe('linux')
        expect(fixture.counters().connections).toBe(1)
        const requests = fixture.inputs.filter(({ message }) => partyTags.includes(message.tag))
        expect(requests).toHaveLength(2)
        expect(requests[0].client).toBe(requests[1].client)
      })
    )
)

it.effect('keeps the reduced mount available without a Parties handshake or request', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible')
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      yield* fromPromise(() =>
        expect(partyClient()).rejects.toMatchObject({ reason: 'UnknownProcedure' })
      )
      expect(
        yield* fromPromise(() => fixture.runFoundation(fixture.document.calls.app.getPlatform))
      ).toBe('linux')
      expect(fixture.inputs.some(({ message }) => partyTags.includes(message.tag))).toBe(false)
      expect(fixture.counters().connections).toBe(1)
    })
  )
)

it.effect('shares a successful Parties acquisition until that document binding is released', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs)
      })
      let attempts = 0
      const document = {
        ...fixture.document,
        capabilityGraph: Effect.suspend(() => {
          attempts++
          return attempts === 1 ? Effect.fail('initial failure') : fixture.document.capabilityGraph
        })
      }
      const release = bindPartyDocument(document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(attempts).toBe(0)
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      yield* fromPromise(() => Promise.all(Array.from({ length: 32 }, () => partyClient())))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
      expect(attempts).toBe(2)
      const releaseNext = bindPartyDocument(document)
      yield* Effect.addFinalizer(() => Effect.sync(releaseNext))
      release()
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(true)
      expect(attempts).toBe(3)
      releaseNext()
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
    })
  )
)

it.effect('denies a forged capture call even with Parties mounted', () =>
  Effect.scoped(
    Effect.gen(function* () {
      let calls = 0
      const fixture = yield* makeMergedTransport('capture', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs, {
          'Parties.Status': () =>
            Effect.sync(() => {
              calls++
            })
        })
      })
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(isPartyClientAvailable)).toBe(false)
      const exit = yield* Effect.exit(fixture.graph.capabilities.client['Parties.Status']({}))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(fixture.inputs.some(({ message }) => message.tag === 'Parties.Status')).toBe(true)
      expect(calls).toBe(0)
    })
  )
)

it.effect('resumes groups of downloads through the bound document', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const request = { cause: 'browser-check', groups: ['batch:vsco-1', 'batch:vsco-2'] }
      const received = []
      const fixture = yield* makeMergedTransport('visible', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs, {
          'DownloadGroups.OnlyFansRecovery': ({ itemIds, action }) =>
            Effect.succeed({
              checking: false,
              files: [{ id: '1', state: 'missing' }],
              requests: [
                {
                  id: 'pending',
                  action,
                  itemIds,
                  phase: 'waiting',
                  queued: 0,
                  skipped: [],
                  failed: []
                }
              ]
            }),
          'DownloadGroups.Resume': (payload) =>
            Effect.sync(() => {
              received.push(payload)
              return { resumed: 3 }
            })
        })
      })
      yield* fromPromise(() =>
        expect(resumeDownloadGroups(request)).rejects.toMatchObject({ reason: 'Disconnected' })
      )
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      expect(yield* fromPromise(() => resumeDownloadGroups(request))).toEqual({ resumed: 3 })
      expect(received).toEqual([request])
      const selection = { url: 'https://onlyfans.com/example', action: 'restore', itemIds: ['1'] }
      expect(yield* fromPromise(() => onlyFansRecovery(selection))).toMatchObject({
        files: [{ id: '1', state: 'missing' }],
        requests: [{ action: 'restore', itemIds: ['1'], phase: 'waiting' }]
      })
    })
  )
)

it.effect('sends no resume when the mount has no commands for groups of downloads', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport('visible')
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      yield* fromPromise(() =>
        expect(
          resumeDownloadGroups({ cause: 'cookies', groups: ['batch:one'] })
        ).rejects.toMatchObject({ reason: 'UnknownProcedure' })
      )
      expect(fixture.inputs.some(({ message }) => outerTags.includes(message.tag))).toBe(false)
    })
  )
)

const folder = { _tag: 'Folder', path: '/videos', recursive: false }
const revision = { path: '/videos/a #1.mp4', size: 20, mtimeMs: 1_766_730_000_123.25 }
// For each operation the argument that the window gives and the answer that it gets back.
const localVideoCalls = {
  addToLibrary: ['/videos/a.mp4', { downloadId: 'imported', created: true }],
  list: [
    folder,
    {
      name: 'videos',
      videos: [
        {
          ...revision,
          name: 'a #1.mp4',
          folder: '',
          library: { downloadId: 'known', transcript: true }
        }
      ],
      folders: 1,
      linkedFolders: 1,
      otherVideos: 2,
      unreadable: 0,
      truncated: false
    }
  ],
  open: [{ source: folder, play: revision.path, newWindow: true }, undefined],
  poster: ['/videos/b.mp4', null],
  probe: [
    [revision, { ...revision, path: '/videos/broken.mp4' }],
    [
      {
        _tag: 'Known',
        path: revision.path,
        width: 1920,
        height: 1080,
        durationMs: 4000,
        videoCodec: 'h264',
        audioCodec: null
      },
      { _tag: 'Unreadable', path: '/videos/broken.mp4' }
    ]
  ],
  saveTranscript: [{ downloadId: 'known', video: revision }, '/videos/a #1.txt'],
  showTranscript: ['known', undefined],
  transcribe: [['/videos/a.mp4', '/videos/b.mp4'], undefined],
  trash: [
    [revision, { ...revision, path: '/videos/gone.mp4' }],
    { trashed: [revision.path], failed: [{ path: '/videos/gone.mp4', reason: 'missing' }] }
  ]
}
const localVideosTransport = Effect.fnUntraced(function* (answer) {
  const fixture = yield* makeMergedTransport('visible', undefined, {
    ...transcriptMounts,
    parties: Layer.mergeAll(
      handlers(PartyRpcs),
      handlers(DownloadGroupsRpcs),
      localVideosHandlers(
        Object.fromEntries(
          Object.keys(localVideoCalls).map((name) => [name, (argument) => answer(name, argument)])
        )
      )
    )
  })
  const release = bindPartyDocument(fixture.document)
  yield* Effect.addFinalizer(() => Effect.sync(release))
})

it.effect('brings each request about video files to its operation and the answer back', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const received = []
      yield* localVideosTransport((name, argument) =>
        Effect.sync(() => {
          received.push([name, argument])
          return localVideoCalls[name][1]
        })
      )
      expect(Object.keys(localVideosClient).sort()).toEqual(Object.keys(localVideoCalls))
      expect(Object.keys(localVideoCalls)).toHaveLength(LocalVideosRpcs.requests.size)
      for (const [name, [argument, answer]] of Object.entries(localVideoCalls)) {
        expect(yield* fromPromise(() => localVideosClient[name](argument))).toEqual(answer)
        expect(received.splice(0)).toEqual([[name, argument]])
      }
    })
  )
)

it.effect('gives the window the reason why an operation on video files failed', () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* localVideosTransport((name) =>
        Effect.fail(
          DesktopOperationError.make({ operation: name, message: `${name}: the drive is gone` })
        )
      )
      for (const [name, [argument]] of Object.entries(localVideoCalls)) {
        const error = yield* fromPromise(() =>
          localVideosClient[name](argument).then(
            () => undefined,
            (reason) => reason
          )
        )
        expect(error).toBeInstanceOf(DesktopOperationError)
        expect(error).toMatchObject({ operation: name, message: `${name}: the drive is gone` })
      }
    })
  )
)

it.effect('carries the questions of a source review and the rows that take an answer back', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const question = {
        key: 'question',
        version: '1-1-1',
        cause: 'account',
        site: 'x',
        account: 'quartz_demo',
        listing: 'media',
        owner: 'quartz_demo',
        evidence: 'subscription',
        files: 1,
        matches: 1,
        samples: [{ id: 'item', kind: 'image', path: '/fixture/a.jpg' }]
      }
      const asked = {
        rows: [],
        total: 1,
        next: null,
        revision: 1,
        partial: false,
        questions: [question]
      }
      const result = {
        revision: 2,
        changed: ['match'],
        skipped: [],
        conflicted: [],
        undo: [{ id: 'match', version: 2 }]
      }
      const answer = {
        partyId: 'p',
        action: 'attach',
        question: { key: 'question', version: '1-1-1', except: ['other'] }
      }
      const received = []
      const fixture = yield* makeMergedTransport('visible', undefined, {
        ...transcriptMounts,
        parties: handlers(OuterRpcs, {
          'Parties.Sources': () => Effect.succeed(asked),
          'Parties.ResolveSources': (input) => {
            received.push(input)
            return Effect.succeed(result)
          }
        })
      })
      const release = bindPartyDocument(fixture.document)
      yield* Effect.addFinalizer(() => Effect.sync(release))
      const client = yield* fromPromise(partyClient)
      expect(
        yield* fromPromise(() => client['Parties.Sources']({ partyId: 'p', questions: true }))
      ).toEqual(asked)
      expect(yield* fromPromise(() => client['Parties.ResolveSources'](answer))).toEqual(result)
      expect(received).toEqual([answer])
    })
  )
)
