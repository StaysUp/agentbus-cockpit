<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agentbus-logo-dark.svg">
  <img alt="AgentBus" src="docs/assets/agentbus-logo-light.svg" width="360">
</picture>

**A free, self-hosted browser cockpit for [AgentBus](https://github.com/staysup/agentbus).**

[![GitHub stars](https://img.shields.io/github/stars/staysup/agentbus-cockpit?style=flat)](https://github.com/staysup/agentbus-cockpit/stargazers)
[![Latest release](https://img.shields.io/github/v/release/staysup/agentbus-cockpit)](https://github.com/staysup/agentbus-cockpit/releases)
[![CI](https://github.com/StaysUp/agentbus-cockpit/actions/workflows/ci.yml/badge.svg)](https://github.com/StaysUp/agentbus-cockpit/actions/workflows/ci.yml)

[Quickstart](https://github.com/staysup/agentbus#quickstart) &nbsp;&bull;&nbsp; [Demo](https://github.com/StaysUp/agentbus/releases/tag/v0.6.16) &nbsp;&bull;&nbsp; [Releases](https://github.com/staysup/agentbus-cockpit/releases)

</div>

![AgentBus cockpit: a session, and one turn's result, from the recorded sample](docs/assets/cockpit-session.png)

It shows your agents' sessions, every turn, every model call and its cost. It uses only the public
AgentBus API, so anything it shows, your own code or agent can read too.

**The cockpit ships inside AgentBus.** `agentbus up -open` serves it on its own address and opens
it signed in. To use it, follow the
[AgentBus Quickstart](https://github.com/staysup/agentbus#quickstart). You do not need this
repository for that.

This repository is for working on the cockpit itself, with its dev server.

## Work on the cockpit

You need Node.js 20.19 or later in the 20 line, or 22.12 or later (Vite needs one of these), and a
running AgentBus (`agentbus up`) of the same version.

1. Start AgentBus:

   ```sh
   agentbus up
   ```

   Any browser origin may call it, because every call needs the token. To allow only the dev
   server, start it with `agentbus up -origin http://localhost:5173` instead. That origin must then
   match exactly: open the cockpit at `localhost`, not `127.0.0.1`, or pass that origin.

2. In this folder, install and start the dev server:

   ```sh
   npm ci
   npm run dev
   ```

3. Open `http://localhost:5173`.

4. Connect. **AgentBus address** is filled in as `http://127.0.0.1:8787`. For the token, copy the file
   `token` from the data folder `agentbus up` printed (by default `~/.local/share/agentbus`):

   ```sh
   pbcopy < ~/.local/share/agentbus/token   # macOS; on Linux, cat it and copy it
   ```

   Paste it into **Token** and press **Connect**, then **Use the key itself**: the tab keeps the
   key until you sign out or close it. Only the cockpit that `agentbus up` serves gets a sign-in,
   from the sign-in link or from a pasted key.

To work on the cockpit with no service, add `?recorded` to the address
(`http://localhost:5173/?recorded`). It opens a recorded sample. The connect screen has no
button for it, so people using the cockpit never land there.

## Using it

- **An agent is a saved setup:** a harness (Claude Code, Codex, Antigravity or OpenCode), how it
  reaches a model, the model, and a key that says what it may do. Each is made from a package.
  Press **+ New** beside **Agents** to pick one, and change what you like. Or
  press **Add** in **Packages**, which has general agents and ones with a role.
- **+ New beside Sessions** starts a session: pick the agent, press **Start** and send the
  first message. It works in a fresh scratch folder, on any machine that can run the agent. Its
  files are cleaned up when you archive the session.
- **To work on your own files, pick a folder.** The agent works in the folder itself, on the
  machine that holds it, and its edits land there at once.
- **Sessions lists the sessions you started, newest first.** The map also shows the ones your agents
  opened.
- **Each session has one agent.** While it works, a message reaches it at its next step. A long
  message, or one to Antigravity, runs as the next turn, and the button then says **Queue**.
- **Other agents answer in the same session.** Ask for one in your message, for example "ask Codex
  to add a test". The answer comes back as the next turn.
- **Click a turn** to see its result, its changes, the prompt, the events, every model call with its
  cost, the context and the tools.

## Library and Packages

**Packages** is what you can add: agents, automations, tools and integrations. Press a name to read
what it does and what it needs. **Library** is what you have, on one page for each of the four.

**Automations** are files of steps that run on a schedule, when a turn ends, when an agent runs
them, or when you press **Run**. To add one, press **Check** first. It shows the steps and what your
key must allow, and adds nothing. Then press **Add**. From then on, one with a schedule, or one that
waits for a turn to end, starts by itself. Each run says what started it and how each step went, and you can
stop it.

## Machines and keys

**Machines** lists each machine, whether it is online, and which harnesses are logged in there. To add
one, press **New** and run the line it shows on that machine. The code in the line works once, for 10
minutes. The window says when the machine has joined, and when it is online. The machine stays
connected while that terminal is open. An offline machine's page says what to run on it, and an
offline machine can be removed. To bring a removed one back, run the line from **New** on it again.
**Turns**, beside it, lists what runs and what waits, and on which machine.

**API keys** lists every key in use, with each agent's own, and under a key the browsers signed in
with it, each with **Sign out**. A key's policy says what it may do. A few rules hold whatever it says: the
[AgentBus README](https://github.com/staysup/agentbus#agents-can-run-agentbus-too) lists them. Nothing waits for a person: a call runs or is refused at once. A refusal names the key and the line,
and links to that key.

**Models** keeps the keys of OpenRouter and of each vendor, and **Tokens** those of integrations. A
key is sent once and never shown again. An agent on a subscription uses its harness's own login on
the machine that runs it.

The agent form is one flat list. **Package** fills it in, and what you change goes over that. A missing
model key is pasted right under **Access**, and is kept in Keys. **Its key may** says what the agent
may do: four switches, or **JSON** for the key's policy itself.

The agent form's **Model** offers the models the agent's access can use. If that list cannot be
read, **Refresh** tries again. Left empty, the harness picks its own model. OpenRouter and xAI need
one named.

## Build

```sh
npm run build
```

This writes `dist/`. An AgentBus release packs it into the `agentbus` binary, built at the cockpit
tag of the same version (`tools/pack-cockpit.sh` in the AgentBus repository). To try a build of
your own inside agentbus, run `tools/pack-cockpit.sh --from <this folder>/dist` there and build
`agentbus`. You can also serve `dist/` from any static host: plain `agentbus up` accepts it; to
lock the service to that host, pass its origin to `agentbus up -origin`.

## Test

```sh
npm test
```

## License

Free to use, change and run, including inside your business. You can't sell it as a competing product or service. Each release becomes Apache 2.0 two years after it is published.

Licensed under the [Functional Source License](https://fsl.software) (FSL-1.1-ALv2). See [LICENSE](LICENSE).
