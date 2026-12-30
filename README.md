# Humentic AI

Humentic is a local-first MCP service for keeping people involved in AI coding across compatible hosts, including GitHub Copilot, Claude Code, Codex, and Cursor/Grok Build. It offers user-started guided coding sessions, meaningful decisions, and prediction-based learning. Accepted decisions and predictions are stored locally; guided-session goals, modes, and debriefs are not.

## What Humentic is for

Humentic adds deliberate human participation to an AI coding workflow:

- `ask_user_for_decision` presents meaningful options and tradeoffs, pauses for your choice, and saves an accepted decision locally.
- `ask_user_to_predict` asks for your prediction before showing the agent's expected answer and explanation. The agent's answer is not independently verified.
- `start_guided_session` asks for your task goal and involvement mode, then gives the agent instructions for the session. It does not save the goal, mode, or debrief.
- The `guided_session` MCP prompt is a user-invoked shortcut that starts the guided flow; it does not start automatically.
- `get_recent_agent_activity` summarizes tool names and success/failure metadata recorded by the optional GitHub Copilot hooks; it does not inspect whether work was correct.
- Optional GitHub Copilot hooks can ask approval before recognized shell/terminal calls and record tool outcomes. Hooks are Copilot-specific, do not cover direct file edits, and are not a security boundary.

The MCP server runs locally over stdio; Humentic does not send its learning records to a hosted Humentic service. MCP tools are invitations the agent can choose to use, not an enforcement mechanism. Approval and activity hooks are currently available only in supported GitHub Copilot sessions.

## What MCP means here

MCP (Model Context Protocol) is a standard way for an AI application (the **host**, such as Copilot, Claude Code, Codex, or Cursor/Grok Build) to connect to a separate program that provides tools. Humentic is that separate program: it advertises tools such as `ask_user_to_predict` and `ask_user_for_decision`, and the host lets its AI call them. The model proposes the question and options; Humentic asks the person through MCP elicitation; the response goes back to the model as the tool result.

This prototype uses the local **stdio** transport. The host starts Humentic as a process and exchanges protocol messages through its standard input/output. That is why the server must not print normal logs to stdout.

Humentic also provides an MCP **prompt**. A prompt is a user-invoked starter message, not an autonomous agent or a guarantee that the agent will follow instructions. In the guided flow, the prompt tells the agent to call `start_guided_session`; that tool uses MCP **elicitation** to ask you for the goal and mode. The mode-specific instructions then guide the agent's work.

## Requirements

- Node.js 22 or newer
- Node.js 22 or newer.
- An MCP host that supports local stdio servers. Interactive forms require host support for MCP form elicitation; see the host notes below.

## Connect your AI host

Humentic is a standard local MCP server. Install it in the host you use; you do not need to clone this repository or configure a machine-specific path. These examples use the published npm package and require Node.js 22 or newer.

### GitHub Copilot in VS Code

In Copilot Chat, open **MCP: Add Server** and configure a stdio server with:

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

For this repository's development checkout, the workspace `.mcp.json` starts the local source instead. Copilot-only hooks for shell approval and activity metadata are optional and are not part of Humentic's cross-host MCP features.

### Claude Code

Run this in a terminal:

```sh
claude mcp add --scope user humentic -- npx --yes @ciprianefros/humentic-ai
```

Start a new Claude Code session and use `/mcp` to confirm Humentic is connected. See the [Claude Code MCP guide](https://code.claude.com/docs/en/mcp-quickstart).

### Codex CLI or IDE extension

Add Humentic from a terminal:

```sh
codex mcp add humentic -- npx --yes @ciprianefros/humentic-ai
```

Codex requires MCP elicitation prompts to be allowed by its approval policy. If Humentic's forms are automatically rejected, enable `mcp_elicitations` under `approval_policy.granular` in `~/.codex/config.toml`, preserving your other approval settings. For example:

```toml
approval_policy = { granular = { mcp_elicitations = true } }
```

The Codex CLI and IDE extension share this MCP configuration. See the [Codex MCP guide](https://developers.openai.com/codex/mcp).

### Cursor / Grok Build

Use **Customize > MCP Servers** to add a local stdio server, or add this entry to the host's `mcp.json`:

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

Restart or reconnect the server in the host. See the [Cursor/Grok Build MCP guide](https://docs.grok.com/build/agents-window/mcp).

### Other MCP hosts

Any host that can launch a local stdio MCP server can connect to Humentic. Interactive decisions, predictions, and guided-session setup also need the host to support MCP form elicitation. The guided-session prompt shortcut depends on whether the host exposes MCP prompts; if it does not, ask the agent to call `start_guided_session` before beginning the task.

## Start a guided coding session

In hosts that expose MCP prompts, choose Humentic's **Start a guided Humentic session** prompt. Otherwise, ask the agent:

> Start a Humentic guided coding session. Before making changes, call `start_guided_session` to ask my goal and involvement mode.

Choose how involved you want to be:

- **Teach me** — explain one relevant concept; skip unrelated trivia.
- **Collaborate** — discuss tradeoffs and ask before meaningful product or technical choices.
- **Keep interruptions low** — handle reversible details; pause for meaningful choices or blockers.

At the end, the agent should explain what changed and why, teach one relevant concept, and report checks it actually ran. Humentic does not independently verify an agent's report. Goals, modes, and debriefs remain in the host conversation and are not saved by Humentic.

## Privacy and limitations

- Accepted decisions and predictions are saved as JSONL files under `.humentic/` in the host's working directory. Declined or cancelled prompts are not saved; `.humentic/` is git-ignored.
- Do not put secrets or sensitive personal information in a prompt or rationale.
- Prediction explanations and reported test results come from the agent; Humentic does not independently verify them.
- MCP tools depend on the agent choosing to call them. Humentic does not control all file edits or commands and is not a security boundary.
- The optional activity and shell-approval hooks currently work only in supported GitHub Copilot sessions; they do not extend to Claude Code, Codex, Cursor/Grok Build, or other hosts.

## Troubleshooting

- Confirm Node.js 22 or newer is installed and available to the host.
- Reconnect or restart the MCP server after changing its configuration.
- If a form is rejected or not shown, check that the host and current session support MCP form elicitation. In Codex, check the elicitation approval setting above.
- If the guided-session prompt is unavailable, explicitly ask the agent to call `start_guided_session`.

