# Factory set-up

Spec: `docs/factory/spec.md`, build step 7. For the repository owner, because the steps need admin rights.

This gives the factory its own identity on GitHub and its own capped model budget. Follow it in order. The commands are for PowerShell, from the repository root, with `gh` signed in as the owner.

**Never paste a key into a chat, an issue or a file in this repository.** The commands below read each key from a file or a prompt.

## What you end up with

| Name | Kind | Holds |
| --- | --- | --- |
| `FACTORY_APP_PRIVATE_KEY` | secret | The App's private key |
| `FACTORY_ANTHROPIC_API_KEY` | secret | The model key, from its own workspace |
| `FACTORY_APP_CLIENT_ID` | variable | The App's client id. Workflows need it to mint tokens |
| `FACTORY_APP_ID` | variable | The numeric user id of the App's bot, which is **not** the "App ID" on the App's settings page |
| `FACTORY_TRUSTED_IDS` | variable | The owner's numeric user id |

## 1. Create the GitHub App

1. Open <https://github.com/settings/apps/new>.
2. **GitHub App name:** any free name of at most 34 characters. It is shown on everything the factory writes.
3. **Homepage URL:** this repository's address.
4. **Webhook:** clear **Active**. GitHub Actions starts the factory, not webhooks.
5. **Repository permissions:** set these four to **Read and write**, and leave everything else at **No access**. GitHub adds read access to Metadata by itself.
   - Actions
   - Contents
   - Issues
   - Pull requests
6. Check that **Administration** and **Workflows** say **No access**. With either, the factory could change its own limits.
7. **Where can this GitHub App be installed:** Only on this account.
8. Click **Create GitHub App**, and note the **Client ID** on the page that opens.

## 2. Create its private key

On the same page, under **Private keys**, click **Generate a private key**. The browser downloads a `.pem` file. Keep it outside the repository; step 7 deletes it.

## 3. Install the App on this repository only

On the App's page, open **Install App**, click **Install** beside your account, choose **Only select repositories**, pick this repository, and click **Install**.

## 4. Create the model budget

1. Open <https://platform.claude.com/settings/workspaces>, click **Create workspace**, and name it for the factory.
2. Open <https://platform.claude.com/spending/spend-limits>. Under **Workspace limits**, select the new workspace and set **Monthly spend limit** to **50 USD**. Do this before you create the key.
3. Open <https://platform.claude.com/keys/api-keys> and click **Create key**. Set **Scope** to the new workspace, not to Organization or the default workspace. **Expires** cannot be changed later, so note the date if you choose one.
4. The Console shows the key only once. Keep the page open until the next step is done.

## 5. Store the credentials and ids

Replace the three values in the first lines. The slug is the last part of the App's public address, `https://github.com/apps/<slug>`.

```powershell
$clientId = "<client id>"
$slug     = "<app slug>"
$pem      = "<path to the .pem file>"

Get-Content -Raw $pem | gh secret set FACTORY_APP_PRIVATE_KEY
gh secret set FACTORY_ANTHROPIC_API_KEY    # asks for the value: paste the model key

gh variable set FACTORY_APP_CLIENT_ID --body $clientId
gh variable set FACTORY_APP_ID --body (gh api "users/${slug}[bot]" --jq .id)
gh variable set FACTORY_TRUSTED_IDS --body (gh api user --jq .id)
```

Check the names with `gh secret list` and `gh variable list`. `FACTORY_TRUSTED_IDS` must be `4105189`.

## 6. Labels and Actions settings

The labels were created on 2026-12-16. In a new copy of the repository, create them again with `gh label create`:

| Labels | Meaning |
| --- | --- |
| `agent:review`, `agent:implement`, `agent:explore`, `agent:implement-spec` | Each starts a task |
| `agent:in-progress`, `agent:blocked`, `needs-a-human` | The state of a run |
| `area:github-plugin`, `area:writer-session`, `area:writer-app`, `area:memory-service`, `area:chat-ui` | The area a ticket works in |

The tracer (build steps 8 to 10) needs four more:

```powershell
gh label create agent:tracer --color 5319E7 --description "Trigger: the tracer claims, comments on and releases this ticket"
gh label create tracer:fail --color D4C5F9 --description "On the ticket before agent:tracer: the tracer fails on purpose"
gh label create tracer:bad-answer --color D4C5F9 --description "On the ticket before agent:tracer: no answer of the agent can be valid"
gh label create tracer:over-budget --color D4C5F9 --description "On the ticket before agent:tracer: the spend limit is below the cost of one response"
```

Under **Settings > Actions > General**, leave **Allow GitHub Actions to create and approve pull requests** off. This must print `false`:

```powershell
gh api "repos/{owner}/{repo}/actions/permissions/workflow" --jq .can_approve_pull_request_reviews
```

In a public repository, GitHub blocks the event that starts the review, `pull_request_target`, until a policy allows it. Without the policy, the review ends in a startup failure. Private and internal repositories do not need it. This allows the event for the review's workflow only, and was done here on 2026-12-16:

```powershell
@'
{
  "name": "Review may start on pull_request_target",
  "enforcement": "active",
  "conditions": { "workflow_path": { "include": [".github/workflows/review.yml"], "exclude": [] } },
  "rules": [{ "type": "restrict_action_events", "parameters": { "allowed_events": ["pull_request_target"] } }]
}
'@ | gh api -X POST "repos/{owner}/{repo}/actions/policies" --input -
```

It is listed under **Settings > Actions > Policies**.

## 7. Last check

```powershell
node factory/check-app.mjs $clientId $pem
```

It mints a token as the App, lists the App's repositories and permissions, and ends with `OK`. If it says `FAILED`, follow its fix and run it again.

Then delete the key file. The factory needs only the copy in GitHub's secrets, and you can always generate a new key.

```powershell
Remove-Item $pem
```

## If a key leaks

- **App key:** on the App's page, generate a new private key, store it as in step 5, then delete the old one there.
- **Model key:** on the Console's API keys page, delete the key, create a new one in the same workspace, and store it as in step 5.
