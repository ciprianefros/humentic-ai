# Humentic AI

Humentic is a local-first MCP service for keeping people involved in agentic work and helping them understand what they build. It offers an explicitly user-started guided coding session, lets the user predict a consequence before revealing an agent-provided explanation, and asks the user to make meaningful decisions. Predictions and accepted decisions are stored locally; guided-session goals, modes, and debriefs are not.

## What Humentic is for

Humentic adds deliberate human participation to an AI coding workflow:

- `ask_user_for_decision` presents meaningful options and tradeoffs, pauses for your choice, and saves an accepted decision locally.
- `ask_user_to_predict` asks for your prediction before showing the agent's expected answer and explanation. The agent's answer is not independently verified.
- `start_guided_session` asks for your task goal and involvement mode, then gives the agent instructions for the session. It does not save the goal, mode, or debrief.
- The `guided_session` MCP prompt is a user-invoked shortcut that starts the guided flow; it does not start automatically.
- `get_recent_agent_activity` summarizes recent Copilot tool names and success/failure metadata; it does not inspect whether the work was correct.
- The optional Copilot workspace hook asks for approval before recognized shell/terminal calls and records tool outcomes. This first gate does not cover direct file edits or other hosts.

The MCP server runs locally over stdio; Humentic does not send its learning records to a hosted Humentic service. The MCP tools are invitations the agent can choose to use, not an enforcement mechanism. Only the configured Copilot shell/terminal hook can request a host approval prompt, and it is not a security boundary.

## What MCP means here

MCP (Model Context Protocol) is a standard way for an AI application (the **host**, such as Copilot or Claude Code) to connect to a separate program that provides tools. Humentic is that separate program: it advertises tools such as `ask_user_to_predict` and `ask_user_for_decision`, and the host lets its AI call them. The model proposes the question and options; Humentic asks the person through MCP elicitation; the response goes back to the model as the tool result.

This prototype uses the local **stdio** transport. The host starts Humentic as a process and exchanges protocol messages through its standard input/output. That is why the server must not print normal logs to stdout.

Humentic also provides an MCP **prompt**. A prompt is a user-invoked starter message, not an autonomous agent or a guarantee that the agent will follow instructions. In the guided flow, the prompt tells the agent to call `start_guided_session`; that tool uses MCP **elicitation** to ask you for the goal and mode. The mode-specific instructions then guide the agent's work.

## Requirements

- Node.js 22 or newer
- An interactive MCP host that supports form elicitation. This is how Humentic pauses for your prediction or choice. Host support can vary by application and version.

## Run and check the server

From the project directory:

```sh
npm install
npm run check
npm test
npm run build
```

The built server can also be started directly with `npm start`. It will appear to wait silently; that is expected because it is waiting for an MCP host to connect. Stop it with `Ctrl+C`.

## Connect an MCP host

For GitHub Copilot, the workspace-root `.mcp.json` is checked in with the project. Its launch arguments are relative to the workspace root, rather than tied to one developer's machine. After cloning, install dependencies with `npm install`; then reload the Humentic MCP server or open a new Copilot chat in the project. Copilot reads this config and starts Humentic for you. The server itself waits for requests; it does not run as a separate user-managed background service.

The portable config relies on the host launching the server from the workspace root. The MCP server uses that working directory to decide where to store `.humentic/` learning records.

For an npm release, a host can launch the published package instead of the checked-out source:

```json
{
  "mcpServers": {
    "humentic": {
      "type": "stdio",
      "command": "npx",
      "args": ["--yes", "@ciprianefros/humentic-ai"]
    }
  }
}
```

