import { crc32, deflateRawSync } from 'node:zlib'
import { expect, it } from '@effect/vitest'
import AdmZip from 'adm-zip'
import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import { parseParticipant } from '../../src/main/lib/legacy/PartyParticipant.driver.js'

const bytes = (value) =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const parse = (value, name = 'input.json') => parseParticipant(name, bytes(value))
const vcard = (...lines) => ['BEGIN:VCARD', ...lines, 'END:VCARD', ''].join('\r\n')
const find = (result, label) => result.rows.find((row) => row.label === label)
const rejects = (name, input) =>
  expect(() => parseParticipant(name, input)).toThrow(/^Invalid participant input$/)

const profile = {
  profile_user: [
    {
      title: '',
      media_map_data: {
        'Profile Photo': {
          uri: 'media/profile/1.jpg',
          creation_timestamp: 1_700_000_000,
          title: ''
        }
      },
      string_map_data: {
        Username: { href: '', value: 'North.Line', timestamp: 0 },
        Name: { href: '', value: 'Ren\u00c3\u00a9e', timestamp: 0 },
        Bio: { href: '', value: 'Works with @studio.example', timestamp: 0 },
        Website: { href: '', value: 'https://example.com/north', timestamp: 0 },
        'Phone Number': { href: '', value: '+1 213 373 4253', timestamp: 0 },
        Gender: { href: '', value: '', timestamp: 0 }
      }
    }
  ]
}
const follower = (value, timestamp = 1_700_000_001) => ({
  title: '',
  media_list_data: [],
  string_list_data: [{ href: `https://www.instagram.com/${value}`, value, timestamp }]
})
const following = {
  relationships_following: [
    {
      title: 'friend.two',
      string_list_data: [
        { href: 'https://www.instagram.com/_u/friend.two', timestamp: 1_700_000_002 }
      ]
    }
  ]
}

