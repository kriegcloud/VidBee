import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync, readlinkSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Every coding agent must get the same skills, instructions and MCP servers from this repository.
const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const json = (path) => JSON.parse(read(path))
const urls = (servers) => Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, server.url]))
const toml = (path) => {
  const tables = [...read(path).matchAll(/^\[mcp_servers\.([^\]]+)\]$/gm)]
  const servers = [...read(path).matchAll(/^\[mcp_servers\.([^\]]+)\]\nurl = "([^"]+)"$/gm)]
  assert.equal(servers.length, tables.length, `${path}: put the url directly below each server's table header`)
  return Object.fromEntries(servers.map(([, name, url]) => [name, url]))
}

test('skills live only in .agents/skills, and Claude Code reads that folder through a link', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: fileURLToPath(root), encoding: 'utf8'
  }).split('\0')
  const elsewhere = tracked.filter((path) => /^\.[^/]+\/skills(\/|$)/.test(path) && !path.startsWith('.agents/skills/'))
  assert.deepEqual(elsewhere, ['.claude/skills'])
  assert.equal(readlinkSync(new URL('.claude/skills', root)), '../.agents/skills')
})

test('Claude Code reads the shared instructions', () => {
  assert.equal(read('.claude/CLAUDE.md').trim(), '@../AGENTS.md')
})

test('every harness file configures the same MCP servers', () => {
  const shared = urls(json('.mcp.json').mcpServers)
  const harnesses = {
    '.codex/config.toml': toml('.codex/config.toml'),
    '.cursor/mcp.json': urls(json('.cursor/mcp.json').mcpServers),
    '.grok/config.toml': toml('.grok/config.toml'),
    '.junie/mcp/mcp.json': urls(json('.junie/mcp/mcp.json').mcpServers),
    'opencode.jsonc': urls(json('opencode.jsonc').mcp.servers)
  }
  for (const [path, servers] of Object.entries(harnesses)) assert.deepEqual(servers, shared, path)
  assert.deepEqual(json('.claude/settings.json').enabledMcpjsonServers, Object.keys(shared))
})
