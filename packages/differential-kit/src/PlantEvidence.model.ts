import { $DifferentialKitId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DifferentialKitId.create("PlantEvidence.model");

export const plantEvidencePrefix = "VIDBEE_PLANT_EVIDENCE ";
export const PlantEvidence = S.fromJsonString(
  S.Struct({
    cleanRun: S.Boolean,
    failures: S.Array(S.Struct({ name: S.String, assertion: S.Boolean })),
  }).pipe(
    $I.annoteSchema("PlantEvidence", { description: "Structured outcome produced by the plant assertion reporter." })
  )
);
