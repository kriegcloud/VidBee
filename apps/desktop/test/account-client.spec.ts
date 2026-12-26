import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({ getCookie: vi.fn(), getSession: vi.fn() }))
vi.mock('better-auth/client', () => ({ createAuthClient: () => client }))
vi.mock('@better-auth/electron/client', () => ({ electronClient: vi.fn() }))
vi.mock('@better-auth/electron/storage', () => ({ storage: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: true } }))
vi.mock('../src/main/lib/renderer-csp', () => ({ setupRendererContentSecurityPolicy: vi.fn() }))

import {
  cancelDesktopAiReservation,
  getDesktopAccountUser,
  getDesktopAiCreditSnapshot,
  getDesktopInvitationOverview,
  getDesktopInvitedUsers
} from '../src/main/lib/auth-client'

const request = vi.fn()
vi.stubGlobal('fetch', request)
afterAll(() => vi.unstubAllGlobals())
const failure = (task: Promise<unknown>) =>
  task.then(
    () => 'no error',
    (error: Error) => error.message
  )

describe('Account client', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    client.getCookie.mockReturnValue('session=private-cookie')
  })

  it('names the reason of a failed request and nothing of the request', async () => {
    const cases: [() => void, RegExp][] = [
      [() => request.mockResolvedValue(new Response('private', { status: 401 })), /Sign in again/],
      [() => request.mockResolvedValue(new Response('private', { status: 503 })), /HTTP 503/],
      [() => request.mockRejectedValue(new TypeError('private-cookie')), /could not be reached/],
      [
        () => request.mockRejectedValue(new DOMException('private', 'TimeoutError')),
        /did not answer in time/
      ]
    ]
    for (const [prepare, reason] of cases) {
      prepare()
      for (const call of [getDesktopAiCreditSnapshot, () => cancelDesktopAiReservation('one')]) {
        const message = await failure(call())
        expect(message).toMatch(reason)
        expect(message).not.toContain('private')
      }
    }
  })

  it('refuses list answers without rows', async () => {
    request.mockImplementation(async () => Response.json({ json: null }))
    expect(await failure(getDesktopInvitedUsers())).toContain('invalid')
    expect(await failure(getDesktopInvitationOverview())).toContain('invalid')
  })

  it('reads the profile only while a sign-in is stored', async () => {
    client.getCookie.mockReturnValueOnce('')
    expect(await getDesktopAccountUser()).toBeNull()
    expect(client.getSession).not.toHaveBeenCalled()

    const user = { id: 'one', name: 'Mara Quill', email: 'mara@example.org' }
    client.getSession
      .mockResolvedValueOnce({ data: { user: { ...user, token: 'private' } }, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { status: 500 } })
      .mockRejectedValueOnce(new TypeError('private-cookie'))
    expect(await getDesktopAccountUser()).toEqual({ ...user, image: null })
    expect(await getDesktopAccountUser()).toBeNull()
    expect(await failure(getDesktopAccountUser())).toContain('HTTP 500')
    expect(await failure(getDesktopAccountUser())).toContain('could not be reached')
  })
})
