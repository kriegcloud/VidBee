---
type: Decision
title: Agents never see the sign-in inside an address
date: 2026-12-25
state: answered
options: ["Hide them from agents", "Leave them visible"]
recommended: "Hide them from agents"
chose: benjamin
asked: dialog
answer: "Hide them from agents"
decides: "goals/mcp-agent-parity#20"
---

## Question

A saved address can contain a user name and password, as in `https://name:password@host/video`. Logs and error texts already hide them, but the tools returned the full address. Should agents see it?

## Answer

No. Remove the user name and password from every address the tools return. Downloads keep working, because the app still keeps the full address itself.

## Rationale

An agent’s conversation is stored by its provider. A tool that returns a password puts it there, and no tool needs the agent to know it: the tools identify things by id.

## Reverse

Stop applying `removeSignIns` in `agentJson`.
