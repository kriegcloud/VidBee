import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

/** A queued job waits for the profile's earlier jobs; a running job owns its traversal. */
export const MappingJobState = LiteralKit(["queued", "running"]);
export type MappingJobState = typeof MappingJobState.Type;

/** Mapper families, by the service that owns the job. */
export const MappingJobMapper = LiteralKit(["instagram", "social"]);
export type MappingJobMapper = typeof MappingJobMapper.Type;

/**
 * One profile-category traversal that is waiting or in progress. Jobs live in memory only:
 * the saved profile map stays the durable record of what each traversal found.
 */
export const MappingJob = S.Struct({
  id: S.String,
  mapper: MappingJobMapper,
  platform: S.String,
  owner: S.String,
  profileUrl: S.String,
  category: S.String,
  state: MappingJobState,
  enqueuedAt: S.Finite,
});
export type MappingJob = typeof MappingJob.Type;
