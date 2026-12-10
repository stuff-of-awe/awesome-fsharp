#!/usr/bin/env bun
// SPDX-License-Identifier: MPL-2.0
// Configuration checks for the secret scanner caller
// (.github/workflows/secret-scanner.yml). They read the workflow file only;
// they do not invoke GitHub Actions or the remote scanner.
//
// Run from anywhere with:
//     bun tests/secret-scanner-workflow.js
// Exit 0 when every check passes, 1 when any fails.
// Install the test parser with: (cd tests && bun install --frozen-lockfile)

import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const WORKFLOW_PATH = join(dirname(import.meta.path), "..", ".github", "workflows", "secret-scanner.yml");

// The failsafe schema preserves scalar spelling, including explicit null.
function isMap(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function equal(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  }
  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  return a === b;
}

function sameSet(a, b) {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

const show = (v) => JSON.stringify(v);
function assert(ok, message) {
  if (!ok) throw new Error(message);
}
const assertEqual = (actual, expected) =>
  assert(equal(actual, expected), `${show(actual)} != ${show(expected)}`);
const assertIn = (member, container) =>
  assert(
    Array.isArray(container) ? container.some((x) => equal(x, member))
      : isMap(container) ? Object.hasOwn(container, member)
      : String(container).includes(member),
    `${show(member)} not found in ${show(container)}`,
  );
const assertNotIn = (member, container) =>
  assert(
    !(Array.isArray(container) ? container.some((x) => equal(x, member))
      : isMap(container) ? Object.hasOwn(container, member)
      : String(container).includes(member)),
    `${show(member)} unexpectedly found in ${show(container)}`,
  );
const get = (map, key, fallback) => (isMap(map) && Object.hasOwn(map, key) ? map[key] : fallback);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

let workflow;
try {
  workflow = parse(readFileSync(WORKFLOW_PATH, "utf8"), { schema: "failsafe" });
} catch (e) {
  console.error(`ERROR: cannot load ${WORKFLOW_PATH}: ${e.message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
const scan = () => workflow.jobs.scan;

test("scanner does not receive inherited or explicit secrets", () => {
  // Reject the entire key, including an explicit mapping or empty value,
  // so replacing `inherit` with named secrets cannot undo the isolation.
  assertNotIn("secrets", scan());
});

test("scanner inputs do not forward secret expressions", () => {
  // Cover alternate forwarding paths such as reusable workflow inputs.
  function check(value) {
    if (Array.isArray(value)) return value.forEach(check);
    if (isMap(value)) return Object.entries(value).forEach(([key, item]) => { check(key); check(item); });
    assert(!/\bsecrets\s*(?:\.|\[)/i.test(value), `secret expression found in ${show(value)}`);
  }
  check(scan());
});

test("workflow grants only read access to contents", () => {
  assertEqual(workflow.permissions, { contents: "read" });
});

test("scanner cannot override the minimum permissions", () => {
  assertEqual(get(scan(), "permissions", workflow.permissions), { contents: "read" });
});

test("scanner still calls the reviewed shared revision", () => {
  assertEqual(
    scan().uses,
    "metadatastician/standards/.github/workflows/" +
      "secret-scanner-reusable.yml@" +
      "b8f60511e76c9015d86990317162dce653c92fe1",
  );
});

test("pull requests and primary branch pushes remain covered", () => {
  const triggers = workflow.on;
  assert(sameSet(Object.keys(triggers).filter((name) => name !== "workflow_dispatch"), ["pull_request", "push"]), `${show(Object.keys(triggers))} != {pull_request, push}`);
  // No branch or path filters may silently exclude pull requests.
  assertIn(triggers.pull_request, ["", {}]);
  assertEqual(triggers.push, { branches: ["main", "master"] });
});

test("required scan is not conditional or allowed to fail", () => {
  assertNotIn("if", scan());
  assertIn(get(scan(), "continue-on-error", "false"), ["false"]);
});
// ---------------------------------------------------------------------------

let failures = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}
console.log(`\nRan ${tests.length} checks: ${failures === 0 ? "OK" : `FAILED (failures=${failures})`}`);
process.exit(failures === 0 ? 0 : 1);
