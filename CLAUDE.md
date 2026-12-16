## Session Health
- Always start every response with a single 🐦 emoji (or your chosen name/marker) on the first line.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, managed through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Checks

Run every command from the repository root. None of them needs Azure.

In a fresh checkout, first: `npm ci --prefix factory`, which also switches on the commit hook, and `npm ci --prefix src/ChatApp.Client`.

1. While you work: `npm run check --prefix factory -- <id>...` runs only the checks you name, and `-- --list` names them all.
2. Before you push, or report a change as done: `npm run check --prefix factory` runs every check. Warm, it takes about 45 s, and up to 95 s on a busy Windows machine.

A failure comes with its fix. The PR check runs the same command.

A change is done when every check passes. Two faults are known, and each lasts until its ticket closes (`gh issue view <n>`):

- `npm run lint` stops at `Invalid option '--ext'`, before it reads any code: ticket #22. Until then there is no working lint.
- `dotnet build` warns NU1902, NU1903 and NU1904 about vulnerable packages: ticket #32. They are listed in `ratchets/vulnerable-packages.txt`, which may only get shorter. Every other .NET warning fails the build.

**The running app needs Azure.** `dotnet run` in `src/ChatApp.AppHost` creates Azure resources, so leave starting it to the owner. Prove behaviour with tests, and report any Azure behaviour as unchecked.

## Standards

Read `docs/standards.md` in full before you write or review code. It holds the repository's rules with their reasons, and the checks a reviewer makes by reading.

## Closed paths

These belong to the owner. A factory run works around them and reports what it needed changed, because one closed path in any commit refuses its whole push. A local session edits one only when the owner's task calls for it.

- The factory's rules: `.github/`, `factory/`, `.claude/`, `docs/factory/`, `CLAUDE.md`, `docs/standards.md`, `.gitleaksignore`, `.gitleaks.toml`, any `CLAUDE.md` or `.claude/` in another folder, and `src/ChatApp.Client/eslint.config.js` once it is on `main`. The factory's retro task may change the root `CLAUDE.md` and `docs/standards.md`.
- The .NET build settings in any folder: `Directory.Build.*`, `Directory.Solution.*` and `NuGet.config`.
- Deployment: `infra/`, `azure.yaml` and `src/ChatApp.AppHost/`, except `src/ChatApp.AppHost/ChatApp.AppHost.csproj`, which upgrades need.

## Documents to leave alone

The slide deck, `Empowering .NET Applications with Semantic Kernel and Azure OpenAI.pdf`, is the record of a talk. Keep it exactly as it is, even where the code has moved on.
