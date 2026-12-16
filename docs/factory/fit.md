---
factory_fit: 1
repository: aspire-semantic-kernel-coding-influencer
platform: github
assessed: 2026-12-15
commit: ec67a58
level: 1
provisional: no
held_by: feedback_loop, brakes
then_held_by: demand, brakes, safety_net
rests_on: none
demand: 1
feedback_loop: 1
safety_net: 0
design: 1
brakes: 0
agent_environment: 0
governance: 3
first_task: review
direction: unknown
by_hand_open: 4
asks_open: 0
---

# Factory fit: aspire-semantic-kernel-coding-influencer

## 1. Verdict

This repository is at level 1: a factory can read the code and comment on changes, but should not yet change anything itself. The code is small and builds cleanly on a fresh machine, but it has no tests at all, and nothing stops a bad change from reaching the main branch. Two pieces of work by a person would open the next level: a first test project, and an automatic check that every change must pass before it is merged. After that, a factory could write the missing tests itself. Nothing about secrets, data or policy stands in the way. Whether starting here pays depends on the planned work actually arriving: the product code has not changed since May 2025, so today the return is low.

- **Level**: 1, Read-only. Not provisional. The owner confirmed that code may go to a hosted model and that more work is planned.
- **Held by**: feedback loop (no test exists, so a run cannot tell good work from bad) and brakes (no pipeline, no pull requests, main unprotected). After that, level 3 is held by demand (no tickets), brakes (a required check is needed) and safety net (no tests).
- **Return**: low today. No change reached GitHub's main branch in the last 12 months, and no issue or PR has ever been opened. The owner plans work and will merge it. An overdue upgrade is the clearest candidate: .NET 9 left support on 2026-11-10, and the build reports one critical and one high package vulnerability.
- **Direction**: unknown: 18 commits in all, and only one in the 12-month window.

## 2. Scorecard

| Dimension | Grade | Evidence | What raises it |
| --- | --- | --- | --- |
| Demand | 1 | Last product change 2025-05-12; GitHub main has none in 12 months; one newer local commit, agent configuration only, not pushed; 0 issues and 0 PRs ever; one collaborator (seen). The silence alone argues for 0; graded 1 because the owner confirmed planned work and will review and merge (answered 2026-12-15) | Write the planned work as issues and land it most weeks: 2 |
| Feedback loop | 1 | From fresh clones: `npm ci` 34 s, `npm run build` (includes type check) 11 s, `dotnet build ChatApp.sln` 83 s, all pass. No test project; `npm run lint` fails on its own configuration (seen) | A first test project that runs without Azure: 2 |
| Safety net | 0 | 0 test files for 1,710 source lines (seen) | Tests that catch at least two probes in three, with a catch in every hotspot: 2 |
| Design | 1 | Small files, named factories and one good interface (`IMemoryService`), but clients are created inline: `GitHubPlugin.cs:32`, `CreativeWriterApp.cs:22`, `MemoryService.cs:59`, `Chat.tsx:41` (seen) | Pass those four clients in, and settle the competing patterns below: 2 |
| Brakes | 0 | 0 workflows, 0 rulesets, "Branch not protected"; no merge commits or PRs, so every commit went straight to main (seen) | A PR workflow running build and tests, required by a ruleset on main: 2 |
| Agent environment | 0 | README gives only `dotnet run`, which starts the app and needs Azure; no build, test or lint command. `CLAUDE.md` covers the tracker and labels but names no checks (seen) | Working install, build and test commands in the README: 1; the same checks in `CLAUDE.md`: 2 |
| Governance | 3 | No live secret or personal data found in a partial scan (seen). Owner: no restriction on hosted models, demo only, no real data (answered 2026-12-15) | Nothing: top grade |

| Level | Gates | Holds? |
| --- | --- | --- |
| 1 Read-only | Demand 1, governance 1 | Yes: 1 and 3 |
| 2 Floor-raising | Feedback loop 2, brakes 1 | No: 1 and 0 |
| 3 Full loop | Safety net 2, brakes 2, demand 2, design 1 | No: 0, 0, 1; design 1 holds |

## 3. Zones

No product file changed in the 12-month window, so the hotspots are the largest files that hold product logic. `ServiceDefaults/Extensions.cs` changed most over all history (5 commits), but it is telemetry and hosting set-up.

