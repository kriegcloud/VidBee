import { TranscriptModelsBannerView } from '../components/transcript/TranscriptModelsBanner'
import { Progress } from '../components/ui/progress'
import { useTranscriptModelPrep } from '../store/transcript-models'

/** Read the document's prep status and supply the shared progress control. */
export function TranscriptModelsBanner() {
  const status = useTranscriptModelPrep()
  return <TranscriptModelsBannerView Progress={Progress} status={status} />
}
