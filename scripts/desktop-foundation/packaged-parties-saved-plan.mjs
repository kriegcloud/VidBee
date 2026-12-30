import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { digest } from './packaged-parties-curation-fixture.mjs'
import { ids } from './packaged-parties-fixture.mjs'
import { plans, savedFile, savedPlanPaths } from './packaged-parties-saved-plan-fixture.mjs'

const execute = promisify(execFile)
const selector = key => `[data-testid="downloads-${key}"]`
const dialog = '[role="dialog"]'
const controls = ['pause', 'resume', 'cancel', 'retry']
const profile = owner => 'https://x.com/' + owner
// The download worker takes one step each second. Two steps show that it starts nothing on its own.
const settle = () => delay(2500)

export async function savedPlanJourney(u, observer, owned, context) {
  const { variant } = context
  const env = await fs.readFile('/proc/' + owned.appPid + '/environ', 'utf8')
  const paths = savedPlanPaths(path.dirname(owned.run), variant)
  assert(env.split('\0').includes('GALLERY_DL_PATH=' + paths.gallery))
  const plan = helpers(u, observer, owned, { ...context, paths })
  if (variant === 'saved-plan-update') await updateJourney(u, plan, context)
  else if (variant === 'saved-plan') await verifyJourney(u, plan)
  else if (variant === 'saved-plan-shared') await sharedJourney(u, plan)
  else if (variant === 'saved-plan-review') await reviewJourney(u, plan)
  else await reviewRestartJourney(u, plan)
  observer.check(await observer.read())
}

