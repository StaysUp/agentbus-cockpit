# AGENTS.md: working in this repository

For people and coding agents who change the AgentBus cockpit. `CLAUDE.md` is a symlink to this
file, so every agent reads the same text. Keep it a symlink.

If `AGENTS.local.md` exists in this folder, read it too.

## What this repository is

The browser cockpit for [AgentBus](https://github.com/staysup/agentbus). It shows sessions, turns,
every model call, its cost and the conversation, and it can start a turn. It is one client of the
AgentBus client API, and it uses nothing else.

## Build and test

You need Node.js 20.19 or later in the 20 line, or 22.12 or later.

```sh
npm ci
npm run dev     # http://localhost:5173
npm run build   # type-check, then write dist/
npm test
```

For live data, start the service. It allows any browser origin, and the token guards every call:

```sh
agentbus up
```

## The gate

A change is ready when `npm run build` and `npm test` pass, and the app renders the recorded data
with no console errors. Open it in a browser and look before saying it works.

## Data sources

- **Screens get data through one interface**, `DataSource` in `src/types.ts`. Screens never know
  which implementation they have.
- **The live source** (`src/data/LiveDataSource.ts`) uses the AgentBus client API and nothing else.
  It never reads the service's store or files. The contract is the OpenAPI description a running
  service generates and serves at `/api/v0/openapi.json` (and as a page at `/docs`). If a
  screen needs data the API does not offer, ask for it in the AgentBus repository. Do not work
  around it here.
- **The replay source** (`src/data/ReplayDataSource.ts`) reads a recorded `.jsonl` file. Adding
  `?recorded` to the address opens it, with no service needed. The connect screen has no button
  for it: recorded data is for development and tests only.
- **`testdata/sessions-v0.jsonl`** is two real Claude Code sessions recorded through the gateway,
  with the person's name and email replaced. It predates the `seq` and `turn` fields and the
  `session.registered` event, so the replay source must work without them.
- **The token stays in the browser session.** It is sent only to the service address the user
  entered.
- **One API, one address, one token.** The turn queue comes from the same agentbus API
  as sessions (`src/data/jobs.ts`). Every action is on a turn: start and stop. Its
  contract is the same OpenAPI description. Reviewing a turn is no longer a cockpit action: a
  person asks an agent in chat to review instead.

## Conventions

`PRINCIPLES.md` says how a screen looks and reads. Read it before you change one. A reviewer who did
not write the change checks screenshots of every changed page against it. No test or lint rule
enforces it.

- **Stack:** TypeScript, Vite and React. Keep dependencies few. A new one needs a reason in its
  commit message.
- **The look:** dense and plain. Show data rather than sentences. Use colour only for status.
- **Error text comes from the API.** When a request fails, show the API's own words.
- **There is no Settings page.** What an agent may do is its key's policy. What you watch, such as
  machines and the queue, is its own page.
- **Forms have one shape.** New agent and New session share the dialog, the field labels and the
  spacing (`Dialog`, `FieldLabel`, `.nd-field`). Every field is in sight, and its help follows
  "Help in every dialog" in `PRINCIPLES.md`. A model key is saved through `useSecretSave`, and a key's
  policy is typed in `LinesField`, on every page and form that has it: never a second copy.
- **A refusal links to its key.** `Notice` and `KeyLinks` turn a key's id in the service's words
  into a link to that key on the API keys page.
- **One Save and Reset.** Every page that edits something uses the shared `SaveReset` from
  `Controls.tsx`. The labels are exactly "Save" and "Reset". Reset shows only while there are
  unsaved changes, and puts back what is stored. A secret's field (`SecretField`) has Save and
  Cancel instead: what is stored is never shown.
- **One place per kind.** Agents, automations, API keys, models, tokens, integrations, packages, tools and
  machines each
  have their own address (`PAGE_PATHS` in `src/page.ts`; the code calls a tool an "app"). Related
  kinds are sub-panels of one panel, in the left column (`SubPanels` in `PageFrame.tsx`), and the one
  nav lists the panels (`PANELS`, `FootNav.tsx`). Library holds what is
  installed, Packages what can be.
- **One row.** Every kind is listed with `Rows` and `Row` from `Row.tsx`: what it is, its name, its
  status, one short line, the data in columns, then the actions (`RowAction`). No row of its own.
- **One way to select.** `Row`'s `onSelect` picks it on a click, and its detail opens in the right pane
  (`InfoPanel.tsx`). Every row that opens something has the class `pick`, which alone sets the hover,
  the selected look, the corners and the padding.
- **One status.** `Status` in `Icons.tsx` maps a state to its icon, tone and words. It draws nothing
  when all is well. The reason is its hover text and its accessible name.
- **Long text opens in the right pane**, as text and never as HTML. What a package still needs is
  `Need.tsx`, and only a need has an info icon.
- **"+ New" beside the header.** Wherever a page or column creates something, the shared
  `NewButton` sits beside its header and reads "+ New". No "+ App" or "+ Agent".
- **One icon per action.** Every icon comes from `Icons.tsx`, one per action, used the same way
  on every page. No inline SVG and no direct icon-library import in a screen.
- **An agent is called by its name.** Every screen asks `AgentNames` (`src/data/agentNames.ts`): its
  name now, the name it had, and never its id. An id stays on hover or in an "Id" row.
- **A key sees only its own work.** What it does not see is answered as what is not there (404), so
  no screen says which it is. An agent with no known name is "removed agent" only where the service
  shows it: a root key, which sees every agent, does not list it, or its session's `why` says so.
  Else it is named by its tool, or "an agent".
- **One copy button.** `CopyButton` in `Icons.tsx` says itself that it copied, or that it could not,
  with the text to select. Give it `onScreen` when that text is already beside it. No caller adds
  words of its own.
- **Agents are live.** When a `settings.changed` event names the agents, the cockpit reads them
  again. A form with unsaved edits keeps them and says the agent changed elsewhere.
- **Tests live in `src/__tests__/`** and run under Vitest with jsdom.

## Changes and review

- Every change is reviewed by someone other than its author before it lands on `main`.
- Keep commits small, with a message that says what changed and why.

## License

The cockpit is source-available under the Functional Source License, FSL-1.1-ALv2 (see `LICENSE`).
Each release becomes Apache 2.0 two years after it is published. Contributions are accepted under
the same license.
