import assert from 'node:assert/strict'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sha256, toolValue } from './downloads-case-support.mjs'
import { replyFixture } from './downloads-fixture.mjs'

export async function pdfFacts(file, command) {
  const info = await command('pdfinfo', [file])
  assert.equal(info.code, 0, info.stderr)
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout)?.[1])
  assert.ok(pages > 0)
  const text = await command('pdftotext', ['-layout', file, '-'])
  assert.equal(text.code, 0, text.stderr)
  assert.match(text.stdout, /clear river and a planned sunset visit/)
  const annotations = await command('pdfinfo', ['-url', file])
  assert.equal(annotations.code, 0, annotations.stderr)
  const links = annotations.stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+Annotation\s+(https?:\/\/\S+)$/.exec(line)
    return match ? [{ page: Number(match[1]), url: match[2] }] : []
  })
  assert.ok(links.some(({ url }) => url === 'https://example.invalid/media/golden-completed'))
  return { pages, text: text.stdout, links }
}

export function pngFacts(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(bytes.subarray(12, 16).toString('ascii'), 'IHDR')
  return {
    bytes: bytes.length,
    sha256: sha256(bytes),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20)
  }
}

async function textOrImage(file, format, info, { runDir, command, probe }) {
  const physical = await realpath(file)
  assert.ok(physical.startsWith(`${runDir}/`), 'export must be in the owned profile')
  switch (format) {
    case 'pdf':
      return pdfFacts(physical, command)
    case 'png':
      return pngFacts(await readFile(physical))
    case 'jpg': {
      const data = await readFile(physical)
      assert.equal(data.subarray(0, 2).toString('hex'), 'ffd8')
      return { bytes: data.length, sha256: sha256(data), probe: (await probe(physical)).streams }
    }
    case 'svg': {
      const svg = await readFile(physical, 'utf8')
      assert.match(svg, /<svg[\s>]/)
      assert.match(svg, /Notes/)
      // Mermaid generates document-local identifiers. Pin dimensions, labels and
      // element order and retain the full SVG in the owned export directory.
      const elementOrder = [...svg.matchAll(/<([a-z][a-z0-9:-]*)(?=[\s/>])/gi)].map(
        (entry) => entry[1]
      )
      return {
        width: info.width,
        height: info.height,
        labels: ['Notes', 'Archive'].filter((label) => svg.includes(label)),
        elementOrder
      }
    }
    default:
      return { text: await readFile(physical, 'utf8') }
  }
}

export async function runDownloadsExports(context) {
  const { mcp, record, probe, roots, importedDownloadId } = context
  const { threadId, messageId } = replyFixture
  const result = { threadId, messageId }
  const diagram = { threadId, messageId: replyFixture.mermaidMessageId }
  const caption = {
    downloadId: 'golden-completed',
    segmentIds: ['golden-segment-2', 'golden-segment-1']
  }
  const exports = new Set()
  const capture = async (tool, name, args) => {
    const response = await mcp(tool, args)
    const value = toolValue(response)
    assert.ok(value?.path, JSON.stringify(response))
    assert.ok(!exports.has(value.path), 'export paths must be unique')
    exports.add(value.path)
    const files = value.files ?? [{ path: value.path }]
    if (args.imageMode === 'pages') {
      assert.match(value.path, /-[a-zA-Z0-9]{6}$/)
      assert.ok(files.every((entry) => path.dirname(entry.path) === value.path))
      // fs.mkdtemp adds these six characters to the owned split directory.
      roots.unshift([value.path, value.path.replace(/-[a-zA-Z0-9]{6}$/, '-<pages>')])
    }
    const evidence = []
    for (const entry of files) {
      evidence.push(await textOrImage(entry.path, value.format, value, context))
    }
    for (const [index, facts] of evidence.entries()) {
      if (value.files) {
        assert.equal(facts.width, value.files[index].width)
        assert.equal(facts.height, value.files[index].height)
        assert.equal(facts.bytes, value.files[index].bytes)
      }
    }
    if (value.format === 'md') {
      assert.match(evidence[0].text, /https:\/\/example\.invalid\/media\/golden-completed/)
    }
    await record(`mcp/${tool}/${name}`, { ...response, evidence })
  }
  const call = async (tool, name, args) => record(`mcp/${tool}/${name}`, await mcp(tool, args))
  for (const format of ['md', 'pdf', 'png']) {
    await capture('export_skill_result', `reply-${format}`, {
      ...result,
      format,
      includeCover: false
    })
  }
  await capture('export_skill_result', 'reply-png-pages', {
    ...result,
    format: 'png',
    imageMode: 'pages',
    imageCount: 2,
    includeCover: false
  })
  await call('export_skill_result', 'unknown-reply', {
    threadId,
    messageId: 'missing-reply',
    format: 'md'
  })
  for (const format of ['mmd', 'svg', 'png', 'jpg']) {
    await capture('export_mermaid_diagram', `reply-${format}`, {
      ...diagram,
      diagramIndex: 1,
      format,
      theme: 'light'
    })
  }
  await call('export_mermaid_diagram', 'unknown-index', {
    ...diagram,
    diagramIndex: 2,
    format: 'mmd'
  })
  await capture('export_caption_share_image', 'fixture-poster', { ...caption, includeCover: false })
  await capture('export_caption_share_image', 'fixture-pages', {
    ...caption,
    imageMode: 'pages',
    imageCount: 2,
    includeCover: false
  })
  await call('export_caption_share_image', 'unknown-transcript', {
    ...caption,
    downloadId: 'golden-no-transcript'
  })
  for (const [name, mode] of [
    ['soft', 'soft'],
    ['burn', 'hard']
  ]) {
    const response = await mcp('export_subtitled_video', { mode, downloadId: 'golden-completed' })
    const value = toolValue(response)
    assert.ok(value?.path, JSON.stringify(response))
    await record(`mcp/export_subtitled_video/${name}-fixture`, {
      ...response,
      probe: await probe(value.path)
    })
  }
  await call('export_subtitled_video', 'missing-source', {
    downloadId: importedDownloadId,
    mode: 'soft'
  })
}

export async function extensionFileFacts(file, index, { runDir, command }) {
  const match = /^data:([^;,]+(?:;charset=[^;,]+)?);base64,([\w+/=]+)$/.exec(file.dataUrl)
  assert.ok(match, 'expected a base64 file response')
  const [, mime, data] = match
  const bytes = Buffer.from(data, 'base64')
  const base = { name: file.name, mime }
  if (mime === 'application/pdf') {
    const ownedFile = path.join(runDir, `extension-export-${index}.pdf`)
    await writeFile(ownedFile, bytes)
    return { ...base, ...(await pdfFacts(ownedFile, command)) }
  }
  if (mime.startsWith('text/markdown')) {
    const markdown = bytes.toString('utf8')
    assert.match(markdown, /https:\/\/example\.invalid\/media\/golden-completed/)
    return { ...base, markdown }
  }
  if (mime === 'image/png') {
    return { ...base, ...pngFacts(bytes) }
  }
  return { ...base, bytes: bytes.length, sha256: sha256(bytes) }
}