function helpers(u, observer, owned, {
  readDb, until, createParty, link, refresh, fill, party, dismiss, rail, locale, paths
}) {
  const d = locale.partyDownloads
  const copy = (key, count, fields = {}) => fill(d[`${key}_${count === 1 ? 'one' : 'other'}`], { count, ...fields })
  const parties = (sql, ...args) => readDb(owned, 'parties.db', db => db.prepare(sql).all(...args))
  const tasks = () => readDb(owned, 'vidbee.db', db => db.prepare(
    `SELECT id,status,json_extract(input_json,'$.url') url,json_extract(input_json,'$.options.recoveryOf') recoveryOf
     FROM tasks ORDER BY created_at,id`
  ).all().filter(row => !Object.values(ids).includes(row.id)).map(row => ({ ...row })))
  const requests = async () => (await fs.readFile(paths.requests, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })).split('\n').filter(Boolean)
  const batches = () => parties("SELECT id,phase,reason FROM download_batch WHERE phase<>'preview' ORDER BY created,rowid")
  const card = id => `${selector('batch')}[data-id="${id}"]`
  // One incomplete scan makes every post without a download unknown, and unknown posts are not eligible.
  const whole = () => until('completely read library', () => parties('SELECT partial FROM library')[0]?.partial === 0, 30_000)

  const connect = async (name, urls) => {
    await createParty(u, name, 'person')
    await refresh(u)
    await link(u, { paste: urls.join('\n') })
    await refresh(u)
    await whole()
  }
  const open = async () => {
    await u.expand('.party-tools-toggle')
    await u.click(null, { selector: selector('open') })
    await u.first(selector('preview'))
  }
  const openGlobal = async () => {
    await rail(u, locale.partyAccounts.nav)
    await u.first('.party-directory-heading')
    await open()
  }
  const openParty = async (name) => {
    await party(u, name)
    await open()
  }
  const choose = async (handles) => {
    const all = selector('accountIds-all')
    await u.first(all)
    if (!await u.view(`document.querySelector('${all}').checked`)) await u.click(null, { selector: all })
    for (const handle of handles) {
      const [account] = parties('SELECT id FROM account WHERE handle=?', handle)
      assert(account, 'Missing linked account ' + handle)
      const box = `${selector('accountIds')}[value="${account.id}"]`
      await u.click(null, { selector: box })
      await until('selected ' + handle, () => u.count(null, box + ':checked'))
    }
  }
  /** Preview the selection and check that this queues nothing. */
  const preview = async (posts, downloads) => {
    const before = { tasks: tasks(), batches: batches(), requests: await requests() }
    await u.click(null, { selector: selector('preview') })
    await u.first('section' + selector('review'))
    await u.expectText(selector('review'), `${copy('posts', posts)} · ${copy('downloads', downloads)}`)
    assert.deepEqual({ tasks: tasks(), batches: batches(), requests: await requests() }, before, 'A preview must not start work')
  }
  const ready = async (downloads) => {
    await until(`approval of ${downloads} downloads`, async () => await u.count(null, selector('start') + ':enabled') &&
      (await u.text(selector('start'))).trim() === copy('start', downloads))
  }
  /** Approve the reviewed number of downloads and return the one batch that this adds. */
  const start = async (downloads) => {
    const known = batches().map(row => row.id)
    await ready(downloads)
    await u.click(null, { selector: selector('start') })
    const [id, ...more] = await until('approved batch', () => {
      const added = batches().map(row => row.id).filter(id => !known.includes(id))
      return added.length > 0 && added
    })
    assert.deepEqual(more, [])
    await u.first(card(id))
    return id
  }
  const phase = (id, name) => u.first(`${card(id)}[data-phase="${name}"]`)
  const verified = (id, present, count) => u.expectText(`${card(id)} ${selector('verification')}`, copy('verified', count, { present }))
  const control = async (id, action) => {
    await u.click(null, { scope: card(id), selector: selector(action) })
  }
  const controlsOf = async (id) => {
    const found = []
    for (const action of controls) if (await u.count(card(id), selector(action))) found.push(action)
    return found
  }
  const release = post => fs.writeFile(path.join(paths.root, 'release-' + post), '', { flag: 'wx' })
  /** Nothing may be added after a result is shown. */
  const quiet = async () => {
    const before = { tasks: tasks(), batches: batches().map(row => row.id), requests: await requests() }
    await settle()
    assert.deepEqual({ tasks: tasks(), batches: batches().map(row => row.id), requests: await requests() }, before,
      'Work started without approval')
  }
  // The worker is in the mount namespace of the app, so both see the same drive.
  const unplug = folder => execute('/usr/bin/mount', ['-t', 'tmpfs', 'tmpfs', folder])
  const plug = folder => execute('/usr/bin/umount', [folder])
  const exists = file => fs.stat(file).then(stat => stat.isFile(), (error) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  const untouched = async (folder) => {
    assert.equal(await fs.readFile(path.join(folder, 'keep.txt'), 'utf8'), path.basename(folder), 'An existing file changed')
  }
  return {
    d, p: locale.parties, h: locale.partyHealth, copy, parties, tasks, requests, batches, card, whole, connect, open,
    openGlobal, openParty, visit: name => party(u, name), choose, preview, ready, start, phase, verified, control,
    controlsOf, release, quiet, unplug, plug, exists, untouched, until, observer, paths,
    refresh: () => refresh(u), dismiss: () => dismiss(u)
  }
}

