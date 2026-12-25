# Cockpit principles

For people and agents who change the cockpit, and for whoever reviews
the change. Nothing here is a test or a lint rule. The builder reads it,
and a reviewer from another vendor checks the screen against it.

References are in `~/Sites/agentbus-framework/_references` (`ref/`
below); the new ones are in `ref/frontend/`.

## 1. Consistency first

1. **One place per kind.** Agents, sessions, keys, models, integrations,
   packages, apps and machines each have one panel, and all sit in one
   navigation. No kind lives inside another kind's page.
   *Follows headlamp: every kind has its own list in one sidebar
   (`ref/frontend/headlamp/frontend/src/components/Sidebar/useSidebarItems.tsx:264-278`).*
2. **One list, one row.** Every kind uses the same list and the same
   row: icon area, name, one short line, data, actions on the right.
   *Follows paperclip's one `EntityRow`: leading, title, subtitle, meta,
   trailing (`ref/paperclip/ui/src/components/EntityRow.tsx:5-22`), and
   headlamp's one `ResourceListView` for every kind
   (`ref/frontend/headlamp/frontend/src/components/secret/List.tsx:46`).*
3. **One status language.** Show only what is wrong. One icon, in the
   same spot on every row, with the reason on hover. Nothing says
   "ready", "set", "met" or "ok".
   *Follows paperclip: a badge only when the status is not active
   (`ref/paperclip/ui/src/pages/Secrets.tsx:2103`), with the words in the
   icon's title (`ref/paperclip/ui/src/components/StatusIcon.tsx:48`).
   One component with a fixed set of tones, as coder has
   (`ref/frontend/coder/site/src/components/StatusIndicator/StatusIndicator.tsx:13-19`),
   and one icon per state in one map, as Primer has
   (`ref/frontend/primer-react/packages/react/src/StateLabel/StateLabel.tsx:25-33`).*
4. **One way to do each thing.** "+ New" beside the header creates. The
   same words and the same place for change and remove, on every kind.
   *Follows langfuse: a header, the create button beside it, one table
   (`ref/frontend/langfuse/web/src/features/public-api/components/ApiKeyList.tsx:58-80`).*

## 2. Short and on point

5. **A label, or one short line.** This is an enterprise UI, not prose.
   Details sit behind an info icon.
6. **Text written for agents stays out of the page.** A package's
   description, an API field's doc and a how-to are for agents. The
   cockpit opens them only when asked (section 4).
7. **No paragraph explains a page.** If a page needs one, the page is
   not clear yet.

## 3. Show data, not sentences

8. **A value in a column, not in a sentence.** "last used 2 h ago" is a
   cell. So is a cost, a count and an id.
   *Follows supabase and langfuse: keys are a table of columns
   (`ref/frontend/supabase/apps/studio/components/interfaces/APIKeys/SecretAPIKeys.tsx:124-128`,
   `ref/frontend/langfuse/web/src/features/public-api/components/ApiKeySettingsTable/ApiKeySettingsTable.tsx:50-111`).*
9. **Colour only for status.** As `AGENTS.md` already says.

## 4. Short text for a person, long text for an agent

No rule refuses anything. It is one convention on both sides. There is
no docs site, so nothing links to "Docs".

- **The cockpit shows only the short line.** Never the long text on the
  page.
- **Two kinds of links, and no others:**
  1. **An info icon (ⓘ)** opens the package's or the API's own long text
     in place, in a side panel on the same page. It is the same text
     agents read through the API.
  2. **An outside link (↗)** when a step happens outside AgentBus. The
     package carries that address beside its short line.
- **Example,** GitHub's token need:
  `⚠ Token needed: [Create a fine-grained token ↗] ⓘ`
  The link goes to `github.com/settings/personal-access-tokens/new`. The
  icon opens the long how-to.
- **A package with no short line** shows its title and the info icon.
  The reviewer asks the package's author for a short line. Nothing is
  refused.

**What the framework and each package need for it:** per need, a short
line and an optional `url`, beside the long `how`. Today a need has only
`how` (`src/data/packages.ts:15-16`). The package list already sends a
one-line `summary` (`src/data/packages.ts:43`). The two new fields are
asked for in the AgentBus repository.

---

# Mismatches on main today (`c6a87d2`)

Read in `src/components`. His six points are marked ★.

## One place per kind

