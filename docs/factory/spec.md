# Software factory: aspire-semantic-kernel-coding-influencer

Written 2026-12-15 by the software-factory skill. Platform: GitHub (Issues, repository, Actions).

This file is the factory's one spec: change decisions here. Each ticket opens with `Spec: docs/factory/spec.md, build step <n>`.

How to read it: **(seen)** means observed in this repository on 2026-12-15. **(read)** means taken from documentation or from another factory, and not yet observed here. **(decided)** means the owner's choice, or a default the owner may change. "The owner" is the repository owner, GitHub account `ormikopo1988`, id 4105189 (seen), who is the only collaborator and holds every admin right. The fit report, [fit.md](fit.md), puts the repository at level 1 (read-only) today.

Words used throughout: a **task** is a kind of work the factory performs (review, implement). A **run** is one execution of a task on one **runner**, a machine that is thrown away afterwards. A **claim** is the label that says one run holds a ticket or PR. A **brake** is anything that stops a bad change: an automated check, the automated review, or the owner's review. A **gate** is a measured result that must hold before the next task is built. A **hotspot** is one of the five product areas in the zones table in section 4.

## 1. Problem

**What hurts.** This repository has two purposes, and both are unmet.

1. *There is nothing to learn from or show.* The owner wants a working example of agents that carry a ticket to a merged change on a real codebase, where a mistake costs little. None exists.
2. *The demo is going stale.* Nobody has had time for its upkeep, and nothing would catch a mistake made while doing it.

**Baseline**, measured 2026-12-15 (seen):

| Part | Today |
| --- | --- |
| Working example | 0 issues and 0 PRs, ever; 0 workflows |
| Last product change | 2025-05-12, 19 months ago |
| Unsupported platform | 6 projects target `net9.0`; .NET 9 support ended 2026-11-10 |
| Vulnerable packages | 3: `Aspire.Dashboard.Sdk` 9.2.1 (critical), `Aspire.Hosting.AppHost` 9.2.1 (high), `OpenTelemetry.Exporter.OpenTelemetryProtocol` 1.12.0 (moderate) |
| Known defect | `CreativeWriterSession.CleanupSessionAsync` deletes every thread the project lists, so one user finishing can break another's run |
| Tests | 0 |

**Stop rule (decided).** The baseline does show the problem, so the build goes ahead. Stop and examine this design again if either happens:

- build steps 1 to 4 are not merged 30 days after this spec's date, by 2027-01-14;
- 3 of the first 5 factory PRs need a rewrite.

A PR **needed a rewrite** when the owner closed it unmerged and the work was still wanted, or when commits by the owner changed more than 20% of the lines the PR changed at merge.

**How the first month is judged (decided).** The month starts when implement claims its first real ticket. It succeeds when three results have merged through factory PRs, each approved by the owner: the clean-up defect fixed, the three package warnings gone, and all projects on a supported .NET. The .NET upgrade may come later than the month, because it waits for tests on every C# hotspot and for decompose.

**What opens the throttle (decided).** The owner starts every build at first. When the owner has accepted 8 of explore's last 10 recommendations unchanged, explore may start builds itself.

**The return is uncertain.** About 10 tickets are known today. If no more work arrives, decompose and retro may wait a long time behind their gates. That is the design working, not failing.

## 2. Codebase survey

Windows 11, 16 logical processors, .NET SDK 11.0.100, Node 24.23.0, 2026-12-15, commit ec67a58. A `mcr.microsoft.com/dotnet/sdk:10.0` container (SDK 10.0.402, Node 22.24.0, 16 processors) stood in for the Linux runner. A hosted runner has fewer processors, so expect longer times there. Durations are cold / warm. Both runs used fresh clones and empty package caches.

| Row | Answer |
| --- | --- |
| Shape | Mix in one repository: an app with a UI (React chat), a headless service behind it, and a Blazor tool that loads the knowledge store |
| Languages and frameworks | C# on `net9.0` (6 projects); Aspire 9.2.1; Semantic Kernel 1.49.0 with preview agent packages; Kernel Memory 0.98.250508.3. TypeScript ^5.7.2, React ^18.3.1, Vite ^6.2.5, ESLint ^9.17.0, locked by `package-lock.json`. No `global.json`, so the .NET SDK version floats |
| Units of behaviour | .NET projects under `src/`. Entry points: `ChatApp.WebApi/Controllers/ChatController.cs` (`POST /chat/stream`), `ChatApp.KernelMemory/Interfaces/IMemoryService.cs`, `ChatApp.Client/src/main.tsx`, `ChatApp.AppHost/Program.cs` |
| Import rule between units | No written rule. The compiler refuses cycles between projects; cycles inside a project: not measured, no tool is set up |
| Install | `npm ci` in `src/ChatApp.Client`: Windows 38 s / 22 s, Linux 14 s / 3 s. `dotnet restore src/ChatApp.sln`: Windows 110 s / 1 s, Linux 189 s / 1 s |
| Build and type check | `npm run build` (type check, then Vite): Windows 6 s / 5 s, Linux 3 s / 3 s. `npx tsc -b` alone: 3 s / 1 s and 1.4 s / 0.2 s. `dotnet build src/ChatApp.sln --no-restore`: Windows 13 s / 1 s, Linux 6 s / 2 s; passes with 3 warnings, the vulnerable packages (NU1902, NU1903, NU1904). With `-warnaserror` it fails on those three codes. No code generation. The solution is in `src/`, not at the root |
| Format and lint | `npm run lint` fails on its own set-up: `Invalid option '--ext'`. With ESLint's old configuration mode: 4 errors, Windows 3 s / 1.5 s, Linux 0.8 s / 0.6 s. `npx prettier --check src`: 5 files fail, 1 s / 1 s and 0.4 s / 0.3 s. `dotnet format src/ChatApp.sln --verify-no-changes --no-restore`: fails, 73 whitespace errors in 13 files on Windows, 6 s / 5 s and 8 s / 9 s. No custom rules |
| Test suites | None. `ChatApp.Client.esproj` names Vitest, which is not installed |
| Tree after tests | No suite. After install and build: clean on Windows; **dirty on Linux**, where the JavaScript project SDK creates an untracked folder with a backslash in its name, `src/ChatApp.Client/obj\Debug/`, which `.gitignore` does not match. No switched-off tests |
| Umbrella command | Runs 11 checks side by side; two planted failures were both reported with a fix | Partial (speed) | 31 to 44 s on a quiet Windows machine, over 90 s on a busy one; 29 to 32 s on Linux / U 90 s | `factory/check.ts`, run as `npm run check --prefix factory`: takes ids, lists them, has a quick tier, runs past a failure, prints only failures, each with how to fix it | Planted: two failing checks in one run; both are reported with a fix |
| Pre-commit hook | Refuses a staged file that is badly formatted, has a type error or is over the size limit. No lint yet | Partial (capability) | 0.4 to 2.5 s / H 10 s | `factory/hooks/pre-commit`, switched on by `npm ci --prefix factory`, which sets `core.hooksPath`; runs the format, lint, type and file-size checks in parallel | Planted: a badly formatted staged file is refused. A run finds the hook through `git rev-parse --git-path hooks` |
| External systems | Azure AI project and agent service, Azure OpenAI, Azure AI Search, Application Insights, the public GitHub API. No test can get a real isolated one without Azure |
| Start command | `dotnet run` in `src/ChatApp.AppHost`: not run, because it provisions Azure resources. Seen without Azure, in the Linux container: the built backend starts on made-up endpoints with `DOTNET_ROLL_FORWARD=Major` and answers `/alive` with 200, and a chat then fails with 500 for lack of an Azure credential. The frontend dev server starts and passes `/api/chat/stream` to a fake backend |
| Personas | Not applicable: the app has no users, roles or login |
| Large files | No hand-written source file is over 5,000 tokens. Over it: `package-lock.json` (generated) and the vendored Bootstrap files under `ChatApp.KernelMemory/wwwroot/lib`. Binaries: the images and the slide deck |
| Secrets | gitleaks from its container image over the full history (18 commits): one finding, the Application Insights key at `src/ChatApp.AppHost/appsettings.json:13`. It is a made-up placeholder starting `123456`, described there as a demo value, so nothing needs rotating. Uncommitted files were not scanned. GitHub secret scanning and push protection are on, with 0 alerts |
| Line endings and links | `.gitattributes` sets `eol=lf`, and CRLF for `.cmd` and `.bat`. The owner works on Windows with `core.autocrlf=true`. No symlinks |
| Agent environment | `CLAUDE.md`, 13 lines: points at the tracker, labels and domain documents, names no checks. `docs/agents/` holds those documents. No standards file, glossary or decision records. `.claude/skills/` holds two skills, unpinned and not committed. Harness in use: Claude Code 2.1.347. No tool drives the running UI. Documents to leave alone: the slide deck |
| Existing factory | None |
| Public or private | Public. One collaborator. 1 fork, and no PR has ever come from one |
| Error messages | Only the tools' own. `npm run lint` says which option is wrong but not how to repair the set-up |