/** Slice 1. A linked account, its saved posts, approval, transfer and the check of only those files. */
async function verifyJourney(u, plan) {
  const { d, p, parties, tasks, card, paths, until } = plan
  const { x, fansly } = plans['saved-plan']
  await plan.connect('Alice', [...Object.keys(x).map(profile), ...Object.keys(fansly).map(name => 'https://fansly.com/' + name)])
  await plan.open()

  await plan.choose(['sp_mixed'])
  await plan.preview(12, 18)
  await plan.ready(18)
  await u.screenshot('plan-posts-and-downloads')
  await plan.choose(['sp_hundred'])
  await plan.preview(1, 100)
  await plan.ready(100)

  await plan.choose(['sp_full'])
  await plan.preview(1, 1)
  await u.expectText(selector('review'), plan.copy('expected', 3))
  await u.expectText(selector('review'), paths.general)
  await u.expectText(selector('review'), d.free.split('}}')[1])
  const full = await plan.start(1)
  await plan.phase(full, 'complete')
  await u.expectText(card(full), `${d.completed} 1/1`)
  await plan.verified(full, 3, 3)
  await until('all files of the complete gallery in the library', () =>
    parties("SELECT count(*) n FROM occurrence WHERE path LIKE '%/sp_full/%' AND available=1 AND current=1")[0].n === 3)
  await plan.whole()

  // The saved post does not say how many files it has. Only the downloader knows the total, after the transfer.
  await plan.choose(['sp_unknown'])
  await plan.preview(1, 1)
  assert.doesNotMatch(await u.text(selector('review')), /\d+ expected files?/i)
  const unknown = await plan.start(1)
  await plan.phase(unknown, 'complete')
  await plan.verified(unknown, 2, 2)
  await plan.whole()

  // The files of the first batch stand for all records that the next checks must leave alone.
  const records = () => parties(`SELECT o.id,o.path,o.stamp,o.available,o.current,h.state FROM occurrence o
    LEFT JOIN health_probe h ON h.occurrence_id=o.id WHERE o.path LIKE '%/sp_full/%' OR o.path LIKE '%/sp_unknown/%' ORDER BY o.id`)
  const scan = () => parties('SELECT * FROM health_scan')
  const unrelated = { records: records(), scan: scan() }

  await plan.choose(['sp_drive'])
  await plan.preview(1, 1)
  const drive = await plan.start(1)
  await plan.phase(drive, 'complete')
  await u.expectText(`${card(drive)} ${selector('verification')}`, d.drive)
  const offline = await u.text(`${card(drive)} ${selector('verification')}`)
  assert.doesNotMatch(offline, /missing|\b0 of\b/i, 'A disconnected drive must not count as lost files')
  await plan.quiet()
  await u.screenshot('plan-drive-unavailable')
  await plan.plug(path.dirname(savedFile(paths.general, 'sp_drive', '75003', 1)))
  await plan.dismiss()
  await plan.refresh()
  await plan.whole()

  // Go from the saved post itself to its plan. Nothing asks the provider about the account again.
  await u.click(p.mapped, { scope: '.party-tabs', prefix: true })
  const index = await until('saved post with a gap', async () => {
    const found = await u.evaluate((label) => [...document.querySelectorAll('.party-post button')]
      .filter(node => node.textContent.trim() === label)
      .findIndex(node => node.closest('.party-post').querySelector('.party-post-open').textContent === '75004'), p.planDownload)
    return found >= 0 && [found]
  })
  await u.click(p.planDownload, { selector: '.party-post button', index: index[0] })
  await u.first(selector('preview'))
  const [{ id }] = parties("SELECT id FROM account WHERE handle='sp_gap'")
  await until('account of the saved post selected', () => u.count(null, `${selector('accountIds')}[value="${id}"]:checked`))
  await plan.preview(1, 1)
  await u.expectText(selector('review'), plan.copy('expected', 3))
  await u.screenshot('plan-gallery-preview')
  const gap = await plan.start(1)
  await plan.phase(gap, 'complete')
  await u.expectText(card(gap), `${d.completed} 1/1`)
  await plan.verified(gap, 2, 3)
  await u.screenshot('plan-gallery-gap')
  assert.equal(await plan.exists(savedFile(paths.general, 'sp_gap', '75004', 3)), false)
  await plan.quiet()
  assert.deepEqual(await plan.requests(), ['75001', '75002', '75003', '75004'])
  assert.equal(tasks().length, 4)
  assert(tasks().every(task => task.recoveryOf === null))
  assert.deepEqual({ records: records(), scan: scan() }, unrelated, 'The check touched unrelated records')
  await plan.untouched(paths.general)
  const audit = await plan.observer.read()
  assert(!audit.methods.includes('Parties.ScanHealth'), 'The check must not scan the library')
}

