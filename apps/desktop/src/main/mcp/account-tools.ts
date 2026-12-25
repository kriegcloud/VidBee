import { BrowserWindow } from 'electron'
import { z } from 'zod'
import type { DesktopAiCreditSnapshot, DesktopAiReservation } from '../../shared/types/auth'
import {
  cancelDesktopAiReservation,
  getDesktopAccountUser,
  getDesktopAiCreditHistory,
  getDesktopAiCreditSnapshot,
  getDesktopGiftedCreditRecords,
  getDesktopInvitationOverview,
  getDesktopInvitedUsers,
  hasDesktopSignIn
} from '../lib/auth-client'
import { recordDesktopEvent } from '../lib/legacy/DesktopEventLog.entry'
import { defineMcpTool } from './tool'

const remoteRead = { readOnlyHint: true, idempotentHint: true, openWorldHint: true }
const signInHint =
  'The user signs in under Settings, Account. No tool can do this. Try again after that.'
const buyHint =
  'No AI credits are left. The user can buy more in the browser from Settings, Account. No tool can buy them.'

/** Refuse before any request, so that a missing sign-in never looks like a network error. */
function requireSignIn(signal: AbortSignal): void {
  signal.throwIfAborted()
  if (!hasDesktopSignIn()) {
    throw new Error(`Nobody is signed in to a VidBeep account. ${signInHint}`)
  }
}

/** The state in which the account panel offers the cancel button. */
const canCancel = (row: DesktopAiReservation): boolean =>
  row.status === 'reserved' && !row.recoveryStoppedAt

function creditAnswer({ credits, reservations }: DesktopAiCreditSnapshot) {
  return {
    ...credits,
    reservations: reservations.map((row) => ({ ...row, canCancel: canCancel(row) })),
    ...(credits.remainingCredits > 0 ? {} : { hint: buyHint })
  }
}

/** Tell agents, and refresh the credits of open windows without taking the user to another page. */
function announceTaskChange(): void {
  recordDesktopEvent({ kind: 'creditsChanged' })
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send('account:tasks-changed')
    }
  }
}

/** Pass on what the account panel shows, never the pictures or other fields of the server. */
async function readInvitations(section: string, cursor: string | undefined) {
  if (section === 'overview') {
    if (cursor !== undefined) {
      throw new Error('cursor belongs to section invited_people or gifted_credits.')
    }
    const { code, inviteUrl, invitedUsers, earnedCredits } = await getDesktopInvitationOverview()
    return { code, inviteUrl, invitedUsers, earnedCredits }
  }
  if (section === 'invited_people') {
    const { items, nextCursor } = await getDesktopInvitedUsers(cursor)
    return {
      items: items.map(({ name, createdAt, rewardCredits }) => ({
        name,
        createdAt,
        rewardCredits
      })),
      nextCursor
    }
  }
  const { items, nextCursor } = await getDesktopGiftedCreditRecords(cursor)
  return {
    items: items.map(({ reason, relatedUser, createdAt, expiresAt, credits }) => ({
      reason,
      relatedName: relatedUser?.name ?? null,
      createdAt,
      expiresAt,
      credits
    })),
    nextCursor
  }
}