**Other facts the design uses (seen).**

- This machine has the .NET 10 and 11 runtimes but not 9, so a `net9.0` test project will not run here unless it may roll forward to a newer runtime.
- `esbuild` is the one package that asked to run an install script on Windows; the lock file lists `fsevents` (macOS only) as a second.
- The local commit ec67a58 and everything in `docs/factory/` and `.claude/` are not on GitHub. The slide deck is deleted in the working tree, and that deletion is not committed.
- `main` had no ruleset or branch protection; both rulesets were added on 2026-12-16. Actions is on, its default token is read-only, and it may not approve PRs.

## 3. Slots

| Slot | Product (seen) or (read) | Facts, every sentence ending (seen), (read) or (decided) |
| --- | --- | --- |
| Ticket tracker | GitHub Issues (seen) | Labels are the state machine (decided). The labels `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix` exist and keep their meaning: the state of a ticket (seen). New `agent:*` labels start or track runs (decided). |
| Ticket sources | None (decided) | The owner files tickets, and decompose files the children of a spec (decided). Decompose refuses a spec that already has children, so none is filed twice (decided). |
| Git host | GitHub (seen) | Merge commits and squash merges are allowed and auto-merge is off (seen). |
| Orchestrator | GitHub Actions (seen) | Triggers come by event, one workflow per task, plus one daily clock for the sweep (decided). Adding a label starts a run (read). |
| Runner | GitHub-hosted `ubuntu-latest` (decided) | Every task uses the standard size (decided). A job may last 6 hours, and the Free plan runs 20 jobs at once (read). Agent jobs stop at 45 minutes and other jobs at 10, until measured (decided). One implement run at a time, one review per PR (decided). |
| Observability platform | None (decided) | Actions run pages and a cleaned agent transcript, kept as an artifact, show each run (decided). Artifacts are kept 90 days by default (read). |
| Agent harness | Claude Code CLI, print mode (decided) | Pinned in `factory/package.json`, starting from 2.1.347 (decided). `--json-schema` returns the answer in a `structured_output` field, which is missing when the run ends without a valid answer (seen). The step uses `--output-format stream-json`, because that output is also the transcript (decided). `--bare` skips the repository's own `CLAUDE.md`, hooks and skills (read), but still reads its settings files, so the step also passes `--setting-sources ""` (seen). |
| Model credential | Anthropic API key in its own workspace (decided) | The key is the repository secret `FACTORY_ANTHROPIC_API_KEY`, and the owner pays (decided). The workspace limit is 50 USD a month (decided). A workspace can have a monthly spend limit (read). |
| Identity for writes | A GitHub App the owner creates, installed on this repository only (decided) | It may read and write Issues, Pull requests, Contents and Actions (decided). It never gets Administration or Workflows, and never approves or merges (decided). |

**Product facts**

- The built-in `GITHUB_TOKEN` starts no workflows: a label or push made with it triggers nothing. Every write that must start another run uses the App's token. (read)
- Every label event starts every workflow that listens for labels, so each filters on its own label name at job level. (read)
- A concurrency group holds one running and one waiting run, and a newcomer replaces the waiting one. (read)
- Only someone with triage or write access can apply a label. Today that is the owner alone. (read; the single collaborator is seen)
- Standard hosted runners are free for public repositories. (read)
- Schedules can start late. GitHub switches them off in a public repository after 60 days without activity. (read) This repository was recently quiet for 19 months. (seen)
- A PR from a fork gets no secrets in a `pull_request` workflow. (read)
- Anyone with read access can download an artifact, so transcripts here are public in effect. (read)
- The API limit is 5,000 requests an hour for the owner's own token. (seen) The App's limit is separate. (read)
- Several rulesets on one branch add up, and the strictest version of a rule wins. A bypass can be limited to pull requests. (read)
- Plan: GitHub Free is assumed, since the API did not return the plan name. (read)

