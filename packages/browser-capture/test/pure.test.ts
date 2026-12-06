import { expect, it } from "@effect/vitest";
import { toPlaywrightCookies } from "../src/cookies.js";
import { capturePageUrl } from "../src/drm.js";
import {
  chatVideoByOrdinal,
  onlyFansAdapter,
  onlyFansChatMediaResponse,
  onlyFansChatResponse,
  onlyFansPurchasedResponse,
} from "../src/onlyfans-profile.js";
import { evenSize } from "../src/quality.js";
import { buildRecorderArgs } from "../src/recorder.js";

it("supports both declared forms of every native dual helper", () => {
  expect(evenSize(1080)(1919)).toEqual(evenSize(1919, 1080));
  const chat = "https://onlyfans.com/my/chats/chat/7?firstId=2#hash";
  expect(capturePageUrl(2)(chat)).toBe(capturePageUrl(chat, 2));
  expect(capturePageUrl(undefined)(chat)).toBe(capturePageUrl(chat));
  const payload = { list: [{ id: 1, media: [{ id: 2, type: "video", duration: 3 }] }] };
  expect(chatVideoByOrdinal(1)(payload)).toEqual(chatVideoByOrdinal(payload, 1));
  const messages = new URL("https://onlyfans.com/api2/v2/chats/7/messages");
  const media = new URL("https://onlyfans.com/api2/v2/chats/7/media");
  const purchased = new URL("https://onlyfans.com/api2/v2/posts/paid?userId=7");
  expect(onlyFansChatResponse("7")(messages)).toBe(onlyFansChatResponse(messages, "7"));
  expect(onlyFansChatMediaResponse("7", "videos")(media)).toBe(onlyFansChatMediaResponse(media, "7", "videos"));
  expect(onlyFansChatMediaResponse("7")(media)).toBe(onlyFansChatMediaResponse(media, "7"));
  expect(onlyFansPurchasedResponse("7")(purchased)).toBe(onlyFansPurchasedResponse(purchased, "7"));
  const rows = [
    {
      domain: ".synthetic.invalid",
      path: "/",
      secure: true,
      expires: 2000,
      name: "synthetic",
      value: "value",
      httpOnly: true,
    },
  ];
  expect(toPlaywrightCookies(1000)(rows)).toEqual(toPlaywrightCookies(rows, 1000));
});

it("treats the OnlyFans pinned-posts list as a side list that cannot end a map", () => {
  const base = "https://onlyfans.com/api2/v2/users/7/posts";
  expect(onlyFansAdapter.sideList?.(new URL(`${base}?skip_users=all&pinned=1&counters=0&format=infinite`))).toBe(true);
  expect(onlyFansAdapter.sideList?.(new URL(`${base}/medias?limit=10&order=publish_date_desc`))).toBe(false);
  expect(onlyFansAdapter.sideList?.(new URL(`${base}?limit=10&pinned=0`))).toBe(false);
});

it("treats the OnlyFans sidebar's recent lists as side lists that cannot end a map", () => {
  const base = "https://onlyfans.com/api2/v2/users/7/posts";
  const recent =
    "limit=3&order=publish_date_desc&skip_users=all&only_can_view=1&format=infinite&pinned_sort=0&counters=1";
  // A creator with no videos answers the sidebar's video list with `hasMore: false`.
  expect(onlyFansAdapter.sideList?.(new URL(`${base}/videos?${recent}`))).toBe(true);
  expect(onlyFansAdapter.sideList?.(new URL(`${base}/photos?${recent}`))).toBe(true);
  expect(onlyFansAdapter.sideList?.(new URL(`${base}/photos?limit=10&order=publish_date_desc&pinned=0`))).toBe(false);
  expect(
    onlyFansAdapter.sideList?.(new URL(`${base}/medias?limit=10&counters=0&beforePublishTime=1756880011.000000`))
  ).toBe(false);
});

it("records the captured page URL in the MP4 comment tag only when known", () => {
  const input = { display: ":90", width: 4, height: 6, outputPath: "/fixture/out.mp4", includeAudio: false };
  const tagged = buildRecorderArgs({ ...input, sourceUrl: "https://onlyfans.com/123/fixture" });
  expect(tagged.slice(-3)).toEqual(["-metadata", "comment=https://onlyfans.com/123/fixture", "/fixture/out.mp4"]);
  expect(buildRecorderArgs(input)).not.toContain("-metadata");
  expect(buildRecorderArgs({ ...input, sourceUrl: "" })).not.toContain("-metadata");
});
