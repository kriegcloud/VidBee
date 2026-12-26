import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { readFileSync, readlinkSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// Every coding agent must get the same skills, instructions and MCP servers from this repository.
const cwd = fileURLToPath(new URL('../', import.meta.url))
const run = (command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8' })
// Bun reads JSON, JSONC and TOML, so the agents may write their files in any valid form.
const load = (path) => JSON.parse(run('bun', '-p', `JSON.stringify(require('./${path}'))`))
const urls = (servers) => Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, server.url]))

test('skills live only in .agents/skills, and Claude Code reads that folder through a link', () => {
  const folders = run('git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0')
    .flatMap((path) => path.match(/^(?:.*\/)?\.[^/]+\/skills(?=\/|$)/) ?? [])
    .filter((folder, index, all) => all.indexOf(folder) === index)
  const shared = folders.filter((folder) => folder.endsWith('.agents/skills'))
  const links = shared.map((folder) => folder.replace(/\.agents\/skills$/, '.claude/skills'))
  assert.deepEqual(folders.toSorted(), [...shared, ...links].toSorted())
  for (const link of links) assert.equal(readlinkSync(`${cwd}${link}`), '../.agents/skills', link)
})

test('Claude Code reads the shared instructions', () => {
  assert.equal(readFileSync(`${cwd}.claude/CLAUDE.md`, 'utf8').trim(), '@../AGENTS.md')
})

test('every harness file configures the same MCP servers', () => {
  const shared = urls(load('.mcp.json').mcpServers)
  const harnesses = {
    '.codex/config.toml': load('.codex/config.toml').mcp_servers,
    '.cursor/mcp.json': load('.cursor/mcp.json').mcpServers,
    '.grok/config.toml': load('.grok/config.toml').mcp_servers,
    '.junie/mcp/mcp.json': load('.junie/mcp/mcp.json').mcpServers,
    'opencode.jsonc': load('opencode.jsonc').mcp.servers
  }
  for (const [path, servers] of Object.entries(harnesses)) assert.deepEqual(urls(servers), shared, path)
  assert.deepEqual(load('.claude/settings.json').enabledMcpjsonServers.toSorted(), Object.keys(shared).toSorted())
})