/** Slice 2. Shared downloads count once, ask for one folder per pair and stay under whole-batch control. */
async function sharedJourney(u, plan) {
  const { d, card, paths, until, tasks } = plan
  const folder = name => path.join(paths.archive, name)
  await plan.connect('Cara', ['sp_cara'].map(profile))
  await plan.connect('Bob', ['sp_bob', 'sp_bob_two'].map(profile))
  await plan.connect('Alice', ['sp_alice', 'sp_alice_two', 'sp_solo'].map(profile))

  // Each pair of folders has its own group of radio buttons.
  const option = name => `${selector('folder')}[value="${folder(name)}"]`
  const groups = `.party-download-choices:has(${selector('folder')})`
  const pair = (first, second) => `.party-download-choices:has(${option(first)}):has(${option(second)})`
  const pick = (first, second) => u.click(null, { selector: `${pair(first, second)} ${option(first)}` })
  await plan.openGlobal()
  await plan.choose(['sp_alice', 'sp_bob', 'sp_cara'])
  await plan.preview(5, 5)
  await u.expectText(selector('review'), d.chooseFolder)
  await until('one choice for each pair of folders', async () => await u.count(null, groups) === 2)
  assert.equal(await u.count(null, pair('alice', 'bob')), 1)
  assert.equal(await u.count(null, pair('cara', 'alice')), 1)
  assert.equal(await u.count(null, selector('start') + ':enabled'), 0, 'Both pairs need a choice')
  await pick('alice', 'bob')
  await delay(300)
  assert.equal(await u.count(null, selector('start') + ':enabled'), 0, 'One choice must not answer for another pair')
  await pick('cara', 'alice')
  await plan.ready(5)
  await u.screenshot('shared-folders')
  const first = await plan.start(5)
  await plan.phase(first, 'complete')
  await u.expectText(card(first), `${d.completed} 5/5`)
  await plan.verified(first, 5, 5)
  assert.deepEqual((await plan.requests()).sort(), ['76001', '76002', '76003', '76004', '76005'])
  const saved = [['alice', 'sp_alice', '76001'], ['alice', 'sp_alice', '76002'], ['cara', 'sp_alice', '76003'],
    ['alice', 'sp_alice', '76004'], ['bob', 'sp_bob', '76005']]
  for (const name of ['alice', 'bob', 'cara']) {
    const files = (await fs.readdir(folder(name), { recursive: true })).filter(file => file.endsWith('.png'))
    assert.deepEqual(files.sort(), saved.filter(([place]) => place === name)
      .map(([, owner, post]) => path.relative(folder(name), savedFile(folder(name), owner, post, 1))).sort())
    await plan.untouched(folder(name))
  }
  await plan.whole()

  await plan.choose(['sp_alice_two', 'sp_bob_two'])
  await plan.preview(1, 1)
  await until('one pair of folders', async () => await u.count(null, groups) === 1)
  await pick('alice', 'bob')
  const second = await plan.start(1)
  await until('held shared download', async () => (await plan.requests()).at(-1) === '76101')
  await plan.control(second, 'pause')
  await plan.phase(second, 'paused')
  await plan.dismiss()

  // Each party sees its own share of the first batch, also when all of it is shared.
  for (const [name, count, places] of [['Cara', 1, ['cara']], ['Bob', 3, ['alice', 'bob']], ['Alice', 4, ['alice', 'cara']]]) {
    await plan.visit(name)
    const activity = '.party-heading [data-testid="party-activity"]'
    if (name === 'Cara') {
      assert.equal(await u.count(null, activity), 0)
    } else {
      await u.expectText(activity, 'Downloading · 1')
      if (name === 'Alice') await u.screenshot('party-active-download')
    }
    await plan.open()
    await u.first(card(first))
    await u.expectText(card(first), `${d.completed} ${count}/${count}`)
    await plan.verified(first, count, count)
    for (const place of places) await u.expectText(card(first), folder(place))
    const visible = name === 'Cara' ? [first] : [first, second]
    assert.equal(await u.count(null, selector('batch')), visible.length)
    for (const id of visible) {
      assert.equal(await u.count(card(id), selector('shared')), 1)
      assert.deepEqual(await plan.controlsOf(id), [], 'A party must not control a shared batch')
    }
    if (name === 'Alice') await u.screenshot('shared-party')
    else await plan.dismiss()
  }

  // The older batch is second in the list, so opening the newest one would not do.
  const view = async (id, names, absent = []) => {
    await u.click(d.viewShared, { scope: card(id) })
    await u.first('.party-directory-heading')
    await u.first(card(id), dialog)
    await until('exact shared batch', () => u.evaluate((selector, all) => {
      const node = document.querySelector(selector)
      const box = node.getBoundingClientRect()
      return box.top < innerHeight && box.bottom > 0 &&
        (node.contains(document.activeElement) || document.querySelectorAll(all).length === 1)
    }, card(id), selector('batch')))
    for (const name of names) await u.expectText(card(id), name)
    const text = await u.text(card(id))
    for (const name of absent) assert(!text.includes(name), name + ' is not part of this batch')
  }
  await view(first, ['Alice', 'Bob', 'Cara'])
  await plan.dismiss()
  await plan.openParty('Alice')
  await view(second, ['Alice', 'Bob'], ['Cara'])
  await u.expectText(card(second), d.sharedBatch)
  assert.deepEqual(await plan.controlsOf(second), ['resume', 'cancel'])
  await u.screenshot('shared-controls')
  await plan.control(second, 'resume')
  await plan.phase(second, 'running')
  await plan.release('76101')
  await plan.phase(second, 'complete')
  await plan.verified(second, 1, 1)
  assert(await plan.exists(savedFile(folder('alice'), 'sp_alice_two', '76101', 1)))
  await plan.dismiss()
  await plan.whole()

  // A batch for Alice alone keeps its controls in her dialog.
  await plan.openParty('Alice')
  await plan.choose(['sp_solo'])
  await plan.preview(1, 1)
  assert.equal(await u.count(null, selector('folder')), 0)
  const solo = await plan.start(1)
  await until('held download of one party', async () => (await plan.requests()).at(-1) === '76201')
  assert.equal(await u.count(card(solo), selector('shared')), 0)
  assert.deepEqual(await plan.controlsOf(solo), ['pause', 'cancel'])
  await plan.control(solo, 'pause')
  await plan.phase(solo, 'paused')
  await plan.control(solo, 'resume')
  await plan.phase(solo, 'running')
  await plan.release('76201')
  await plan.phase(solo, 'complete')
  await plan.quiet()
  assert.equal(tasks().length, 7)
  assert.equal(new Set(await plan.requests()).size, 7)
  assert.equal((await plan.requests()).length, 7)
}

