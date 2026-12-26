import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sanitizeOutput } from '@vidbee/task-queue/classifier'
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

test('hides the sign-in of a proxy whose user name is an e-mail address', () => {
  // curl_cffi prints this one, which yt-dlp uses to look like a browser.
  assert.equal(
    redactFeedbackText(
      `curl: (5) Unsupported proxy syntax in 'http://ann@corp.test:p"zQ7x@host.example:8080': Port number was not a number.`
    ),
    `curl: (5) Unsupported proxy syntax in 'http://REDACTED@host.example:8080/': Port number was not a number.`
  )
  // Python prints a text with both kinds of quotes with a backslash in front of the single one.
  assert.equal(
    redactFeedbackText(
      `TransportError('in socks5h://ann@corp.test:80\\'"zQ7x@127.0.0.1:9: Bad port')`
    ),
    `TransportError('in socks5h://REDACTED@127.0.0.1:9: Bad port')`
  )
})

test('hides a sign-in that stands in the same quotes as its option', () => {
  for (const [text, clean] of [
    [
      'yt-dlp "--proxy=http://me:a zQ7x@host:1" -f b',
      'yt-dlp "--proxy=http://REDACTED@host:1/" -f b'
    ],
    ["['--proxy=me:a zQ7x@host:1', '-f', 'b']", "['--proxy=REDACTED@host:1', '-f', 'b']"],
    [
      'yt-dlp --geo-verification-proxy me:zQ7x@host:1 -f b',
      'yt-dlp --geo-verification-proxy REDACTED@host:1 -f b'
    ],
    ['yt-dlp "--password=a \\"zQ7x zQ7x" -f b', 'yt-dlp "--password=[REDACTED]" -f b'],
    ["['--video-password=a zQ7x', '-f', 'b']", "['--video-password=[REDACTED]', '-f', 'b']"],
    [
      'yt-dlp "--proxy=host:1" "https://a.test/@name"',
      'yt-dlp "--proxy=host:1" "https://a.test/@name"'
    ]
  ] as const) {
    assert.equal(redactFeedbackText(text), clean)
  }
})

test('keeps the line after an option without a value', () => {
  assert.equal(
    redactFeedbackText('ERROR: this page requires --username\n\nSource URL:'),
    'ERROR: this page requires --username\n\nSource URL:'
  )
})

test('hides a password that a download tool prints without its address', () => {
  assert.equal(
    redactFeedbackText("Failed to parse: 'me:s3cr' is not a valid host or port"),
    "Failed to parse: 'REDACTED' is not a valid host or port"
  )
})

test('reads a long line in linear time', () => {
  for (const part of [
    'x',
    "'",
    '"',
    '\\"',
    '--proxy ',
    '"--proxy=',
    '\\"--proxy=',
    '\'--proxy="--proxy=',
    '"--password=\\',
    'Proxy map: {',
    '://a:"',
    '@',
    'token',
    '?token',
    '&key=',
    '%25',
    '%3F',
    "token='"
  ]) {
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

test('hides every secret of an address', () => {
  for (const [text, clean] of [
    ['https://a.test/cb#access_token=zQ7x&n=1', 'https://a.test/cb#access_token=REDACTED&n=1'],
    [
      'https://a.test/?next=https%3A%2F%2Fb.test%2F%3Ftoken%3DzQ7x%26n%3D1&m=2',
      'https://a.test/?next=https%3A%2F%2Fb.test%2F%3Ftoken%3DREDACTED%26n%3D1&m=2'
    ],
    [
      'https://a.test/?next=https%253A%252F%252Fb.test%253Fsig%253DzQ7x%2526n%253D1',
      'https://a.test/?next=https%253A%252F%252Fb.test%253Fsig%253DREDACTED%2526n%253D1'
    ],
    [
      'https://a.test/v.m3u8?Policy=zQ7x&Key-Pair-Id=zQ7x&pass=zQ7x&pwd=zQ7x&hdnts=zQ7x&n=1',
      'https://a.test/v.m3u8?Policy=REDACTED&Key-Pair-Id=REDACTED&pass=REDACTED&pwd=REDACTED&hdnts=REDACTED&n=1'
    ],
    ["https://a.test/?token=a'zQ7x&n=1", 'https://a.test/?token=REDACTED&n=1'],
    ["['https://a.test/?token=zQ7x', '-f']", "['https://a.test/?token=REDACTED', '-f']"],
    [
      '{"url":"https://a.test/?token=zQ7x","n":1}',
      '{"url":"https://a.test/?token=REDACTED","n":1}'
    ],
    [
      '--extractor-args "youtube:po_token=zQ7x" -f b',
      '--extractor-args "youtube:po_token=REDACTED" -f b'
    ],
    ['--add-headers "X-Api-Key: zQ7x"', '--add-headers "X-Api-Key: [REDACTED]']
  ] as const) {
    assert.equal(redactFeedbackText(text), clean)
  }
})

test('hides at least what the stored log hides', () => {
  for (const name of [
    'token',
    'client_secret',
    'password',
    'sig',
    'signature',
    'session_id',
    'api_key',
    'Key-Pair-Id',
    'auth',
    'policy'
  ]) {
    for (const text of [
      `https://a.test/?n=1&${name}=zQ7x&m=2`,
      `https://a.test/?next=b.test%3F${name}%3DzQ7x%26m%3D2`,
      `see "/path?${name}=zQ7x"`
    ]) {
      assert.doesNotMatch(sanitizeOutput(text), /zQ7x/, text)
      assert.doesNotMatch(redactFeedbackText(text), /zQ7x/, text)
    }
  }
})

test('hides the user name and password of a page in every form of a command', () => {
  for (const text of [
    'yt-dlp --username zQ7x --password "a\\"zQ7x" -f best',
    "[debug] Command-line config: ['--username', 'zQ7x', '--password', 'zQ7x', '-f', 'best']",
    "[debug] Command-line config: ['--password', \"a'zQ7x\", '-f', 'best']",
    'yt-dlp --video-password=zQ7x -f best'
  ]) {
    const report = redactFeedbackText(text)
    assert.doesNotMatch(report, /zQ7x/, text)
    assert.match(report, /-f\W+best/, text)
  }
})

test('leaves a proxy without a sign-in and other text as it is', () => {
  for (const text of [
    'yt-dlp --proxy host:1080 -f best',
    'yt-dlp --proxy "" https://a.test/@name',
    "[debug] Proxy map: {'all': 'host:1080'}",
    "Write to 'a@b.test' about the Proxy map",
    '{"url":"http://a.test:8080/","author":"x@y.test"}',
    'http://nas.local:8080/videos/talk@1080p.mp4',
    'https://a.test/watch?v=abc&list=PL1&keyword=design&author=x#t=10',
    'Expected key=value; auth=none was given'
  ]) {
    assert.equal(redactFeedbackText(text), text)
  }
})
