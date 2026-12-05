import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
import { useTranslation } from "react-i18next";
import { languageDisplayName } from "./TranscriptInfoPane.js";
import type { TranscriptSnapshotView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

type TranscriptSource = NonNullable<TranscriptSnapshotView["sources"]>[number];

type TranslateSource = (key: string, options?: Record<string, unknown>) => string;

/**
 * Localized label for one captions-language or ASR source.
 *
 * @param source Source option from the host.
 * @param t i18n translate.
 * @param locale UI locale.
 *
 * **Example** (Fix the translation context for source labels)
 *
 * ```ts
 * import { transcriptSourceLabel } from "./TranscriptSourceSwitch.js"
 * export const example = transcriptSourceLabel((key) => key, "en")
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptSourceLabel: {
  (source: TranscriptSource, t: TranslateSource, locale: string): string;
  (t: TranslateSource, locale: string): (source: TranscriptSource) => string;
} = dual(
  3,
  (source: TranscriptSource, t: (key: string, options?: Record<string, unknown>) => string, locale: string): string => {
    if (source.kind === "asr") {
      return t("transcript.sourceAi");
    }
    const language = languageDisplayName(source.languageCode || source.language || "und", locale);
    return source.auto
      ? t("transcript.sourceCaptionAutoNamed", { language })
      : t("transcript.sourceCaptionNamed", { language });
  }
);

interface TranscriptSourceSwitchProps {
  disabled?: boolean | undefined;
  onSelect: (key: string) => void;
  ports: TranscriptWidgetPorts["source"];
  sources: TranscriptSource[];
}

/**
 * Switch the visible transcript between caption tracks and local ASR.
 *
 * **Example** (Render the available caption sources)
 *
 * ```ts
 * import { TranscriptSourceSwitch } from "./TranscriptSourceSwitch.js"
 * export const example = TranscriptSourceSwitch
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptSourceSwitch({ disabled, onSelect, ports, sources }: TranscriptSourceSwitchProps) {
  const { t, i18n } = useTranslation();
  const { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } = ports;
  const translate = (key: string, options?: Record<string, unknown>) =>
    options === undefined ? t(key) : t(key, options);
  const selected = O.getOrUndefined(A.findFirst(sources, (source) => source.selected)) ?? sources[0];
  if (selected === undefined || sources.length < 2) {
    return null;
  }
  return (
    <Select disabled={disabled} onValueChange={onSelect} value={selected.key}>
      <SelectTrigger
        aria-label={t("transcript.sourceSwitch")}
        className="h-8 w-auto min-w-36 max-w-52 gap-1 px-2 text-xs"
      >
        <SelectValue>{transcriptSourceLabel(selected, translate, i18n.language)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {A.map(sources, (source) => (
          <SelectItem key={source.key} value={source.key}>
            {transcriptSourceLabel(source, translate, i18n.language)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
