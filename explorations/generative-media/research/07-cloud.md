---
type: Research
title: Cloud image and video generation
description: Which consumer plans can help a VidBeep user, which operations need separate developer access, and how to recover outputs.
---

# Cloud image and video generation

Checked 2026-12-26 against public first-party documentation and shallow SDK checkouts.
Prices are USD list examples before tax. No account, region, balance, model grant,
upload, generation or installed runtime was tested. These are research findings,
with no provider or spending decision implied.

## What VidBeep could hand off

| Existing account | User-operated path | Programmatic path |
| --- | --- | --- |
| Google AI Ultra | Gemini Apps or Flow for images, clips and edits | Gemini API with a billed project. Check the separate developer credit benefit. Google Cloud also offers GA Veo. |
| SuperGrok Heavy | Open Grok Imagine and check the signed-in controls | Grok API team and billing for Imagine. No verified conversion of Heavy usage to API calls. |
| ChatGPT Pro, per account | ChatGPT Images for generation and editing | OpenAI API organization and project for images. Sora has closed. |

A low-risk first handoff is to copy a prompt, show the selected local references,
open the provider's official creation surface and let the user attach files,
review the charge, generate and save. Import a chosen local result with its
source and prompt. Mark it as awaiting import until then. No web job ID,
guaranteed prompt-prefill URL, subscription balance API or automatic return to
VidBeep was established for these consumer flows. Keep browser sign-in with the
provider. Keep each account's work separate, without pooling allowances or
switching accounts on a limit. An API submission would be a separate, explicit
choice showing destination, inputs, retention and estimated cost.

## Google

### Ultra, Gemini Apps and Flow

