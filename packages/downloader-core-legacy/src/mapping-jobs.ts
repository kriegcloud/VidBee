import type { MappingJob } from "@vidbee/downloader-core/MappingJob.model";

/** The two mappers that own profile-mapping jobs. */
export interface MappingJobOwners {
  readonly instagram: {
    readonly jobs: () => MappingJob[];
    /** Cancels one category job; the request's other categories keep running. */
    readonly cancelJob: (id: string) => boolean;
  };
  readonly social: {
    readonly jobs: () => MappingJob[];
    readonly stop: (url: string, category?: string) => Promise<unknown>;
  };
}

/** Queued and running profile-mapping jobs across every mapper, oldest first. */
export const listMappingJobs = (owners: MappingJobOwners): MappingJob[] =>
  [...owners.instagram.jobs(), ...owners.social.jobs()].sort((left, right) => left.enqueuedAt - right.enqueuedAt);

/** Stops one job, queued or running; the profile's other jobs keep their places. */
export const cancelMappingJob = async (owners: MappingJobOwners, id: string): Promise<boolean> => {
  const job = listMappingJobs(owners).find((entry) => entry.id === id);
  if (!job) return false;
  if (job.mapper === "instagram") return owners.instagram.cancelJob(job.id);
  await owners.social.stop(job.profileUrl, job.category);
  return true;
};
