# Assistants

What each assistant reads and what the kit installs there. Read on 2026-12-02 from each assistant's own documentation; "not verified" means the page could not be read, or was not.
v0.1: Claude Code is the only assistant with enforced hooks. For the others the kit lays the skills and the process documents; everything in them is **advice**, not enforced.
`z0-harness install -t <id>` prints `process not enforced on <id>: it relies on the agent obeying the skill`. The table is `assistants.json` (`--list-tools` prints it).

| Assistant (`-t`) | Skills folder | Agents folder | Hooks in the assistant | Kit installs (v0.1) | Advice only |
|---|---|---|---|---|---|
| Claude Code (`claude-code`) | `.claude/skills/<name>/SKILL.md` | `.claude/agents/*.md` | yes: `PreToolUse` can deny, `SubagentStop`, `TeammateIdle` | skills, agents, all hooks (enforced), `pre-push`, `_z0-docs/` | the parts of `process.md` marked advice |
| Codex CLI (`codex`) | `.agents/skills` | `.codex/agents`: not verified | yes: `PreToolUse` can deny; `.codex/hooks.json`; "a guardrail, not a complete enforcement boundary" | skills, `_z0-docs/` | all of it |
| Cursor (`cursor`) | not verified | not verified | not verified | nothing of its own: it is said to read `.claude/skills`; install `claude-code` | all of it |
| Gemini CLI (`gemini`) | `.gemini/skills/` and the alias `.agents/skills/` | `.gemini/agents/*.md` | yes: `BeforeTool` can block; no subagent-stop event | skills (in `.agents/skills`), `_z0-docs/` | all of it |
| GitHub Copilot (`copilot`) | `.github/skills`, `.claude/skills`, `.agents/skills` | `.github/agents/*.agent.md` | yes: `preToolUse` can deny; `.github/hooks/*.json`; `subagentStop` | skills (in `.agents/skills`), `_z0-docs/` | all of it |

The kit wires no hooks and installs no agent files for any assistant but Claude Code in v0.1: agent formats differ (Codex agents are a different format) and the input their hooks send is not what our guards read.
`-t cursor` alone lays no skill (only `_z0-docs/` and the manifest) and says so: `cursor: no skill laid (add -t claude-code to lay .claude/skills, which Cursor also reads); process not enforced`.

`pre-push`, `gate` and `merge-check` are plain git and shell, but the engine that holds them is laid only when Claude Code is among the `-t` ids; with `-t codex` alone you get the skills and `_z0-docs/`.

## Sources (each fact, read 2026-12-02)
- Claude Code: skills folder https://code.claude.com/docs/en/skills ; subagents folder https://code.claude.com/docs/en/sub-agents ; events and PreToolUse deny https://code.claude.com/docs/en/hooks. Only the first 100,000 characters of each long page were read.
- Codex CLI: skills `.agents/skills` https://learn.chatgpt.com/docs/build-skills (https://developers.openai.com/codex/skills redirects there); that page does not mention an agents folder. Hooks, events, `.codex/hooks.json`, trust review and the quoted caveat: https://learn.chatgpt.com/docs/hooks.
  The page https://learn.chatgpt.com/docs/subagents returned 404, so `.codex/agents` is not verified.
- Cursor: https://cursor.com/docs/skills, https://cursor.com/docs/agent/hooks and https://cursor.com/docs/subagents all answered with a redirect to a different host (docs.grok.com), which was not followed: not verified. A web search excerpt of cursor.com/docs/skills.md says
  project skills are read from `.agents/skills/` and `.cursor/skills/` and also `.claude/skills/`; that is a search result, not a page read, and is not relied on beyond the decision to lay no second copy.
- Gemini CLI: skills https://geminicli.com/docs/cli/skills/ ; subagents https://geminicli.com/docs/core/subagents/ ; hooks https://geminicli.com/docs/hooks (events: SessionStart, SessionEnd, BeforeAgent, AfterAgent, BeforeModel, AfterModel, BeforeToolSelection, BeforeTool, AfterTool, PreCompress, Notification).
- GitHub Copilot: skills https://docs.github.com/en/copilot/concepts/agents/about-agent-skills ; agents folder https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/create-custom-agents and the `.agent.md` suffix on
  https://docs.github.com/en/copilot/reference/custom-agents-configuration ; hooks https://docs.github.com/en/copilot/reference/hooks-configuration (the cloud agent reads only `.github/hooks/*.json`).
