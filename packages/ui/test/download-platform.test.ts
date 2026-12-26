import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveDownloadPlatform } from '../src/lib/download-platform'

test('names an unknown site by its brand and a numeric address by the whole address', () => {
  const labels = [
    'https://media.example.org/clip',
    'http://127.0.0.1:8099/lessons.xml',
    'http://192.168.1.20/clip.mp4',
    'http://[::1]:8099/clip.mp4'
  ].map((url) => resolveDownloadPlatform(url).label)
  assert.deepEqual(labels, ['Example', '127.0.0.1', '192.168.1.20', '[::1]'])
})
