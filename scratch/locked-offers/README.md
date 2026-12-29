# Locked photo prices

Run from the repository root with Bun and desktop Chromium. Set `CHROMIUM` to
the browser executable if it differs from `/usr/bin/chromium`.

1. Run `bun scratch/locked-offers/browser.mjs my-account` and sign in directly.
   Close the window once Messages appears.
2. Run `bun scratch/locked-offers/scan.mjs 12345 my-account` with the numeric
   chat ID from the URL. Leave the browser alone while both views scroll.
   Opening a thread may mark it read. The scanner never clicks purchase controls.
3. Open the ranked Markdown report or the adjacent CSV at the printed path. Keep it and the local
   JSON files private. Use a different alias for each login.

The scratch tool stores its own browser profile and results under
`~/.local/state/locked-offers/<alias>/`. It has no VidBee app entry point.
Only the site's own matching chat and gallery responses are observed.
No message text, media URLs or attachments are exported.

The chat determines the ranking. The gallery is a cross-check. A matching
oldest date cannot establish coverage in the middle. A timeout gives partial
results. Rerun if either source is partial or the account changes.

Run `bunx --bun vitest run scratch/locked-offers/inventory.test.mjs` for synthetic cases.

If Chromium closes during the chat pass, rerun the scan with `--resume` on
the same account. This continues at the last saved chat message and restarts
the gallery. Use a fresh run after purchasing anything or switching accounts.
The mapper periodically opens the last chat message to limit how many cards
stay in the browser. It waits for an overlapping page before continuing.

Run `bun scratch/locked-offers/verify.mjs 12345 my-account` to spot-check
whether links open the corresponding locked cards.

The CSV includes a `chat_status` column. A partial run may omit cheaper offers.
A changed observation stops collection. Restart without `--resume` in that case.
The verifier requires both pages around the requested ID and matches the card
at its chronological position. An empty sample or an ambiguous page fails verification.
