# Social media collections

Paste a supported X, Reddit, or TikTok URL into Add URL. Desktop and web use the
same collection dialog and schema. Choose images, videos, or both; the default
has no post limit. Profiles offer explicit categories. Single-post video format
options remain available through the existing yt-dlp flow.

## Saved desktop maps

In **Add URL**, paste a single community such as `https://www.reddit.com/r/example/`
to map its newest posts. A Reddit user page and its `/submitted/` tab open the
same **Submitted posts** map. The mapper keeps community and user inventories
separate even when the names match. Each row links to the submission and counts
its images and videos, with a title, preview image and video length when Reddit
states them. Upvoted posts, searches and other sorts remain in the collection dialog.

Newest posts are the default. These listings are mapped only on request, so work
that covers a whole profile does not include them. `resolveMappedProfileSource`
lists them as `views`; an address of one, such as `/r/example/top?t=week`, also
adds it to `categories`.

| Page | Listing keys |
| --- | --- |
| Community | `posts` (default), `hot`, `top-hour`, `top-day`, `top-week`, `top-month`, `top-year`, `top-all` |
| User | `submitted` (default), `submitted-hot`, `submitted-top-<window>`, `comments`, `saved` (own account, signed in) |

A crosspost, its original and a repeated link to the same Redgifs or Imgur media
are one row; the first one found stays. `originalAuthor` and `externalUrl` name
the source. A comment with media keeps its own row and page,
`/comments/<post>/comment/<comment>`.

Each finished category has a `coverage` record: posts read (`scanned`), media that
is gone (`unavailable`) and how the traversal ended. `site-limit` means that Reddit
offers no older posts, because it ends every listing near 1000. This is inferred
from 900 or more posts read. An incremental refresh stops at saved posts only
in newest-first listings. An empty listing is reported as incomplete, except for a
top listing of a limited period.

In Parties, a mapped Reddit post can show its original author and linked site.
Only you can link an account to a Party. When several posts point to the same
RedGIFs clip, a Party download plan can fetch it once. A saved copy from a
mapped RedGIFs account can cover each linked post. Imgur links remain references.
Library Health counts files for each post they cover, so these totals can exceed
the number of distinct files on disk. Posts with unknown totals and posts whose
source stopped listing a file are reported separately.

For PimpBunny, paste `https://pimpbunny.com/onlyfans-creators/example/` to open
**Videos**. The mapper uses its own Chrome or Chromium profile. Use **Open browser** to
complete any verification, then close that window before mapping. A video card
must link back to the chosen creator. The mapper reads titles, durations, dates
and artwork, follows numbered pages and checks for dynamically loaded cards.
It keeps partial results and resumes interrupted numbered listings.
On download, the browser checks the video against the published duration and
the site's own MP4 response. The map stores the post permalink. The player
address is resolved again for each download attempt.

## Collection sources

| Platform | Supported collection surfaces |
| --- | --- |
| X / Twitter | Individual posts and conversations; profiles, tweets, timeline, media, replies, highlights, likes, following/followers; home feeds, notifications, search/hashtags, bookmarks/history, lists/list members, communities, and events |
| Reddit | Posts, galleries, complete comment trees, subreddit feeds/search, combined subreddits, home/search feeds, user submissions/comments/saved/upvoted/downvoted, direct original images, share links |
| TikTok | Photo and video posts, short links, profile posts/reposts/stories/likes/saved, followed accounts' stories |

X bookmark folders and TikTok's For You video feed are not supported by the
pinned extractor. Unsupported platform surfaces are rejected instead of being
silently treated as an individual video. X bookmarked folders are especially
important: the upstream URL matcher would otherwise download all bookmarks.

“Entire collection” means all media the site's available pagination exposes to
the current session. It does not promise historical items that the site hides,
expired stories, deleted posts, or private items outside the session's access.
Existing browser-cookie, cookie-file, and proxy settings are forwarded. This
feature does not require a cookie file for public media that works without one.

## Scope and quality

- Thread scope includes all participants. Author-only is optional. Feed/profile
  downloads can expand each post's conversation, including text-only X parents.
- Quoted/crossposted media and supported linked posts/albums on Imgur and RedGIFs
  can be included. Linked profiles and unrelated feeds are not recursively crawled.
  Explicit following/follower/list-member collection URLs can enumerate profiles.
