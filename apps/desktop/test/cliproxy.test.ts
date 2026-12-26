import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  aiProviderNeedsApiKey,
  isAiProviderModelBlocked,
  resolveAiProviderBaseUrl
} from '../src/compatibility/shared/ai-presets'
import { readCliProxyToken } from '../src/main/lib/cliproxy'

const fixture = () => {
  const home = mkdtempSync(join(tmpdir(), 'vidbee-cliproxy-'))
  const root = join(home, '.cli-proxy-api')
  mkdirSync(root)
  return { home, root, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

test('CLIProxyAPI uses the fixed loopback endpoint without a user-supplied key', () => {
  assert.equal(aiProviderNeedsApiKey('cliproxy'), false)
  assert.equal(
    resolveAiProviderBaseUrl('cliproxy', 'https://example.com/v1'),
    'http://127.0.0.1:8317/v1'
  )
})

test('reads the shared client token afresh, preferring it to YAML configuration', () => {
  const { home, root, cleanup } = fixture()
  try {
    writeFileSync(join(root, 'config.yaml'), 'api-keys: [config-token]')
    writeFileSync(join(root, 'client-token'), ' file-token\n')
    assert.equal(readCliProxyToken({}, home), 'file-token')
    writeFileSync(join(root, 'client-token'), 'rotated-token')
    assert.equal(readCliProxyToken({}, home), 'rotated-token')
    assert.equal(readCliProxyToken({ VIDBEE_PROXY_API_KEY: ' env-token ' }, home), 'env-token')
  } finally {
    cleanup()
  }
})

test('falls back to config only for an absent default token and honors explicit paths', () => {
  const { home, root, cleanup } = fixture()
  try {
    const config = join(root, 'config.yaml')
    writeFileSync(config, 'api-keys: ["", config-token]')
    assert.equal(readCliProxyToken({}, home), 'config-token')
    assert.throws(
      () => readCliProxyToken({ VIDBEE_PROXY_TOKEN_FILE: join(root, 'missing') }, home),
      /Unable to read the CLIProxyAPI client token file/
    )
    writeFileSync(join(root, 'client-token'), '')
    assert.throws(() => readCliProxyToken({}, home), /client token file/)
    assert.equal(readCliProxyToken({ VIDBEE_PROXY_CONFIG: config }, home), 'config-token')
  } finally {
    cleanup()
  }
})

test('never includes YAML source or credentials in configuration errors', () => {
  const { home, root, cleanup } = fixture()
  try {
    writeFileSync(join(root, 'config.yaml'), 'api-keys: [secret-never-show-this')
    assert.throws(() => readCliProxyToken({}, home), {
      message: 'Unable to read CLIProxyAPI client configuration'
    })
    writeFileSync(join(root, 'config.yaml'), 'api-keys: wrong-type')
    assert.throws(() => readCliProxyToken({}, home), /has no client token/)
  } finally {
    cleanup()
  }
})

test('refuses a token that a header cannot carry, without repeating it', () => {
  const { home, root, cleanup } = fixture()
  const refused = {
    message: 'The CLIProxyAPI client token contains whitespace or control characters'
  }
  try {
    for (const token of ['first-line\nsecond-line', 'two words', 'null\0byte', 'del\u007fete']) {
      writeFileSync(join(root, 'client-token'), token)
      assert.throws(() => readCliProxyToken({}, home), refused)
      assert.throws(() => readCliProxyToken({ VIDBEE_PROXY_API_KEY: token }, home), refused)
    }
    rmSync(join(root, 'client-token'))
    writeFileSync(join(root, 'config.yaml'), 'api-keys: ["two words"]')
    assert.throws(() => readCliProxyToken({}, home), refused)
  } finally {
    cleanup()
  }
})

test('CLIProxyAPI never offers or accepts Claude models', () => {
  for (const modelId of [
    'claude-opus-5-5',
    'claude-fable-5-1',
    'Claude-Sonnet-5-5',
    'anthropic/claude-haiku-5-5'
  ]) {
    assert.equal(isAiProviderModelBlocked('cliproxy', modelId), true, modelId)
  }
  for (const modelId of ['gpt-6.1-sol', 'grok-4.7', 'gpt-6-luna', 'muse-wonder-1.0(medium)']) {
    assert.equal(isAiProviderModelBlocked('cliproxy', modelId), false, modelId)
  }
  assert.equal(isAiProviderModelBlocked('anthropic', 'claude-sonnet-4-5'), false)
})
