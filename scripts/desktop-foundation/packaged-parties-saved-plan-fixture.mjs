import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { copyWithComment } from './packaged-parties-curation-fixture.mjs'
import { names } from './packaged-parties-fixture.mjs'

const image = (post, files = 1, more = {}) => ({ post, files, expected: files, ...more })
const updatePlan = { x: { moth_trail: [image('78001', 2)], moth_ridge: [image('78002')] } }
const shared = { first: image('76001'), second: image('76002'), third: image('76003'), held: image('76101', 1, { hold: true }) }

// Each launch has its own library. An incomplete gallery marks the whole library as partly read, and
// Download posts then offers no never-downloaded post, so one slice must not inherit the damage of another.
// The first owner in a list publishes the post. The same post in a second list is a repost.
export const plans = {
  'saved-plan': {
    x: {
      sp_full: [image('75001', 3)],
      sp_unknown: [image('75002', 2, { expected: 0 })],
      sp_drive: [image('75003', 3, { disconnect: true })],
      sp_gap: [image('75004', 3, { lose: 1 })]
    },
    // A browser post makes one download per item. These accounts are only previewed.
    fansly: { sp_mixed: [7, ...Array(11).fill(1)], sp_hundred: [100] }
  },
  'saved-plan-shared': {
    x: {
      sp_alice: [shared.first, shared.second, shared.third, image('76004')],
      sp_bob: [shared.first, shared.second, image('76005')],
      sp_cara: [shared.third],
      sp_alice_two: [shared.held],
      sp_bob_two: [shared.held],
      sp_solo: [image('76201', 1, { hold: true })]
    },
    folders: { sp_alice: 'alice', sp_alice_two: 'alice', sp_solo: 'alice', sp_bob: 'bob', sp_bob_two: 'bob', sp_cara: 'cara' }
  },
  'saved-plan-review': {
    x: {
      sp_pause: [image('77001')],
      sp_gallery: [image('77002', 10), image('77003', 10)],
      sp_restore: [image('77004')],
      sp_expand: [image('77005', 3)],
      sp_steady: [image('77006')]
    }
  }
}

/** The directories of one launch. A restart uses those of the launch before it. */
export const savedPlanPaths = (work, variant) => {
  const root = path.join(work, 'saved-plan-seeds', variant.replace(/-restart$/, ''))
  return {
    root,
    archive: path.join(root, 'archive'),
    general: path.join(root, 'archive', 'general'),
    source: path.join(root, 'source'),
    gallery: path.join(root, 'synthetic-gallery'),
    requests: path.join(root, 'requests')
  }
}
export const savedFile = (folder, owner, post, number) => {
  // The library names each saved image by its content digest.
  const source = path.resolve(folder, '../../source', `${post}_${number}.png`)
  return path.join(folder, 'X', owner, createHash('sha256').update(readFileSync(source)).digest('hex') + '.png')
}

