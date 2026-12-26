---
type: Decision
title: Delete helper-program log rows after 30 days
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
options:
  - "Delete after 30 days"
  - "Delete, and shrink the file once"
  - "Keep all entries"
recommended: "Delete after 30 days"
answer: "Delete after 30 days"
---

## Question

`process_journal` holds 137,610 rows for 19 downloads, 67,495 of them over 30 days old, and nothing deletes them. May the app delete old rows?

## Answer

Yes. The app deletes rows older than 30 days in the background, only for programs that have already ended.

## Rationale

The rows serve only the clean-up after a crash, and deleting them keeps the database from growing. A start row without its matching end row stays at any age. The unused 30-day clean-up in the code deletes such rows too, so it is corrected before it is called. The slow read at start is fixed separately and does not depend on this. The database file is not compacted.

## Reverse

Stop calling the clean-up. Rows already deleted do not come back.
