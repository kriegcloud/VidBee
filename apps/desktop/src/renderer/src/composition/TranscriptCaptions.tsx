import { SpeakerAvatar } from '@renderer/components/transcript/SpeakerAvatar'
import { TranscriptProgressThinking as TranscriptProgressThinkingView } from '@renderer/components/transcript/TranscriptProgressThinking'
import { TranscriptShareImageDialog } from '@renderer/components/transcript/TranscriptShareImageDialog'
import { transcriptSourceLabel } from '@renderer/components/transcript/TranscriptSourceSwitch'
import { Button } from '@renderer/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { bilingualCaptionPorts } from '@renderer/composition/TranscriptBilingual'
import { shareImageFileName } from '@renderer/lib/capture-prompt-share'
import { formatClock } from '@renderer/lib/format-clock'
import { plainTranslate } from '@renderer/lib/plain-translate'
import { transcriptActions } from '@renderer/lib/transcript-routes'
import { cn } from '@renderer/lib/utils'
import {
  transcriptBilingualPreferencesAtom,
  transcriptCaptionDraftsAtom
} from '@renderer/store/transcript-reading'
import {
  ThinkingStep,
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader
} from '@vidbee/ui/components/ui/thinking-steps'
import * as Effect from 'effect/Effect'
import { useAtom } from 'jotai'
import { toast } from 'sonner'
import { makeTranscriptCaptionsPane } from '../components/transcript/TranscriptCaptionsPane'
import { transcriptStreamingPorts } from './TranscriptStreaming'

const thinkingPorts = {
  now: () => Date.now(),
  ThinkingStep,
  ThinkingSteps,
  ThinkingStepsContent,
  ThinkingStepsHeader
}
const TranscriptProgressThinking = (
  props: Omit<Parameters<typeof TranscriptProgressThinkingView>[0], 'ports'>
) => <TranscriptProgressThinkingView {...props} ports={thinkingPorts} />

const request = <A,>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (original) => ({ original }) })

export const TranscriptCaptionsPane = makeTranscriptCaptionsPane({
  SpeakerAvatar,
  TranscriptProgressThinking,
  TranscriptShareImageDialog,
  transcriptSourceLabel: (source, t, locale) =>
    transcriptSourceLabel(source, plainTranslate(t), locale),
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  bilingualCaptionPorts,
  shareImageFileName,
  formatClock,
  deleteSegments: (input) => request(() => transcriptActions().deleteSegments(input)),
  insertSegment: (input) =>
    request<{ segmentId: string }>(() => transcriptActions().insertSegment(input)),
  updateSegment: (input) => request(() => transcriptActions().updateSegment(input)),
  run: (program) => {
    Effect.runFork(program)
  },
  cn,
  toast,
  transcriptStreamingPorts,
  useBilingualPreferences: () => useAtom(transcriptBilingualPreferencesAtom),
  useCaptionDrafts: () => useAtom(transcriptCaptionDraftsAtom),
  copy: (text) => request(() => navigator.clipboard.writeText(text))
})
