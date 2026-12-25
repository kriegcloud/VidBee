import type { TaskQueueEvent } from '@vidbee/task-queue-legacy'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import type { AgentRunEvent } from '../../../shared/agent-chat'
import {
  AgentMoment,
  type DesktopChange,
  type DesktopEventPage,
  type DesktopEventsRequest
} from '../../../shared/DesktopEvents.model'
import { scopedLoggers } from '../../utils/logger'
import { layer } from '../events/DesktopEventLog.layer'
import { DesktopEventLog } from '../events/DesktopEventLog.service'

const log = Context.get(Effect.runSync(Effect.scoped(Layer.build(layer))), DesktopEventLog)
const isAgentMoment = S.is(AgentMoment)
const activeStatuses = ['running', 'processing']

/**
 * Remember a change for agents. It only touches memory and never throws, so the action that reports it goes on in
 * any case.
 */
export const recordDesktopEvent = (change: DesktopChange): void => {
  try {
    Effect.runSync(log.publish(change))
  } catch {
    // The error would repeat the refused content, which does not belong in the log file either.
    scopedLoggers.system.warn('An event for agents was left out:', change.kind)
  }
}

/** Read the changes after a cursor. */
export const readDesktopEvents = (request: DesktopEventsRequest): Promise<DesktopEventPage> =>
  Effect.runPromise(log.read(request))

interface DesktopEventSources {
  readonly agent: (listener: (event: AgentRunEvent) => void) => () => void
  readonly aiSettings: (listener: () => void) => () => void
  readonly queue: (listener: (event: TaskQueueEvent) => void) => () => void
}

/** Record what the queue, the conversations and the AI settings announce by themselves. */
export const startDesktopEventLog = (sources: DesktopEventSources): (() => void) => {
  const stops = [
    sources.queue((event) => {
      if (event.type === 'task-removed') {
        recordDesktopEvent({ kind: 'taskRemoved', taskId: event.taskId })
      } else if (
        event.type === 'transition' &&
        // A download can move between these two many times, and both mean that it is under way.
        !(activeStatuses.includes(event.to) && activeStatuses.includes(event.from ?? ''))
      ) {
        recordDesktopEvent({
          kind: 'taskChanged',
          taskId: event.taskId,
          from: event.from,
          to: event.to
        })
      }
    }),
    sources.agent(({ threadId, runId, type }) => {
      if (isAgentMoment(type)) {
        recordDesktopEvent({ kind: 'agentChanged', threadId, runId, moment: type })
      }
    }),
    sources.aiSettings(() => recordDesktopEvent({ kind: 'aiSettingsChanged' }))
  ]
  return () => {
    for (const stop of stops) {
      stop()
    }
  }
}
