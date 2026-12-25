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

**What each package gives for it:** per need, a short line (`short`) and,
when the step happens outside AgentBus, an `https` address (`url`),
beside the long `how`. Both are optional.