| Area | Why it matters | Tests | Design | Zone |
| --- | --- | --- | --- | --- |
| `src/ChatApp.WebApi/Agents/CreativeWriterSession.cs` | The article workflow; 168 lines, 2 commits | Not probed: no suite | Clients and agents come in through the constructor. `ProcessStreamingRequestAsync` is 100 lines running three stages. **Defect**: `CleanupSessionAsync` (line 152) deletes every thread the project lists, not only this session's, so one user finishing can break another's run | Tests first; seam: the `AgentsClient` constructor parameter, starting with `CleanupSessionAsync` |
| `src/ChatApp.WebApi/Agents/CreativeWriterApp.cs` | Creates the four agents per request; 95 lines, 2 commits | Not probed: no suite | The constructor builds `AIProjectClient` and its credential (line 22), so no test can replace them. It takes the first search connection unchecked (line 50) | Tests first; no seam yet: pass `AIProjectClient` in |
| `src/ChatApp.Infrastructure/Plugins/GitHubPlugin/GitHubPlugin.cs` | The researcher's data source; 105 lines, 2 commits | Not probed: no suite | One method does two calls, error handling and ranking. A new `HttpClient` per call (line 32) skips the resilience defaults set in `Extensions.cs:31`. The 403 block is copied (lines 44 and 59) | Tests first; no seam yet: pass `HttpClient` in and fake its handler |
| `src/ChatApp.KernelMemory/Services/MemoryService.cs` | Loads the knowledge store; 132 lines, 1 commit | Not probed: no suite | Callers stay behind `IMemoryService`, but the constructor builds the store (line 59). Three bare `catch` blocks return `false` and lose the error; `AddContent.razor:78` ignores that result and reports success | Tests first; no seam yet: pass `IKernelMemory` in |
| `src/ChatApp.Client/src/Chat.tsx` | The whole chat interface; 171 lines, 1 commit | Not probed: no suite | `sendMessage` mixes stream parsing, message merging and state. A `debugger` statement ships at line 76. Errors that are not `AIChatError` disappear (line 107) | Tests first; seam: the network call to `/api/chat`, faked in the test |
| `CLAUDE.md`, `docs/agents/`, `.claude/skills/` (untracked) | Agent tooling | Not applicable: no product behaviour | Not assessed | Not assessed |
| Everything else, including `infra/` and `ChatApp.AppHost` | Deployment and hosting; `azd up` creates paid Azure resources | Not probed: no suite | Not assessed | Not assessed: treat as tests first |

**Competing patterns**

- **Creating clients**, 2 ways: registered at start-up (`WebApi/Program.cs`) or created inline (the four places in the scorecard). Keep registration and constructor parameters.
- **Reading configuration**, 3 ways: indexer, `GetValue<string>`, `Environment.GetEnvironmentVariable` (14 lines in all). Keep one typed options class per service.
- **Reporting errors**, 3 ways: return `false` and lose the cause (`MemoryService`), throw (`GitHubPlugin`), write an error message into the stream (`ChatController.cs:54`). Keep throwing, with translation only at the controller.
- **Azure sign-in**, 2 ways: `DefaultAzureCredential` with the same options copied three times, or API keys (`MemoryService`). Keep the credential, created once.
- **Frontend entry**, 2 copies: the live `main.tsx` and `App.tsx`, and unused template files `main.jsx` and `App.jsx`. Keep the `.tsx` files.
- **Namespaces**, 2 styles: file-scoped in 11 `.cs` files; the other 14 use blocks or top-level code. Keep file-scoped.

## 4. Groundwork

| # | Item | Clears | By | Done when | Owner |
| --- | --- | --- | --- | --- | --- |
| 1 | Add the first test project to `ChatApp.sln`, with tests that need no Azure. Good first targets: the JSON shape of `AIChatCompletionDelta`, and `SystemPromptFactory.GetAgentName` | Feedback loop 2 (level 2) | Hand | `dotnet test` passes in a fresh clone with no Azure sign-in, and fails when a tested value is changed | Repository owner |
| 2 | Add a PR workflow that runs `npm ci`, `npm run build`, `dotnet build` and `dotnet test`, then a ruleset on main that requires it and blocks direct pushes | Brakes 1 (level 2) and brakes 2 (level 3) | Hand | A PR with a failing test cannot be merged, and a direct push to main is refused | Repository owner |
| 3 | Write the planned work as GitHub issues. Include the move off .NET 9, the vulnerable packages and the thread clean-up defect | Demand 2 (level 3), once changes land most weeks | Hand | Each planned change has an open issue with a checkable result | Repository owner |
| 4 | Upgrade to a supported .NET and clear the package warnings | No gate; keeps the loop from item 1 running on supported software | Hand | The build reports no NU1902, NU1903 or NU1904 warning, and no project targets `net9.0` | Repository owner |
| 5 | Tests for the five hotspots, `GitHubPlugin` first, adding the seams named in section 3 | Safety net 2 (level 3) | Factory: tests for hotspots, level 2 | At least two probes in three are caught, with one or more in every hotspot | Factory; the owner merges |
| 6 | Move ESLint to `eslint.config.js`, then ratchet from today's 4 errors | No gate; gives the loop a second check | Factory: ratchet, level 2 | `npm run lint` runs in a fresh clone and fails when the error count rises | Factory; the owner merges |
| 7 | Put the install, build, test and lint commands in the README and `CLAUDE.md` | No gate; agent environment 2 | Factory: docs change, level 2 | Each command works as written in a fresh clone | Factory; the owner merges |

