# Cockpit principles

For people and agents who change the cockpit, and for whoever reviews
the change. Nothing here is a test or a lint rule. The builder reads it,
and a reviewer from another vendor checks the screen against it.

**How to change a screen:** change only what is asked, and keep what
works. The reviewer compares before and after pictures of every touched
page, side by side.

**A new form, or one redesigned,** starts from the person's real tasks.
Write them down, walk them, and count steps and surprises. The person
sees a mockup before any code. The reviewer walks the same tasks on the
built form and counts again. What a choice reveals appears right below
it, never above.

**Help in every dialog follows one rule, in this order:**

1. A control that is clear from itself has a short hover text on the
   control. "Subscription" or "API key" is one, and so is a switch of an
   agent's key. The mouse already shows a hand there.
2. An input's placeholder is its help text.
3. Only when those are not enough, the control's label has a hover text
   too. The mouse shows an arrow over it, never a text cursor.

No info icon, no line under each field, and nothing said twice.

**A window opens for three things only:**

1. To create something, or edit it in the same form. A step of that
   belongs to it, such as choosing the folder, or a new key shown once.
2. To start a run of an automation, or send feedback.
3. To ask before something is removed, archived or signed out, with what
   is lost.

**No window says that something worked, or shows details.** A save that
worked closes its form, and the row shows the result. A warning from a
save stands above the list, with the thing's name. Details open in the
right pane.

References are in `~/Sites/agentbus-framework/_references` (`ref/`
below); the new ones are in `ref/frontend/`.

## 1. Consistency first

1. **One place per kind, few panels.** Each kind has one list. Related
   kinds are sub-panels of one panel, in the left column. No tabs above a
   list. "+ New" is beside the open sub-panel's title. Each keeps its own
   address. The panels are Cockpit, Library (Agents, Automations, Tools,
   Integrations), Keys (API keys, Models, Tokens), Packages (Agents,
   Automations, Tools, Integrations), and Machines (Machines, Turns).
   **Installed and installable never mix.** Library holds what is
   installed. Packages is the catalog of what can be.
   **A key is in Keys.** An integration's token too: its row names the
   integration. The integration's row in Library says what is wrong and
   links there. It has no token field. One exception: a missing model key
   can be pasted in the agent form, saved by the same code as in Keys.
   *Follows headlamp: every kind has its own list in one sidebar
   (`ref/frontend/headlamp/frontend/src/components/Sidebar/useSidebarItems.tsx:264-278`).*
2. **One list, one row.** Every kind uses the same list and the same
   row: icon, name, one short line, data, actions on the right. An
   agent's icon spans the row's first two lines, and its left edge is the
   row's; with no second line the name is centred beside it. A small line
   icon sits on the name's line. The text shares one left edge. The
   short line stays on one line and is cut with an ellipsis, except in the
   cockpit's narrow Agents column, where it wraps.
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
   One button style. An action keeps the person on the page and shows its
   result there. Inputs that do the same job have one width.
   *Follows langfuse: a header, the create button beside it, one table
   (`ref/frontend/langfuse/web/src/features/public-api/components/ApiKeyList.tsx:58-80`).*

5. **One way to select.** Hover highlights a row. A click selects it and
   shows its detail in the right pane. A second click, Esc or the close
   button closes it. Tab, then Enter or Space, does the same. A button, a
   link or a field in a row does its own thing. One hover colour, one
   selected colour, one corner radius and one padding, in every list and
   in the menu.
   This is for the list panels: Library, Keys, Packages and
   Machines. In the cockpit's own columns a click does what the column is
   for. A session's row opens the session, never a detail of it. An agent's
   row does nothing: no detail, no selected style. Library, Agents has its
   detail.

## 2. Short and on point

6. **A label, or one short line.** This is an enterprise UI, not prose.
   Actions are in front, other data is behind a click on the row. Opening
   a detail never hides an action.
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
11. **One font for values.** One size too, and one for labels. Monospace
    only for ids and commands.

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
- **An integration that needs its token** links to Keys, Tokens, where the
  token is set. The outside link is on the token's row.
- **A need with no short line** shows its title and the info icon.
  The reviewer asks the package's author for a short line. Nothing is
  refused.

**What each package gives for it:** per need, a short line (`short`) and,
when the step happens outside AgentBus, an `https` address (`url`),
beside the long `how`. Both are optional.

## 5. Removal

The confirm says what goes and how to bring it back. A removal that
cannot be undone is allowed when it is a real need, and the confirm says
so plainly. An agent is one. A machine is the other, for now. Where remove is not
offered there is no button, not a grey one.

**One place to remove each thing.** An agent is removed on Agents, and its
key ends with it. The key has no value, so it cannot leak: its row shows its
policy, lets it change, and points to the agent. No other key can be removed
in the cockpit for now: the first key's end would stop all work. The API can.

| Kind | Remove | What goes | How it comes back |
|---|---|---|---|
| Model key | Yes | Agents that use it stop at their next model call | Set the key again |
| Integration token | Yes | Agents cannot use its tools | Set the token again |
| Integration | Yes | Its tools and its token | Add it from Packages, set the token again in Keys |
| Machine | When offline | Its work and its sessions | Not from the cockpit, for now. The API can make a code for it |
| Session | Archive | Its row | Unarchive it |
| API key | No, for now | | The API can end one, with every key below it |
| Sign-in | Yes, as Sign out | That browser's access. Its key, and all made with it, stay | Sign in there again |
| Agent | Yes | Its key and all that ends with that, its own home if it has one, and new turns in its sessions | It cannot |
| An agent's own key | No | | It ends with its agent, on Agents |
| Automation | Yes | All that starts it, and its runs at work. The key it belongs to stays | Add its file again |
| Tool | No, for now | | One from a package that was removed through the API: add it again from Packages |
| Package | Nothing to remove | | It is a list of what can be added |