/** Build one archive with controllable, possibly hostile directory fields. */
const archive = (members, { comment = '' } = {}) => {
  const locals = []
  const centrals = []
  let offset = 0
  for (const member of members) {
    const name = Buffer.from(member.name)
    const content = Buffer.from(member.content ?? '')
    const method = member.method ?? 8
    const data = method === 8 ? deflateRawSync(content) : content
    const size = member.size ?? content.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04_03_4b_50, 0)
    local.writeUInt16LE(member.flags ?? 0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    const localName = Buffer.from(member.localName ?? member.name)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02_01_4b_50, 0)
    central.writeUInt16LE(member.flags ?? 0, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(member.crc ?? crc32(content), 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(member.mode ?? 0, 40)
    central.writeUInt32LE(member.offset ?? offset, 42)
    locals.push(local, localName, data)
    centrals.push(central, name)
    offset += 30 + localName.length + data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06_05_4b_50, 0)
  end.writeUInt16LE(members.length, 8)
  end.writeUInt16LE(members.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(comment.length, 20)
  return Buffer.concat([...locals, directory, end, Buffer.from(comment)])
}
const good = {
  name: 'connections/followers_1.json',
  content: JSON.stringify([follower('friend.one')])
}

it('separates people and fields while keeping raw contact values', () => {
  const result = parse(
    vcard(
      'VERSION:4.0',
      'UID:urn:uuid:Person-ONE',
      'FN:Ada Example',
      'N:Example;Ada;;Dr.;',
      'TEL;TYPE=cell:+1 (213) 373-4253',
      'TEL;TYPE=home:213 373 4253',
      'TEL;VALUE=uri:tel:213-373-4254;phone-context=+1',
      'EMAIL;TYPE=work:Ada@Example.com',
      'BDAY:19900102',
      'NICKNAME:Ace,Countess',
      'item1.URL:https\\://example.com/ada',
      'item1.X-ABLabel:_$!<HomePage>!$_',
      'X-SOCIALPROFILE;TYPE=instagram;X-USERID=17841400000000001:https://www.instagram.com/ada/',
      'NOTE:a\\; long',
      '  folded note',
      'PHOTO:data:image/png;base64,AAAA',
      'REV:20240102T030405Z'
    ) +
      vcard(
        'VERSION:3.0',
        'FN:Ada Example',
        'ADR;TYPE=HOME:;;1 Main;Town;;;US',
        'TEL:213 373 4253'
      ),
    'people.vcf'
  )
  expect(result).toMatchObject({ source: 'contact', parser: 'vcard/1', partial: false })
  expect(A.dedupe(result.rows.map((row) => row.group))).toEqual(['Ada Example', 'Ada Example (2)'])
  expect(find(result, 'Phone (cell)')).toMatchObject({
    kind: 'fact',
    original: '+1 (213) 373-4253',
    value: '+12133734253',
    observed: Date.UTC(2024, 0, 2, 3, 4, 5)
  })
  expect(find(result, 'Phone (home)').value).toBe('213 373 4253')
  // The address country must not be guessed to be the country of the phone.
  expect(result.rows.filter((row) => row.label === 'Phone').map((row) => row.value)).toEqual([
    '+12133734254',
    '213 373 4253'
  ])
  expect(find(result, 'Birthday')).toMatchObject({ original: '19900102', value: '1990-01-02' })
  expect(find(result, 'Note').value).toBe('a; long folded note')
  expect(result.rows.filter((row) => row.label === 'Nickname').map((row) => row.value)).toEqual([
    'Ace',
    'Countess'
  ])
  expect(find(result, 'Website (HomePage)')).toMatchObject({
    kind: 'declared',
    original: 'https\\://example.com/ada',
    url: 'https://example.com/ada'
  })
  expect(find(result, 'Social profile (instagram)')).toMatchObject({
    kind: 'declared',
    namespace: 'instagram',
    native: '17841400000000001'
  })
  expect(find(result, 'UID')).toMatchObject({
    namespace: 'vcard:uid',
    native: 'urn:uuid:Person-ONE'
  })
  expect(result.rows.some((row) => row.kind === 'account')).toBe(false)
  expect(result.rows.some((row) => /base64/.test(row.original))).toBe(false)
})

it('keeps contact origins stable when cards move or gain fields', () => {
  const ada = ['VERSION:3.0', 'UID:1', 'FN:Ada']
  const bob = vcard('VERSION:3.0', 'FN:Bob', 'EMAIL:bob@example.com')
  const first = parse(vcard(...ada, 'EMAIL:ada@example.com') + bob)
  const second = parse(
    bob + vcard(...ada, 'TITLE:Engineer', 'EMAIL;TYPE=WORK:ada@example.com') + bob
  )
  const origins = HashSet.fromIterable(second.rows.map((row) => row.origin))
  expect(first.rows.every((row) => HashSet.has(origins, row.origin))).toBe(true)
  expect(second.rows).toHaveLength(first.rows.length + 1)
})

it('reads vCard 2.1 quoted-printable values and bare parameters', () => {
  const result = parse(
    vcard(
      'VERSION:2.1',
      'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C3=89x;Ren=C3=A9=',
      'e;;;',
      'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ren=C3=A9e=3B x',
      'TEL;CELL;PREF:+44 20 7946 0958',
      'PHOTO;ENCODING=BASE64;JPEG:AAAA',
      ' BBBB',
      ''
    )
  )
  expect(find(result, 'Full name').value).toBe('Renée Éx')
  expect(find(result, 'Name')).toMatchObject({ original: 'Ren=C3=A9e=3B x', value: 'Renée; x' })
  expect(find(result, 'Phone (CELL)').original).toBe('+44 20 7946 0958')
  expect(result.rows).toHaveLength(3)
})

it('reads one or several jCards', () => {
  const card = (name, id) => [
    'vcard',
    [
      ['version', {}, 'text', '4.0'],
      ['fn', {}, 'text', name],
      ['n', {}, 'text', ['Example', name, '', '', '']],
      ['url', {}, 'uri', `https://example.com/${id}`]
    ],
    []
  ]
  expect(parse(card('Ada', 1)).rows).toHaveLength(3)
  const result = parse([card('Ada', 1), card('Bob', 2)])
  expect(result).toMatchObject({ source: 'contact', parser: 'jcard/1', partial: false })
  expect(A.dedupe(result.rows.map((row) => row.group))).toEqual(['Ada', 'Bob'])
  expect(find(result, 'Full name')).toMatchObject({
    original: '[["Example","Ada","","",""]]',
    value: 'Ada Example'
  })
})

it('reads an Instagram archive with profile, directed follows and media metadata', () => {
  const zip = new AdmZip()
  const root = 'instagram-north.line-2025-01-01'
  const put = (path, value) => zip.addFile(`${root}/${path}`, Buffer.from(bytes(value)))
  put('your_instagram_activity/media/posts_1.json', [
    {
      title: 'Caf\u00c3\u00a9 with @guest.one and mail@host.example',
      creation_timestamp: 1_700_000_003,
      media: [{ uri: 'media/posts/1.jpg', creation_timestamp: 1_700_000_004, title: '' }]
    }
  ])
  put('connections/followers_and_following/followers_1.json', [follower('friend.one')])
  put('connections/followers_and_following/following.json', following)
  put('personal_information/personal_information/personal_information.json', profile)
  put('your_instagram_activity/messages/inbox/x/message_1.json', { secret: 'private words' })
  zip.addFile(`${root}/media/posts/1.jpg`, Buffer.from([1, 2, 3]))
  const result = parseParticipant('/private/path/export.zip', zip.toBuffer())
  expect(result).toMatchObject({ source: 'instagram', parser: 'instagram-zip/1', partial: false })
  expect(A.dedupe(result.rows.map((row) => row.group))).toEqual(['@north.line'])
  expect(result.rows.filter((row) => row.kind === 'account')).toMatchObject([
    { original: 'North.Line', value: 'north.line', url: 'https://www.instagram.com/north.line/' }
  ])
  expect(find(result, 'Name')).toMatchObject({ original: 'Ren\u00c3\u00a9e', value: 'Renée' })
  expect(find(result, 'Phone Number').value).toBe('+12133734253')
  expect(find(result, 'Website').kind).toBe('declared')
  expect(find(result, 'Follower')).toMatchObject({
    kind: 'followedBy',
    member: 'followers_1.json',
    value: 'friend.one',
    observed: 1_700_000_001_000
  })
  expect(find(result, 'Following')).toMatchObject({ kind: 'follows', value: 'friend.two' })
  expect(find(result, 'Café with @guest.one and mail@host.example')).toMatchObject({
    kind: 'media',
    value: 'media/posts/1.jpg',
    observed: 1_700_000_004_000
  })
  expect(result.rows.filter((row) => row.kind === 'mention').map((row) => row.value)).toEqual([
    'studio.example',
    'guest.one'
  ])
  expect(JSON.stringify(result)).not.toMatch(/private/)
  // The same evidence in a single file keeps the origin it has in the archive.
  const single = parse([follower('newer'), follower('friend.one')], 'followers_2 (1).json')
  expect(single.rows[1].origin).toBe(find(result, 'Follower').origin)
})

it('rejects overlapping Instagram exports before either owner can supply selectable rows', () => {
  const account = (value) => ({ string_map_data: { Username: { value } } })
  const members = ['alice', 'bob'].flatMap((name) => [
    {
      name: `${name}/personal_information.json`,
      content: JSON.stringify({ profile_user: [account(name)] })
    },
    {
      name: `${name}/followers_1.json`,
      content: JSON.stringify([follower('shared'), follower(`${name}.peer`)])
    },
    { name: `${name}/posts.json`, content: JSON.stringify([{ uri: `${name}.jpg` }]) }
  ])
  for (const entries of [members, [...members].reverse()]) {
    rejects('export.zip', archive(entries))
  }
  rejects('profile.json', bytes({ profile_user: [account('alice'), account('bob')] }))
  rejects(
    'personal_information.json',
    bytes({
      label_values: ['alice', 'bob'].map((value) => ({ label: 'Username', value }))
    })
  )
})

it('retains empty and incomplete Instagram sections even with no selectable fields', () => {
  const single = parse([], 'followers_1.json')
  expect(single.rows).toEqual([])
  expect(single.sections).toEqual([{ category: 'connections', partial: false }])
  const zip = archive([
    { name: 'personal_information.json', content: '{"profile_user":[]}' },
    { name: 'followers_1.json', content: '[{}]' },
    { name: 'posts_1.json', content: '[]' }
  ])
  const result = parseParticipant('file.zip', zip)
  expect(result.partial).toBe(true)
  expect(result.rows).toEqual([])
  expect(result.sections).toEqual([
    { category: 'profile', partial: false },
    { category: 'connections', partial: true },
    { category: 'media', partial: false }
  ])
})

it('preserves exact numeric identifiers from the labelled export format', () => {
  const source = `[{"timestamp":1700000005,"fbid":17912345678901234567,
    "media":[{"uri":"media/reels/1.mp4"}],
    "label_values":[{"label":"Caption","value":"id 17912345678901234567"},
      {"label":"URL","value":"https://www.instagram.com/reel/abc/"}]}]`
  expect(parse(source, 'reels.json').rows).toMatchObject([
    {
      label: 'id 17912345678901234567',
      native: '17912345678901234567',
      namespace: 'instagram:post:fbid',
      url: 'https://www.instagram.com/reel/abc/',
      observed: 1_700_000_005_000
    }
  ])
})

it('bounds text, identifiers and unique entries', () => {
  const many = Array.from({ length: 5001 }, (_, index) => follower(`user${index}`))
  const full = parse([many[0], ...many.slice(0, 5000)], 'followers_1.json')
  expect(full).toMatchObject({ partial: false })
  expect(full.rows).toHaveLength(5000)
  const cut = parse(many, 'followers_1.json')
  expect(cut).toMatchObject({ partial: true })
  expect(cut.rows).toHaveLength(5000)
  const long = parse(
    vcard(
      'VERSION:4.0',
      `FN:${'n'.repeat(300)}`,
      `UID:${'u'.repeat(513)}`,
      `NOTE:${'x'.repeat(2047)}😀`
    )
  )
  expect(long.partial).toBe(true)
  expect(find(long, 'UID')).toMatchObject({ namespace: null, native: null })
  expect(find(long, 'Note').value).toBe('x'.repeat(2047))
  expect(long.rows.every((row) => row.group.length <= 160)).toBe(true)
  const unnamed = parse([{ title: '', string_list_data: [] }, follower('kept')], 'followers.json')
  expect(unnamed.partial).toBe(true)
  expect(unnamed.rows).toHaveLength(1)
})

it.each([
  ['empty input', ''],
  ['plain text', 'private words'],
  ['truncated card', 'BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Private'],
  ['nested card', vcard('VERSION:4.0', 'BEGIN:VCARD', 'END:VCARD')],
  ['invalid line', vcard('VERSION:4.0', 'Private words')],
  ['malformed jCard', ['vcard', [['fn', {}, 'text']]]],
  ['unrelated JSON', { messages: ['private'] }],
  ['ambiguous direction', [follower('someone')]],
  ['malformed connections', { relationships_following: {} }],
  ['malformed media', { ig_stories: [{ title: 'private' }] }],
  ['deep nesting', '['.repeat(200_000)]
])('rejects %s without repeating its contents', (_name, input) => {
  rejects('/private/path.json', bytes(input))
})

it('rejects oversized input and invalid UTF-8', () => {
  rejects('a.vcf', new Uint8Array(24 * 1024 * 1024 + 1))
  rejects('a.vcf', new Uint8Array([0xff, 0xfe, 0x42]))
})

it('accepts an ordinary archive and ignores its name for detection', () => {
  expect(parseParticipant('x', archive([good], { comment: 'made by a test' })).rows).toHaveLength(1)
  expect(parseParticipant('x', archive([{ ...good, method: 0 }])).rows).toHaveLength(1)
  const folder = { name: 'connections/', method: 0, mode: 0o04_0755 }
  expect(parseParticipant('x', archive([folder, { ...good, mode: 0o10_0644 }])).rows).toHaveLength(
    1
  )
})

it.each([
  ['parent traversal', [good, { name: '../followers_1.json' }]],
  ['absolute path', [good, { name: '/etc/a' }]],
  ['Windows path', [good, { name: 'C:\\a' }]],
  ['symbolic link', [good, { name: 'link', content: '/etc', mode: 0o12_0777 }]],
  ['device', [good, { name: 'device', mode: 0o02_0666 }]],
  ['duplicate name', [good, good]],
  ['encrypted entry', [{ ...good, flags: 1 }]],
  ['unknown method', [{ ...good, method: 12 }]],
  ['compression ratio', [good, { name: 'bomb.txt', content: '0'.repeat(1024 * 1024) }]],
  ['declared size', [good, { name: 'a.txt', size: 200 * 1024 * 1024 }]],
  ['understated size', [{ ...good, size: 4 }]],
  ['wrong checksum', [{ ...good, crc: 1 }]],
  ['different local name', [{ ...good, localName: good.name.replace('1', '2') }]],
  ['overlapping entries', [good, { ...good, name: good.name.replace('1', '2'), offset: 0 }]],
  ['too many entries', Array.from({ length: 10_001 }, (_, index) => ({ name: `${index}` }))],
  ['malformed member', [{ ...good, content: '{' }]],
  ['nothing supported', [{ name: 'messages/message_1.json', content: '{}' }]]
])('rejects an archive with %s', (_name, members) => {
  rejects('export.zip', archive(members))
})

it('rejects truncated archives and trailing data', () => {
  const zip = archive([good])
  rejects('export.zip', zip.subarray(0, -1))
  rejects('export.zip', Buffer.concat([zip, Buffer.from('extra')]))
  rejects('export.zip', zip.subarray(0, 40))
})

it('isolates each selected nickname from its sibling in both supported contact formats', () => {
  const v = parse(vcard('VERSION:4.0', 'FN:Test', 'NICKNAME:Public,Private'), 'card.vcf')
  const j = parse([
    'vcard',
    [
      ['version', {}, 'text', '4.0'],
      ['nickname', {}, 'text', 'Public', 'Private']
    ]
  ])
  for (const result of [v, j]) {
    const values = result.rows.filter((row) => row.label === 'Nickname')
    expect(values.map((row) => [row.value, row.original])).toEqual([
      ['Public', 'Public'],
      ['Private', 'Private']
    ])
  }
})