The npm package is published as [`@ciprianefros/humentic-ai@0.2.0`](https://www.npmjs.com/package/@ciprianefros/humentic-ai). The MCP Registry listing is not published yet.

The `.github/hooks/humentic.json` file enables a local metadata-only observer in trusted Copilot sessions. It records successful and failed tool-use events as a foundation for later learning features. It never writes prompts, tool arguments, commands, source text, or tool results. Copilot hooks run synchronously, so the script is intentionally small and has a five-second timeout. The observer doesn't approve or deny tool calls.

The same hook configuration asks Copilot for approval before recognized shell or terminal tools run. This is a host-native approval prompt, not a Humentic elicitation or a saved decision; command text and approval choices are not written by the approval hook. This first gate is intentionally limited: it does not block direct file-edit tools, unsupported tool names, or other hosts. It applies only when the trusted workspace hook is loaded. Copilot's normal permission handling still applies if the hook is unavailable or times out, so do not treat this prototype as a security boundary.

The observer writes `.humentic/copilot-events.jsonl`, which is git-ignored and created with owner-only permissions where supported. To inspect the log, run `cat .humentic/copilot-events.jsonl`, or ask the agent to call `get_recent_agent_activity`. You can disable the project hook by removing `.github/hooks/humentic.json` locally; since it is a tracked project file, don't commit that removal unless you want to disable it for everyone using the repository. Workspace hooks require the project to be trusted and may be disabled by your Copilot settings.

After connecting Humentic to your Copilot host, reload or reconnect the MCP server to load `get_recent_agent_activity`; restart or start a new Copilot session to load the workspace hooks.

### Start a guided coding session

In VS Code Copilot Chat, invoke Humentic's MCP prompt:

```text
/mcp.humentic.guided_session
```

Copilot asks Humentic to open a form where you enter the task goal and choose a mode:

- **Teach me** — explain one concept relevant to the task; skip unrelated trivia.
- **Collaborate** — discuss tradeoffs and ask before committing to meaningful product or technical choices.
- **Keep interruptions low** — proceed with reversible routine details; pause for meaningful choices or blockers.

The agent should briefly restate your goal and its plan, then follow the selected mode. At the end, it should explain what changed and why, teach one relevant concept, and list the checks it actually ran. Humentic does not independently verify those reported checks.

This flow is deliberately user-started. It does not begin just because you ask an agent to code. The goal, mode, and debrief stay in the conversation and are not written to `.humentic/`; accepted decisions and predictions continue to be saved as before. If your MCP host does not expose prompts as commands, explicitly ask the agent to start a Humentic guided session; the host must still support form elicitation for Humentic to collect your goal and mode.

In an interactive Copilot session, ask:

> Walk me through the Humentic prediction flow. First call `ask_user_to_predict` with a simple product question, two plausible answers, the expected answer, an explanation, and the basis. Do not reveal the expected answer, explanation, or basis before I make my prediction. After I respond, reveal and explain it honestly, then call `ask_user_for_decision` to let me choose what to do. Wait for my answers.

Choose your prediction in the form, read the reveal, then choose an option in the decision form. Check the saved prediction and decision:

```sh
cat .humentic/predictions.jsonl
cat .humentic/decisions.jsonl
```

### Optional: Claude Code

If you also want to try Claude Code, first check whether it is installed:

```sh
claude --version
```

If needed, follow the [official Claude Code quickstart](https://code.claude.com/docs/en/quickstart). From the project directory, add Humentic:

```sh
claude mcp add --transport stdio --scope project humentic -- node "$PWD/node_modules/tsx/dist/cli.mjs" "$PWD/src/index.ts"
```

Restart Claude Code in this project and check `/mcp` to confirm that `humentic` is connected. Review and approve the project configuration if prompted.

Each prediction or accepted decision is stored as one JSON record per line in its corresponding file under `.humentic/`. That directory is git-ignored. Declined or cancelled prompts are not saved. Do not put secrets or sensitive personal information in a prompt or rationale.

**Grounding limitation:** The agent supplies the prediction's expected answer, explanation, and basis. Humentic records those fields and compares your guess with the supplied answer, but it does not verify them against source code or application behavior. Treat the score as feedback on the agent's explanation, not as proof that the explanation is correct.

### If you get stuck

- If `npm run check` or `npm test` fails, copy the full error output and share it before continuing.
- If the host shows the server disconnected, check that dependencies were installed and that `node` is available to it.
- If the tool call fails because the client did not declare the elicitation capability, that host or session does not support the native form. The server cannot show it without host support; share the exact message and we can investigate.
- If no events appear or a shell command does not prompt for approval, confirm the repository is trusted, hooks are enabled for the Copilot session, and the workspace hook is loaded. Ask Humentic to call `get_recent_agent_activity` after using a tool.

## What you will learn in this milestone

1. **MCP server vs. host:** Humentic provides tools; Copilot is the host that connects to it and gives the model access.
2. **stdio transport:** the host launches the server process and talks to it over input/output streams.
3. **Tool call vs. elicitation:** a tool call is the model asking Humentic to do something; elicitation is Humentic asking the human for input while that call is still running.
4. **Local persistence:** accepted predictions and decisions are appended to separate project-local JSONL histories.
5. **Hooks vs. MCP tools:** the Copilot hook observes completed tool calls without asking the model to request logging; the MCP activity tool lets the model read the sanitized event summary later.
6. **MCP prompts vs. tools:** a prompt gives the user a deliberate way to start a workflow; the tools perform the interactive steps after the host sends that prompt to the agent.

To test the observer and approval prompt, restart or open a new Copilot session so it loads the workspace hooks. Ask Copilot to use a tool to read `README.md`, then ask it to call `get_recent_agent_activity` and check that a successful event appears. Ask it to run a harmless shell command such as `pwd`; confirm Copilot asks before running it, then approve it. To test failure events too, ask it to read a file that does not exist; this should fail without changing any files. Bring back the activity-tool output and any hook warnings. Remember that this gate does not cover direct file-edit tools.

## Publish a release (maintainers)

The npm package contains the compiled MCP server and the hook scripts. The MCP Registry contains discovery metadata only; users install the package from npm.

For each release:

1. Update the version consistently in `package.json`, `package-lock.json`, `server.json`, and the MCP server info in `src/server.ts`.
2. Run `npm ci`, `npm run check`, `npm test`, `npm run build`, and verify the npm archive with `npm pack --dry-run`.
3. Publish the package with `npm publish --access public` from an authenticated npm account.
4. Follow the [official MCP Registry publishing guide](https://modelcontextprotocol.io/registry/quickstart): install `mcp-publisher`, run `mcp-publisher validate`, authenticate with GitHub using `mcp-publisher login github`, then run `mcp-publisher publish`.
5. Create a GitHub release for the same version and tag after the source changes have been pushed.

The npm package must be published before its `server.json` entry can be listed in the official MCP Registry. Never publish until the package contents, license, repository visibility, and version have been reviewed.

## Learning debrief (conversation only)

After a coding task, ask the agent for a short debrief:

> Before we move on, explain in plain language what changed and why, then teach me one concept behind the implementation. Tell me which checks you actually ran and their results; say explicitly if you did not run any. Separate verified results from assumptions or your own explanation, and pause for my questions.

This debrief stays in the conversation. It does not add fields to the Copilot activity log or create a learning record. Tool-call success alone is not proof that a change is correct or that tests passed.