const review = {
  gallery: post => ['sp_gallery', post, 10],
  restore: ['sp_restore', '77004', 1],
  steady: ['sp_steady', '77006', 1]
}

/** Slice 3. Whole galleries need consent, and work that changed after approval waits for a new one. */
async function reviewJourney(u, plan) {
  const { d, h, card, paths, parties, tasks, until } = plan
  const { x } = plans['saved-plan-review']
  const file = ([owner, post, number]) => savedFile(paths.general, owner, post, number)
  const aside = path.join(paths.root, 'aside')
  await fs.mkdir(aside)
  const hide = target => fs.rename(target, path.join(aside, path.basename(target)))
  const restore = target => fs.rename(path.join(aside, path.basename(target)), target)
  await plan.connect('Alice', Object.keys(x).map(profile))
  await plan.open()

  // Unplug the drive between approval and handoff. The pause for the drive comes first and nothing is transferred.
  await plan.choose(['sp_pause'])
  await plan.preview(1, 1)
  await plan.unplug(paths.general)
  let paused
  try {
    paused = await plan.start(1)
    await plan.phase(paused, 'paused')
    await u.expectText(card(paused), d.reason_storage)
    assert(!(await u.text(card(paused))).includes(d.needsReview))
    await plan.quiet()
    assert.deepEqual(tasks(), [])
    await u.screenshot('review-drive-pause')
  } finally {
    await plan.plug(paths.general)
  }
  await plan.whole()
  await plan.control(paused, 'resume')
  await plan.phase(paused, 'complete')
  await plan.whole()

  await plan.choose(['sp_gallery', 'sp_restore', 'sp_expand', 'sp_steady'])
  await plan.preview(5, 5)
  const original = await plan.start(5)
  await until('finished originals', () => plan.batches().find(row => row.id === original).phase === 'complete', 45_000)
  await plan.verified(original, 25, 25)
  await until('verified originals', () => parties(
    "SELECT count(*) n FROM occurrence o JOIN content c ON c.id=o.item_id WHERE o.path LIKE ? AND o.available=1 AND o.current=1 AND c.sha IS NOT NULL",
    paths.general + '/%')[0].n === 26, 30_000)
  const receipt = post => tasks().find(task => task.url.endsWith('/' + post)).id
  const receipts = { steady: receipt('77006'), expand: receipt('77005') }
  await plan.dismiss()

  const expand = [1, 2, 3].map(number => file(['sp_expand', '77005', number]))
  const lost = [file(review.gallery('77002')), file(review.gallery('77003')), file(review.restore), ...expand, file(review.steady)]
  const bytes = digest(await fs.readFile(file(review.steady)))
  for (const target of lost) await hide(target)
  const since = Date.now()
  await u.click(null, { selector: '[data-testid="health-open"]' })
  await u.click(null, { selector: '[data-testid="health-start"]' })
  await until('confirmed losses', () => {
    const [scan] = parties('SELECT phase,checked,total,updated FROM health_scan')
    return scan?.phase === 'complete' && scan.updated >= since && scan.checked === scan.total
  }, 30_000)
  await u.expectText('.party-health-progress', h.complete)
  await plan.dismiss()

  // Only galleries that would repeat saved files need consent. The other three downloads do not wait for it.
  await plan.open()
  await plan.choose(['sp_gallery', 'sp_restore', 'sp_expand', 'sp_steady'])
  await u.select(selector('policy'), 'missing')
  const before = tasks()
  await u.click(null, { selector: selector('preview') })
  await u.first('section' + selector('review'))
  const galleries = `input${selector('gallery')}`
  const approved = expected => until(`${expected} approved galleries`, async () =>
    await u.count(null, galleries + ':checked') === expected)
  await until('two whole-gallery retries', async () => await u.count(null, galleries) === 2)
  await approved(0)
  await u.expectText(selector('review'), d.wholeGallery)
  await u.expectText(selector('review'), h.missingCount.replace('{{missing}}', 1))
  await u.expectText(selector('review'), plan.copy('repeat', 10))
  await plan.ready(3)
  await u.screenshot('review-gallery-consent')
  await u.click(null, { selector: galleries })
  await approved(1)
  await plan.ready(4)
  await u.click(null, { selector: selector('gallery-all') })
  await approved(2)
  await plan.ready(5)
  for (const index of [0, 1]) await u.click(null, { selector: galleries, index })
  await approved(0)
  await plan.ready(3)
  assert.deepEqual(tasks(), before, 'Choosing galleries must not start work')

  // After the preview one file comes back. Two of three come back elsewhere, so that retry would now repeat them.
  await restore(file(review.restore))
  await restore(expand[0])
  await restore(expand[1])
  const mixed = await plan.start(3)
  await u.expectText(card(mixed), d.alreadyPresent)
  await u.expectText(card(mixed), d.needsReview)
  await u.expectText(card(mixed), d.repairChanged)
  await until('unchanged repair', () => plan.exists(file(review.steady)))
  assert.equal(digest(await fs.readFile(file(review.steady))), bytes)
  await until('finished repair', () => tasks().every(task => task.status === 'completed'))
  await plan.quiet()
  const added = tasks().filter(task => !before.some(known => known.id === task.id))
  assert.deepEqual(added.map(task => task.recoveryOf), [receipts.steady], 'Only the unchanged repair may be queued')
  assert.equal(await plan.exists(expand[2]), false)
  await u.screenshot('review-mixed-outcome')

  await fs.writeFile(path.join(paths.root, 'review.json'), JSON.stringify({
    mixed, receipts, tasks: tasks(), requests: await plan.requests()
  }), { flag: 'wx', mode: 0o600 })
}

