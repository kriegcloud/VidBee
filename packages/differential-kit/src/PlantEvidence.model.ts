import { $DifferentialKitId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $I = $DifferentialKitId.create("PlantEvidence.model");

export const PlantBodyEvidence = S.Struct({
  failureCount: S.Int,
});

export const plantEvidencePrefix = "VIDBEE_PLANT_EVIDENCE ";
export const PlantEvidence = S.fromJsonString(
  S.Struct({
    cleanRun: S.Boolean,
    cases: S.Array(
      S.Struct({
        file: S.NonEmptyString,
        name: S.NonEmptyString,
        state: LiteralKit(["passed", "failed", "skipped", "pending"]),
        bodyRan: S.Boolean,
        assertion: S.Boolean,
        project: S.String,
      })
    ),
  }).pipe(
    $I.annoteSchema("PlantEvidence", { description: "Execution and assertion evidence for each collected test case." })
  )
);
