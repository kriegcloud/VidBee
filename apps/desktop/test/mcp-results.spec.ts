import { it } from '@effect/vitest'
import { describe, expect } from 'vitest'
import { McpImageResult, mcpResourceText, mcpToolResult } from '../src/main/mcp/tool'

const signedIn = 'https://alice:s3cret@media.example/clip.mp4?token=1'
const clean = 'https://media.example/clip.mp4?token=1'

describe('MCP results', () => {
  it('returns no user name or password of an address at any depth', () => {
    const output = {
      url: signedIn,
      children: [{ url: signedIn, log: `One ${signedIn}\nand a@b.example` }],
      byUrl: { [signedIn]: true },
      at: new Date(0),
      size: 3,
      left: undefined,
      none: null
    }
    const expected = {
      url: clean,
      children: [{ url: clean, log: `One ${clean}\nand a@b.example` }],
      byUrl: { [clean]: true },
      at: '1970-01-01T00:00:00.000Z',
      size: 3,
      none: null
    }
    const answer = mcpToolResult(output)
    expect(answer.structuredContent).toEqual({ result: expected })
    expect(answer.content).toEqual([{ type: 'text', text: JSON.stringify({ result: expected }) }])
    expect(mcpResourceText(output)).toBe(JSON.stringify(expected))
    expect(output.url).toBe(signedIn)
  })

  it('keeps pictures out of the JSON and answers nothing with null', () => {
    const answer = mcpToolResult(
      new McpImageResult({ source: signedIn }, ['data:image/png;base64,AAAA'])
    )
    expect(answer.structuredContent).toEqual({ result: { source: clean } })
    expect(answer.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: 'AAAA' })
    expect(mcpToolResult(undefined).structuredContent).toEqual({ result: null })
    expect(mcpResourceText(undefined)).toBe('null')
  })
})
