import * as Arr from 'effect/Array'

export interface Face {
  readonly id: string
  readonly itemId: string
  readonly groupId: string
  readonly partyId: string | null
  readonly kind: 'image' | 'video'
  /** Raw base64 JPEG, without a data URL prefix. */
  readonly crop: string
  readonly seconds: number
  readonly reference: boolean
  readonly confirmed: boolean
  readonly suggested: boolean
  readonly score: number
}

export interface FaceReport {
  readonly enabled: boolean
  readonly paused: boolean
  readonly pending: number
  readonly completed: number
  readonly failed: number
  readonly total: number
  readonly rows: readonly Face[]
  readonly revision: number
  readonly error: string | null
}

export type FaceControl = 'enable' | 'disable' | 'pause' | 'resume' | 'scan' | 'deep' | 'delete'
export type FaceDecision = 'assign' | 'approve' | 'confirm' | 'reject' | 'correct'

export interface FaceRequest {
  readonly action: 'list' | FaceControl | FaceDecision
  readonly partyId?: string
  readonly ids?: readonly string[]
  readonly offset?: number
  readonly limit?: number
  readonly revision?: number
  readonly decision?: 'keep' | 'review'
  readonly confirmed?: boolean
}

export interface FaceMedia {
  readonly url: string
  readonly seconds: number
  readonly kind: 'image' | 'video'
}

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
  readonly images: readonly Face[]
  /** One entry per video, with its moments in playback order. */
  readonly videos: readonly {
    readonly itemId: string
    /** Names the video to the host, which accepts face IDs only. */
    readonly faceId: string
    readonly moments: readonly Face[]
  }[]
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
    return {
      key,
      kind: faceKind(faces[0]),
      partyId: faces[0].partyId,
      faces,
      images: faces.filter((face) => face.kind === 'image'),
      videos: Object.values(videos).map((moments) => ({
        itemId: moments[0].itemId,
        faceId: moments[0].id,
        moments: [...moments].sort((left, right) => left.seconds - right.seconds)
      }))
    }
  })
  return kinds.flatMap((kind) => groups.filter((group) => group.kind === kind))
}
