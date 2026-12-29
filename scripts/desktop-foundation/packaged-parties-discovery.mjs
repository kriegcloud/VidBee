import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { accounts } from './packaged-parties-fixture.mjs'

const dialog = '[role="dialog"]'
const discover = '.party-discovery'
const rows = discover + ' > ul > li'
const conflict = 'https://github.com/another-owner'
const paste = [accounts.instagram, 'https://x.com/deferred', 'https://github.com/rejected', 'bad-url', conflict]
const request = (partyId, urls) => ({partyId, requestId: 'synthetic-review', urls, accountIds: []})

// Check the composited pixels. A canvas element alone can be empty or obscured by one oversized node.
async function inspectGraph(u, until) {
  const point = await until('a drawn account on the Connections graph', async () => {
    const clip = await u.evaluate(() => {
      const panel = document.querySelector('.party-network')
      if (!panel?.querySelector('canvas')) return null
      const {x, y, width, height} = panel.getBoundingClientRect()
      return {x, y, width, height, scale:1}
    })
    if (!clip) return null
    const {data} = await u.cdp.send('Page.captureScreenshot', {format:'png', fromSurface:true, clip})
    return u.evaluate(async (data, clip) => {
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes], {type:'image/png'}))
      const {width, height} = image
      const context = new OffscreenCanvas(width,height).getContext('2d')
      context.drawImage(image,0,0)
      image.close()
      const pixels = context.getImageData(0,0,width,height).data
      // Account markers use the green accent on both themes. Require a filled
      // circle and surrounding space so a line or a solid panel cannot pass.
      const green = (x,y) => {
        const i = 4*(y*width+x)
        return pixels[i+1] > pixels[i]+24 && pixels[i+1] > pixels[i+2]+20
      }
      for (let y=15;y<height-15;y++) {
        for (let x=15;x<width-15;x++) {
          if (green(x,y) && green(x+6,y) && green(x-6,y) && green(x,y+6) && green(x,y-6) &&
              !green(x+14,y) && !green(x-14,y)) {
            return {x:clip.x+x, y:clip.y+y}
          }
        }
      }
      return null
    },data,clip)
  })
  await u.screenshot('connections')
  for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
    await u.cdp.send('Input.dispatchMouseEvent',{type, ...point,
      ...(type==='mouseMoved'?{}:{button:'left',clickCount:1})})
  }
  await u.first('.party-connection-open[aria-expanded="true"]')
  const label = await u.text('.party-connection-open[aria-expanded="true"]')
  assert.match(label,/northline/i)
  await u.screenshot('inspected-account')
}

// Two accounts have the same handle. The owner must be able to select only
// the X explanation and its endpoint, and inspect the result before saving.
async function friendPreview(u,d) {
  const scope = '.party-connections'
  const check = {scope,selector:'.party-connection-heading input[type=checkbox]'}
  await u.click(d.share,{scope})
  await u.field(scope+' .party-review-inputs input','Preview recipient')
  await u.click('X · '+d.linkedReview+' northline',check)
  await u.click(d.requires.replace('{{record}}','X · northline'),{scope})
  await u.click(d.preview+' · 2',{scope})
  const preview = '.party-recipient-preview'
  await u.expectText(preview,accounts.x)
  await u.expectText(preview, 'X · '+d.linkedReview+' · northline')
  const result = await u.evaluate(() =>
    JSON.parse(document.querySelector('.party-recipient-preview pre').textContent))
  assert.equal(result.records.length,2)
  const account = result.records.find(row=>row.kind==='account')
  assert.equal(account.url, accounts.x)
  const explanation = result.records.find(row=>row.kind==='evidence')
  assert.equal(explanation.site, 'x')
  assert.equal(explanation.related, account.id)
  assert.doesNotMatch(JSON.stringify(result),/instagram|Preview recipient|another-owner/i)
  await u.evaluate(() => document.querySelector('.party-recipient-preview').scrollIntoView({block:'center'}))
  await u.screenshot('friend-preview')
}

async function connect(url, headers) {
  const client = new Client({ name: 'offline-discovery-check', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers, redirect: 'error' }
  }))
  return client
}