// Stand in for the provider only. It speaks the protocol of social_media.py and writes the same manifest, so
// the queue, the executor, the library and the file checks are the packaged ones. A finished transfer reports
// every file that it saved. `lose` then removes files, and `disconnect` covers their folder with another
// filesystem, as an empty mount folder does after its drive was unplugged.
export const savedPlanGallery = String.raw`#!/usr/bin/python3 -IB
import hashlib, json, os, pathlib, shutil, sqlite3, subprocess, sys, time
if '--version' in sys.argv:
    print('synthetic-1')
    sys.exit(0)
root = pathlib.Path(__file__).resolve().parent
args = sys.argv[1:]
assert '--config-ignore' in args and '--cookies' not in args and '--cookies-from-browser' not in args
options = dict(args[i + 1].split('=', 1) for i, value in enumerate(args) if value == '-o')
option = lambda name: options['extractor.vidbee-social.' + name]
def open_manifest(destination):
    private = destination / '.vidbee'
    private.mkdir(mode=0o700, parents=True, exist_ok=True)
    manifest = private / 'social-media.sqlite'
    db = sqlite3.connect(manifest, timeout=30)
    db.execute('CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, path TEXT, size INTEGER, sha256 TEXT, '
      'width INTEGER, height INTEGER, quality TEXT, origin_sha256 TEXT)')
    return manifest, db
if root.name == 'saved-plan-update' and option('map-items') == 'true':
    # The real extractor opens its manifest even in inspection mode.
    manifest, db = open_manifest(pathlib.Path(os.path.realpath(json.loads(option('destination')))))
    db.close()
    assert option('inspect') == 'true'
    source = json.loads(option('source'))
    owner, category = source['owner'], source['category']
    assert source['platform'] == 'x' and owner in ('moth_trail', 'moth_ridge')
    with (root / 'checks').open('a') as out:
        out.write(owner + '/' + category + '\n')
    posts = json.loads((root / 'posts.json').read_text())
    for post, data in posts.items():
        if data['owner'] != owner:
            continue
        for number in range(data['files']):
            item = {'id': post, 'url': 'https://x.com/' + owner + '/status/' + post, 'author': owner, 'kind': 'image'}
            print('__VIDBEE_SOCIAL__\t' + json.dumps({'type': 'item', 'item': item}), flush=True)
        summary = {'posts': 1, 'images': data['files'], 'videos': 0, 'downloaded': 0, 'existing': 0,
          'failed': 0, 'totalSize': 0, 'reason': 'exhausted', 'manifestPath': str(manifest), 'startedAt': int(time.time() * 1000)}
        print('__VIDBEE_SOCIAL__\t' + json.dumps({'type': 'complete', 'summary': summary}), flush=True)
    sys.exit(0)
assert option('inspect') == 'false' and option('map-items') == 'false', 'Unexpected provider check'
prefix = 'vidbee-social:https://x.com/i/web/status/'
assert args[-1].startswith(prefix), args[-1]
post = args[-1][len(prefix):]
plan = json.loads((root / 'posts.json').read_text())[post]
with (root / 'requests').open('a') as out:
    out.write(post + '\n')
deadline = time.monotonic() + 120
while plan.get('hold') and not (root / ('release-' + post)).exists():
    assert time.monotonic() < deadline, 'The journey never released this download'
    time.sleep(0.1)
destination = pathlib.Path(os.path.realpath(json.loads(option('destination'))))
manifest, db = open_manifest(destination)
# A freshly mapped /i/web/status URL has no handle. The extractor gets it from the post.
author = plan['owner'] if root.name == 'saved-plan-update' else json.loads(option('source'))['owner']
folder = destination / 'X' / author
folder.mkdir(parents=True, exist_ok=True)
summary = {'posts': 1, 'images': plan['files'], 'videos': 0, 'downloaded': 0, 'existing': 0, 'failed': 0,
  'totalSize': 0, 'reason': 'incomplete', 'manifestPath': str(manifest), 'startedAt': int(time.time() * 1000)}
def emit(value):
    print('__VIDBEE_SOCIAL__\t' + json.dumps(value), flush=True)
saved = []
for number in range(1, plan['files'] + 1):
    name = post + '_' + str(number) + '.png'
    target = folder / (hashlib.sha256((root / 'source' / name).read_bytes()).hexdigest() + '.png')
    if target.exists():
        summary['existing'] += 1
    else:
        shutil.copyfile(root / 'source' / name, target)
        summary['downloaded'] += 1
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    size = target.stat().st_size
    db.execute('INSERT OR REPLACE INTO assets VALUES (?,?,?,?,?,?,?,?)',
      ('twitter:' + post + ':' + str(number) + ':image', str(target), size, digest, 96, 64, 'highest-v1', digest))
    db.commit()
    summary['totalSize'] += size
    saved.append(target)
    emit({'type': 'asset', 'path': str(target), 'kind': 'image'})
    emit({'type': 'progress', 'summary': summary})
db.close()
if plan.get('lose'):
    for target in saved[-plan['lose']:]:
        target.unlink()
if plan.get('disconnect'):
    subprocess.run(['/usr/bin/mount', '-t', 'tmpfs', 'tmpfs', str(folder)], check=True)
summary['reason'] = 'exhausted'
emit({'type': 'complete', 'summary': summary})
`

