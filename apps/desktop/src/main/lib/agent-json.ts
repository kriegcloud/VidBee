import { removeSignIns } from '@vidbee/task-queue-legacy'

/**
 * Write a value as JSON for an agent. No address in it keeps its user name and password, because
 * an agent can pass on what it reads. The app itself keeps the full address and downloads with it.
 */
export const agentJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'string') {
      return removeSignIns(item)
    }
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return item
    }
    return Object.fromEntries(
      Object.entries(item).map(([key, entry]) => [removeSignIns(key), entry])
    )
  })
