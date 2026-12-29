/** Rules that depend on one profile source rather than on its platform alone. */
import { PROFILE_SUBSCRIPTION_CATEGORIES } from "./types.js";
import type { ProfilePlatform } from "./types.js";

const REDDIT_COMMUNITY_FEED = /^vidbee-profile:\/\/reddit\/r%2f/i;
const REDDIT_USER_FEED = /^vidbee-profile:\/\/reddit\/user%2f/i;

/** The catalog narrowed to what this feed offers: a Reddit community and user have different listings. */
export const profileCatalogFor = (
  feedUrl: string | undefined
): Readonly<Record<ProfilePlatform, readonly string[]>> => {
  if (feedUrl === undefined) return PROFILE_SUBSCRIPTION_CATEGORIES;
  if (REDDIT_COMMUNITY_FEED.test(feedUrl)) return { ...PROFILE_SUBSCRIPTION_CATEGORIES, reddit: ["posts"] };
  if (REDDIT_USER_FEED.test(feedUrl)) return { ...PROFILE_SUBSCRIPTION_CATEGORIES, reddit: ["submitted"] };
  return PROFILE_SUBSCRIPTION_CATEGORIES;
};

/** Display name of a profile owner. Reddit owners already carry their `r/` or `user/` prefix. */
export const profileHandle = (owner: string): string => (/^(?:r|user)\//.test(owner) ? owner : `@${owner}`);
