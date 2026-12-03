macOS, Linux, WSL.

# z0-harness

**Stops the habit of an honest agent. Not a sandbox against a hostile one.**

AI coding agents are good and lazy in the same way every time: they read a 900-line file whole, grep where a language server would answer, skip the
push gate with `--no-verify`, stop without proof, and run on until their context is a swamp. z0-harness is a kit you install into a project. It turns those
habits into refusals, and the way of working that goes with them into a process the agents must follow: idea, brief, implement, independent review, merge.
It writes skills, agent definitions, hooks, a push gate, a token ledger and the process document into your repository, and `uninstall` takes out only what it put there (it keeps `_z0-docs/`, the shared Python venv and any file you edited).

## Why

Numbers from the maintainers' own project, where this process was worked out first. Every figure is counted from a ledger or from transcripts, except the cache figure, which is computed from counted data as a what-if under stated assumptions.

- 473 agent runs went through one ledger and moved 2.48 billion tokens. 96 % of those tokens were cache reads: the cost is in what an agent re-reads, so the kit fights re-reading.
- The one-hour prompt cache, a what-if: the maintainers' main conversations paused 2,054 times for 5 to 60 minutes, long enough for a 5-minute cache to expire. Had the
  prefix been re-written at each pause instead of read, it would have cost about 1.03 billion units more (computed from the counted token numbers, assuming the agents' behaviour
  unchanged; units are base-input-token equivalents, priced per model from `content/prices.tsv` and net of the dearer one-hour writes; they are not dollars, and how a plan's usage
  limit weighs them is not measured). On a subscription, within the plan's included usage, that 1-hour cache of the main conversation is Claude Code's own default (https://code.claude.com/docs/en/prompt-caching, section "Which TTL each request gets", read 2026-12-02), not something the kit sets. What the kit adds is the
  `cache` command: on a subscription it sets the subagent key (the same measurement for subagents came out at break-even, so no saving is claimed there); with an API key or credits
  it sets both keys, because there everything defaults to 5 minutes.
- The maintainers' own earlier hooks, which this kit's hooks were extracted from, refused 2,346 tool calls and blocked 117 stops in their transcripts (main sessions and subagents).
  What those refusals saved is not measured, and this kit's own hooks have no such count yet: `hook-stats` will give yours.

## Quick start

Run it in your project, which should be a git repository. Needs Node 20 or newer, git, and Claude Code for the enforced part. While this repository is private every command starts with
`npx github:agentum-cloud/z0-harness`; once published, that prefix becomes `npx z0-harness`.

```sh
npx github:agentum-cloud/z0-harness install -t claude-code -y
npx github:agentum-cloud/z0-harness status
npx github:agentum-cloud/z0-harness doctor --offline
```

What appears in your project: `.z0-harness/` (the engine: hooks, `bin/` tools, `config.json`, the log in `state/`), `.claude/settings.json` (our hook entries
merged beside yours), `.claude/agents/` (`z0-implementer`, `z0-reviewer`), `.claude/skills/` (`z0-process`, `z0-review`, `z0-round-table`), `_z0-docs/`
(the process, templates and an empty ledger: yours, committed with the project) and a `pre-push` git hook. Then open Claude Code and type `/z0-process`.

The `gate` is your project's one check command: `install` asks for it (`-y` takes the default `make check`) and keeps it in `.z0-harness/config.json`, key `gate`. Set it to what your
project really runs before an agent calls `.z0-harness/bin/gate`; with no Makefile the default fails (`gate failed (exit 2)`) and no agent can reach `gate ok`.

Options (each line installs into its own project):

```sh
npx github:agentum-cloud/z0-harness install -t claude-code -y --hooks read-narrow,phase
npx github:agentum-cloud/z0-harness install -t claude-code -y --profile go
npx github:agentum-cloud/z0-harness install -t claude-code,codex -y
```

`--hooks` switches on only the hooks you name (default: all); `--profile go` adds the Go profile (below; it is also chosen by itself when there is a `go.mod`);
`-t` picks the assistants (`--list-tools` lists them).

## The process in six lines

1. Idea: a design question with several angles goes through a round table; the owner decides.
2. Brief: the lead copies `_z0-docs/templates/brief.md` to `_z0-docs/stories/<id>/brief.md`: one story, at most two pages.
3. Implement: `z0-implementer` in its own git worktree, in phases of about 30 calls, ending with `handoff:`, `stopped:` or `gate ok <sha>`.
4. Independent review: a fresh `z0-reviewer` reproduces the claims and writes `findings.md` and a `PASS | FIX | BLOCK` verdict.
5. Fix rounds: at most two, then the owner is asked.
6. Merge: only on the owner's word, and only when `merge-check` prints `merge ok`.

The whole loop, its formats and its limits are in `_z0-docs/process.md` after install (source: `content/docs/process.md`).

## Enforced, friction, advice

| Kind | What | Works on |
|---|---|---|
| Enforced (gates) | `pre-push` refuses a push of a story with an open finding; `stop-evidence` sends a subagent back once when it stops without evidence; `merge-check` and `gate` print the lines the others trust | all of them are laid only with `-t claude-code` (the engine, `.z0-harness/`, comes with it); `pre-push`, `merge-check` and `gate` are plain git and shell, but the other assistants get no copy; `stop-evidence`: Claude Code |
| Friction (hooks) | `read-narrow`, `read-by-diff`, `phase`, `no-skip`, `go-grep` refuse the costly habit and say what to do instead | Claude Code only |
| Record | `ledger` writes one row per finished subagent | Claude Code only |
| Advice | the rest of `process.md`, and every skill on every other assistant | the agent must obey the text |

Claude Code is the only assistant with hooks in v0.1, and the only one that gets the engine: no `pre-push`, no `gate`, no `merge-check`, no push check. What a real install lays:

- `-t codex,gemini,copilot,cursor`: 10 files the installer counts, plus the manifest (11 on disk): the three skills in `.agents/skills/`, the process, templates and ledger in `_z0-docs/`. Advice only.
- `-t cursor` alone: 7 files plus the manifest (8 on disk; the same, without the skills), so no skill at all, and the installer says so: `cursor: no skill laid (add -t claude-code to lay .claude/skills, which Cursor also reads); process not enforced`. Cursor is said to read `.claude/skills`, which only `-t claude-code` lays; not verified.

`docs/assistants.md` says per assistant what was checked and when. Each hook, what it refuses, what it logs and how to get past it: `docs/hooks.md`.

## Requirements

- Node 20 or newer, git, macOS, Linux or WSL. Windows native is not supported.
- No Python of yours. The hooks and tools run on their own Python 3.12, made by `uv` as one virtual env at `$HOME/.local/share/z0-harness/venv-3.12/`, shared by
  all your projects and outside every project; your `python3` is never read or started. If `uv` is not on your PATH the installer downloads a pinned release into
  `~/.cache/z0-harness/uv/` (or `$XDG_CACHE_HOME`), checks its sha256 and touches nothing else. The first run downloads Python 3.12 (the installer prints "about 30 MB", and "about 20 MB" for uv itself when it is not on your PATH; neither size is measured here). `uninstall` keeps the venv and prints the `rm -rf` line for it.
- Offline: with `uv` and its Python already there, everything works. With no `uv` and no network but the kit's Python already built, `status`, `doctor` and an `update` with nothing to make all work (the Python is read from its `pyvenv.cfg`, never run); with it missing, `install` stops before it writes anything and says how to install
  uv yourself (https://docs.astral.sh/uv/). `doctor --offline` and `cache-check --offline` never use the network.
- Claude Code 2.1.295 or newer for the hooks (checked when `claude` is on your PATH).

## Commands

```sh
npx github:agentum-cloud/z0-harness update
npx github:agentum-cloud/z0-harness cache 1h --plan subscription
npx github:agentum-cloud/z0-harness cache-check --offline
npx github:agentum-cloud/z0-harness uninstall
```

- `install`: lays the files and merges the hook entries; twice is the same as once; a file of yours in the way is never overwritten.
  Last line of a real run: `installed z0-harness 0.1.1 (29 files, 9 hook entries; ...) in <project>`.
- `update`: replaces a file only while it still matches what was installed; an edited file stays and the new copy is written beside it as `<file>.new`.
- `status`: one line per file (`ok`, `modified`, `missing`) and per hook entry; exit 1 when something is wrong. Real line: `ok       .z0-harness/bin/gate`.
- `doctor`: judges the setup: Python, uv, each hook wired and as installed, the push gate. Without `--offline` it also makes one short `claude` call to see a hook
  run. Real line: `ok    push gate: active`. It says what it cannot judge: `note: settings are not checked against Claude Code's full schema; managed settings and --settings flags are judged only by the live call`.
  A `disableAllHooks: true` it can see in the project's settings is reported as FAILED.
- `cache 1h|5m --plan subscription|api`: writes the prompt-cache TTL keys into `.claude/settings.local.json` and prints what it changes and what it costs. Never on by default.
  Real line: `cache 1h, plan subscription: wrote .claude/settings.local.json`.
- `cache-check`: one `claude -p --model haiku` call that shows whether a 1-hour cache was really written; with `--offline` it reads settings only and says
  `nothing was measured`.
- `uninstall`: removes the files whose sha256 still matches, our settings entries and our keys, and lists what it left. Removed: only what `install` wrote and you did not edit. Kept: `_z0-docs/`, any file whose bytes changed, and the shared Python venv (it prints the `rm -rf` line).

Tools of the engine, run from your project (they are not `z0-harness` subcommands):

- `.z0-harness/bin/hook-stats`: allow, deny and error counts per hook, from the log. Real line: `  read-narrow      0     1      0  2026-12-02T07:31:12Z`.
- `.z0-harness/bin/ledger-report`: totals of `_z0-docs/ledger.tsv` by model, story and role.
- `.z0-harness/bin/merge-check <id>`: prints `merge ok <id>` or one line per reason.
- `.z0-harness/bin/gate`: runs the `gate` command of `.z0-harness/config.json` (default `make check`) and ends with `gate ok <sha>` or `gate failed (exit N)`.

## Try the gate by hand

A story is a folder. An open finding stops a merge; an acknowledged one does not.

```sh
mkdir -p _z0-docs/stories/1
cp _z0-docs/templates/brief.md _z0-docs/stories/1/brief.md
printf '#1 low, a.txt:1, typo; shown by: cat a.txt\n' > _z0-docs/stories/1/findings.md
printf 'PASS\n' > _z0-docs/stories/1/verdict.md
.z0-harness/bin/merge-check 1
printf 'ack #1 wontfix: a typo only\n' > _z0-docs/stories/1/acks.md
.z0-harness/bin/merge-check 1
.z0-harness/bin/hook-stats
```

The first `merge-check` refuses (exit 1, `open finding: #1 low, ...`); the second prints `merge ok 1`.

## The one-hour cache

The prompt cache keeps the start of a conversation so the next request does not pay to process it again: for 5 minutes after the last request, or for 1 hour if
asked. As multiples of the input price (pricing page cited in `content/prices.tsv`): a 5-minute write 1.25x, a 1-hour write 2x, a read 0.1x or less by model.
A 1-hour write costs more and pays only when the same prefix is read again after a pause of more than 5 minutes: the figure under Why is that case for a main
conversation. For subagents the same measurement came out at break-even, so the kit claims nothing there. On a subscription the main conversation already has
1 hour and subagents 5 minutes, so the subagent key is the one `cache` sets; with an API key or credits both are 5 minutes. Details: `docs/hooks.md` section 2.

## The go profile

When the project has a `go.mod` (or with `--profile go`) the installer adds `_z0-docs/profile.json` (`module`, `gate`, `layers`, `grain`), the `go-grep` hook (a
grep for a CamelCase Go symbol over many Go files is refused: use gopls), a layer-rule test template, and import-analysis tools (`import-layers`, `import-stability`,
`dag-mermaid`, `design-measure`) in `.z0-harness/profiles/go/bin/`. It does not install gopls, `golangci-lint` or `deadcode`.

## Limits

- Not a sandbox. A hook stops what an honest agent does by habit; an agent that wants to get past a friction hook can (`awk 1 file`, a script, a command the parser
  cannot read). Known bypasses are listed per hook in `docs/hooks.md`.
- Hooks run only in Claude Code. On other assistants the process is advice.
- `stop-evidence` trusts a `gate ok <sha>` printed by the gate script; an agent that rewrites the `gate` command in `.z0-harness/config.json` can fake one. Not closed in v0.1.
- The push gate supports a normal repository layout (a real `.git` folder and its linked worktrees). In a bare repository, a submodule or a `--separate-git-dir`
  layout the installer prints `WARNING: the push gate is NOT ACTIVE here` and a push from there goes out UNCHECKED; a `git clone` has no hook at all.
- `disableAllHooks` or managed settings switch hooks off outside the kit's reach: `doctor` reports a `disableAllHooks` it can see and says what it cannot judge; it also reports FAILED when you widened a hook's matcher, a false alarm on the safe side.
- The Lean proofs of the process laws are not in v0.1, and the laws are not proved.
- Windows native is not supported. What any single hook saves is not measured.

## Licence

Apache-2.0, Agentum Cloud, LLC. See `LICENSE` and `NOTICE`.