**Spend limits per run (decided, defaults to correct after the first measurements).** The harness stops a run at: explore 1 USD, review 2 USD, implement 5 USD, decompose 2 USD, retro 1 USD. Spend can pass such a limit by one response (seen), which the step caps at 32,000 output tokens (decided). The tracer's limit is 0.25 USD (decided). The model is a setting per task. It starts as `claude-sonnet-5-5` everywhere and is raised for a task whose results need rewriting.

## 4. Brakes

**Budgets (decided)**

| Tier | Budget | Measurement and reason |
| --- | --- | --- |
| Hook, every commit | 10 s | An agent commits many times a run. The frontend checks take about 2 s on Linux. `dotnet format` over the whole solution takes 5 to 9 s, so the hook passes it only the staged files |
| Umbrella, before a push | 90 s warm; quick tier 30 s | Warm, 2026-12-16: 36 to 47 s on a quiet Windows machine, 84 to 93 s on a busy one, 26 to 36 s in a Linux container (seen). The factory's own tests take the longest |
| PR check | 10 minutes cold | Today's checks add up to about 4 minutes cold in the container, 189 s of it package restore. A hosted run took 60 s, and 98 s since it runs the umbrella (seen). A package cache is the first remedy |

**Automated checks.** Times are warm, Windows / Linux, against the hook (H), umbrella (U) or PR check (P) budget.

| Concept | Here today | Grade | Time / budget | Carrier | Proof |
| --- | --- | --- | --- | --- | --- |
| Umbrella command | Runs 8 checks side by side; two planted failures were both reported with a fix | Partial (speed) | 36 to 93 s on Windows, 26 to 36 s on Linux / U 90 s | `factory/check.ts`, run as `npm run check --prefix factory`: takes ids, lists them, has a quick tier, runs past a failure, prints only failures, each with how to fix it | Planted: two failing checks in one run; both are reported with a fix |
| Pre-commit hook | Refuses a badly formatted staged file. No lint or file-size check yet | Partial (capability) | 1 to 3 s / H 10 s | `factory/hooks/pre-commit`, switched on by `npm ci --prefix factory`, which sets `core.hooksPath`; runs the format, lint, type and file-size checks in parallel | Planted: a badly formatted staged file is refused. A run finds the hook through `git rev-parse --git-path hooks` |
| Build and types, warnings as errors | A warning in C# and a type error in TypeScript fail the build | Exists | part of the umbrella / U 90 s | `TreatWarningsAsErrors` and `MSBuildTreatWarningsAsErrors` in `src/Directory.Build.props`, with NU1900 to NU1904 left as warnings and watched by the vulnerable-packages ratchet; TypeScript through `tsc -b` | Planted: an unused variable in C#, a type error in TypeScript; both failed (seen) |
| Format | Clean in both languages; checked by the umbrella and the hook | Exists | 6 s / 10 s; U 90 s | `dotnet format` and Prettier in check mode, after one whitespace-only PR by the owner | Planted: one wrongly indented line in each language |
| Lint with custom rules | Set-up broken; 4 errors behind it | Partial (capability) | 1.5 s / 0.6 s; U 90 s | `src/ChatApp.Client/eslint.config.js`; for C#, the analyzers in the SDK (read) | Planted: a `debugger` statement |
| Complexity caps | None | Missing | not timed / U 90 s | ESLint `max-lines-per-function`, `max-depth`, `complexity`; SonarAnalyzer for C# (read). Files over a cap go on a ratchet | Planted: a function over the cap |
| Focused and skipped tests | A skipped test in either language fails | Exists | under 1 s / U 90 s | `factory/source.ts`, a source-text rule, with a list of reasoned exceptions that starts empty | Planted: one skipped test in each language; both were named (seen) |
| Import boundaries | The compiler refuses project cycles; no rule for direction | Partial (capability) | part of the build / U 90 s | ArchUnitNET in the test project (read): `Contracts` refers to no other project, and only `AppHost` refers to the web projects | Planted: a reference from `Contracts` to `Infrastructure` |
| Every unit has tests | One test project, covering parts of `Contracts` and `Infrastructure` | Missing | not timed / U 90 s | An umbrella script with a ratchet of the projects that have none | Planted: a new project with no test |
| Real infrastructure per test | Azure cannot be had per test | Missing | not timed / U 90 s | A recorded departure: fake clients in C#, a fake HTTP handler for the GitHub API, and a fake `/api/chat` server for the UI. The owner checks real Azure by hand | Planted: a test that calls the real GitHub API fails, since the test's network handler refuses unknown hosts |
| Tree clean after tests | Every umbrella run compares the work tree before and after the checks | Exists | under 1 s; U 90 s | `factory/umbrella.ts`, through `git status` and file times, so that uncommitted work is no fault | Planted: a test that writes into the work tree, in each language; both failed (seen) |
| File-size limit | A source file over it fails, also in the hook | Exists | under 1 s / H 10 s | `factory/source.ts`, 5,000 tokens (bytes / 4); exempt: lock files, images, the slide deck, `docs/`, `wwwroot/lib` | Planted: a 30 kB source file failed in both (seen) |
| Model and migrations agree | No database | Not applicable: no migrations | not applicable | none | not applicable |
| Pinned tools | npm is locked; `global.json` pins the .NET SDK | Partial (capability) | not timed / U 90 s | `global.json` (SDK 10.0, latest feature band); `factory/package-lock.json` for the harness | Planted: a build with only another major SDK is refused |
| Install-script allowlist | None; npm only warns | Missing | not timed / U 90 s | npm's `allowScripts` list (read), holding `esbuild` with its reason | Planted: an unlisted package with an install script |
| Secrets kept out | GitHub scanning and push protection are on; gitleaks runs in the PR check | Partial (capability) | 1.4 s in the scan / P 10 min | gitleaks in the PR check, with a `.gitleaksignore` entry for the placeholder key | Planted: a made-up key on a test branch. Use a format push protection does not refuse |
| Mutation on the diff | None | Missing | not timed; outside the umbrella | Left open on purpose until implement changes product code, then Stryker.NET and StrykerJS (read) as review comments. Until then, planted faults open each zone | Planted: an assertion removed from a test leaves a survivor |
| PR check run | Runs on every PR to `main` and is required there. [A PR with a failing test was refused, even with admin rights](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/50) | Exists | 98 s cold on a hosted runner / P 10 min | `.github/workflows/pr-check.yml`, required on `main` with no path filter | Planted: a PR with a failing test cannot be merged |
| Ratchets | One list, the vulnerable packages that the projects name themselves | Partial (capability) | 1 to 2 s / U 90 s | `factory/ratchet.ts` and the lists under `ratchets/`; to come: ESLint errors by file, complexity caps, projects without tests. The umbrella compares each with the merge base: a longer list fails, and so does an entry already fixed | Planted: one added entry, and one stale entry; both failed (seen) |

