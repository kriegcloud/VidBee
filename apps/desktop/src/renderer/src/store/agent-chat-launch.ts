import * as HashMap from 'effect/HashMap'
import { atom } from 'jotai'

/** A one-time editable draft handed from skill management to a new standalone chat. */
export const agentChatLaunchDraftAtom = atom<string | null>(null)

/** Unsent composer text per conversation, kept for this session while the chat is not mounted. */
export const agentChatDraftsAtom = atom(HashMap.empty<string, string>())
