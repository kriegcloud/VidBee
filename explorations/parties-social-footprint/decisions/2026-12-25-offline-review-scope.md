---
type: Decision
title: "Include one packaged restart and correction check in the first offline delivery"
date: 2026-12-25
state: answered
options: ["Include one isolated packaged restart and correction check after the desktop and owner MCP tests","Stop after the desktop and owner MCP source tests, with packaged verification as a separate follow-up"]
recommended: "Include one isolated packaged restart and correction check after the desktop and owner MCP tests"
chose: benjamin
asked: dialog
answer: "Include one isolated packaged restart and correction check after the desktop and owner MCP tests"
---

## Question

Should the first offline delivery also include a packaged restart and
correction check using a disposable library?

## Answer

Benjamin chose “Include one isolated packaged restart and correction check after the desktop and owner MCP tests.”
Use the [existing packaged Parties harness](../../../scripts/desktop-foundation/README.md#parties-desktop-checks)
with a disposable profile and synthetic accounts. Reopen the same test
library after a restart and correct one accepted link. Report the packaged
result separately from the source tests.

## Rationale

I recommend one complete offline review flow in the desktop window and owner
MCP, with isolated source tests followed by one packaged check. The
[session](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/main/lib/parties/PartySession.ts#L84)
holds previews in memory, the [worker](../../../apps/desktop/src/main/lib/parties/PartyChangeWorker.model.ts)
commits changes and the window has to read back the right decision after
restart. A packaged check exercises those pieces together. A separate
follow-up would allow an earlier source review but leave that path unverified.

The question concerns the scope of a future delivery. This interview stays
in documentation. The running application and its profile stay untouched.

## Reverse

Move this check to a separate delivery only with a new decision. Until the
packaged journey passes, report the source results and the missing packaged
evidence separately.
