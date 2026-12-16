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

**After changing a C# file**, in this order:

1. `dotnet test src/ChatApp.sln`
2. `dotnet build src/ChatApp.sln`. Run it even when the tests pass: `dotnet test` compiles only `ChatApp.Tests` and the projects it references, so it stays green while any other project, such as `ChatApp.WebApi`, does not compile.
3. `dotnet format src/ChatApp.sln --verify-no-changes --no-restore`

**After changing a frontend file** (`src/ChatApp.Client`), in this order:

1. `npm run build --prefix src/ChatApp.Client`. This is the only type check: the solution build passes over TypeScript errors.
2. `npm exec --prefix src/ChatApp.Client -- prettier --check src/ChatApp.Client/src`

**After changing a TypeScript file in `factory/`**, in this order, with `npm ci --prefix factory` first in a fresh checkout:

1. `npm run typecheck --prefix factory`
2. `npm test --prefix factory`

In a fresh checkout, run `npm ci --prefix src/ChatApp.Client` before any frontend command and before the solution build. `dotnet test` needs no Node.

| Command | Windows, first / warm | Linux container, first / warm |
| --- | --- | --- |
| `npm ci` | 35 s / 22 s | 14 s / 3 s |
| `dotnet test` | 75 s / 5 s | 62 s / 5 s |
| `dotnet build` | 69 s / 5 s | 16 s / 3 s |
| `npm run build` | 11 s / 8 s | 3 s / 3 s |
| `dotnet format` | 13 s / 5 s | 8 s / 9 s |
| `prettier --check` | 2 s / 1 s | under 1 s |

A change is done when its checks pass, apart from these known failures. Each lasts until its ticket closes (`gh issue view <n>`):

- `npm run lint` stops at `Invalid option '--ext'`, before it reads any code: ticket #22. Until then there is no working lint.
- The solution build warns NU1902, NU1903 and NU1904 about vulnerable packages: ticket #32. Any other warning is yours.

**The running app needs Azure.** `dotnet run` in `src/ChatApp.AppHost` creates Azure resources, so leave starting it to the owner. Prove behaviour with tests, and report any Azure behaviour as unchecked.

## Standards

Read `docs/standards.md` in full before you write or review code. It holds the repository's rules with their reasons, and the checks a reviewer makes by reading.

## Closed paths

These belong to the owner. A factory run works around them and reports what it needed changed, because one closed path in any commit refuses its whole push. A local session edits one only when the owner's task calls for it.

- The factory's rules: `.github/`, `factory/`, `.claude/`, `docs/factory/`, `CLAUDE.md`, `docs/standards.md`, `.gitleaksignore`, `.gitleaks.toml`, any `CLAUDE.md` or `.claude/` in another folder, and `src/ChatApp.Client/eslint.config.js` once it is on `main`. The factory's retro task may change the root `CLAUDE.md` and `docs/standards.md`.
- Deployment: `infra/`, `azure.yaml` and `src/ChatApp.AppHost/`, except `src/ChatApp.AppHost/ChatApp.AppHost.csproj`, which upgrades need.

## Documents to leave alone

The slide deck, `Empowering .NET Applications with Semantic Kernel and Azure OpenAI.pdf`, is the record of a talk. Keep it exactly as it is, even where the code has moved on.