| # | What | Where |
|---|---|---|
| 1 ★ | Packages is a view inside the Secrets page, with Models, Integrations and API keys. Four kinds share one page. | `SecretsPage.tsx:70-75` |
| 2 | The page is "Secrets" in its title and address. Other screens call it "Keys". | `SecretsPage.tsx:519`, `NextStep.tsx:31` |
| 3 | Agents have three places: a column, a dialog, and a Settings tab named Agents. | `AgentsColumn.tsx`, `AgentsDialog.tsx`, `SettingsPage.tsx:667` |
| 4 | An integration's token is a model-key row placed inside the Integrations view. | `SecretsPage.tsx:483-494` |

## One list, one row

| # | What | Where |
|---|---|---|
| 5 ★ | API keys are a tree of cards, each with up to five note lines. Models are flat cards with one note. Same page, two layouts. | `ApiKeys.tsx:192-236`, `SecretsPage.tsx:200-278` |
| 6 ★ | An agent's row and a session's row differ in the icon area. The agent has a mark with a sign-in dot, a mode icon after the name and a text badge below. The session has status icons after the title. | `AgentsColumn.tsx:97-111`, `SessionsColumn.tsx:197-206` |
| 7 | Actions differ per kind: Edit and Remove as words on an agent, a pencil icon on a session, "Change lines" as a link and Revoke as a button on a key, Set, Replace and Remove on a model. | `AgentsColumn.tsx:121-130`, `SessionsColumn.tsx:231-236`, `ApiKeys.tsx:195-203`, `SecretsPage.tsx:211-229` |
| 8 | Apps rows are a name only, in their own list style. | `AppsPage.tsx:189-199` |
| 9 | "+ New" is on API keys and Apps. Models, Integrations and Packages have none; Packages has an Add button per card. | `ApiKeys.tsx:292`, `AppsPage.tsx:328`, `PackagesView.tsx:117` |

## One status language

| # | What | Where |
|---|---|---|
| 10 ★ | Every agent shows "ready". | `AgentsColumn.tsx:108-110` |
| 11 | Every integration shows "ready". | `IntegrationsView.tsx:195` |
| 12 | Six more words for "fine": set, met, added, connected, and a key's kind in the same slot. Six for "not fine": not ready, not set, not met, set it again, lines not read, not sent. | `SecretsPage.tsx:209`, `PackagesView.tsx:115`, `:153`, `ConnectStep.tsx:296`, `ApiKeys.tsx:194`, `UnsentCards.tsx:24` |
| 13 | Sessions already do it right: an icon only when there is something to say, with its word on hover. Nothing else follows it. | `Icons.tsx:190-197` |

## Short and on point

| # | What | Where |
|---|---|---|
| 14 ★ | A package's `how` text is shown word for word: GitHub's token how-to is a paragraph in the card. | `PackagesView.tsx:153` |
| 15 ★ | The git push note is a four-line paragraph under each integration with a git address. | `IntegrationsView.tsx:234-241` |
| 16 ★ | The Apps page shows an app's description, written for a model, in full, and each input's description. The add form opens with a two-line definition of an app. | `AppsPage.tsx:249`, `:411-418`, `:213-216` |
| 17 | Every view has a "How it applies" column of two to four paragraphs. The API keys one explains the policy model. | `SecretsPage.tsx:79-90`, `PackagesView.tsx:15-18`, `IntegrationsView.tsx:19-23` |
| 18 | The integrations side text still describes Allow, Ask and Forbid rules and modes, which 0.7.3 replaced. | `IntegrationsView.tsx:21` |
| 19 | A key's card holds sentences: "A cockpit sign-in. It holds ... change that key's.", "The key of agent ... It has no value ...", "Inside what ... allows." | `ApiKeys.tsx:57`, `:206`, `:213` |
| 20 | The agent form has nine helper notes. | `AgentsDialog.tsx:504-769` |

## Show data, not sentences

| # | What | Where |
|---|---|---|
| 21 | A key's cost, calls, id and last use are written as sentences: "Its turns this week: $x, n model calls", "k_..., last used ...". | `ApiKeys.tsx:83-85`, `:218` |
| 22 | An integration's detail is a sentence: "added ..., from github v4". | `IntegrationsView.tsx:195` |
| 23 | A package's key lines are joined into one sentence. | `PackagesView.tsx:159` |

## Not checked

- I read the source, not the running screen. A reviewer should open it.
- `ConvoColumn.tsx`, `RightPanel.tsx`, `Changes.tsx`, `MachinesTab.tsx`
  and `SettingsPage.tsx` were only scanned for status words and notes.
- Primer's content guidelines are in `primer/design`, which is not
  cloned.