/** Offer the account page. Signing in or out and buying credits stay with the user. */
export function createMcpAccountTools() {
  return [
    defineMcpTool(
      'get_account',
      'Read whether the user is signed in to a VidBeep account, and the name and e-mail address of it. Cloud transcription and VidBeep Cloud AI need an account; downloads, local transcripts and own AI providers do not. Signing in and out is done by the user under Settings, Account. Asks the account server.',
      z.object({}),
      async (_, signal) => {
        signal.throwIfAborted()
        const user = await getDesktopAccountUser()
        return user
          ? { signedIn: true, name: user.name, email: user.email }
          : { signedIn: false, hint: signInHint }
      },
      remoteRead
    ),
    defineMcpTool(
      'get_ai_credits',
      'Read the AI credits of the signed-in account, which pay for Cloud transcription and AI skills on VidBeep Cloud. Returns remainingCredits, usedCredits, reservedCredits (held for running tasks), reconcilingCredits (reserved, usage under review), expiringSoonCredits (within one month), interruptedCredits (charged for interrupted tasks, part of used), bySource with granted (gifts) and purchased, and the reservations: the running Cloud tasks with requestId, label, amount and times in milliseconds. End a reservation with canCancel=true through cancel_ai_credit_reservation; its credits return by themselves when the task ends. See list_ai_credit_history for past charges.',
      z.object({}),
      async (_, signal) => {
        requireSignIn(signal)
        return creditAnswer(await getDesktopAiCreditSnapshot())
      },
      remoteRead
    ),
    defineMcpTool(
      'list_ai_credit_history',
      'List past Cloud tasks of the signed-in account, newest first, up to 50 per page: label, feature, status (anything but completed was interrupted), charged and refunded credits, model and tokens. For the next page pass the returned nextCursor unchanged as cursor; null means the end. The current balance is in get_ai_credits.',
      z.object({
        cursor: z
          .object({ at: z.number().int().nonnegative(), id: z.string().min(1).max(256) })
          .strict()
          .optional()
          .describe('nextCursor of the page before. Leave it out for the first page.')
      }),
      async ({ cursor }, signal) => {
        requireSignIn(signal)
        const { items, nextCursor } = await getDesktopAiCreditHistory(cursor)
        return {
          items: items.map((row) => ({
            requestId: row.requestId,
            createdAt: row.createdAt,
            taskLabel: row.taskLabel,
            feature: row.feature,
            status: row.status,
            credits: row.credits,
            refundedCredits: row.refundedCredits,
            basis: row.basis,
            model: row.model,
            inputTokens: row.inputTokens,
            outputTokens: row.outputTokens
          })),
          nextCursor
        }
      },
      remoteRead
    ),
    defineMcpTool(
      'cancel_ai_credit_reservation',
      'Cancel one running Cloud task of the signed-in account and release its reserved credits. This stops the task itself: its result is lost, and work that was already done can still be charged. Take requestId from a reservation with canCancel=true in get_ai_credits, ask the user, and pass confirm=true. Reservations under review cannot be cancelled; they end by themselves. Returns the credits after the cancellation.',
      z.object({
        requestId: z.string().trim().min(1).max(128),
        confirm: z.literal(true).describe('Confirms that the Cloud task is stopped.')
      }),
      async ({ requestId }, signal) => {
        requireSignIn(signal)
        const { reservations } = await getDesktopAiCreditSnapshot()
        const reservation = reservations.find((row) => row.requestId === requestId)
        if (!reservation) {
          throw new Error(
            'No running Cloud task has this requestId. It may have ended. Read get_ai_credits again.'
          )
        }
        if (!canCancel(reservation)) {
          throw new Error(
            'The usage of this task is under review, so it cannot be cancelled. The credits it did not use are released after the review. Read get_ai_credits later.'
          )
        }
        signal.throwIfAborted()
        await cancelDesktopAiReservation(requestId)
        announceTaskChange()
        const credits = await getDesktopAiCreditSnapshot().then(creditAnswer, () => ({
          hint: 'The new balance could not be read. Call get_ai_credits.'
        }))
        return { cancelled: true, requestId, taskLabel: reservation.taskLabel, credits }
      },
      { destructiveHint: true, openWorldHint: true }
    ),
    defineMcpTool(
      'get_invitations',
      'Read the invitations of the signed-in account. overview: the code, the link to share with a new user, how many people joined and the credits earned. invited_people: name, date and reward of each person who joined. gifted_credits: each gift with its reason (welcome, invite_inviter, invite_invitee or admin), the name of the other person, date, expiry and credits. The lists have 20 entries per page. This sends no invitation: the user shares the link.',
      z.object({
        section: z.enum(['overview', 'invited_people', 'gifted_credits']).default('overview'),
        cursor: z
          .string()
          .min(1)
          .max(4096)
          .optional()
          .describe('nextCursor of the page before, with the same section.')
      }),
      ({ section, cursor }, signal) => {
        requireSignIn(signal)
        return readInvitations(section, cursor)
      },
      remoteRead
    )
  ]
}
