import assert from 'node:assert/strict'
import { test } from 'node:test'
import { redactFeedbackText } from '../src/lib/feedback-diagnostics'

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

test('leaves a proxy without a sign-in and other text as it is', () => {
  for (const text of [
    'yt-dlp --proxy host:1080 -f best',
    'yt-dlp --proxy "" https://a.test/@name'
  ]) {
    assert.equal(redactFeedbackText(text), text)
  }
})