**Agent environment**

| Concept | Here today | Grade | Time / budget | Carrier | Proof |
| --- | --- | --- | --- | --- | --- |
| Steering file | `CLAUDE.md` names the checks, closed paths and documents to leave alone | Partial (capability) | not timed | `CLAUDE.md`, up to about 100 lines: checks in order with durations, closed paths, documents to leave alone, symptoms such as "the app needs Azure" | A cold session names the first check to run |
| Skills | Two, unpinned and not committed | Partial (capability) | not timed | `.claude/skills/` with a hash list checked by the umbrella | Planted: an edited skill with its hash unchanged |
| Glossary and decision records | Neither exists; `docs/agents/domain.md` says where they go | Missing | not timed | `GLOSSARY.md` and `docs/adr/`, written when a term or decision is settled; the first record is this factory | A term used in a ticket has an entry |
| Tracker document | `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md` | Partial (unproven) | not timed | The same files, plus the `agent:*` labels | An agent files and labels a test ticket using only these files |
| Where it runs | The README's start command needs Azure | Partial (capability) | not timed | `npm run ui --prefix factory`: starts the frontend against the fake `/api/chat` server. No persona switch, since there are no users | On a fresh machine it answers on a chosen port without Azure |
| Sees the running UI | None | Missing | not timed | Playwright (read), reading the page and saving screenshots outside the work tree | Planted: a change that hides the Send button by styling shows in the evidence |
| Local loop | None | Missing | not timed | A container with the agent step, the model key, no git remote and no GitHub credential | A prompt change runs locally and writes its structured answer |
| Several checkouts per machine | The frontend port is already a setting, `VITE_PORT` | Partial (unproven) | not timed | Ports as settings in the fake server too, and a lock around the .NET build | Two checkouts run their umbrellas side by side |

**Zones.** Implement changes product code only where tests have proven themselves (decided). The file `factory/zones.json` records the state of each area, and `factory/zones.ts` enforces it before every push by implement. Review's small fixes are not checked against it. Only the owner changes that file.

| Area | Product files a test ticket may also touch, for its seam only (under `src/ChatApp.`) | Seam |
| --- | --- | --- |
| `github-plugin` | `Infrastructure/Plugins/GitHubPlugin/GitHubPlugin.cs`, `Infrastructure/Factories/PluginFactory.cs` | Pass `HttpClient` in; fake its handler |
| `writer-session` | `WebApi/Agents/CreativeWriterSession.cs` | The `AgentsClient` constructor parameter, starting with `CleanupSessionAsync` |
| `writer-app` | `WebApi/Agents/CreativeWriterApp.cs`, `WebApi/Program.cs` | Pass `AIProjectClient` in |
| `memory-service` | `KernelMemory/Services/MemoryService.cs`, `KernelMemory/Program.cs` | Pass `IKernelMemory` in |
| `chat-ui` | None | Fake the network call to `/api/chat` |

Every area starts as **tests first**. A ticket names its area with a label, `area:<name>`. The script can only judge paths; that a seam change went no further than the seam is for review and the owner to judge.

An area becomes **open** when at least three faults planted in it are tried, two in three or more make a test fail, and the owner merges the change to `factory/zones.json` with the result in the PR. The owner plants them with a local Claude Code session that did not write the tests. Product code outside these areas stays tests first, with one exception: project files (`.csproj`) belong to no area, and open together when all four C# areas are open. That includes `ChatApp.AppHost.csproj`. The package and .NET upgrades depend on this. Frontend lint fixes in `Chat.tsx` need `chat-ui` open, which opens that file only.

What counts as what (decided):

- **Tests, open to every ticket**: everything in `src/ChatApp.Tests/`, its project file included, because the first C# tests need it before any area is open. In the frontend, `*.test.ts` and `*.test.tsx` under `src/ChatApp.Client/src/`, and `src/ChatApp.Client/tests/`.
- **Frontend tools, open to every ticket**: `package.json`, `package-lock.json`, the ESLint settings until they are closed, and `vitest.config.ts`, all in `src/ChatApp.Client/`. The ESLint move and the first frontend tests need them. The price is that any ticket can change the frontend's packages, which is for review and the owner to judge.
- **Project files**: also every `.props` and `.targets` file, because they set up the projects below them. `Directory.Build.*` and `Directory.Solution.*` stay closed to every run: section 6, item 8.

**Standards.** They live in `docs/standards.md`, each rule under its own heading. First rules, and why:

1. *Pass clients in through the constructor; register them at start-up.* Four places create clients inline, so no test can replace them.
2. *Read configuration through one typed options class per service.* Three styles exist, and a missing value surfaces only when used.
3. *Throw on failure; translate errors only at the controller.* `MemoryService` returns `false` and loses the cause, and `AddContent.razor` then reports success.
4. *Delete only what this session created.* The clean-up defect deletes other sessions' threads.
5. *Create the Azure credential once and share it.* The same options are copied three times.
6. *Use file-scoped namespaces.* Two styles exist; 11 files already use this one, and one style keeps diffs small.
7. *The frontend's entry is `main.tsx` and `App.tsx`.* Unused `.jsx` copies invite edits to the wrong file.
8. *A test must fail when the behaviour it names breaks.* Zones open on that evidence.

**Checks to build**, rules that review applies by reading until a tool does: no `new HttpClient()` outside start-up; no empty `catch`; no direct `Environment.GetEnvironmentVariable` outside `AppHost`.

## 5. Accelerators

Every task that runs an agent is three jobs on three separate runners (decided). They are in `.github/workflows/run-task.yml`, which a small workflow per task calls:

1. **claim** holds the App token and no agent. It checks who started the run, claims the item and saves the input files.
2. **agent** holds the model key and no App token. It hands over only a structured answer, its commits as a git bundle, the cleaned transcript, the run's time and cost, and screenshots once UI tickets need them. Commits that hold a known form of secret are not handed over, because the bundle is public.
3. **publish** holds the App token and no agent. It checks and carries out the result, and always releases the claim.

