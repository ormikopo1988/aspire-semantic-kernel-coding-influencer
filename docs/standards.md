# Standards

The rules for code in this repository. Each gives its reason, so that you can judge a case the rule does not name.

Apply every rule to the lines a change adds or edits. The violations named under "Today" are known: fix one when your ticket covers it, and otherwise leave it as it is. A change that fixes one also updates its "Today" line, or says in the PR that the line is out of date.

## 1. Pass clients in through the constructor; register them at start-up

A class receives its clients (HTTP, Azure, memory, AI) as constructor parameters. `Program.cs` registers them.

**Why:** a test can replace only what is passed in. A client built inline ties the class to the real service, and an inline `HttpClient` also skips the retry defaults that `ChatApp.ServiceDefaults/Extensions.cs` sets for registered ones.

**Follow:** `CreativeWriterSession`, which receives its `AgentsClient` and agents.

**Today:** four places create a client inline: `GitHubPlugin` (`HttpClient`), the constructors of `CreativeWriterApp` (`AIProjectClient`) and `MemoryService` (`IKernelMemory`), and `Chat.tsx` (`AIChatProtocolClient`). A React component has no constructor, so tests of `Chat.tsx` fake the network call to `/api/chat` instead.

## 2. Read configuration through one typed options class per service

Each service has one options class, bound and validated at start-up. Other classes receive the options, not `IConfiguration`.

**Why:** a missing value should stop the service at start-up and name itself. Read by string key with `!`, it surfaces only when something uses it.

**Today:** no options class exists, and three styles compete: the indexer (`WebApi/Program.cs`, `MemoryService`), `GetValue<string>` (`CreativeWriterApp`, which also uses the indexer) and `Environment.GetEnvironmentVariable` (`AppHost/Program.cs`). `AppHost` hands settings on to the services, so it may keep reading the environment.

## 3. Throw on failure; translate errors only at the controller

Let exceptions travel. The outermost layer, and only that layer, turns them into something a user reads: a controller in `ChatApp.WebApi`, or a page in `ChatApp.KernelMemory`, which has no controllers.

**Why:** a returned `false` loses the cause, and a caller can ignore it without noticing.

**Follow:** `GitHubPlugin` throws when a request fails, and `ChatController` turns a `YamlException` into a chat message.

**Today:** the three `Store...` methods of `MemoryService` catch everything and return `false`. `LoadFiles` in `AddContent.razor` ignores that result, so a failed file upload is reported as stored. In the frontend, the `catch` in `Chat.tsx` shows chat protocol errors and silently drops every other error.

## 4. Delete only what this session created

Keep the id of each remote resource when you create it, and delete by those ids. A list call returns every session's resources, so it is never the source of what to delete.

**Why:** all sessions share one Azure AI project. Deleting another session's thread breaks a run in progress.

**Today:** `CreativeWriterSession.CleanupSessionAsync` deletes every thread the project lists (ticket #31). It deletes its two agents correctly, by their own ids.

## 5. Create the Azure credential once and share it

Build one `DefaultAzureCredential` at start-up, register it, and pass it to every client that signs in to Azure.

**Why:** copies of its options drift apart, and then parts of one service sign in differently.

**Today:** the same options are copied three times: twice in `WebApi/Program.cs` and once in `CreativeWriterApp`.

## 6. Use file-scoped namespaces

Write `namespace ChatApp.WebApi.Agents;`, with no braces around the file's contents.

**Why:** one style keeps diffs small. Converting a file re-indents every line of it, so convert in a change of its own, apart from any change in behaviour.

**Today:** `ChatApp.Infrastructure` and `ChatApp.KernelMemory` still use blocks. A new file there uses the file-scoped style.

## 7. The frontend's entry is `main.tsx` and `App.tsx`

`index.html` loads `src/main.tsx`, which renders `App.tsx`. New frontend code is `.ts` or `.tsx`.

**Why:** an edit to a file that nothing loads changes nothing, and no check notices.

**Today:** `main.jsx` and `App.jsx` are unused template leftovers beside the real files.

## 8. A test must fail when the behaviour it names breaks

Before you call a test done, break the behaviour in its name, watch the test fail, and restore the code.

**Why:** the factory may change product code only in areas whose tests have caught planted faults. A test that passes either way opens an area on false evidence.

**Follow:** `SystemPromptFactoryTests` and `AIChatCompletionDeltaTests`. Each test is named after one behaviour and asserts its visible result.

## Checks to build

No tool enforces these yet, so a reviewer applies them by reading. When a tool takes one over, delete it here.

- **No `new HttpClient()` outside start-up** (rule 1), in any form, including one with an object initializer. Today: one, in `GitHubPlugin`.
- **No empty `catch`** (rule 3). Today: none. A `catch` that only returns a value is not empty, but it breaks rule 3.
- **No direct `Environment.GetEnvironmentVariable` outside `AppHost`** (rule 2). Today: none.
