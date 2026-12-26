import * as Arr from 'effect/Array'
import * as HashSet from 'effect/HashSet'

import type {
  FaceCommand,
  FacePage,
  FaceRow,
  FaceMedia as Media
} from '../../../../shared/PartyFaces.model'

export type Face = typeof FaceRow.Type
export type FaceReport = typeof FacePage.Type
export type FaceRequest = typeof FaceCommand.Type
export type FaceMedia = typeof Media.Type

export type FaceControl = 'enable' | 'disable' | 'pause' | 'resume' | 'scan' | 'deep' | 'delete'
export type FaceQueue = NonNullable<FaceRequest['queue']> | 'history'
export type FaceDecision =
  | 'ignore'
  | 'restore'
  | 'assign'
  | 'approve'
  | 'confirm'
  | 'reject'
  | 'correct'

export interface FaceMethods {
  readonly 'Parties.Faces': (request: FaceRequest) => Promise<FaceReport>
  readonly 'Parties.FaceMedia': (request: { readonly id: string }) => Promise<FaceMedia>
}

/** The desktop host can be older than this page, so check before calling. */
export const supportsFaces = (client: object): client is FaceMethods =>
  'Parties.Faces' in client && 'Parties.FaceMedia' in client

export interface FaceGroup {
  readonly key: string
  readonly kind: 'suggested' | 'unnamed' | 'named'
  readonly partyId: string | null
  readonly faces: readonly Face[]
  readonly detections: readonly Face[]
  readonly images: readonly Face[]
  /** One entry per video, with its moments in playback order. */
  readonly videos: readonly {
    readonly itemId: string
    /** Names the video to the host, which accepts face IDs only. */
    readonly faceId: string
    readonly extra: readonly Face[]
    readonly moments: readonly Face[]
  }[]
}

// Choose one matched frame for each run of nearby observations. A gap splits visits.
const representativeMoments = (rows: readonly Face[]) => {
  const moments: Face[] = []
  let previous = Number.NEGATIVE_INFINITY
  for (const face of [...rows].sort((a, b) => a.seconds - b.seconds)) {
    const last = moments.at(-1)
    if (!last || face.seconds - previous > 3.5) {
      moments.push(face)
    } else if (face.score > last.score) {
      moments[moments.length - 1] = face
    }
    previous = face.seconds
  }
  return moments
}

const kinds = ['suggested', 'unnamed', 'named'] as const

const faceKind = (face: Face): FaceGroup['kind'] => {
  if (face.partyId === null) {
    return 'unnamed'
  }
  return face.suggested ? 'suggested' : 'named'
}

/** Suggestions come first, then unnamed people, then the faces that already have a name. */
export const groupFaces = (rows: readonly Face[]): readonly FaceGroup[] => {
  const groups = Object.entries(
    Arr.groupBy(rows, (face) => `${faceKind(face)}:${face.partyId ?? face.groupId}`)
  ).map(([key, faces]): FaceGroup => {
    const videos = Arr.groupBy(
      faces.filter((face) => face.kind === 'video'),
      (face) => `video:${face.itemId}`
    )
    const images = faces.filter((face) => face.kind === 'image')
    const visits = Object.values(videos).map((frames) => {
      const moments = representativeMoments(frames)
      const shown = HashSet.fromIterable(moments.map((row) => row.id))
      return {
        itemId: frames[0].itemId,
        faceId: frames[0].id,
        moments,
        extra: frames.filter((row) => !HashSet.has(shown, row.id))
      }
    })
    return {
      key,
      kind: faceKind(faces[0]),
      partyId: faces[0].partyId,
      faces: [...images, ...visits.flatMap((video) => video.moments)],
      detections: [...images, ...visits.flatMap(({ moments, extra }) => [...moments, ...extra])],
      images,
      videos: visits
    }
  })
  return kinds.flatMap((kind) => groups.filter((group) => group.kind === kind))
}

export const faceCounts = (rows: readonly Face[]) => ({
  faces: rows.length,
  files: HashSet.size(HashSet.fromIterable(rows.map((row) => row.itemId)))
})
