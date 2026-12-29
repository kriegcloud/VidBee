// Fictional, page-local examples. Images are inline so a review never needs a media host.
export const scenarios = {
  library: 'Sample library',
  player: 'Video player',
  downloading: 'Download in progress',
  failed: 'Failed download',
  empty: 'Empty library'
}
export const directory = '/Preview/Downloads'

const media = [
  ['Beyond the tree line • A field guide to alpine light', 'North Loop Studio', 48, 38, 'video'],
  ['The quiet work of a sound designer', 'The Listening Room', 24, 1, 'audio'],
  ['From sketch to screen — designing a title sequence', 'Frame by Frame', 16, 12, 'video'],
  ['Making a pocket field recorder', 'Workbench Journal', 16, 17, 'video'],
  ['An evening on the Oregon coast', 'North Loop Studio', 16, 24, 'video'],
  ['Conversations on typography, episode 14', 'Letterform Radio', 24, 1, 'audio']
]

const illustrations = [
  [
    '#3f7d8e',
    '#ffcf9a',
    '#1d4149',
    '<circle cx="207" cy="66" r="34" fill="#eff8ed"/><path d="M0 102L68 27L134 92L171 59L256 137V144H0Z" fill="#57828b"/><path d="M32 67L68 27L111 70L79 53L70 69L61 49Z" fill="#eff8ed"/><path d="M0 114L42 86L98 121L148 90L199 100L256 70V144H0Z"/>'
  ],
  [
    '#292647',
    '#844466',
    '#191625',
    '<g stroke="#ffc994" stroke-width="4" stroke-linecap="round"><path d="M28 63v18M38 49v46M48 58v28M58 35v74M68 54v36M78 65v14M88 45v54M98 26v92M108 52v40M118 60v24M128 34v76M138 48v48M148 57v30M158 65v14M168 53v38M178 26v92M188 41v62M198 36v72M208 55v34M218 62v20M228 67v10"/></g>'
  ],
  [
    '#ec6426',
    '#feb940',
    '#2e1917',
    '<rect x="32" y="19" width="114" height="106" transform="rotate(-12 88 70)"/><circle cx="161" cy="79" r="55" fill="#ffefd0"/><path d="M151 43L111 125H154Z" fill="#bd4623"/>'
  ],
  [
    '#33888a',
    '#1a3b50',
    '#11212b',
    '<g transform="rotate(-15 128 72)"><rect x="51" y="22" width="154" height="102" rx="13"/><circle cx="97" cy="73" r="32" fill="#405e6a"/><circle cx="97" cy="73" r="25"/><rect x="141" y="49" width="49" height="30" rx="3" fill="#ecddba"/><circle cx="164" cy="97" r="8" fill="#ee6f4e"/></g>'
  ],
  [
    '#d57662',
    '#f1b783',
    '#143847',
    '<circle cx="87" cy="69" r="31" fill="#fff0c6"/><path d="M0 85H256V144H0Z" fill="#466f7d"/><path d="M0 119Q90 145 164 82L177 36L194 45L211 81L256 55V144H0Z"/><path d="M0 101L61 97L112 99L95 101L73 107L27 109L58 102Z" fill="#fff0c6"/>'
  ],
  [
    '#345b51',
    '#7d9b73',
    '#0b2927',
    '<text x="25" y="109" font-family="Georgia,serif" font-size="114" fill="#edeba3">Aa</text><circle cx="200" cy="46" r="17"/><path d="M20 116H233" stroke="#edeba3"/>'
  ]
]

