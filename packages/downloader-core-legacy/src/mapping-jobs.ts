import type { InstagramProfileCategory } from "@vidbee/downloader-core";
import { INSTAGRAM_PROFILE_CATEGORIES } from "@vidbee/downloader-core/instagram-url";
import type { MappingJob } from "@vidbee/downloader-core/MappingJob.model";

/** The two mappers that own profile-mapping jobs. */
export interface MappingJobOwners {
  readonly instagram: {
    readonly jobs: () => MappingJob[];
    readonly cancel: (url: string, category?: InstagramProfileCategory) => boolean;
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
  if (job.mapper === "instagram") {
    const category = INSTAGRAM_PROFILE_CATEGORIES.find((entry) => entry === job.category);
    return owners.instagram.cancel(job.profileUrl, category);
  }
  await owners.social.stop(job.profileUrl, job.category);
  return true;
};
