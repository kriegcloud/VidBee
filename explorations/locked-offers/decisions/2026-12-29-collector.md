---
type: Decision
title: Run a standalone Chromium mapper in scratch
date: 2026-12-29
state: answered
options:
  - &mapper "Standalone Chromium mapper in scratch with its own sign-in. It can verify pagination and message IDs without installing an extension."
  - "Unpacked Chrome extension in scratch. It uses the signed-in tab but requires loading the extension and relies on visible page elements for coverage."
recommended: *mapper
chose: benjamin
asked: dialog
answer: *mapper
---

Question: Which collector should we use for the locked-message inventory?

Answer: Benjamin selected the standalone Chromium mapper with a separate sign-in.

Rationale: The existing mapper observes page boundaries and IDs. An extension would require installation and visible DOM coverage. Keep both routes read-only and results local.

Reverse: Revisit an unpacked extension if a dedicated browser proves impractical.
