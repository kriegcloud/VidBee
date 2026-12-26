import * as Arr from 'effect/Array'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'

import type {
  FaceCommand,
  FacePage,
  FaceQueue,
  FaceRow,
  FaceMedia as Media
} from '../../../../shared/PartyFaces.model'

export type Face = typeof FaceRow.Type
export type FaceReport = typeof FacePage.Type
export type FaceRequest = typeof FaceCommand.Type
export type FaceMedia = typeof Media.Type

export type FaceControl = 'enable' | 'disable' | 'pause' | 'resume' | 'scan' | 'delete'
export type FaceDecision =
  | 'assign'
  | 'approve'
  | 'confirm'
  | 'reject'
  | 'correct'
  | 'ignore'
  | 'restore'
/** A review queue of the host, or every face that is not ignored. */
export type FaceView = FaceQueue | 'history'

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
  /** The loaded moments. A very large group continues on the next page. */
  readonly faces: readonly Face[]
  readonly total: number
  readonly images: readonly Face[]
  /** One entry per video, with its moments in playback order. */
  readonly videos: readonly {
    readonly itemId: string
    readonly file: string
    readonly moments: readonly Face[]
  }[]
}

const faceKind = (face: Face): FaceGroup['kind'] => {
  if (face.partyId === null) {
    return 'unnamed'
  }
  return face.suggested ? 'suggested' : 'named'
}

/** Put the rows of one person together. The host decides the order of groups, files and moments. */
export const groupFaces = (rows: readonly Face[]): readonly FaceGroup[] =>
  Object.entries(
    Arr.groupBy(rows, (face) => `${faceKind(face)}:${face.partyId ?? face.groupId}`)
  ).map(([key, faces]) => {
    const visits = Arr.groupBy(
      faces.filter((face) => face.kind === 'video'),
      (face) => `video:${face.itemId}`
    )
    return {
      key,
      kind: faceKind(faces[0]),
      partyId: faces[0].partyId,
      faces,
      total: Math.max(faces[0].groupTotal, faces.length),
      images: faces.filter((face) => face.kind === 'image'),
      videos: Object.values(visits).map((moments) => ({
        itemId: moments[0].itemId,
        file: moments[0].file,
        moments
      }))
    }
  })

/** Faces and the distinct files behind them. One file can hold several faces. */
export const faceCounts = (rows: readonly Face[]) => ({
  faces: rows.length,
  files: HashSet.size(HashSet.fromIterable(rows.map((face) => face.itemId)))
})

/** One spoken name per face. Faces that would sound the same also get a number. */
export const faceLabels = (faces: readonly Face[], label: (face: Face) => string) =>
  HashMap.fromIterable(
    Object.entries(Arr.groupBy(faces, label)).flatMap(([text, same]) =>
      same.map(
        (face, index) => [face.id, same.length > 1 ? `${text} · ${index + 1}` : text] as const
      )
    )
  )
