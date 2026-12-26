---
type: Decision
title: VidBeep owns creative edits and the AI hub submits their renders
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
answer: "VidBeep manages edits, the AI hub submits renders"
options: ["VidBeep manages edits, the AI hub submits renders", "VidBeep supports a separate dedicated ComfyUI instance", "Support both from the start"]
recommended: "VidBeep manages edits, the AI hub submits renders"
---

Question: Who submits creative renders to ComfyUI?

Rationale: The managed hub already coordinates the shared queue and keyed recovery. A dedicated instance removes the dependency on the hub but requires independent setup and recovery logic. Both routes double the first integration test matrix. This choice applies to new creative jobs only. It does not amend batch triage decision 13 or bypass the managed queue.

Answer: VidBeep manages edits, the AI hub submits renders

Reverse: Introduce a dedicated executor only with equivalent receipt and recovery proof.
