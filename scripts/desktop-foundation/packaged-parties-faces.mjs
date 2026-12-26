import assert from 'node:assert/strict'

// Exercise the installed worker via the renderer, using only the isolated synthetic fixture.
export async function faceJourney(u, observer, owned, { readDb, until, createParty, party, rail, locale, variant, long }) {
  const selector = key => `[data-testid="faces-${key}"]`
  const click = async key => {
    if (key === 'scan') {
      await until('recognition enabled', () => u.view('!!document.querySelector("[data-testid=faces-scan]")'))
      if (await u.count(null, '.party-face-settings:not([open])')) {
        await u.click(null, { selector: '.party-face-settings summary' })
      }
    }
    await u.click(null, { selector: selector(key) })
  }
  const count = table => readDb(owned, 'parties.db', db => db.prepare(`SELECT count(*) n FROM ${table}`).get().n)
  // A running scan never moves the faces on screen. Ask for the new ones, as a person does.
  const refresh = (name, done) => until(name, async () => {
    if (await done()) return true
    if (await u.count(null, selector('latest') + '[aria-disabled="false"]')) await click('latest')
    return false
  }, 30000)
  const restart = variant !== 'faces' && variant !== 'faces-load'
  if (restart) await party(u, 'Studio guest')
  else await createParty(u, 'Studio guest', 'person')
  await until('library loaded', async () => (await observer.read()).methods.includes('Parties.Library'))
  if (variant === 'faces-cleared') await createParty(u, 'New guest', 'person')
  else {
    await rail(u, locale.partyAccounts.nav)
    await u.first('.party-directory-heading')
  }
  await u.expand('.party-tools-toggle')
  await click('open')
  if (variant === 'faces-load') {
    const { measureFaceLoad } = await import('./packaged-parties-face-load.mjs')
    await measureFaceLoad({ u, owned, readDb, until, refresh, selector, click, count })
  } else if (!restart) {
    await click('enable')
    await click('scan')
    if (long) {
      await until('scanning the first video', () => count('face_sample WHERE staging IS NOT NULL') > 0, 30000)
      await u.first(selector('pause'))
      const start = performance.now()
      await click('pause')
      await u.first(selector('resume'))
      await until('discarded interrupted frames', () => count('face_sample WHERE staging IS NOT NULL') === 0)
      process.stdout.write(`Pause acknowledged in ${Math.round(performance.now() - start)} ms\n`)
      await click('resume')
    }
    await until('real packaged detections', () => {
      assert.equal(count("face_job WHERE state='failed'"), 0, 'packaged inference failed')
      return count("face_job WHERE state='complete'") >= 2 && !count("face_job WHERE state='pending'") &&
        count('face_sample WHERE staging IS NULL') >= 3
    }, 60000)
    // Several frames of one visit share a single tile.
    const visits = count('face_sample WHERE staging IS NULL AND id=moment')
    await refresh('every visit on screen', async () => await u.count(null, selector('tile')) === visits)
    await u.first(selector('assign'))
    await u.click(null, { selector: selector('tile') + ':has(.party-face-clock)' })
    await u.first(selector('jump'))
    assert.equal(await u.count(null, selector('jump')), long ? 3 : 2)
    if (long) {
      await u.click(null, { selector: selector('jump'), index: 2 })
      await until('closing visit', () => u.view('document.querySelector(".party-stage video")?.currentTime >= 3595'))
    }
    await u.click(null, { selector: selector('jump'), index: 1 })
    await until('second video visit', () => u.view(long
      ? 'Math.abs(document.querySelector(".party-stage video")?.currentTime - 1800) < 4'
      : 'document.querySelector(".party-stage video")?.currentTime >= 9'))
    await click('jump')
    await until('early video visit', () => u.view('document.querySelector(".party-stage video")?.currentTime < 4'))
    await u.key('Escape', 27)
    if (!long) {
      const shown = (name, faces) => until(name, async () => await u.count(null, selector('tile')) === faces)
      const leftOut = () => u.count(null, '[data-excluded]')
      // Leaving a face out concerns only the next name.
      await click('exclude')
      await until('one face left out', async () => await leftOut() === 1)
      await click('reset')
      await until('whole group again', async () => await leftOut() === 0)
      // Hiding a face lasts until someone restores it.
      await click('queue-unassigned')
      await shown('unnamed faces', visits)
      await click('select')
      await click('ignore')
      await until('one hidden face', () => count('face_ignore') === 1)
      await shown('hidden face gone', visits - 1)
      await click('queue-ignored')
      await shown('hidden face in its own list', 1)
      await click('select')
      await click('restore')
      await until('restored face', () => count('face_ignore') === 0)
      await click('queue-history')
      await shown('every visit again', visits)
      assert.equal(count('face_sample WHERE party_id IS NOT NULL'), 0)
      assert.equal(count('appearance'), 0)
    }
    await click('assign')
    if (long) await click('person')
    else {
      await click('new-person')
      await u.field('.party-form input', 'Guest from group')
      await u.click(null, { selector: '.party-form [type="submit"]' })
      await until('person created from group', () => count("party WHERE name='Guest from group' AND kind='person'") === 1)
    }
    await until('selected face linked', () => count('face_sample WHERE party_id IS NOT NULL') > 0)
    assert.equal(count('appearance'), 0)
    assert.equal(count('face_sample WHERE approved=1'), 0)
    await u.first('[data-kind="named"]')
    const named = key => u.click(null, { selector: '[data-kind="named"] ' + selector(key) })
    await named('select-all')
    await named('approve')
    await until('approved references', () => count('face_sample WHERE approved=1') > 0)
    assert.equal(count('appearance'), 0)
    await named('select-all')
    await named('confirm')
    await until('confirmed file', () => count('appearance') > 0)
    assert.equal(count('appearance'), 2)
    await named('select-all')
    if (!long) {
      await named('move')
      await click('person')
      await click('review')
      await until('moved faces with both files returned to review', () =>
        !count('appearance') && !count('face_support') && !count('face_sample WHERE approved=1') &&
        count("face_sample WHERE party_id IN (SELECT id FROM party WHERE name='Studio guest')") > 0)
      await named('select-all')
      await named('confirm')
      await until('both confirmed for the other guest', () => count('appearance') === 2)
      await named('select-all')
    }
    await named('remove')
    await click('keep')
    await until('correction retained both file judgments', () =>
      count('face_support') === 0 && count('appearance') === 2)
    await click('assign')
    await click('person')
    await named('select-all')
    await named('approve')
    await until('references restored', () => count('face_sample WHERE approved=1') > 0)
    await click('disable')
    await u.first(selector('enable'))
  } else if (variant === 'faces-cleared') {
    await u.first(selector('enable'))
    for (const table of ['face_job', 'face_sample', 'face_crop', 'face_vector', 'face_ignore', 'face_support', 'face_suggestion', 'face_rejection']) {
      assert.equal(count(table), 0)
    }
    assert.equal(count('appearance'), 2)
    await click('enable')
    await click('scan')
    await until('fresh scan', () => count("face_job WHERE state='complete'") === 2, 60000)
    await click('choose-references')
    await click('select')
    await click('approve')
    await until('one photo reference', () => count('face_sample WHERE approved=1') === 1)
    const suggested = key => u.click(null, { selector: '[data-kind="suggested"] ' + selector(key) })
    await suggested('select-all')
    await suggested('confirm')
    await until('only the video added', () => count('appearance') === 3)
    await click('deep')
    if (long) {
      await until('active deep scan', () => count('face_sample WHERE staging IS NOT NULL') > 0, 30000)
      await click('disable')
      await u.first(selector('enable'))
      await until('disabled worker cleaned up', () => count('face_sample WHERE staging IS NOT NULL') === 0)
      assert.equal(count('face_sample WHERE approved=1'), 1)
      await click('enable')
    }
    await until('deep scan finished', () => count("face_job WHERE deep=1 AND state='complete'") === 1, 90000)
    assert.equal(count('appearance'), 3)
    assert.equal(count('face_sample WHERE approved=1'), 1)
  } else {
    await u.first(selector('enable'))
    assert(count('face_sample WHERE approved=1') > 0)
    const confirmed = count('appearance')
    assert(confirmed > 0)
    await click('delete')
    await u.first(selector('delete-agree'))
    await u.key('Escape', 27)
    await until('cancelled deletion', async () => !await u.count(null, selector('delete-agree')))
    assert(count('face_sample WHERE approved=1') > 0)
    await click('delete')
    await click('delete-agree')
    await click('delete-confirm')
    await until('cleared index', () => count('face_job') === 0)
    assert.equal(count('face_sample'), 0)
    assert.equal(count('face_ignore'), 0)
    assert.equal(count('appearance'), confirmed)
  }
  observer.check(await observer.read())
}
