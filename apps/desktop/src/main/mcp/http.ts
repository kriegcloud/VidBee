import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { electronLog as log } from '../logging/ElectronLog.driver'
import { authorizeMcp, isMcpAvailable, publishMcpEndpoint, unpublishMcpEndpoint } from './config'
import { createFriendServer, friendClient, readFriend } from './friend-server'
import { createDesktopMcpServer, desktopMcpTools } from './server'

const MAX_BODY_BYTES = 1024 * 1024
const MAX_ACTIVE_REQUESTS = 16
const activeServers = new Set<Server>()
// Server instances change as the SDK attaches transports. Keep the count
// independent of their mutable contents and decrement only once on cleanup.
let activeFriendRequests = 0
const MAX_FRIEND_REQUESTS = 4

/** Return a JSON-RPC transport error without credentials or internal exception details. */
function rejectRequest(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32_000, message } }))
}

/** Bound JSON parsing before the SDK sees a request; drain rejected bodies without buffering. */
function readMcpBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    const timeout = setTimeout(() => reject(new Error('Request timed out')), 15_000)
    request.on('data', (chunk: Buffer) => {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        reject(new Error('Request body too large'))
      } else {
        chunks.push(chunk)
      }
    })
    request.once('end', () => {
      clearTimeout(timeout)
      if (size > MAX_BODY_BYTES) {
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('Invalid JSON'))
      }
    })
    request.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    request.once('aborted', () => {
      clearTimeout(timeout)
      reject(new Error('Request aborted'))
    })
  })
}

/** Handle authenticated stateless Streamable HTTP without sharing protocol request IDs between agents. */
export async function handleMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  friend = false
): Promise<void> {
  response.setHeader('Cache-Control', 'no-store')
  if (!isMcpAvailable()) {
    rejectRequest(response, 503, 'Desktop MCP is disabled or unavailable')
    return
  }
  const authorization = request.headers.authorization
  const client = friend ? await friendClient(authorization) : undefined
  // The peer can leave while the library resolves this credential. Its close
  // event would then precede our listeners and permanently consume a slot.
  if (response.destroyed || response.writableEnded) {
    return
  }
  if (friend ? client === undefined : !authorizeMcp(authorization)) {
    response.setHeader('WWW-Authenticate', 'Bearer realm="VidBeep Desktop MCP"')
    rejectRequest(response, 401, 'Unauthorized')
    return
  }
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    rejectRequest(response, 405, 'Use POST for stateless Streamable HTTP')
    return
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    rejectRequest(response, 415, 'Content-Type must be application/json')
    return
  }
  if (
    activeServers.size >= MAX_ACTIVE_REQUESTS ||
    (friend && activeFriendRequests >= MAX_FRIEND_REQUESTS)
  ) {
    response.setHeader('Retry-After', '1')
    rejectRequest(response, 429, 'Too many concurrent MCP requests')
    return
  }
  const server =
    client === undefined
      ? createDesktopMcpServer()
      : createFriendServer((signal) => readFriend(authorization ?? '', client, signal))
  activeServers.add(server)
  if (friend) {
    activeFriendRequests += 1
  }
  /** Close only this request's protocol instance and release its concurrency slot. */
  const close = () => {
    if (!activeServers.delete(server)) {
      return
    }
    response.removeListener('close', close)
    response.removeListener('finish', close)
    if (friend) {
      activeFriendRequests -= 1
    }
    void server.close().catch((error) => log.warn('MCP request cleanup failed:', error))
  }
  // A keep-alive socket can serve the next read before its connection closes.
  // Release the slot as soon as this response finishes, including on Bun.
  response.once('finish', close)
  response.once('close', close)
  try {
    const body = await readMcpBody(request)
    if (response.destroyed) {
      return
    }
    const authorized = friend
      ? client !== undefined && (await friendClient(authorization)) === client
      : authorizeMcp(authorization)
    if (response.destroyed || response.writableEnded) {
      return
    }
    if (!(activeServers.has(server) && isMcpAvailable() && authorized)) {
      rejectRequest(response, 401, 'MCP access changed while reading the request')
      return
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    await server.connect(transport)
    await transport.handleRequest(request, response, body)
  } catch (error) {
    if (!(response.headersSent || response.destroyed)) {
      const message = error instanceof Error ? error.message : ''
      const status =
        message === 'Request body too large' ? 413 : message === 'Request timed out' ? 408 : 400
      rejectRequest(response, status, status === 413 ? message : 'Invalid MCP request')
    }
    close()
  }
}

/** Attach MCP discovery to the real local API address after it has successfully bound. */
export function startDesktopMcp(host: string, port: number): void {
  publishMcpEndpoint(host, port)
  log.info(
    `Desktop MCP available at http://${host}:${port}/mcp with ${desktopMcpTools.length} tools`
  )
}

/** Abort only MCP requests, leaving Desktop tasks and the user's other connections intact. */
export async function closeMcpRequests(): Promise<void> {
  const servers = [...activeServers]
  activeServers.clear()
  activeFriendRequests = 0
  await Promise.allSettled(servers.map((server) => server.close()))
}

/** Revoke the live endpoint and close protocol connections during application shutdown. */
export async function stopDesktopMcp(): Promise<void> {
  unpublishMcpEndpoint()
  await closeMcpRequests()
}