async function ownerClient(owned) {
  const endpoint = JSON.parse(await fs.readFile(path.join(owned.run, 'mcp.json'), 'utf8'))
  assert(endpoint.enabled && endpoint.pid === Number(owned.appPid))
  assert(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(endpoint.url))
  const client = await connect(endpoint.url, { Authorization: 'Bearer ' + endpoint.token })
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    assert(!result.isError, name + ' failed: ' + result.content[0]?.text?.slice(0, 250))
    return result.structuredContent.result
  }
  return { call, close: () => client.close(), endpoint: endpoint.url }
}

// Test files, credentials and the X clipboard are private to the verified test namespace.
async function localInputs(owned, call, partyId, until) {
  const instagram = path.join(owned.run, 'instagram.json')
  await fs.writeFile(instagram, JSON.stringify({
    profile_user: [{string_map_data: {Username: {value: 'unselected_user'}}}],
    relationships_following: []
  }), {flag:'wx'})
  const preview = await call('preview_party_participant', {partyId,file:instagram})
  assert.deepEqual(preview.categories, [
    {category:'profile', count:1, status:'complete'},
    {category:'connections', count:0, status:'empty'},
    {category:'media', count:0, status:'missing'}
  ])
  const file = path.join(owned.run, 'sample.vcf')
  await fs.writeFile(file, [
    'BEGIN:VCARD','VERSION:4.0','FN:Sample','EMAIL:unselected@example.invalid',
    'URL:https://github.com/synthetic-user','URL:https://github.com/repeated-user','END:VCARD',''
  ].join('\r\n'), {flag:'wx'})
  const { token } = await call('preview_party_participant', {partyId,file})
  const {rows} = await call('list_party_participant_rows', {partyId,token,category:'contact'})
  const account = rows.find(row => row.url === 'https://github.com/synthetic-user')
  assert(account)
  const selected = { partyId, token, positions: [account.position] }
  const imported = await call('import_party_participant', selected)
  assert.equal((await call('import_party_participant', selected)).id, imported.id)
  assert.equal(imported.count, 1)
  const tools = await call('get_party_discovery_tools', {partyId})
  assert(tools.sidecars)
  const saved = path.join(owned.run, 'account.json')
  const id = '7123456789012345678'
  const body = '{"login":"synthetic-user","id":' + id + ',"gists_url":"x","received_events_url":"x"}'
  await fs.writeFile(saved, body, {flag:'wx'})
  // Maigret normally checks a network response. Supply that exact input offline
  // to the packaged interpreter and rule files, without a development environment.
  const resources = path.join(owned.build,'resources')
  const resultBytes = execFileSync(path.join(resources,'face-recognition/runtime/bin/python3'), [
    '-I','-B','-u',path.join(resources,'party-sidecars/worker.py')
  ], {
    env: {LANG:'C.UTF-8'}, encoding:'utf8', timeout:8500, maxBuffer:2048,
    input:JSON.stringify({
      tool:'maigret', site:'github', handle:'synthetic-user',
      url:'https://api.github.com/users/synthetic-user', status:200, body
    })
  })
  assert.deepEqual(JSON.parse(resultBytes),{status:'complete',handle:'synthetic-user',native:null})
  const job = await call('start_party_discovery_job', {
    partyId, requestId:'saved-only', source:'socid', file:saved, url:account.url
  })
  const coverage = await until('offline parser complete', async () => {
    const data = await call('get_party_discovery_coverage', {partyId,runId:job.id})
    return data.run.finished !== null && data
  })
  assert.equal(coverage.run.status, 'complete')
  assert.equal(coverage.rows[0].requests, 0)
  const read = await call('review_party_accounts', {partyId,view:'run',runId:job.id})
  assert.equal(read.rows[0].native, id)
  assert.equal(read.rows[0].state, 'pending')
  console.log('Read the synthetic response with packaged Maigret and socid-extractor')
  const html = path.join(owned.run, 'sample.html')
  await fs.writeFile(html, '<a rel="me" href="https://github.com/synthetic-user">me</a><a href="https://x.com/unrelated">ordinary</a>',{flag:'wx'})
  const page = await call('start_party_discovery_job', {
    partyId, requestId:'local-declaration', source:'profile', file:html, url:'https://example.org/sample'
  })
  const links = await until('offline profile complete', async () => {
    const data = await call('get_party_discovery_coverage', {partyId, runId:page.id})
    return data.run.finished !== null && data
  })
  assert.equal(links.run.status, 'complete')
  assert.equal(links.rows[0].requests, 0)
  const result = await call('review_party_accounts', {partyId,view:'run',runId:page.id})
  assert.deepEqual(result.rows.map(row=>row.url),[account.url])
  const repeated = rows.find(row => row.url === 'https://github.com/repeated-user')
  assert(repeated)
  await reviewRepeatedImport(call, partyId, token, account.position, repeated.position)
}