/** Reopen the library with work under review. It must wait, and its new preview covers nothing else. */
async function reviewRestartJourney(u, plan) {
  const { d, card, paths, tasks, until } = plan
  const saved = JSON.parse(await fs.readFile(path.join(paths.root, 'review.json'), 'utf8'))
  const { mixed, receipts } = saved
  await plan.visit('Alice')
  // The files that came back count again after the library has read them.
  await plan.refresh()
  await until('returned files in the library', () => plan.parties(`SELECT count(*) n FROM occurrence o
    LEFT JOIN health_probe h ON h.occurrence_id=o.id
    WHERE o.path LIKE '%/sp_expand/%' AND o.available=1 AND o.current=1 AND h.state IS NULL`)[0].n === 2, 30_000)
  await plan.open()
  await u.first(card(mixed))
  for (const text of [d.alreadyPresent, d.needsReview, d.repairChanged]) await u.expectText(card(mixed), text)
  await plan.quiet()
  assert.deepEqual(tasks(), saved.tasks, 'A restart must not start held work')
  assert.deepEqual(await plan.requests(), saved.requests)
  await u.screenshot('review-restored')

  await u.click(d.reviewChanges, { scope: card(mixed) })
  await u.first('section' + selector('review'))
  await u.expectText(dialog, d.reviewOnly)
  const gallery = `input${selector('gallery')}`
  await until('only the held gallery', async () => await u.count(null, gallery) === 1)
  assert.equal(await u.count(null, gallery + ':checked'), 0, 'Changed work needs new consent')
  await u.expectText(selector('review'), plan.copy('repeat', 3))
  assert.equal(await u.count(null, selector('start') + ':enabled'), 0)
  await u.screenshot('review-held-work')
  assert.deepEqual(tasks(), saved.tasks, 'A new preview must not start held work')
  await u.click(null, { selector: gallery })
  const repair = await plan.start(1)
  const third = savedFile(paths.general, 'sp_expand', '77005', 3)
  await until('approved gallery retry', () => plan.exists(third))
  await plan.verified(repair, 3, 3)
  await plan.quiet()
  const added = tasks().filter(task => !saved.tasks.some(known => known.id === task.id))
  assert.deepEqual(added.map(task => task.recoveryOf), [receipts.expand])
  assert.deepEqual(await plan.requests(), [...saved.requests, '77005'])
  // The two galleries that nobody approved are still incomplete.
  for (const post of ['77002', '77003']) {
    assert.equal(await plan.exists(savedFile(paths.general, 'sp_gallery', post, 10)), false)
  }
  await plan.untouched(paths.general)
}

