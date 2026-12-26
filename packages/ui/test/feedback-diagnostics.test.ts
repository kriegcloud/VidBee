import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildFeedbackReport, redactFeedbackText } from '../src/lib/feedback-diagnostics'

test('hides the sign-in of a proxy in every form that yt-dlp accepts', () => {
  for (const proxy of [
    'http://me:fake@host:1080',
    'socks4://me:fake@host:1080',
    'socks4a://me:fake@host:1080',
    'socks5h://me:fake@host:1080',
    'me:fake@host:1080',
    'me:fa@ke@host'
  ]) {
    for (const command of [
      `yt-dlp --proxy ${proxy} -f best`,
      `yt-dlp --proxy=${proxy}`,
      `yt-dlp --proxy "${proxy}"`
    ]) {
      const text = redactFeedbackText(command)
      assert.doesNotMatch(text, /me:|fa@?ke/, command)
      assert.match(text, /REDACTED/, command)
      assert.match(text, /@host/, command)
    }
  }
})

test('hides the sign-in of a proxy that is no valid address', () => {
  for (const proxy of [
    'http://me:s3#cret@host:1080',
    'http://me:s3/cret@host:1080',
    'http://me:12#cret@host:1080',
    'http://me:s3cret@host:99999',
    'ftp://me:s3cret@host:1080',
    'socks://me:s3cret@host:1080'
  ]) {
    const text = redactFeedbackText(`yt-dlp --proxy ${proxy} -f best`)
    assert.doesNotMatch(text, /me:|s3|12|cret/, proxy)
    assert.match(text, /:\/\/REDACTED@host:\d+\/? -f best$/, proxy)
  }
})

test('hides the sign-in of a proxy in the debug lines of yt-dlp', () => {
  assert.equal(
    redactFeedbackText(
      "[debug] Command-line config: ['--proxy', 'me:s3cret@host:1080', '-f', 'best']"
    ),
    "[debug] Command-line config: ['--proxy', 'REDACTED@host:1080', '-f', 'best']"
  )
  assert.equal(
    redactFeedbackText("[debug] Proxy map: {'http': 'me:s3cret@one:1', 'all': 'me:s3cret@two:2'}"),
    "[debug] Proxy map: {'http': 'REDACTED@one:1', 'all': 'REDACTED@two:2'}"
  )
})

/** Quote an argument as the recorded yt-dlp command does. */
const quoted = (argument: string): string =>
  /[\s"'\\]/.test(argument) ? JSON.stringify(argument) : argument

test('hides a proxy password with a quote or an angle bracket', () => {
  for (const sign of ["'", '"', '<', '>', '`', '\\']) {
    const proxy = `http://me:p${sign}ss1Q@host.example:8080`
    for (const text of [
      `yt-dlp --proxy ${quoted(proxy)} -f best`,
      `[debug] Command-line config: ['--proxy', ${JSON.stringify(proxy)}, '-f', 'best']`,
      `[debug] Proxy map: {'all': ${JSON.stringify(proxy)}}`,
      `[debug] Proxy map: {'all': '${proxy.replace(/['\\]/g, '\\$&')}'}`,
      `ERROR: Cannot connect to ${proxy}`,
      `{"proxy": ${JSON.stringify(proxy)}}`
    ]) {
      const report = buildFeedbackReport({ ytDlpCommand: text, ytDlpLog: text, error: text })
      assert.doesNotMatch(report, /me:|ss1Q/, text)
      assert.match(report, /http:\/\/REDACTED@host\.example:8080/, text)
    }
  }
})

test('hides a password that a download tool prints without its address', () => {
  assert.equal(
    redactFeedbackText("Failed to parse: 'me:s3cr' is not a valid host or port"),
    "Failed to parse: 'REDACTED' is not a valid host or port"
  )
})

test('reads a long line in linear time', () => {
  for (const part of ['x', "'", '"', '\\"', '--proxy ', 'Proxy map: {', '://a:"', '@']) {
    const line = part.repeat(Math.ceil(80_000 / part.length))
    const begin = performance.now()
    redactFeedbackText(line)
    assert.ok(performance.now() - begin < 1000, `${part} took ${performance.now() - begin} ms`)
  }
})

test('hides a sign-in inside another address and sensitive query values', () => {
  assert.equal(
    redactFeedbackText('https://web.test/save/http://me:s3cret@old.test/x?token=abc&n=1'),
    'https://web.test/save/http://REDACTED@old.test/x?token=REDACTED&n=1'
  )
})

test('leaves a proxy without a sign-in and other text as it is', () => {
  for (const text of [
    'yt-dlp --proxy host:1080 -f best',
    'yt-dlp --proxy "" https://a.test/@name',
    "[debug] Proxy map: {'all': 'host:1080'}",
    "Write to 'a@b.test' about the Proxy map",
    '{"url":"http://a.test:8080/","author":"x@y.test"}',
    'http://nas.local:8080/videos/talk@1080p.mp4'
  ]) {
    assert.equal(redactFeedbackText(text), text)
  }
})
