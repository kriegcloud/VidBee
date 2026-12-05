import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import { pipe } from "effect/Function";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { Detail } from "../../shared/Transcript.model.js";

type SelectedRecord = NonNullable<Detail["record"]>;
type EvidenceInput = {
  readonly agentModelVersion: string;
  readonly record: Pick<
    SelectedRecord,
    "modelVersion" | "updatedAt" | "createdAt" | "sourceKind" | "language" | "segments"
  >;
  readonly sources: Detail["sources"];
  readonly task: Readonly<Pick<Task, "input" | "output">> | undefined;
  readonly text: string;
};

const $I = $DesktopId.create("main/lib/CloudSubtitleEvidence.model");

/** Describes provenance carried from a selected local transcript into a cloud request.
 * **Example** (Select the transcript evidence schema)
 * ```ts
 * import { CloudSubtitleEvidence } from "./CloudSubtitleEvidence.model.js"
 * void CloudSubtitleEvidence
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CloudSubtitleEvidence = S.Struct({
  sourceId: S.UndefinedOr(S.String),
  acquisition: S.UndefinedOr(S.Literal("success")),
  acquisitionId: S.UndefinedOr(S.String),
  acquiredAt: S.UndefinedOr(S.Finite),
  edited: S.Boolean,
  credentialsUsed: S.UndefinedOr(S.Boolean),
  visibility: S.UndefinedOr(S.Literals(["public", "private", "unlisted"])),
  kind: S.Literals(["asr", "platform"]),
  track: S.Literals(["unknown", "automatic", "human"]),
  language: S.UndefinedOr(S.String),
  duration: S.UndefinedOr(S.Finite),
  privateContext: S.Boolean,
  externalDependencies: S.Literal(false),
  segments: S.Struct({ text: S.String, start: S.Finite, end: S.Finite }).pipe(S.Array, S.optional),
}).pipe($I.annoteSchema("CloudSubtitleEvidence", { description: "Local transcript and downloader evidence." }));

/** Projects the selected local transcript and downloader evidence without looking up other sources.
 * **Example** (Select the evidence projection)
 * ```ts
 * import { cloudSubtitleEvidence } from "./CloudSubtitleEvidence.model.js"
 * void cloudSubtitleEvidence
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const cloudSubtitleEvidence = ({
  agentModelVersion,
  record,
  sources,
  task,
  text,
}: EvidenceInput): typeof CloudSubtitleEvidence.Type => {
  const acquisition = task?.output?.subtitleAcquisition;
  const selected = O.getOrUndefined(A.findFirst(sources, (source) => source.selected));
  const segments = A.map(record.segments, (segment) => ({
    text: Str.trim(segment.text),
    start: segment.startMs / 1000,
    end: segment.endMs / 1000,
  }));
  const actual = pipe(
    segments,
    A.map((segment) => segment.text),
    A.join("\n"),
    Str.trim
  );
  const matches = actual === Str.trim(text);
  const agentGenerated = record.modelVersion === agentModelVersion;
  const unedited = !agentGenerated && record.updatedAt === record.createdAt && matches;
  const durationMs = task?.output?.durationMs;
  const hasDuration = Boolean(durationMs);
  return {
    sourceId: task?.input.url,
    acquisition: task?.output?.subtitleStatus === "downloaded" ? "success" : undefined,
    acquisitionId: acquisition?.id,
    acquiredAt: acquisition?.acquiredAt,
    edited: !unedited,
    credentialsUsed: acquisition?.credentialsUsed,
    visibility: acquisition?.visibility,
    kind: record.sourceKind === "asr" ? "asr" : "platform",
    track: selected === undefined ? "unknown" : selected.auto ? "automatic" : "human",
    language: record.language === null ? undefined : Str.replace(/^ai[-_]/i, "")(record.language),
    duration: durationMs != null && hasDuration ? durationMs / 1000 : undefined,
    privateContext: agentGenerated,
    externalDependencies: false,
    ...(matches ? { segments } : {}),
  };
};
