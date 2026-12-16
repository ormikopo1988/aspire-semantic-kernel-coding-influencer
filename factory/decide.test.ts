import { expect, test } from "vitest";
import { decide } from "./decide.ts";

test("claims a ticket that carries the trigger, and takes the trigger off", () => {
  expect(decide({ stage: "claim", labels: ["bug", "agent:tracer"] })).toEqual([
    { kind: "claim" },
    { kind: "removeLabel", label: "agent:tracer" },
  ]);
});

test("takes off the blocked label of an earlier run when it claims again", () => {
  expect(decide({ stage: "claim", labels: ["agent:blocked", "agent:tracer"] })).toEqual([
    { kind: "claim" },
    { kind: "removeLabel", label: "agent:tracer" },
    { kind: "removeLabel", label: "agent:blocked" },
  ]);
});

test("leaves a ticket alone while another run holds its claim", () => {
  expect(decide({ stage: "claim", labels: ["agent:tracer", "agent:in-progress"] })).toEqual([]);
});

test("leaves a ticket alone when the trigger was taken off before the run began", () => {
  expect(decide({ stage: "claim", labels: ["bug"] })).toEqual([]);
});

test("releases the claim and says so when the run succeeded", () => {
  expect(decide({ stage: "publish", succeeded: true, runUrl: "https://example.test/runs/1" })).toEqual([
    { kind: "release" },
    {
      kind: "comment",
      body: "The tracer claimed this ticket and released it again. [Open the run](https://example.test/runs/1)",
    },
  ]);
});

test("releases the claim when the run failed, blocks the ticket and says which label to put back", () => {
  expect(decide({ stage: "publish", succeeded: false, runUrl: "https://example.test/runs/1" })).toEqual([
    { kind: "release" },
    { kind: "addLabel", label: "agent:blocked" },
    {
      kind: "comment",
      body: "The tracer's run did not succeed, and its claim on this ticket is released. To try again, put the label `agent:tracer` back. [Open the run](https://example.test/runs/1)",
    },
  ]);
});
