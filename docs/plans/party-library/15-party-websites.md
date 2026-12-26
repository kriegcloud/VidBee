# Websites of a party

Benjamin asked on 2026-12-25 how to attach pages such as IMDb, a personal
website or a portfolio to a party. Pasted beside social accounts in
**Manage accounts**, one such address disabled **Link profiles** for the
whole paste.

## What was missing

The library knew one kind of pasted address, a profile of a supported site.
Any other address was an `invalid` row, and one such row blocked every
other change in the preview.

| Concept | What it says | Shared between parties | Leads to downloads |
| --- | --- | --- | --- |
| Account (`claim`) | This party owns the account | No, one owner | Yes |
| Media link (`party_link`) | This file was downloaded for the party | Yes | It is one |
| Website (`party_website`) | This page is about the party | Yes | Never |

A website is a separate record because it differs from both others on every
row of this table. A made-up "web" account would claim one owner and enter
mapping, health checks and downloads, where nothing can read it.

## Decisions

Benjamin answered three questions on 2026-12-25 and chose the recommended
option each time.

### W1 · Build websites and unblock mixed batches together

Benjamin chose “Build it, and unblock batches.” Save the accounts and
websites that can be saved. Keep every other address in the box with its
reason. This also delivers the [mixed batch rule D3](../parties-social-footprint.md#d3--mixed-batches)
for the paste in **Manage accounts**. An address that another party holds
is left out and the rest is saved. Moving it still needs its own transfer.

One gap stays as it was. An address that matches only a former handle is
linked as a new current account, and the preview does not say so. The former
account cannot be restored while that link exists. The separate review of
such a match (D16) and the offline review with its saved history remain
separate deliveries.

### W2 · A website may belong to any number of parties

Benjamin chose “Yes, on any number.” A film page or a studio website
concerns several people. Saving it says that the page is relevant to the
party. It never says that the party owns the page, so the graph export uses
`foaf:page` and never `foaf:homepage`.

### W3 · Show websites in the dialog and in the party header

Benjamin chose “Dialog and party header.” **Manage accounts** → **Linked**
lists every website with **Open**, **Rename** and **Remove**. The party
header links the first three and names the number of the others.

## How an address is sorted

`classifyPartyAddress` in `src/shared/PartyAddresses.model.ts` sorts each
address offline. The window, the library and the agent tools all use it.

| Address | Becomes |
| --- | --- |
| A profile of a supported site | Account |
| Any other public web page | Website |
| A page of a supported site that no mapper reads, such as a LinkedIn company | Website |
| One post or media page | Problem `post`: it belongs in the media links |
| A link that Instagram, Facebook or Threads wrapped, such as `l.instagram.com/?u=…` | Whatever the address in it is |
| A short link such as `t.co` | Problem `short`: it hides its target |
| A page of a supported site that names no profile | Problem `profile` |
| More than 2,048 characters | Problem `long` |
| Anything else, also an IP address, `localhost`, a name without a dot or a common home network ending such as `.local` or `.lan` | Problem `invalid` |

An address may omit `https://`. Two addresses are the same website when
they differ only in scheme, `www.`, last slash, order of parameters,
common tracking parameters or a `#fragment`. The values of a repeated
parameter keep their order. A fragment that starts with `#/`, `#!` or `#F!`
counts, because it selects a page of an app or a folder.

The list of tracking parameters is fixed. Removing an unknown one could
change the page that the address opens. The mark `si` is removed only on
Spotify, SoundCloud and YouTube, which add it to each address they share.

## Rules

- VidBeep never reads, maps or downloads from a website. **Open** hands the
  address to the browser.
- Applying accounts and saving websites are two writes. Accounts go first,
  because their preview is bound to the library revision. If saving the
  websites fails, the accounts stay linked and the websites stay in the box.
- **Undo account change** does not cover websites. Use **Remove**.
- Pasting an address on the party page still means “download this.”
- Every action has an owner agent tool: `list_party_websites`,
  `add_party_websites`, `rename_party_website` and `remove_party_website`.

Library schema 20 adds the table. An older VidBeep refuses to open a library
of a newer schema, so a library that this version has opened needs this
version or a later one.