/** Exercise the desktop command, real mapping queue, file staging and receipts together. */
async function updateJourney(u, plan, { locale, fill }) {
  const { paths, until, parties, tasks, requests, batches } = plan
  const copy = locale.partyUpdate
  const owners = ['moth_trail', 'moth_ridge']
  const listings = ['tweets', 'media', 'with_replies', 'highlights', 'timeline', 'likes', 'following', 'followers']
  const checks = owners.flatMap(owner => listings.map(listing => owner + '/' + listing))
  const notice = '.party-update-notice'
  const read = () => parties('SELECT body FROM party_update ORDER BY rowid').map(row => JSON.parse(row.body))
  const snapshot = async file => {
    const { ino, mtimeMs, size } = await fs.stat(file)
    return { ino, mtimeMs, size, sha: digest(await fs.readFile(file)) }
  }
  const update = async (added, restored) => {
    const prior = read().length
    await u.click(copy.start, { selector: '.party-update-button' })
    const outcome = await until('the desktop update result', () => {
      const jobs = read()
      if (jobs.length === prior) return
      assert.equal(jobs.length, prior + 1)
      const { result } = jobs.at(-1)
      return ['finished', 'paused', 'cancelled'].includes(result.phase) && result
    }, 80_000)
    assert.equal(outcome.phase, 'finished', JSON.stringify(outcome))
    assert.deepEqual(outcome.issues, [])
    assert.equal(outcome.reason, null, JSON.stringify(outcome))
    assert.equal(outcome.checked, 2)
    assert.equal(outcome.added, added)
    assert.equal(outcome.restored, restored)
    assert.equal(outcome.missing + outcome.unverified + outcome.partial, 0)
    const seen = (await fs.readFile(path.join(paths.root, 'checks'), 'utf8')).trim().split('\n')
    assert.deepEqual(seen.sort(), Array.from({ length: prior + 1 }, () => checks).flat().sort())
    const message = added ? fill(copy.added, { count: added })
      : restored ? fill(copy.restored, { count: restored }) : copy.noNew
    await u.expectText(notice, message)
    await until('three saved gallery tiles', async () => await u.count(null, '.party-tile') === 3)
    // Every listing reported the same post for its account. Preserve all sixteen
    // source records and show two posts, even after the retry adds a new receipt.
    assert.equal(parties("SELECT count(*) n FROM mapped_post WHERE post IN ('78001','78002')")[0].n, 16)
    await u.first('.party-tabs button:nth-child(2) .party-tab-count[data-count="2"]')
    await u.screenshot(added ? 'new-files' : restored ? 'restored-file' : 'up-to-date')
  }

  await plan.connect('Moth', owners.map(profile))
  assert.deepEqual(read(), [])
  assert.deepEqual(await requests(), [])
  assert.equal(await u.count(null, '.party-update-button'), 1)
  await update(3, 0)
  assert.deepEqual((await requests()).sort(), ['78001', '78002'])
  assert.equal(batches().length, 1)
  const first = savedFile(paths.general, owners[0], '78001', 1)
  const second = savedFile(paths.general, owners[0], '78001', 2)
  const original = await snapshot(first)
  const missing = await snapshot(second)
  await fs.rename(second, path.join(paths.root, 'disconnected.png'))
  assert.equal(await plan.exists(second), false)
  // No separate scan or approval between the loss and the next update.
  await update(0, 1)
  assert.deepEqual(await snapshot(first), original, 'The companion file changed')
  assert.equal((await snapshot(second)).sha, missing.sha)
  assert.deepEqual((await requests()).sort(), ['78001', '78001', '78002'])
  assert.equal(batches().length, 2)
  assert(await u.evaluate(() => {
    const button = document.querySelector('.party-update-time')
    return Boolean(button?.textContent && button.getAttribute('aria-label')?.includes(button.textContent))
  }), 'The update history control must include its visible label')
  // Follow a result from inside a different post. Back must return to that post.
  await u.click(null, { selector: '.party-tabs button:nth-child(2)' })
  await u.click('78002', { selector: '.party-post-open' })
  await u.expectText('.party-post-detail h2', '78002')
  await u.click(fill(copy.restored, { count: 1 }), { scope: notice })
  await u.expectText('.party-post-filters', locale.partyPostDetail.results)
  await until('only the restored post is visible', async () =>
    (await u.count(null, '.party-post-open')) === 1 && (await u.count(null, '.party-post-open', '78001')) === 1)
  assert.equal(await u.count(null, '.party-post-detail'), 0)
  await u.click(null, { selector: '.party-trail button' })
  await u.expectText('.party-post-detail h2', '78002')
  await u.click(null, { selector: '.party-tabs button:first-child' })
  await until('the gallery is back', async () => (await u.count(null, '.party-tile')) === 3)
  const before = tasks()
  await update(0, 0)
  assert.deepEqual(await snapshot(first), original)
  assert.deepEqual(tasks(), before)
  assert.deepEqual((await requests()).sort(), ['78001', '78001', '78002'])
  await plan.quiet()
}
