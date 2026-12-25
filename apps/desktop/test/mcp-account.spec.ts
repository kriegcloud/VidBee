import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountService } from '../src/main/ipc/services/account-service'
import { createMcpAccountTools } from '../src/main/mcp/account-tools'
import { mcpToolResult } from '../src/main/mcp/tool'

const account = vi.hoisted(() => ({
  hasDesktopSignIn: vi.fn(),
  getDesktopAccountUser: vi.fn(),
  getDesktopAiCreditSnapshot: vi.fn(),
  getDesktopAiCreditHistory: vi.fn(),
  cancelDesktopAiReservation: vi.fn(),
  getDesktopInvitationOverview: vi.fn(),
  getDesktopInvitedUsers: vi.fn(),
  getDesktopGiftedCreditRecords: vi.fn()
}))
const send = vi.hoisted(() => vi.fn())
const recordDesktopEvent = vi.hoisted(() => vi.fn())
vi.mock('../src/main/lib/auth-client', () => account)
vi.mock('../src/main/lib/legacy/DesktopEventLog.entry', () => ({ recordDesktopEvent }))
vi.mock('electron-ipc-decorator', () => ({
  IpcMethod: () => () => undefined,
  IpcService: class {}
}))
vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { send } },
      { isDestroyed: () => true, webContents: { send } }
    ]
  }
}))

const tools = createMcpAccountTools()
const invoke = async (name: string, input: unknown, signal = new AbortController().signal) => {
  const tool = tools.find((candidate) => candidate.definition.name === name)
  if (!tool) {
    throw new Error('Missing account tool')
  }
  return await tool.execute(input, signal)
}
/** The text an agent really gets. */
const answer = async (name: string, input: unknown) =>
  JSON.stringify(mcpToolResult(await invoke(name, input)))

const reservation = (requestId: string, change: object = {}) => ({
  requestId,
  status: 'reserved',
  taskLabel: 'Summary',
  createdAt: 1,
  deadlineAt: 2,
  expiresAt: 3,
  lastHeartbeatAt: 4,
  lastProgressAt: 5,
  reservedCredits: 40,
  ...change
})
const bucket = {
  quotaCredits: 100,
  remainingCredits: 60,
  reservedCredits: 40,
  usedCredits: 0,
  expiringSoonCredits: 10
}
const snapshot = (remainingCredits = 60) => ({
  credits: {
    ...bucket,
    remainingCredits,
    byFeature: { prompt: 0, transcription: 0 },
    bySource: { granted: bucket, purchased: bucket }
  },
  reservations: [
    reservation('running'),
    reservation('settling', { status: 'reconciling' }),
    reservation('stopped', { recoveryStoppedAt: 6 })
  ]
})

