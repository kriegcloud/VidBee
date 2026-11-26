import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as S from 'effect/Schema'
import { DownloadHistoryItem as HistoryObservation } from '../../../shared/Downloads.model'
import { History } from '../../lib/History.service'
import { historySupplierOwner as owner } from '../../lib/legacy/HistoryManager.entry'

/** Borrow the native history owner already used by this candidate facade. */
export const historySupplierLayer = Layer.succeed(History, {
  ...owner,
  getHistory: Effect.map(owner.getHistory, (rows) =>
    rows.map((row) => {
      if (S.is(HistoryObservation)(row)) {
        return row
      }
      throw new Error('Invalid native history observation')
    })
  ),
  getHistoryById: (id) =>
    Effect.map(owner.getHistoryById(id), (row) => {
      if (row === undefined || S.is(HistoryObservation)(row)) {
        return row
      }
      throw new Error('Invalid native history detail')
    })
})