const account = (site, handle) => createHash('sha256').update(JSON.stringify([site, handle])).digest('hex')

export async function createSavedPlanSeed(work, main, variant) {
  const { x, fansly = {}, folders = {} } = variant === 'saved-plan-update' ? updatePlan : plans[variant]
  const paths = savedPlanPaths(work, variant)
  const seed = path.join(paths.root, 'seed')
  await fs.mkdir(paths.source, { recursive: true, mode: 0o700 })
  await fs.cp(main.seed, seed, { recursive: true, force: false, errorOnExist: true })
  for (const folder of new Set(['general', ...Object.values(folders)])) {
    await fs.mkdir(path.join(paths.archive, folder), { recursive: true, mode: 0o700 })
    await fs.writeFile(path.join(paths.archive, folder, 'keep.txt'), folder, { flag: 'wx', mode: 0o600 })
  }
  const settings = path.join(seed, 'config.json')
  await fs.writeFile(settings, JSON.stringify({
    ...JSON.parse(await fs.readFile(settings, 'utf8')), downloadPath: paths.general
  }))
  await fs.writeFile(path.join(seed, 'party-destinations.json'), JSON.stringify(Object.fromEntries(
    Object.entries(folders).map(([owner, folder]) => [account('x', owner), path.join(paths.archive, folder)])
  )), { flag: 'wx', mode: 0o600 })

  const png = await fs.readFile(path.join(main.media, names.a))
  const publishers = new Map()
  const updatedAt = Date.now()
  for (const [owner, posts] of Object.entries(x)) {
    assert.match(owner, /^[a-z_]{1,15}$/)
    for (const item of posts) {
      if (publishers.has(item.post)) continue
      publishers.set(item.post, { ...item, owner })
      for (let number = 1; number <= item.files; number++) {
        // Different bytes keep the library from joining files of different posts.
        await fs.writeFile(path.join(paths.source, `${item.post}_${number}.png`),
          copyWithComment(png, `${item.post}-${number}`), { flag: 'wx', mode: 0o600 })
      }
    }
    // The update itself must discover the posts before it can save or repair them.
    if (variant === 'saved-plan-update') continue
    await fs.writeFile(path.join(seed, `social-profiles/x-${owner}.json`), JSON.stringify({
      platform: 'x', profileUrl: `https://x.com/${owner}`, owner, updatedAt,
      categories: { media: { state: 'complete', items: posts.map(({ post, expected }) => {
        const author = publishers.get(post).owner
        return { id: post, url: `https://x.com/${author}/status/${post}`, author, images: expected, videos: 0, publishedAt: updatedAt }
      }) } }
    }), { flag: 'wx', mode: 0o600 })
  }
  let id = 880_000
  for (const [username, posts] of Object.entries(fansly)) {
    await fs.writeFile(path.join(seed, `fansly-profiles/${username}.json`), JSON.stringify({
      profileUrl: `https://fansly.com/${username}`, username, state: 'complete', updatedAt, pages: 1,
      items: posts.flatMap((files) => {
        const postId = String(++id)
        return Array.from({ length: files }, () => ({ id: String(++id), postId, category: 'photos', state: 'available' }))
      })
    }), { flag: 'wx', mode: 0o600 })
  }
  await fs.writeFile(path.join(paths.root, 'posts.json'), JSON.stringify(Object.fromEntries(publishers)), { flag: 'wx', mode: 0o600 })
  await fs.writeFile(paths.gallery, savedPlanGallery, { flag: 'wx', mode: 0o700 })
  return seed
}
