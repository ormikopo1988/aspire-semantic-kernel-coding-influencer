// The last check in factory/SETUP.md: mints a token as the factory's App, lists what it may do,
// and fails if that is more or less than docs/factory/spec.md allows. The token is never printed.
// Usage: node factory/check-app.mjs <client id> <private key file> [owner/repository]
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const [clientId, keyFile, repository = "ormikopo1988/aspire-semantic-kernel-coding-influencer"] =
  process.argv.slice(2);
if (!clientId || !keyFile) {
  console.error("Usage: node factory/check-app.mjs <client id> <private key file> [owner/repository]");
  process.exit(2);
}

const expected = {
  actions: "write",
  contents: "write",
  issues: "write",
  metadata: "read",
  pull_requests: "write",
};

async function call(method, path, token) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "factory-setup-check",
    },
  });
  if (!response.ok) {
    console.error(`FAILED: ${method} ${path} answered ${response.status}: ${(await response.json()).message}`);
    if (path === "/app") console.error("Fix: check that the client id and the private key belong to the same App.");
    if (response.status === 404 && path !== "/app") console.error(`Fix: install the App on ${repository}.`);
    process.exit(1);
  }
  return response.status === 204 ? null : response.json();
}

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: now - 60, exp: now + 540, iss: clientId })}`;
const appToken = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(readFileSync(keyFile), "base64url")}`;

const app = await call("GET", "/app", appToken);
const installation = await call("GET", `/repos/${repository}/installation`, appToken);
const { token, permissions } = await call("POST", `/app/installations/${installation.id}/access_tokens`, appToken);
const { repositories } = await call("GET", "/installation/repositories", token);
await call("DELETE", "/installation/token", token);

console.log(`App:          ${app.name} (${app.slug}[bot])`);
console.log(`Repositories: ${repositories.map((r) => r.full_name).join(", ")}`);
console.log("Permissions:");
for (const [name, level] of Object.entries(permissions).sort()) console.log(`  ${name}: ${level}`);

const problems = [];
for (const name of new Set([...Object.keys(expected), ...Object.keys(permissions)])) {
  if (permissions[name] !== expected[name])
    problems.push(`permission ${name} is ${permissions[name] ?? "missing"}, but should be ${expected[name] ?? "absent"}`);
}
if (installation.repository_selection !== "selected" || repositories.length !== 1)
  problems.push(`the App must be installed on ${repository} only`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`FAILED: ${problem}`);
  console.error("Fix: change the App's settings, accept any new permissions on its installation, and run this again.");
  process.exit(1);
}
console.log("OK: the App has exactly the access the spec allows.");