## 5. Where the factory starts

- **First task**: review. No ticket or PR is waiting, so explore has nothing to work through, while review needs only a branch to compare with main. It also suits a repository with one collaborator and no second reader.
- **At this level**: runs read any file and comment on a PR or a branch. They push nothing, in any zone. They need no Azure credentials and should not be given any.
- **Then**: level 2 opens with items 1 and 2. Level 3 opens with items 2, 3 and 5, once changes also land most weeks.
- **For the spec**: platform GitHub; hosted runners are enough, as both package registries are public. Hotspots and seams are in section 3; no zone is closed. First ratchet: ESLint errors, from 4. First hotspot to test: `GitHubPlugin`. Push the local commit ec67a58 first, since GitHub's main does not have `CLAUDE.md` yet. The software-factory skill measures again what it builds on.

## 6. Asks

None open. The repository owner answered these on 2026-12-15:

- More work is planned, and the owner will review and merge it. If that changes, demand is 0 and the level is 0.
- The code may be sent to a hosted model without restrictions. The repository is public.
- The app is a demo; nobody relies on it and it holds no real data. If that changes, governance is graded again.
- `src/ChatApp.EvaluationTests`, named in `.gitignore`, no longer exists, so item 1 starts from nothing.

## 7. Measurements

Windows 11, Python 3.14.6, git 2.52.0, .NET SDK 11.0.100, Node 24.23.0. 2026-12-15, branch main, commit ec67a58 (GitHub main is at 2bae922). Other containers were running, so durations are indicative. No container stood in.

- **Scan**: 154 tracked files; 35 source files, 1,710 lines; 0 test files; 18 commits in all, 1 in the window; 1 author in the window; no file over 5,000 tokens; 18 duplicated lines (2%); no pipeline, hook, owners file, glossary or decision record. Tests changing with source: not applicable, no tests.
- **Reach**: Azure AI project (`CreativeWriterApp.cs:22`); Azure OpenAI and Azure AI Search (`WebApi/Program.cs:16` and `:25`, `MemoryService.cs:59`); GitHub API (`GitHubPlugin.cs:34`); Application Insights and an OTLP collector (`Extensions.cs:93`, `:118`); Azure provisioning (`AppHost/Program.cs`).

**Loop.** The README names no build command, so these are the stack's own. Two fresh clones were used, with package caches inside the temporary folder, telemetry off and npm audit and funding calls off.

| Step | Command | Duration | Result |
| --- | --- | --- | --- |
| Install, frontend | `npm ci` | 34 s | Pass, 414 packages |
| Build, frontend | `npm run build` | 11 s | Pass; one bundle of 1,053 kB |
| Lint, frontend | `npm run lint` | 1 s | Fail: `Invalid option '--ext'`; ESLint 9 no longer reads this set-up. With the old configuration mode switched on: 4 errors |
| Install and build, all | `dotnet build ChatApp.sln` | 83 s | Pass, 0 errors, 6 warnings, all package vulnerabilities |
| Tests | None exist | Not applicable: no suite | `ChatApp.Client.esproj` names Vitest, but it is not installed |
| Start the app | `dotnet run` | Not run | Would reach Azure and provision resources |

- **Tree after the build**: clean, though no suite ran.
- **Package warnings**: `Aspire.Dashboard.Sdk.win-x64` 9.2.1 critical, `Aspire.Hosting.AppHost` 9.2.1 high, `OpenTelemetry.Exporter.OpenTelemetryProtocol` 1.12.0 moderate.
- **.NET 9 support**: ended 2026-11-10, from Microsoft's release index (read).
- **Probes**: none planted, as no suite exists to catch them.
- **Secrets and data**: the scan's patterns plus 14 credential and endpoint patterns, over the working tree and every commit. No dedicated scanner is installed, so this is partial: none found in what was scanned. GitHub secret scanning is on, with 0 alerts (seen). Dismissed: five leads in `MemoryService.cs` (configuration key names and variables), one in `infra/resources.bicep:10` (a generated name suffix), and the Application Insights key in `AppHost/appsettings.json:13` (an obvious placeholder, described there as a demo value). The slide deck's text (16 pages) holds no email address or long token; its images were not read.
- **Not measured**: dependency cycles (no tool runs without set-up); how the app behaves when running (needs an Azure subscription; the owner can check). The thread clean-up defect was found by reading, not reproduced.