Shared labels: `agent:in-progress` (the claim), `agent:blocked` (failed; the comment says which label to put back), `needs-a-human` (the factory has refused the item or stopped trying; the owner's next trigger clears it).

### Review (first)

- **Trigger**: label `agent:review` on a PR whose branch is in this repository and which goes into the default branch. Implement and retro add it to their own PRs; the owner adds it to any other. The event is `pull_request_target`, which takes the workflow and the factory's code from the default branch: with `pull_request`, a PR could bring its own version of them and read the secrets (read). GitHub blocks this event in public repositories, so an Actions policy allows it for `review.yml` only (seen). So no step runs a file of the PR outside the agent's sandbox.
- **Inputs**: the diff against the current base; `docs/standards.md` from the base branch, so a PR cannot loosen its own rules; the ticket named by `Closes #n`, or "no spec". All text comes from the owner or the App.
- **Outputs**: one verdict comment with a section for Standards and one for Spec, plus the rules it wanted and could not find; inline comments; small fix commits on factory PRs only, limited to lines the PR changed and new lines right beside them. Each fix is one commit for one finding, made anew under the App's name with the factory's own message. Refused fixes do not cost the verdict, which says why. On the owner's PRs it only comments. The structured answer holds a verdict from a fixed list (`pass`, `findings`), the findings with file and line, and the missing rules.
- **Labels moved**: `agent:review` to `agent:in-progress`, then none on success, and the draft becomes ready for review. `agent:blocked` on failure, and the PR stays a draft.
- **No double work**: one concurrency group per PR, never cancelled, plus the claim label.
- **Human re-entry**: the owner reads a ready PR, then merges it, asks for more by putting `agent:review` back, or closes it.
- **Loop cap**: 3 failed tries over the PR's whole life, counted from the factory's own status comments, then `needs-a-human`. Every failed try after that ends there too.
- **Needs first**: the standards file, the PR check, trust.
- **Gate**: none.
- **Moves the Problem by**: being the brake that lets every later PR exist. It does not shorten the wait for the owner.

A review whose transcript does not show the standards file read in full fails with no verdict. A defect that breaks no rule is reported under Spec. When the PR gets a new commit during a review, the verdict is still posted, and names the commit it covers.

Fixes that cannot go onto the PR's branch, because it moved, go to a new branch `agent/review-<pr>-<run_id>` with a draft PR into the PR's own branch. The original gets `agent:blocked`, and this is not a failed try. The fallback PR gets no PR check or review of its own, since both need the default branch as the base; the original's check covers the fixes once they are merged into it.

### Implement

- **Trigger**: label `agent:implement` on a ticket, added by the owner.
- **Inputs**: the ticket's title and body, the owner's and the App's comments, explore's findings when there are any, the standards, `CLAUDE.md`.
- **Outputs**: commits on the branch `agent/issue-<n>-<run_id>`; a draft PR with `Closes #<n>` and the run link; screenshots before and after when the UI changes, attached by the publish job. The structured answer is `done` with a summary, or `blocked` with a reason; `blocked` opens no PR.
- **Labels moved**: `agent:implement` to `agent:in-progress`, then none on the ticket and `agent:review` on the PR. `agent:blocked` on failure.
- **No double work**: one implement run at a time. The claim job runs in one repository-wide group, and leaves the trigger label alone if any ticket is already claimed by implement. When a run ends, its publish job starts the oldest open ticket that still carries `agent:implement`. So the label itself is the queue, and nothing is lost when GitHub replaces a waiting run.
- **Human re-entry**: the owner corrects the ticket and puts `agent:implement` back.
- **Loop cap**: 3 tries per ticket, counted from status comments, then `needs-a-human`.
- **Needs first**: review working; the umbrella, the hook, the format, lint, clean-tree and secrets checks; the zones script. UI tickets also need the fake server and screenshots.
- **Gate**: review found the planted error in one test PR and gave a correct verdict. Passed 2026-12-16 on [#67](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/67) and [#68](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/68) (seen).
- **Moves the Problem by**: producing the merged upkeep changes the month is judged on.

First tickets, in order: tests for `github-plugin`; the ESLint move to `eslint.config.js` with its ratchet from 4 errors; tests for `writer-session`; the clean-up defect once that area is open; tests for `memory-service`, `writer-app` and `chat-ui`; the README commands.

### Explore

- **Trigger**: label `agent:explore` on a ticket, added by the owner. The run takes every open ticket with that label.
- **Inputs**: ticket text written by the owner or the App, the code, `factory/zones.json`.
- **Outputs**: one comment with findings checked against the code, and a recommendation from a fixed list. The agent writes a plan, and a separate job validates the whole plan before applying any of it. It never pushes.
- **Labels moved**: `agent:explore` and `needs-triage` to one of `ready-for-agent`, `ready-for-human` or `needs-info`. A duplicate is closed and pointed at the oldest ticket. `agent:blocked` on failure.
- **No double work**: one repository-wide group, plus the claim label.
- **Human re-entry**: the owner answers a `needs-info` ticket and puts `agent:explore` back, or adds `agent:implement` to a `ready-for-agent` ticket.
- **Loop cap**: 3 tries per ticket, then `needs-a-human`.
- **Needs first**: implement running, trust.
- **Gate**: 3 factory PRs merged without a rewrite, counted by `factory/report.ts` from merged PRs.
- **Moves the Problem by**: turning a rough note into a buildable ticket. The owner still files it and starts it.

**Second stage.** When 8 of its last 10 recommendations were accepted unchanged, the owner may set the repository variable `EXPLORE_MAY_START_BUILDS`. Explore then adds `agent:implement` itself to `ready-for-agent` tickets whose area allows the work. A script checks the area. A recommendation counts as accepted when the owner's next action follows it without changing the ticket's text or its label.

### Decompose and its queue

- **Trigger**: label `agent:implement-spec` on a spec ticket, added by the owner.
- **Inputs**: the spec ticket, the code, `factory/zones.json`.
- **Outputs**: up to 12 child tickets. Each body carries `Part of #<spec>`, `Position: <n>` and `Depends on: <positions>`, mirrored as GitHub sub-issues and dependencies. The queue then puts `agent:implement` on one child at a time, choosing the first whose dependencies are all closed.
- **Labels moved**: the spec keeps `agent:implement-spec` while its queue runs. At the end it loses it, with a closing comment.
- **No double work**: a spec with children is never split again. One repository-wide group runs the queue, which waits while any ticket is claimed by implement.
- **Human re-entry**: the owner merges each child's PR, which closes the child and frees the next. A failed child is parked as `agent:blocked`, and children that do not depend on it go on.
- **Loop cap**: a label `chain:<n>` on the spec counts builds. At 15 the trigger comes off and `needs-a-human` goes on.
- **Needs first**: implement and review running, the sweep.
- **Gate**: 5 factory PRs merged without a rewrite, and one real spec waiting.
- **Moves the Problem by**: carrying the .NET upgrade, which is the first spec. It starts when all four C# areas are open, and covers the six project files, the packages and what they break.

### Retro (last)

- **Trigger**: a factory PR merges, unless it carries `factory:retro`. Every one in the first month after it is built, then one in five.
- **Inputs**: the PR, its commits and who made each, the ticket, the verdicts, and the cleaned transcripts. Transcripts older than 90 days are gone.
- **Outputs**: a draft PR labelled `factory:retro` that changes only `docs/standards.md` and `CLAUDE.md`, each change citing its evidence. "Nothing to change" is a good result and opens no PR.
- **Labels moved**: `agent:review` on its own PR.
- **No double work**: one retro per PR, recorded by a marked comment on it, in one repository-wide group.
- **Human re-entry**: the owner reviews and merges the retro's PR. A failed retro is run again from its run page.
- **Loop cap**: its own PRs start no retro.
- **Needs first**: review, implement, transcripts kept.
- **Gate**: 8 factory PRs merged, with their review verdicts available.
- **Moves the Problem by**: showing the factory improving its own instructions, under the owner's approval.

### Left out

- **Rework task**: review makes the small fixes itself.
- **Daily ratchet task**: the lists are short, and ordinary tickets shrink them.
- **Fix task and architecture task**: too little traffic. Consider them when the factory's own failures repeat.
- **Ticket sources** (a feedback button, a monitor): off, since nobody uses the app in production.

**Throttle at the start**: every task starts from the owner's label only. The only clock is the daily sweep.

### Seam

The factory's decisions are tested in one place: a snapshot goes in, a list of actions comes out. The code is TypeScript in `factory/`, with its own `package.json` (decided).

- **Snapshot**: the event's name and sender id; the item's number, kind, author id, labels, body and title; who last added the trigger label and when; who edited the text and when; comments with author id and marker; for PRs, the head and base commits, branch name and repository, draft state; after an agent, its job's result, its answer, the starting commit, and for each commit its parents, changed paths and file modes, and for a review the changed lines; other items that hold a claim; the zones file; the try count and chain count.
- **Actions**: `claim`, `release`, `addLabel`, `removeLabel`, `comment`, `review` (comment only), `push`, `openDraftPr`, `markReady`, `createIssue`, `closeDuplicate`, `startWorkflow`. `push` carries the actions that follow when it succeeds and when it does not. A refusal is `removeLabel`, `addLabel` and `comment`. Nothing else, and in particular no approve and no merge.
- **Test cases**, run with Vitest:
  - claims an owner-labelled ticket;
  - refuses a label from any id that is neither the owner nor the App on a permitted hand-off;
  - refuses a ticket whose text an outsider wrote or edited;
  - refuses a fork PR;
  - leaves a second implement ticket waiting, and starts it when the first ends;
  - stops at the third try with `needs-a-human`;
  - releases the claim on every failure;
  - refuses a push that touches a closed path, including a file moved out of one;
  - refuses product code in a tests-first area, and allows that area's seam files;
  - refuses a project file until all four C# areas are open;
  - opens a fallback PR when the branch moved;
  - marks a PR ready only after a valid verdict;
  - comments only on the owner's PRs;
  - picks the next child by its dependencies, and stops at the chain limit;
  - skips a retro for a retro's PR.
- **Proven live**: the tracer (build step 8) proves triggers, tokens and labels. The demonstrations (build step 24) prove the rest.

## 6. Trust

1. **Who may start a run.** The owner, id 4105189, held in the repository variable `FACTORY_TRUSTED_IDS`. The App's bot id, held apart in `FACTORY_APP_ID` (the bot's user id, not the App ID), is accepted only for its own hand-offs: `agent:review` on a PR it opened, `agent:implement` on a child of an approved spec or on a ticket once explore's second stage is on, and starting the next queued run. Ids are compared, never names.
2. **Which record says who applied the trigger.** The event's sender, checked against the latest label event in the item's timeline: both must be permitted. A run started by another run, or by the sweep, has no such sender, so it uses the timeline alone. For retro, the record is who merged the PR.
3. **Whose text reaches the agent.** Ticket and PR text only when the owner or the App wrote it; comments only from the same two, without the factory's own status comments. It arrives as input files, never inside a shell command or the workflow's own expressions.
4. **Text edited by an outsider.** If an outsider ever edited the body, the title or a trusted comment, before or after the trigger, the run refuses the item, removes the trigger and adds `needs-a-human`. An edit history too long to read whole is refused too.
5. **Who writes, and what stops it approving or merging.** The App. Its code can only post a comment-type review and has no merge action. The rulesets below require the owner's approval.
6. **Where the credentials live.** The App token exists only in the claim and publish jobs, on single steps. For a review, the publish job's token may also write contents: for pushing the fixes, and because GitHub reportedly wants it for taking the draft state off a PR (read), which worked with it (seen). Only the one `git push` command gets the token, in its environment. The model key exists only in the agent job. The agent step's environment is an allowlist: the model key, `HOME`, `PATH` and the toolchain's variables. Checkouts keep no credentials.
7. **Agent-written files that token steps read.** The structured answer, the git bundle, the screenshots and the cleaned transcript, all as data. The item number, base commit, branch name and author come from the orchestrator or the API, never from the agent. Of an agent's commit only the files are kept, and not its message, which could close a ticket or hold a `[skip ci]` that stops the PR check. Text posted under the App's name first loses HTML comments, closing keywords and mentions.
8. **Paths no run may change.** The commits must form one line on the starting commit, without merges. The publish job checks every commit's paths before the push, without regard to capitals, and refuses the whole push if one is closed, has a name that some systems read differently, or is a link or a submodule. Closed are:
   - the factory's rules: `.github/`, `factory/`, `.claude/`, `docs/factory/`, `.gitleaksignore` and `.gitleaks.toml`, any `CLAUDE.md` or `.claude/` below the root, and `src/ChatApp.Client/eslint.config.js` once it exists and is merged;
   - the .NET build settings in any folder: `Directory.Build.*`, `Directory.Solution.*` and `NuGet.config`, because they can switch off warnings as errors or the package audit;
   - deployment: `infra/`, `azure.yaml`, `src/ChatApp.AppHost/`, except `src/ChatApp.AppHost/ChatApp.AppHost.csproj`, which upgrades need;
   - the root `CLAUDE.md` and `docs/standards.md`, open to retro only.
9. **What the agent step can reach.** The model API, `registry.npmjs.org` and `api.nuget.org`, through the harness's sandbox with a strict allowlist. The sandbox covers shell commands only, not the harness's own file tools, so the agent gets no tool but Bash. On Ubuntu 26.04 the job must first disable Ubuntu's own AppArmor profile for bubblewrap (seen). No Azure access and no Azure credential, ever.
10. **Who may start the orchestrator.** Only the owner may start a workflow by hand. The App may start the queue.
11. **What watches the orchestration.** A daily sweep. It finds claims whose run has ended, waiting tickets nobody started, and failed runs, and reports them on one alarm ticket. If GitHub switches the sweep's schedule off, GitHub's own mail is the notice.
12. **Public repository and forks.** A fork PR gets the PR check, without secrets, and no factory run. An outsider's ticket waits until the owner writes their own ticket for it. If outsiders begin to contribute, the recorded next step is that the owner's label approves an outsider's text as it stands at that moment.

**Rulesets on `main` (decided)**

| Ruleset | Rules | Bypass |
| --- | --- | --- |
| A, no exceptions | Changes only through a PR; the PR check must pass, with GitHub Actions as its expected source; no force push; no deletion | Nobody |
| B, approval | One approval; approval from the code owner; the last person to push cannot supply it | The owner, for pull requests only |

The owner uses the bypass on their own PRs, and on a factory PR where they pushed last. `.github/CODEOWNERS` names the owner for every path. This addition closes a gap: without it, the App's approval could count on a PR the owner pushed last.

**Known limits**

- The model key sits in the environment of the harness, which hides it from the commands it runs. Its sandbox is not a full security boundary (read), so a malicious package might still reach the key. The network allowlist, the separate workspace and its 50 USD limit bound the loss.
- Transcript cleaning removes known secret patterns, not every possible secret. The jobs hold no other valuable secret beside the agent.
- Whoever controls the owner's GitHub account controls the factory.
- A claim stays if its runner dies, or if the publish job cannot start. The daily sweep releases it.
- The zones script judges paths, not meaning.
- No automated check covers real Azure behaviour. The owner checks it by hand, at least before merging the .NET upgrade.
- After 60 quiet days the sweep can stop.

## 7. Build order

Every step is one or more tickets. **(admin)** marks a step that needs admin rights, which the owner holds. Steps 1 to 14 are built by the owner with local Claude Code; the factory builds nothing of itself.

1. **Publish what exists, before any ruleset.** Push commit ec67a58, `docs/factory/`, and `.claude/skills/` only if its licence permits (no licence file was found in it). Add `.claude/settings.local.json` to `.gitignore`. Restore the slide deck or commit its deletion. *Done when* GitHub's `main` has `CLAUDE.md` and this file, and `git status` is clean. (admin)
2. **First test project.** Add an xUnit project to `src/ChatApp.sln` with tests that need no Azure: the JSON shape of `AIChatCompletionDelta`, and `SystemPromptFactory.GetAgentName`. Let it roll forward to a newer .NET runtime, add `global.json`, and ignore the stray `obj\Debug` folder. *Done when* `dotnet test` passes in fresh Windows and Linux clones with no Azure sign-in, fails when a tested value changes, and leaves the tree clean.
3. **PR check.** A workflow that runs on every PR to `main`: `npm ci`, `npm run build`, `dotnet build`, `dotnet test`, and gitleaks with the placeholder listed. Add `.github/CODEOWNERS`. *Done when* it passes on a real PR within 10 minutes and fails on a planted broken test and a planted made-up key.
4. **Protect `main`.** Create rulesets A and B as in Trust. *Done when* a direct push is refused, a PR with a failing test cannot be merged even by the owner, and the owner can merge their own passing PR. (admin)
5. **Standards and steering.** Write `docs/standards.md` with the eight rules in Brakes, and put the install, build and test commands, the closed paths and the documents to leave alone in `CLAUDE.md`. *Done when* a cold session names the first check to run.
6. **File the known work.** One ticket for each of: tests for the five areas, the ESLint move, the README commands, the clean-up defect, the package warnings and the .NET upgrade. Each has a checkable *Done when*. Check the stop rule's first date. *Done when* every item is an open issue.
7. **Platform set-up.** Write `factory/SETUP.md` and follow it: create the App with the four permissions and install it on this repository only; create the Anthropic workspace with its 50 USD limit and key; store both secrets, the two id variables, and the App's client id in `FACTORY_APP_CLIENT_ID`, which minting a token needs; create the trigger labels `agent:review`, `agent:implement`, `agent:explore`, `agent:implement-spec` and the `area:*` labels. Leave "Allow GitHub Actions to create and approve pull requests" off. *Done when* the guide's last check mints an App token and lists its permissions. (admin)
8. **Tracer.** Create `factory/` with its `package.json`, the seam and its first tests, and add those tests to the PR check. Build one workflow that claims, comments on and releases a test ticket the owner wrote, with no agent. *Done when* a label starts it, the App's comment appears, the claim is gone, and a label added with the App's token starts a second workflow.
9. **Agent step.** Add the pinned harness, the environment allowlist, the network allowlist, the spend limit, the structured answer with at most two repair attempts, and the cleaned transcript as an artifact. *Done when* a run on the owner's test ticket returns a valid answer, a command to an unlisted host fails, a planted fake key is missing from the transcript, and the run's time and cost are recorded.
10. **Trust.** Build the id checks, the text and edit checks, the fork refusal, the three-job split and the closed-path check. *Done when* every refusal in the seam's test cases passes.
11. **Review, verdict only.** *Done when* it comments correctly on one clean PR, finds the planted error in a test PR, and fails with no verdict when the standards file was not read. This is the gate for implement.
12. **Review fixes and the guarded push.** Agent commits leave only after the closed-path check, without force, with the token present for that one command and hooks off. If the branch moved, open a fallback draft PR and block the original. *Done when* a small fix lands on a test PR opened by the App, nothing is pushed to the owner's PR, and a moved branch gives the fallback.
13. **Brakes for implement.** The umbrella and the hook, installed by `npm ci --prefix factory` and timed against their budgets; warnings as errors; one whitespace-only PR that fixes today's format errors; the focused-test, clean-tree and file-size checks; the ratchet mechanism with the vulnerable-packages list; `factory/zones.json` and its script. The PR check now runs the umbrella. *Done when* each planted violation named in Brakes fails its check.
14. **Implement.** Label the `github-plugin` test ticket first. The first-month clock starts here. *Done when* that ticket becomes a reviewed draft PR with no human action after the label, the owner merges it, and two tickets labelled together are built one after the other.
15. **Sweep.** A daily run for stuck claims, waiting tickets and failed runs, reporting on one alarm ticket. *Done when* a planted stuck claim is released with a comment.
16. **Tests and zones.** Implement works through the remaining test tickets, the ESLint move and the README commands. The UI tickets first need the fake `/api/chat` server, `npm run ui` and Playwright screenshots, built by the owner. Open each area after its planted faults. After 5 factory PRs, check the stop rule's second condition. *Done when* all five areas are open.
17. **Upkeep fixes.** Implement fixes the clean-up defect once `writer-session` is open, and the package warnings once the areas they touch are open. *Done when* a test proves that one session's clean-up leaves another's thread alone, and the vulnerable-packages list is empty or its remaining entries belong to the .NET upgrade.
18. **Explore**, behind its gate of 3 factory PRs merged without a rewrite. Build `factory/report.ts` with it, to count the gates from GitHub. *Done when* three test tickets end on three different labels, each with findings.
19. **Decompose and its queue**, behind its gate of 5 merged PRs and a waiting spec. *Done when* a small test spec is split and built in order, and a blocked child does not stop an independent one.
20. **The .NET upgrade**, as decompose's first real spec, once all four C# areas are open. The owner runs the full app against Azure before the last merge. *Done when* no project targets `net9.0` and the build reports no NU1902, NU1903 or NU1904 warning.
21. **Measure the first month**, one month after step 14, against the three results in Problem, with cost per merged PR. This step follows the calendar, not this list's order. *Done when* the result is written in this file and the owner has decided to go on, change or stop.
22. **Remaining brakes.** Complexity caps, import boundaries, the every-unit check, the install-script allowlist, pinned skills, the glossary and first decision record, the local loop in a container, two checkouts side by side, and mutation on the diff. Each before the first later task that needs it. *Done when* every Missing or Partial row in Brakes is regraded on its proof.
23. **Retro**, behind its gate of 8 merged factory PRs. *Done when* one merged PR gives either a cited change to the standards or a recorded "nothing to change", and a change to any other file is refused.
24. **Demonstrations.** In a trial copy of this repository, run each path live with no human action between trigger and result: a build, a review, a failure that is retried, a refused label, an outsider's ticket and an outsider's edit. The outsider paths need a second GitHub account. *Done when* each is linked from this file, and every difference from this design is fixed with a test.

## 8. Open points

| Point | What settles it | Owner (a person, or a role) | Status |
| --- | --- | --- | --- |
| A label added with the App's token starts the next workflow, and one added with `GITHUB_TOKEN` does not | Step 8, the tracer | Repository owner | Settled 2026-12-16 for the App's token: the tracer's [claim](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49792058819) started a [second workflow](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49792098677) (seen). Not tested for `GITHUB_TOKEN` (read); the factory labels nothing with it |
| On a personal repository, the owner can be given a bypass limited to pull requests | Step 4 | Repository owner | Settled 2026-12-16: the bypass goes to the admin role, which only the owner holds, and the owner merged [their own passing PR](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/51) with it (seen) |
| Code-owner approval works in a ruleset here, and the App's approval does not satisfy it | Step 4 for the rule; step 12 with a PR the App opened | Repository owner | Half settled 2026-12-16: the rule is active and a PR waits for the approval (seen). The App's approval is still open |
| The PR check can be tied to GitHub Actions as its source | Step 4 | Repository owner | Settled 2026-12-16: the rule names app 15368, GitHub Actions (seen) |
| The harness sandbox with a strict network allowlist works on a hosted runner, and `dotnet` and `npm` work inside it | Step 9. If not, block other hosts with firewall rules on the runner | Repository owner | Settled 2026-12-16: an unlisted host was refused, and npm and NuGet worked, [in this run](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49802535068) (seen) |
| The harness flags behave as documented together: `--bare`, `--json-schema`, `--max-budget-usd`, and resuming a run without tools | Step 9 | Repository owner | Settled 2026-12-16: a [valid answer](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49802535068), a [spend-limit stop](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49802854845) and [two repairs without tools](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49803097595) (seen) |
| The App's token may take the draft state off a PR | Step 11, with the first reviewed draft. If not, the owner marks PRs ready | Repository owner | Settled 2026-12-16: [a draft became ready](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49858728671) after its verdict, with a token that may write contents and pull requests (seen) |
| The Anthropic workspace limit stops runs at 50 USD | Read the Console after step 9. Do not spend to the limit to see it | Repository owner | Open |
| Cost and duration per run; whether `claude-sonnet-5-5` is enough for implement | Steps 9, 11 and 14, then the first 5 PRs | Repository owner | Open. Step 9, 2026-12-16: the test ticket took 29 s and 0.02 USD; an invalid answer with two repairs took 39 s and 0.04 USD (seen). Step 11, 2026-12-16: [a run whose commit passed](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49842922308) took 78 s over three jobs and 0.007 USD, and [a run whose commit was refused](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49843272981) took 58 s and 0.004 USD (seen). Review, 2026-12-16, on two PRs of one changed line each: [a correct pass](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/67) took 66 s and 0.016 USD, and [the planted error found](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/pull/68) took 51 s and 0.012 USD (seen). Larger PRs are not measured |
| The PR check stays under 10 minutes on a hosted runner | Step 3 | Repository owner | Settled 2026-12-16: [60 s with empty package caches](https://github.com/ormikopo1988/aspire-semantic-kernel-coding-influencer/actions/runs/49778359752) (seen) |
| Azure's `AgentsClient` and the agents built on it can be faked in a test | The first `writer-session` test ticket. If not, fake the HTTP layer beneath them | Repository owner | Open |
| Which .NET version to move to. Recommended: .NET 10, the long-term support release (read) | The owner decides when writing the upgrade spec in step 20 | Repository owner | Not decided |
| Newer Aspire, Semantic Kernel and agent packages keep the interfaces this code uses; several are previews | The upgrade spec's first ticket | Repository owner | Open |
| The licence of the two skills in `.claude/skills/` permits publishing them | Step 1 | Repository owner | Open |
| Screenshots can be attached to a PR with the App's token | The first UI ticket, step 16 | Repository owner | Open |
| GitHub sub-issues and dependencies can be written with the App's token | Step 19. The lines in the ticket body stay the source either way | Repository owner | Open |
| Schedules stop after 60 quiet days, and the owner receives the mail | Seen only when it happens | Repository owner | Open |