// Select a repeated observation from the second live batch, through the owner
// endpoint and account worker. Only that batch supplies the accepted reason.
async function reviewRepeatedImport(call, partyId, token, first, second) {
  const load = positions => call('import_party_participant', {partyId,token,positions})
  const rows = async run => (await call('review_party_accounts', {partyId,view:'run',runId:run.id})).rows
  const original = await load([first,second])
  const later = await load([second])
  const [, old] = await rows(original)
  const [row] = await rows(later)
  assert.equal(row.id, old.id)
  assert.equal(old.position, 2)
  assert.equal(row.position, 1)
  assert.equal(row.origins, 1)
  assert.deepEqual(row.candidate, {...old.candidate,runId:later.id})
  await call('decide_party_account', {partyId,requestId:'repeat-defer',candidate:row.candidate,action:'defer'})
  const [deferred] = await rows(later)
  const preview = await call('preview_party_review', {partyId,action:'accept',selection:[deferred.candidate]})
  await call('apply_party_accounts', {token:preview.token})
  const candidateId = row.candidate.id
  const history = await call('get_party_review_history', {partyId,candidateId})
  assert.deepEqual(history.rows.map(d=>d.reason).sort(), ['accept','defer'])
  assert(history.rows.every(d=>d.runId===later.id && d.evidenceId===row.id))
  const reasons = async () => (await call('list_party_connections', {partyId,kind:'evidence'})).rows
    .filter(item=>item.candidateId===candidateId).map(item=>item.runId)
  assert.deepEqual(await reasons(), [later.id])
  await call('withdraw_party_discovery', {partyId,runId:original.id})
  assert.deepEqual(await reasons(), [later.id])
  await call('withdraw_party_discovery', {partyId,runId:later.id})
  assert.deepEqual(await reasons(), [])
  const [accepted] = await rows(later)
  assert.equal(accepted.state, 'accepted')
  const correction = await call('preview_party_review', {partyId,action:'unlink',selection:[accepted.candidate]})
  await call('apply_party_accounts', {token:correction.token})
  assert.equal((await rows(later))[0].state, 'withdrawn')
  console.log('Verified a repeated import, decision history and withdrawal through the owner endpoint')
}

async function share({call, endpoint}, run, partyId, until, correct) {
  const {rows} = await call('list_party_connections', {partyId})
  const link = rows.find(item => item.kind === 'account' && item.site === 'x')
  const explanation = rows.find(item => item.kind === 'evidence' && item.related === link.id)
  const media = rows.find(item => item.kind === 'media' && item.value === 'image' && item.choice === 'ready')
  assert(link && explanation && media)
  const {preview} = await call('get_party_connection_preview', {partyId,id:media.id})
  assert(preview.startsWith('data:image/jpeg;base64,'))
  const selection = await call('preview_party_friend_selection', {
    partyId, name:'Private recipient', records:[link.id, explanation.id, media.id]
  })
  assert.deepEqual(selection.omitted, [])
  const {id, version} = await call('save_party_friend_selection', {partyId,token:selection.token})
  const ref = {partyId,id,version}
  await call('connect_party_friend', ref)
  const config = await run("JSON.parse(process.mainModule.require('electron').clipboard.readText()).mcpServers['vidbeep-friend']")
  assert.equal(config.url, endpoint + '/parties')
  const client = await connect(config.url, config.headers)
  const read = async (name) => {
    const data = await client.callTool({name,arguments:{}})
    assert(!data.isError)
    return JSON.parse(data.content[0].text)
  }
  try {
    const listing = await client.listTools()
    assert.equal(listing.tools.length, 5)
    assert(listing.tools.every(t => t.annotations.readOnlyHint))
    assert.equal((await read('get_shared_party')).total, 0)
    assert.equal((await read('list_shared_accounts')).revision, selection.view.revision)
    assert.equal((await read('get_shared_evidence')).total, 1)
    const result = await client.callTool({name:'list_shared_media',arguments:{}})
    assert.equal(result.content[1].data, preview.split(',')[1])
    await correct()
    await until('withdrawn account absent from friend view', async () => (await read('list_shared_accounts')).total === 0)
    assert.equal((await read('get_shared_evidence')).total, 0)
    await call('stop_party_friend', ref)
    const stopped = await fetch(config.url, { method:'POST', headers:config.headers, redirect:'error' })
    assert.equal(stopped.status, 401)
    await stopped.body.cancel()
  } finally {
    await client.close()
  }
}