- Images use original source URLs: X `name=orig`, Reddit original CDN/gallery
  sources, and TikTok full image sources. Thumbnail/preview fallbacks are disabled.
- Images keep their native bytes and format. No resize, recompression, or slideshow
  conversion occurs. Downloaded dimensions must meet the source's declared
  dimensions when available; otherwise the original endpoint and readable image
  header provide the available evidence. This cannot prove a higher rendition
  that a site does not disclose.
- CDN filename extensions may differ from the actual bytes. The downloader's
  corrected native extension is recorded and reused on refresh.
- Reddit native DASH downloads retain video and audio. TikTok uses the upstream
  highest-resolution video selection. Slideshow audio is optional.
- Post limits count distinct media-bearing source posts before the media filter.
  Dates are inclusive. A requested limit/date range is reported as limited;
  normal pagination exhaustion is reported as the available collection downloaded.
- Preview inspects at most three media-bearing posts, has a 30-second deadline,
  downloads no assets, and deletes its temporary manifest. Its sample describes
  the URL's default category, not every selected profile category.

## Persistence and execution

Files are organized under `Platform/owner-or-subreddit/post-id/asset.ext` in the
chosen destination. The private `.vidbee/social-media.sqlite` manifest records
asset IDs, final file paths, dimensions, sizes, SHA-256 hashes, and run summaries.
It does not store cookies, authorization headers, or signed download URLs.

Refresh starts a new run with the previous scope and current authentication
settings. It verifies size, dimensions, and SHA-256 before skipping an existing
file. Missing, corrupt, or unverified files are downloaded again. Cancelled or
failed runs retain completed assets; retry resumes through the manifest. This is
one-time/manual refresh functionality, without scheduled subscriptions.

Collection tasks share the existing queue and process-tree cancellation. They
serialize per platform, publish bounded structured progress, and use disk-backed
asset/post/cursor deduplication. Repeated pagination cursors, missing final
traversal events, logged extraction failures, and failed quality checks cannot
be marked successful. Site-side truncation without an explicit signal remains
indistinguishable from the site's available end of pagination. Gallery tasks do
not enter the single-file transcription pipeline.

## Runtime and verification

The adapter targets gallery-dl `1.33.0-dev:2026.10.24`, source commit
`3556e92dbf595d9c1d0cef0e98672f2fc0c80df1`. The API Docker build uses the same
pinned source revision as the existing bundled Linux binary. Custom extractors
are copied into both desktop resources and API build/container resources.

Run:

```sh
pnpm run check
pnpm run check:api
pnpm run check:web
pnpm --filter ./apps/web exec tsc --noEmit
pnpm --filter @vidbee/downloader-core typecheck
pnpm --filter @vidbee/downloader-core test
pnpm run test:audit
pnpm --filter ./apps/web exec vitest run src/lib/url-kind.test.ts
python -B -m unittest discover -s apps/desktop/test -p 'test_*.py'
pnpm run build
pnpm run build:web
pnpm --filter ./apps/api run build
```

Python tests require the pinned gallery-dl package, yt-dlp, ffmpeg, and ffprobe.
They use local HTTP fixtures and the actual upstream TikTok/Reddit extractors,
including generated video/audio and DASH media. No site credentials are needed.

Live validation on September 16, 2026 used an isolated API/web instance and the
bundled Linux downloader. A public TikTok photo post saved 16 images (6,043,617
bytes); preview reported 16 images without asset downloads; refresh verified all
16 existing files and downloaded zero. The browser UI showed the completed
counts and refresh action. Reddit rejected the public feed request with its
network-security block. X guest extraction failed upstream (`KeyError: result`).
A public TikTok video fixture was unavailable. Those runs correctly remained
incomplete; authenticated feeds/profiles and complete live threads were not
verified. Desktop compilation is verified separately from native desktop UI QA.

Final local verification passed: root check (including desktop TypeScript and
locale coverage), API check, web check and TypeScript, downloader-core TypeScript,
149 downloader tests, 89 audit tests, 55 web URL tests, and 40 Python tests.
Desktop, web, and API builds passed. All 16 live images also passed an independent
Pillow decode/header check with dimensions matching the manifest. Root check
retains its pre-existing React dependency warning in `TranscriptCaptionsPane.tsx` and the
locale script's module-type warning. Container image creation, native desktop
interaction, and authenticated live collections remain separate unverified gates.