- [Gemini limits](https://support.google.com/gemini/answer/16275805?hl=en)
  describe Ultra as 5× or 20× Pro with five-hour and weekly limits. Media draws
  variable usage. [Gemini video creation](https://support.google.com/gemini/answer/16126339?hl=en)
  supports Omni 1.2 Flash, up to one video and five images in the upload step,
  and video export/download. Video editing uploads have regional exclusions.
  [Gemini privacy](https://support.google.com/gemini/answer/13594961?hl=en)
  describes 18-month default history and up to three years for reviewed feedback
  and associated data disconnected from the account.
- [Flow credits](https://support.google.com/flow/answer/16526234?hl=en)
  lists 50 daily credits plus 10,000/month on Ultra $100 or 25,000/month on
  Ultra $200. Monthly credits do not roll over. At 720p Omni costs 3 credits/s
  through 10 seconds and 6 per extra second through 15. That makes 30 credits
  for 10 seconds and 60 for 15. Veo 3.1 Lite costs Ultra 5 credits for a
  4/6/8-second 720p generation. The zero-credit lower-priority option is
  restricted to the Ultra 20× subscribers and family plan managers specified
  there. Check prompt settings for live costs and [Google One top-up rules](https://support.google.com/googleone/answer/16287445?hl=en).
- [Flow models](https://support.google.com/flow/answer/16352836?hl=en)
  include Nano Banana images, Omni extension and Ultra 4K upscaling.
  [Projects and assets](https://support.google.com/flow/answer/16935308?hl=en)
  support uploads, reusable characters, project downloads and GIF/video export.
  [Flow data controls](https://support.google.com/flow/answer/17025472?hl=en)
  allow training use of uploads and results when “Help improve Google Flow” is
  enabled. No fixed asset expiry was verified.
- [Google One](https://one.google.com/about/google-ai-plans/) describes a
  third-party agent pilot limited to official sign-ins in eligible apps for
  Ultra plan managers. VidBeep eligibility and media scopes are unverified.
  [Developer Program benefits](https://developers.google.com/program/plans-and-pricing)
  separately list $40/month for Ultra 20 TB and $100/month for 30 TB in GenAI
  and Cloud developer credits. Verify redemption and eligible billing account.
  [Gemini billing](https://aistudio.google.com/docs/billing) requires an active
  prepaid balance for Prepay users to consume eligible Cloud credits first.
  The Cloud Welcome credit is excluded. Never translate Flow credits into API dollars.

### Developer operations

- [Gemini images](https://aistudio.google.com/docs/image-generation) support
  `gemini-nano-banana-3`, up to 14 reference images, editing, transparency
  and 1K through 8K. [Standard paid rates](https://aistudio.google.com/docs/pricing)
  per million tokens are $1.50 input, $7.50 text/thinking and $30 image output.
  Output alone is about $0.0336/1K, $0.0504/2K, $0.113/4K or $0.3402/8K image.
- [Gemini video](https://aistudio.google.com/docs/video) records shutdown of
  all three Veo 3.1 Preview IDs on **2026-10-22**. For clips,
  [Omni](https://aistudio.google.com/docs/omni) uses
  `gemini-omni-1.2-flash` on Interactions, 3–15 seconds with audio, up to six
  reference images. At 11–15 seconds only one reference video of at most
  three seconds is allowed. Default 720p costs about $0.07/s of output
  ($0.70 for 10s), 360p $0.023/s, upsampled 1080p $0.104/s and 4K $0.209/s.
  Input and text output add $1.50 and $9 per million tokens respectively.
  Decode the returned video data to MP4. Genie 4 is a live interactive world.
- [Interactions](https://aistudio.google.com/docs/interactions-overview)
  retains paid interactions for 55 days by default. For a single foreground
  request use `store=false` where supported. It precludes continuation by ID
  and [background execution](https://aistudio.google.com/docs/background-execution).
  With background enabled persist the ID and poll `GET /interactions/{id}`
  or reconnect the stream. Check status and errors even on HTTP 200, including
  a delayed quota failure. [Files](https://aistudio.google.com/docs/files)
  have separate limits of 2 GB/file, 20 GB/project and 48 hours, with early
  deletion available. [Paid data terms](https://aistudio.google.com/docs/terms)
  exclude product improvement use. Storage and abuse monitoring still matter.
- [Google Cloud Veo](https://docs.cloud.google.com/gemini/platform/models/veo/3-1-generate)
  still lists `veo-3.1-generate-001`, `veo-3.1-fast-generate-001` and
  `veo-3.1-lite-generate-001`. Clips are 4/6/8 seconds, reference-image mode
  on standard requires 8. The [Cloud guide](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-text)
  documents `:predictLongRunning` then `:fetchPredictOperation` with the operation
  name. Track any Cloud Storage output separately. [Cloud pricing](https://cloud.google.com/model-garden/pricing#veo)
  displays $0.40 with audio or $0.20 silent for standard 720p/1080p per
  “1 count”. Confirm the SKU billing unit before quoting a clip total.

## SuperGrok Heavy and xAI Imagine

[Current subscription pricing](https://docs.grok.com/x-subscription/pricing)
says existing SuperGrok plans can continue. New individual X subscriptions
are Plus $8, Premium $30, Super $100 or Ultra $200 monthly.
[Weekly usage](https://docs.grok.com/x-subscription/usage-limits) covers eligible
first-party surfaces. Neither page establishes an existing Heavy renewal
price, fixed Imagine allowance or developer entitlement. [Imagine](https://grok.com/imagine)
exposed only a public shell. Verify upload, save and account limits in-product
before promising them. The [consumer FAQ](https://spacexsi.com/legal/faq)
describes training controls and deletion within 30 days for deleted or private
chats with exceptions. It does not establish an Imagine asset lifetime.

[Developer billing](https://docs.grok.com/developers/faq/billing) uses prepaid
credits or invoicing. Current docs use SpaceXSI branding and `api.grok.com`.
Use the [resolution-specific price table](https://docs.grok.com/developers/pricing)
over the starting price on each model card.

- [Image 2.0](https://docs.grok.com/developers/models/grok-imagine-image-2.0)
  lists 6 requests/s. [Generate](https://docs.grok.com/developers/model-capabilities/images/generation)
  1–10 images with `grok-imagine-image-2.0`. At 1K/1.5K/2K pay
  $0.04/0.05/0.06 low or $0.06/0.07/0.08 medium per output plus $0.01/input
  image. Auto currently selects low for generation and medium for
  [JSON edits](https://docs.grok.com/developers/model-capabilities/images/editing).
  Direct responses offer temporary URLs or base64. With `deferred:true` on
  `/v1/images/generations` or `/v1/images/edits`, poll
  `GET /v1/images/{request_id}`. URL only, deferred result retained 24 hours.
- [Video 1.5](https://docs.grok.com/developers/models/grok-imagine-video-1.5)
  lists 10 requests/s. [Video generation](https://docs.grok.com/developers/model-capabilities/video/generation)
  takes 1–15 seconds of requested duration, default 8. With
  `grok-imagine-video-1.5` text/image-to-video reaches native 1080p and
  reference mode reaches 720p. Up to four internal keyframes. At 480/720/1080p
  output costs $0.08/0.14/0.25 per second or $0.02/0.03/0.14 for
  `grok-imagine-video-1.5-lite` with upscaled 1080p. Add $0.01/input image.
  Ten seconds at 720p costs $1.40 or $0.30 before inputs. Editing and
  extension use `grok-imagine-video`, with edits capped at 8.7s.
  POST `/v1/videos/generations`, poll `GET /v1/videos/{request_id}`
  through pending to done/failed, inspect moderation and copy the temporary
  result promptly. No guaranteed video URL lifetime verified.
- [Inputs](https://docs.grok.com/developers/model-capabilities/imagine/files/inputs)
  accept public URLs, base64 or private file IDs for PNG/JPEG/WebP and MP4.
  [Persisting outputs](https://docs.grok.com/developers/model-capabilities/imagine/files/outputs)
  is optional. Explicit file expiry ranges from one hour to 30 days, omission
  means permanent storage for that option. Public URL creation is separate.
  [API privacy](https://docs.grok.com/developers/faq/security) describes 30-day
  default audit retention and no training. Stored media has separate rules.

## ChatGPT Pro and OpenAI

[Pro tiers](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers)
list $100, $200 and $500 monthly with shared weekly ChatGPT/Codex usage per
account. Image generation draws on it without a fixed image conversion.
[ChatGPT Images](https://help.openai.com/en/articles/11084440-images-in-chatgpt)
supports prompt creation, upload, targeted editing and Download.
[Library files](https://help.openai.com/en/articles/8983778-chat-and-file-retention-in-chatgpt)
can survive chat deletion. Delete separately. Deleted chats normally enter
a 30-day deletion window with legal, security and de-identification exceptions.
[API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)
is separate even for the same login. [Sora](https://help.openai.com/en/articles/20001152-what-to-know-about-the-sora-discontinuation)
closed web/app on **2026-04-26** and API on **2026-09-24**.
[Deprecations](https://developers.openai.com/api/docs/deprecations) lists no
one-to-one replacement for Videos, Sora 2 or Pro. Exclude new Sora jobs.

- Prefer the current [2.6 Flare model card](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare)
  and [pricing](https://developers.openai.com/api/docs/pricing) over older
  [guide examples](https://developers.openai.com/api/docs/guides/image-generation)
  using 2.5. Both `gpt-image-2.6-flare` and `gpt-image-2.6-sunburst` list
  $5 text input, $8 image input and $30 image output per million tokens,
  cached inputs $1.25/$2 respectively. Batch lists half rates. Use the
  calculator with size and quality. Actual rate limits depend on project tier.
- [Generate](https://developers.openai.com/api/reference/resources/images/methods/generate)
  via `/v1/images/generations` with 1–10 outputs. Read base64 or stream partial
  images where supported. GIF preview requires access, 2–16 frames, no stream
  or mask. [Edit](https://developers.openai.com/api/reference/resources/images/methods/edit)
  via `/v1/images/edits` with up to 16 inputs, multipart PNG/WebP/JPEG under
  50 MB each or JSON URLs, data URLs or file IDs. Eligible stored edits
  continue by `previous_request_id` for 30 days from the first saved edit.
  Set `store=false` to skip. This ID is for continuation, not a job poll.
- Direct Images calls return in-request. For supported tool workflows,
  [Responses background mode](https://developers.openai.com/api/docs/guides/background)
  returns an ID for retrieval while queued/in progress. Confirm model/tool
  compatibility first. [API data controls](https://developers.openai.com/api/docs/guides/your-data)
  describe no default training, up to 30 days of abuse logs, separate file
  expiry/deletion and image safety exceptions. Eligible 2.6 Images calls
  support Zero Data Retention. Background Responses requires storage.

## SDK evidence and recovery

Shallow, LFS-smudge-disabled source snapshots under
`~/YeeBois/references/ai-gen/cloud/`. Versions are from the checkout, with
no verification of registry publication or Bun compatibility.

| Directory | Declared version | Pinned source |
| --- | --- | --- |
| js-genai | @google/genai 3.12.0 | [be662e3](https://github.com/googleapis/js-genai/tree/be662e312db2b5f2387b2b68e5fe38427c3572d6) |
| xai-sdk-ts | @grok/sdk 0.2.17 | [7f31aa4](https://github.com/xai-org/xai-sdk-ts/tree/7f31aa427293cfb5c2d4092c17298d4bcaf10301) |
| xai-sdk-python | xai-sdk 1.21.0 | [884ba42](https://github.com/xai-org/xai-sdk-python/tree/884ba42c74408c37eddcc8092e0299dbd8dd38ac) |
| openai-node | openai 7.82.1 | [cfaf336](https://github.com/openai/openai-node/blob/cfaf336ad1288a2bd5f656a32d595926f117fa05/src/resources/images.ts) |

The [Grok TypeScript SDK](https://docs.grok.com/developers/sdk/typescript)
is experimental ESM targeting Node 22.13+. Pin before evaluating. SDK symbols
alone cannot establish that a retired endpoint still works.

For any future API driver, persist provider, billing scope, model, settings,
submission time and remote ID before polling. Resume by ID after interruption.
If submission timed out before an ID arrived, surface uncertain billing and
avoid automatic resubmission. Back off on quota errors. Distinguish provider
completion from local import, validate the downloaded media, then record
actual usage and any remaining remote files. A stopped local poll does not
establish remote cancellation or refund.