describe('MCP account', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    account.hasDesktopSignIn.mockReturnValue(true)
    account.getDesktopAiCreditSnapshot.mockResolvedValue(snapshot())
  })

  it('names the account without its picture and ID', async () => {
    account.getDesktopAccountUser.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'private-id',
      image: 'https://pictures.example/private-picture',
      name: 'Mara Quill',
      email: 'mara@example.org'
    })
    expect(await invoke('get_account', {})).toEqual({
      signedIn: false,
      hint: expect.stringContaining('Settings, Account')
    })
    expect(await invoke('get_account', {})).toEqual({
      signedIn: true,
      name: 'Mara Quill',
      email: 'mara@example.org'
    })
  })

  it('tells the user to sign in before it asks the server', async () => {
    account.hasDesktopSignIn.mockReturnValue(false)
    for (const [name, input] of [
      ['get_ai_credits', {}],
      ['list_ai_credit_history', {}],
      ['cancel_ai_credit_reservation', { requestId: 'running', confirm: true }],
      ['get_invitations', {}]
    ] as const) {
      await expect(invoke(name, input), name).rejects.toThrow('Settings, Account')
    }
    for (const [name, call] of Object.entries(account)) {
      expect(call, name).toHaveBeenCalledTimes(name === 'hasDesktopSignIn' ? 4 : 0)
    }
  })

  it('shows the balance by source and marks what the window can cancel', async () => {
    const credits = await invoke('get_ai_credits', {})
    expect(credits).toMatchObject({
      remainingCredits: 60,
      reservedCredits: 40,
      expiringSoonCredits: 10,
      bySource: { granted: bucket, purchased: bucket },
      reservations: [
        { requestId: 'running', canCancel: true },
        { requestId: 'settling', canCancel: false },
        { requestId: 'stopped', canCancel: false }
      ]
    })
    expect(credits).not.toHaveProperty('hint')
    account.getDesktopAiCreditSnapshot.mockResolvedValueOnce(snapshot(0))
    expect(await invoke('get_ai_credits', {})).toMatchObject({
      hint: expect.stringMatching(/buy more in the browser from Settings, Account/)
    })
  })

  it('pages the history with the cursor of the server and drops unknown fields', async () => {
    const nextCursor = { at: 7, id: 'receipt' }
    account.getDesktopAiCreditHistory.mockResolvedValue({
      items: [{ id: 'receipt', requestId: 'one', credits: 5, providerKey: 'private' }],
      nextCursor
    })
    expect(await invoke('list_ai_credit_history', { cursor: nextCursor })).toMatchObject({
      items: [{ requestId: 'one', credits: 5 }],
      nextCursor
    })
    expect(account.getDesktopAiCreditHistory).toHaveBeenCalledExactlyOnceWith(nextCursor)
    expect(await answer('list_ai_credit_history', {})).not.toContain('private')
    await expect(invoke('list_ai_credit_history', { cursor: 'receipt' })).rejects.toThrow()
  })

  it('cancels only a confirmed task that the window can cancel, then tells the window and agents', async () => {
    const cancel = (requestId: string, confirm: unknown = true) =>
      invoke('cancel_ai_credit_reservation', { requestId, confirm })
    await expect(cancel('running', false)).rejects.toThrow()
    await expect(cancel('unknown')).rejects.toThrow('get_ai_credits')
    await expect(cancel('settling')).rejects.toThrow('under review')
    await expect(cancel('stopped')).rejects.toThrow('under review')
    account.cancelDesktopAiReservation.mockRejectedValueOnce(new Error('offline'))
    await expect(cancel('running')).rejects.toThrow('offline')
    expect(send).not.toHaveBeenCalled()
    expect(recordDesktopEvent).not.toHaveBeenCalled()

    account.cancelDesktopAiReservation.mockClear()
    expect(await cancel('running')).toMatchObject({
      cancelled: true,
      requestId: 'running',
      taskLabel: 'Summary',
      credits: { remainingCredits: 60 }
    })
    expect(account.cancelDesktopAiReservation).toHaveBeenCalledExactlyOnceWith('running')
    expect(send).toHaveBeenCalledExactlyOnceWith('account:tasks-changed')
    expect(recordDesktopEvent).toHaveBeenCalledExactlyOnceWith({ kind: 'creditsChanged' })
  })

  it('tells agents about a cancellation in the window only when it succeeds', async () => {
    const cancel = () => new AccountService().cancelAiReservation({} as never, 'running')
    account.cancelDesktopAiReservation.mockRejectedValueOnce(new Error('offline'))
    await expect(cancel()).rejects.toThrow('offline')
    expect(recordDesktopEvent).not.toHaveBeenCalled()
    await cancel()
    expect(account.cancelDesktopAiReservation).toHaveBeenLastCalledWith('running')
    expect(recordDesktopEvent).toHaveBeenCalledExactlyOnceWith({ kind: 'creditsChanged' })
  })

  it('reports a finished cancellation even when the new balance cannot be read', async () => {
    account.getDesktopAiCreditSnapshot
      .mockResolvedValueOnce(snapshot())
      .mockRejectedValueOnce(new Error('offline'))
    expect(
      await invoke('cancel_ai_credit_reservation', { requestId: 'running', confirm: true })
    ).toMatchObject({
      cancelled: true,
      credits: { hint: expect.stringContaining('get_ai_credits') }
    })
  })

  it('shows invitations by name only', async () => {
    account.getDesktopInvitationOverview.mockResolvedValue({
      code: 'QUILL',
      inviteUrl: 'https://join.example/QUILL',
      invitedUsers: 2,
      earnedCredits: 40,
      ownerId: 'private'
    })
    expect(await invoke('get_invitations', {})).toEqual({
      code: 'QUILL',
      inviteUrl: 'https://join.example/QUILL',
      invitedUsers: 2,
      earnedCredits: 40
    })
    await expect(invoke('get_invitations', { cursor: 'next' })).rejects.toThrow('section')

    account.getDesktopInvitedUsers.mockResolvedValue({
      items: [
        { id: 'private', image: 'private', name: 'Ilse Brandt', createdAt: 1, rewardCredits: 20 }
      ],
      nextCursor: 'later'
    })
    expect(await invoke('get_invitations', { section: 'invited_people', cursor: 'next' })).toEqual({
      items: [{ name: 'Ilse Brandt', createdAt: 1, rewardCredits: 20 }],
      nextCursor: 'later'
    })
    expect(account.getDesktopInvitedUsers).toHaveBeenCalledExactlyOnceWith('next')

    const gift = { id: 'private', createdAt: 1, expiresAt: 2, credits: 20 }
    account.getDesktopGiftedCreditRecords.mockResolvedValue({
      items: [
        {
          ...gift,
          reason: 'invite_inviter',
          relatedUser: { name: 'Ilse Brandt', image: 'private' }
        },
        { ...gift, reason: 'welcome', relatedUser: null }
      ],
      nextCursor: null
    })
    const gifts = await answer('get_invitations', { section: 'gifted_credits' })
    expect(gifts).toContain('Ilse Brandt')
    expect(gifts).toContain('welcome')
    expect(gifts).not.toContain('private')
  })

  it('declares only the cancellation as a change', () => {
    for (const { definition } of tools) {
      const cancels = definition.name === 'cancel_ai_credit_reservation'
      expect(definition.annotations, definition.name).toMatchObject({
        readOnlyHint: !cancels,
        destructiveHint: cancels,
        openWorldHint: true
      })
    }
  })
})
