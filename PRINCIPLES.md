# Cockpit principles

For people and agents who change the cockpit, and for whoever reviews
the change. Nothing here is a test or a lint rule. The builder reads it,
and a reviewer from another vendor checks the screen against it.

References are in `~/Sites/agentbus-framework/_references` (`ref/`
below); the new ones are in `ref/frontend/`.

## 1. Consistency first

1. **One place per kind, few panels.** Each kind has one list. Related
   kinds are tabs of one panel, above the list, and "+ New" acts on the
   open tab. Each tab keeps its own address. The panels are Cockpit,
   Agents, Keys (API keys, Models, Integrations), Packages (Packages,
   Apps), Machines and Settings.
   *Follows headlamp: every kind has its own list in one sidebar
   (`ref/frontend/headlamp/frontend/src/components/Sidebar/useSidebarItems.tsx:264-278`).*
2. **One list, one row.** Every kind uses the same list and the same
   row: icon, name, one short line, data, actions on the right. The icon
   lines up with the name's line. All the text shares one left edge. The
   short line stays on one line and is cut with an ellipsis.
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

5. **One way to select.** Hover highlights a row. A click selects it and
   shows its detail in the right pane. A second click, Esc or the close
   button closes it. Tab, then Enter or Space, does the same. A button, a
   link or a field in a row does its own thing. One hover colour, one
   selected colour, one corner radius and one padding, in every list and
   in the menu. The session on screen stays selected: the cockpit always
   shows one.

## 2. Short and on point

6. **A label, or one short line.** This is an enterprise UI, not prose.
   Details show with a click on the row.
7. **Text written for agents stays out of the page.** A package's
   description, an API field's doc and a how-to are for agents. The
   cockpit opens them only when asked (section 4).
8. **No paragraph explains a page.** If a page needs one, the page is
   not clear yet.

## 3. Show data, not sentences

9. **A value in a column, not in a sentence.** "last used 2 h ago" is a
   cell. So is a cost, a count and an id.
   *Follows supabase and langfuse: keys are a table of columns
   (`ref/frontend/supabase/apps/studio/components/interfaces/APIKeys/SecretAPIKeys.tsx:124-128`,
   `ref/frontend/langfuse/web/src/features/public-api/components/ApiKeySettingsTable/ApiKeySettingsTable.tsx:50-111`).*
10. **Colour only for status.** As `AGENTS.md` already says.

## 4. Short text for a person, long text for an agent

No rule refuses anything. It is one convention on both sides. There is
no docs site, so nothing links to "Docs".

- **The cockpit shows only the short line.** Never the long text on the
  page.
- **A click on the row** opens the long text in the right pane, with the
  rest of its detail. It is the same text agents read through the API.
- **Beside a need, two kinds of links, and no others:**
  1. **An info icon (ⓘ)** opens the need's long how-to in the same pane.
  2. **An outside link (↗)** when a step happens outside AgentBus. The
     package carries that address beside its short line.
- **Example,** GitHub's token need:
  `⚠ Token needed: [Create a fine-grained token ↗] ⓘ`
  The link goes to `github.com/settings/personal-access-tokens/new`. The
  icon opens the long how-to.
- **A need with no short line** shows its title and the info icon.
  The reviewer asks the package's author for a short line. Nothing is
  refused.

**What each package gives for it:** per need, a short line (`short`) and,
when the step happens outside AgentBus, an `https` address (`url`),
beside the long `how`. Both are optional.

## 5. Removal

The confirm says what goes and how to bring it back. A removal that
cannot be undone is allowed when it is a real need, and the confirm says
so plainly. An agent and an API key are the two. Where remove is not
offered there is no button, not a grey one.

**One place to remove each thing.** An agent is removed on Agents, and its
key ends with it. The key has no value, so it cannot leak: its row shows its
lines, lets them change, and points to the agent. A person's own API key
keeps its remove, since a leaked key must be stoppable.

| Kind | Remove | What goes | How it comes back |
|---|---|---|---|
| Model key | Yes | Agents that use it stop at their next model call | Set the key again |
| Integration token | Yes | Agents cannot use its tools | Set the token again |
| Integration | Yes | Its tools and its token | Add it from Packages, set the token again |
| Machine | When offline | Its work and its sessions | Run `agentbus join` on it |
| Session | Archive | Its row, and work in its copy not applied, unless another open session shares the copy | Unarchive it |
| API key | Yes | The key and every key below it | It cannot: make a new key |
| Agent | Yes | Its key, its own home if it has one, and new turns in its sessions | It cannot |
| An agent's own key | No | | It ends with its agent, on Agents |
| App | No, for now | | From 0.7.8 apps are packages, added and removed like the others |
| Package | Nothing to remove | | It is a list of what can be added |