export async function discoveryJourney(u, observer, owned, {
  readDb, until, queue, createParty, refresh, fill, party, dismiss, run, locale, variant
}) {
  const {parties:p, partyAccounts:a, partyDiscovery:d} = locale
  const restart = variant === 'discovery-restart'
  const before = queue(owned)
  const receipt = path.join(path.dirname(owned.run), 'discovery', 'saved.json')
  const owner = await ownerClient(owned)
  const {call} = owner
  const idle = () => until('offline scan and media verification idle', async () => {
    const status = await call('get_party_status')
    return !status.scanning && status.pending === 0
  }, 30000)
  const sql = (query, ...args) => readDb(owned, 'parties.db', db => db.prepare(query).all(...args))
  const tab = (label) => u.click(label, {scope:dialog, selector:'nav button'})
  const inReview = label => u.click(label,{scope:discover})
  const open = async () => {
    await u.click(p.accounts, {scope:'.party-tabs',prefix:true})
    await tab(d.title)
    await u.first(discover)
  }
  const rowFor = async (label) => {
    const position = await until('review row ' + label, () => u.evaluate((selector,text) =>
      Array.from(document.querySelectorAll(selector)).findIndex(el => el.innerText.includes(text)) + 1, rows, label))
    return rows + ':nth-child(' + position + ')'
  }
  const start = async (saved) => {
    await inReview(d.add)
    const addresses = saved ? paste : [accounts.x, ...paste]
    await u.field(discover + ' textarea', addresses.join('\n'))
    if (saved) {
      await u.click(a.savedProfiles, {scope:discover,selector:'summary',prefix:true})
      await u.click('X · northline',{scope:discover,selector:'.party-account-choice',prefix:true})
    }
    await inReview(d.start + ' · 6')
    await u.expectText(discover,a.invalid)
    await u.expectText(discover,fill(a.heldBy,{name:'Other'}))
    assert.equal(await u.count(null,rows),6)
  }
  const review = (partyId, view, extra = {}) => call('review_party_accounts',{partyId,view,...extra})
  const states = async (partyId,runId) => (await review(partyId,'run',{runId})).rows.slice(0,4).map(row=>row.state)
  const accepted = ['accepted','accepted','deferred','rejected']
  try {
    if (!restart) {
      await createParty(u,'Northline','collective')
      await refresh(u)
      await idle()
      const partyId = sql("SELECT id FROM party WHERE name='Northline'")[0].id
      const other = await call('create_party',{name:'Other',kind:'person'})
      const batch = await call('discover_party_accounts',request(other.id,[conflict]))
      const candidate = (await review(other.id,'run',{runId:batch.id})).rows[0].candidate
      const {token} = await call('preview_party_review',{partyId:other.id,action:'accept',selection:[candidate]})
      const delta = await call('apply_party_accounts',{token})
      await idle()
      await open()
      await start(true)
      await u.click(d.defer,{scope:await rowFor('x.com/deferred')})
      await u.expectText(discover,d.deferred)
      await u.click(d.reject,{scope:await rowFor('github.com/rejected')})
      await u.expectText(discover,d.rejected)
      const check = '.party-review-title input[type=checkbox]'
      // Deferred rows remain eligible for an explicit later decision. Leave that one unchecked.
      await until('three eligible profiles',async()=>await u.count(discover,check)===3)
      for (const url of [accounts.x, accounts.instagram]) {
        await u.click(null,{scope:await rowFor(url),selector:check})
      }
      await until('only the two chosen profiles',async()=>await u.count(discover,check + ':checked')===2)
      assert.equal(await u.count(await rowFor('x.com/deferred'),check + ':checked'),0)
      await u.screenshot('mixed-review')
      await inReview(a.previewLink + ' · 2')
      await u.expectText(dialog,a.preview)
      await u.screenshot('two-accounts')
      await u.click(d.accept,{scope:dialog})
      await u.expectText(dialog,a.accountChanged)
      await dismiss(u)
      await idle()
      const runId = (await call('list_party_discovery_runs',{partyId})).rows[0].id
      assert.deepEqual(await states(partyId,runId),accepted)
      const item = (await call('list_party_library',{partyId})).rows.find(row=>row.kind==='image'&&row.verified)
      assert(item)
      await call('judge_party_appearance',{
        partyId, itemId:item.id, version:item.version, targetId:other.id,
        expected:'unjudged',expectedVersion:0,verdict:'appears'
      })
      await fs.writeFile(receipt,JSON.stringify({
        partyId,runId,token,delta,other:other.id,item:item.id
      }),{flag:'wx',mode:0o600})
    } else {
      const {partyId,runId,token,delta,item,other} = JSON.parse(await fs.readFile(receipt,'utf8'))
      await party(u,'Northline')
      await idle()
      assert.deepEqual(await states(partyId,runId),accepted)
      assert.deepEqual(await call('apply_party_accounts',{token}),delta)
      await open()
      await inReview(d.history)
      await u.expectText(discover,d.accepted)
      await u.expectText(discover,d.rejected)
      await u.screenshot('recovered-decisions')
      await tab(d.graph)
      await u.first('.party-connection-open')
      await inspectGraph(u, until)
      console.log('Rendered and inspected a Sigma account node')
      await friendPreview(u,d)
      assert.deepEqual(await call('list_party_friend_selections',{partyId}),[])
      await tab(d.title)
      await inReview(d.history)
      await share(owner,run,partyId,until,async () => {
        await u.click(locale.partyAccountActions.remove,{scope:await rowFor('x.com/northline')})
        await u.expectText(dialog,a.preview)
        await u.screenshot('unlink-one')
        await u.click(locale.partyAccountActions.removeConfirm,{scope:dialog})
        await u.expectText(dialog,a.accountChanged)
        await idle()
      })
      await start(false)
      await u.expectText(discover,d.withdrawn)
      await u.screenshot('after-repeat')
      await inReview(d.queue)
      await u.expectText(discover,d.deferred)
      assert.deepEqual(await states(partyId,runId),['withdrawn','accepted','deferred','rejected'])
      assert.deepEqual((await review(partyId,'queue')).rows.map(row=>row.account).sort(),['another-owner','deferred'])
      assert.deepEqual((await call('list_party_profiles',{partyId})).rows.map(row=>row.url),[accounts.instagram])
      assert.deepEqual((await call('list_party_profiles',{partyId:other})).rows.map(row=>row.url),[conflict])
      assert.equal(sql('SELECT verdict FROM appearance WHERE party_id=? AND item_id=?',other,item)[0].verdict,'appears')
      await dismiss(u)
      await localInputs(owned,call,partyId,until)
      assert.equal(sql("SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%unselected@example.invalid%'")[0].n,0)
    }
    const audit = await observer.read()
    observer.check(audit)
    assert(audit.methods.includes('Parties.PreviewReview'))
    assert.equal(audit.methods.filter(method => method === 'Parties.ApplyAccounts').length,1)
    assert(!audit.methods.includes('Parties.StartDiscoveryJob'))
    assert.deepEqual(queue(owned),before,'No download, transcription or queue changes')
  } finally {
    await owner.close()
  }
}