function poster(index) {
  const [sky, light, shade, art] = illustrations[index]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 144" width="256" height="144">
    <defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${light}"/></linearGradient></defs>
    <rect width="256" height="144" fill="url(#g)"/><g fill="${shade}">${art}</g></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const words = [
  [
    'We arrived at the pass just before sunrise. The valley was still blue, but the ridge was already catching light.',
    'Before setting up the tripod, take a minute to see which way the shadows are moving.',
    'The first light will reach the rock face over there, just above the last stand of pines.',
    'That gives us time to choose a foreground. I like this curve in the trail because it leads right into the frame.',
    'Watch what happens to the color when the cloud passes. The snow reflects the sky, and the stone holds on to the warmth.',
    'Now we can step back and take a wider shot.'
  ],
  [
    'Listen to the door at the end of the hallway. There are four separate sounds in that one movement.',
    'A soft click for the latch, the scrape of wood, and a hinge that squeaks just before the door settles.',
    'The last layer is the room on the other side.'
  ],
  [
    'We began with a stack of pencil sketches and one rule. Every letter had to come from a shape we could cut out of paper.',
    'Here are three tests that changed the direction of the sequence.'
  ],
  [
    'Today we are putting a field recorder into a case small enough to carry in a jacket pocket.',
    'We will start with the microphone placement.'
  ],
  [
    'At low tide we followed the beach south until the rocks gave way to a stretch of open sand.',
    'The wind dropped at sunset and the whole beach turned gold.'
  ],
  [
    'Welcome back to Letterform Radio. This week we are looking at the spaces between letters.',
    'Our first example is a sign that has been on the station wall since the nineteen fifties.'
  ]
]

function transcript({ id, title, downloadedAt }, index) {
  const segments = words[index].map((text, i) => ({
    id: `${id}-${i}`,
    sortIndex: i,
    startMs: i * 7600,
    endMs: i * 7600 + 6800,
    text,
    speakerId: null,
    confidence: null
  }))
  const record = {
    id: `captions-${id}`,
    sourceKind: 'captions',
    language: 'en',
    resultKind: 'transcript',
    segmentsLoaded: true,
    segments,
    speakers: [],
    updatedAt: downloadedAt,
    createdAt: downloadedAt
  }
  return {
    downloadTaskId: id,
    title,
    listState: 'completed',
    record,
    sourceKind: 'captions',
    sources: [
      {
        key: 'en',
        selected: true,
        auto: false,
        kind: 'captions',
        language: 'English',
        languageCode: 'en'
      }
    ],
    sourceFilePath: null,
    error: null,
    stage: null,
    transcriptId: record.id,
    transcriptionTaskId: null,
    updatedAt: downloadedAt
  }
}

function subscription({ id, channel, url, downloadedAt }) {
  return {
    id: `feed-${id}`,
    title: channel,
    sourceUrl: url,
    feedUrl: `${url}/rss`,
    platform: 'custom',
    keywords: [],
    tags: [],
    onlyDownloadLatest: false,
    autoDownload: false,
    enabled: true,
    status: 'idle',
    createdAt: downloadedAt,
    updatedAt: downloadedAt,
    sourceKind: 'feed',
    categories: [],
    items: []
  }
}

export function makeSamples(scenario, origin = '') {
  const now = Date.now()
  const downloads =
    scenario === 'empty'
      ? []
      : media.map(([title, channel, duration, size, type], i) => {
          const time = now - [4, 32, 93, 1540, 2053, 3970][i] * 60_000
          const savedFileName = title + (type === 'video' ? '.webm' : '.ogg')
          return {
            id: `sample-${i}`,
            thumbnail: poster(i),
            title,
            channel,
            uploader: channel,
            type,
            duration,
            fileSize: size * 1_048_576,
            url: `https://example.invalid/sample-${i}`,
            status: 'completed',
            savedFileName,
            filePath: `${origin}${directory}/${savedFileName}`,
            createdAt: time - 30_000,
            downloadedAt: time,
            completedAt: time
          }
        })
  const history = [...downloads]
  const active = []
  const task = {
    id: 'sample-new',
    url: 'https://example.invalid/new',
    title: 'Recording the sounds of a summer storm',
    thumbnail: poster(1),
    channel: 'The Listening Room',
    type: 'audio',
    createdAt: now - 34_000
  }
  if (scenario === 'downloading') {
    active.push({
      ...task,
      status: 'downloading',
      startedAt: task.createdAt,
      progress: {
        percent: 62,
        currentSpeed: '2.4 MiB/s',
        eta: '00:21',
        downloaded: '83 MiB',
        total: '134 MiB'
      }
    })
  }
  if (scenario === 'failed') {
    history.unshift({
      ...task,
      status: 'error',
      downloadedAt: now,
      completedAt: now,
      error: 'The connection timed out while downloading the audio.'
    })
  }
  const transcripts = Object.fromEntries(downloads.map((item, i) => [item.id, transcript(item, i)]))
  const subscriptions = downloads.slice(0, 2).map(subscription)
  return { history, active, downloads, transcripts, subscriptions }
}
