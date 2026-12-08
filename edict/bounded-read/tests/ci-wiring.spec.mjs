// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Runs in the `quality` job, outside the job it checks, so replacing or
// disabling the bounded-read step cannot also silence this check.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { assertAggregatePropagates, assertRequiredStep, jobNeeds, parseJob } from "./workflow-steps.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CHAIN_JOB = "edict-replace-range";
const CHAIN_COMMAND = "node --test edict/bounded-read/tests/package-chain.spec.mjs";
const MUTATION_COMMAND = "edict/bounded-read/low-u/mutation.sh";
const CALIBRATION_COMMAND = "edict/bounded-read/low-u/calibration.sh";
const MUTATION_STEP = "W9 low-U mutation run (echo#1085 option 3)";
const WIRING_JOB = "quality";
const WIRING_COMMAND = "node --test edict/bounded-read/tests/ci-wiring.spec.mjs";
const AGGREGATE_JOB = "check";
// #469: the jedit-echo-host tests (charge pins, schema-2 rows, negatives).
const HOST_TESTS_JOB = "echo-host-tests";
const HOST_TESTS_COMMAND =
  "cargo +${{ steps.toolchain.outputs.rust }} test --locked --no-fail-fast --manifest-path native/jedit-echo-host/Cargo.toml";
const AGGREGATE_STEP = "Verify required jobs";
// E5: the Rust, Edict and Echo jobs run only when the plan says so; `check` accepts their
// skip only when the plan's `heavy` output is exactly false.
const NO_TEXT_JOB = "echo-no-text-intrinsic";
const NO_TEXT_COMMAND = 'node scripts/ci/echo-no-text-intrinsic.mjs "$GITHUB_WORKSPACE/echo"';
// The constellation job (#681): Echo promotion, relock no-op, Bijou versions, proof receipt.
const CONSTELLATION_JOB = "constellation";
const CONSTELLATION_COMMANDS = [
  "bash jedit/scripts/ci/constellation/require-promoted-echo.sh echo '${{ steps.selection.outputs.echo }}'",
  "node scripts/ci/constellation/constellation.mjs bijou ../bijou package-lock.json",
];
const HEAVY_JOBS = [CHAIN_JOB, NO_TEXT_JOB, HOST_TESTS_JOB, CONSTELLATION_JOB];
const HEAVY_IF = "needs.plan.outputs.heavy == 'true'";
const HEAVY_OUTPUT_LINE = "      heavy: ${{ steps.plan.outputs.heavy }}\n";
const ALWAYS_REQUIRED = ["plan", "build", WIRING_JOB];
// E5: a push compares with the previous push, not with main, so only a pull request may skip.
const FULL_CI_EXPRESSION =
  "${{ github.event_name == 'push' || github.event_name == 'workflow_dispatch' && inputs.full || github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, 'full-ci') }}";

async function workflowText() {
  return readFile(path.join(projectRoot, ".github", "workflows", "ci.yml"), "utf8");
}

function assertWired(workflow) {
  const heavy = { allowedIf: HEAVY_IF };
  assertRequiredStep(workflow, CHAIN_JOB, CHAIN_COMMAND, heavy);
  assertRequiredStep(workflow, CHAIN_JOB, MUTATION_COMMAND, heavy);
  assertRequiredStep(workflow, CHAIN_JOB, CALIBRATION_COMMAND, heavy);
  assertRequiredStep(workflow, WIRING_JOB, WIRING_COMMAND);
  assertRequiredStep(workflow, HOST_TESTS_JOB, HOST_TESTS_COMMAND, heavy);
  assertRequiredStep(workflow, NO_TEXT_JOB, NO_TEXT_COMMAND, heavy);
  for (const command of CONSTELLATION_COMMANDS) assertRequiredStep(workflow, CONSTELLATION_JOB, command, heavy);
  const planStep = parseJob(workflow, "plan").steps.find((step) => step.id === "plan");
  assert.ok(planStep, "the plan job must have its plan step");
  assert.equal(planStep["env.FULL_CI"], FULL_CI_EXPRESSION, "every push, and only a pull request, may skip the heavy jobs");
  const planJob = workflow.slice(workflow.indexOf("\n  plan:\n"), workflow.indexOf("\n  build:\n"));
  assert.ok(planJob.includes(HEAVY_OUTPUT_LINE), "the plan job must publish the heavy output");
  const needs = jobNeeds(workflow, AGGREGATE_JOB);
  for (const job of [...HEAVY_JOBS, ...ALWAYS_REQUIRED]) {
    assert.ok(needs.includes(job), `the ${AGGREGATE_JOB} aggregate must need ${job}`);
  }
  assertAggregatePropagates(workflow, AGGREGATE_JOB, AGGREGATE_STEP, [CHAIN_JOB, WIRING_JOB, HOST_TESTS_JOB, NO_TEXT_JOB, CONSTELLATION_JOB, "plan", "build"], HEAVY_JOBS);
}

test("the required aggregate depends on the bounded-read chain step and on this check", async () => {
  assertWired(await workflowText());
});

test("the wiring check refuses each way of bypassing the chain step", async () => {
  const workflow = await workflowText();
  const step = `        run: ${CHAIN_COMMAND}\n`;
  const job = `  ${CHAIN_JOB}:\n`;
  const ignoringShell = "bash -c 'exit 0' {0}";
  const chainGate = `    name: edict / replace-range package and pure runtime chain\n    needs: [ plan ]\n    if: ${HEAVY_IF}\n`;
  const once = /^job edict-replace-range must run .* in exactly one step\n/;
  const needs = /^ {4}needs: \[ (.*) \]$/m.exec(workflow.slice(workflow.indexOf(`\n  ${AGGREGATE_JOB}:\n`)));
  assert.ok(needs);
  for (const [label, mutated, diagnostic] of [
    ["disabled step", workflow.replace(step, `        if: \${{ false }}\n${step}`), /^the step running .* must not set if\n/],
    ["tolerated step", workflow.replace(step, `        continue-on-error: true\n${step}`), /^the step running .* must not set continue-on-error\n/],
    ["commented command", workflow.replace(step, `        run: "true"\n        # ${CHAIN_COMMAND}\n`), once],
    ["replaced command", workflow.replace(step, "        run: node --version\n"), once],
    ["disabled job", workflow.replace(chainGate, chainGate.replace(HEAVY_IF, "${{ false }}")), /^job edict-replace-range must set if to exactly: /],
    ["second if on the job", workflow.replace(job, `${job}    if: \${{ false }}\n`), /^job edict-replace-range sets the key if twice/],
    ["step shell", workflow.replace(step, `        shell: ${ignoringShell}\n${step}`), /^the step running .* must not set shell\n/],
    ["job default shell", workflow.replace(job, `${job}    defaults:\n      run:\n        shell: ${ignoringShell}\n`), /^job edict-replace-range must use the default shell/],
    ["workflow default shell", workflow.replace("\njobs:\n", `\ndefaults:\n  run:\n    shell: ${ignoringShell}\n\njobs:\n`), /^the workflow must use the default shell/],
    ["quoted root defaults", workflow.replace("\njobs:\n", `\n"defaults":\n  run:\n    shell: ${ignoringShell}\n\njobs:\n`), /^unsupported workflow line at the workflow root/],
    ["chain job not required", workflow.replace(needs[0], needs[0].replace(`, ${CHAIN_JOB}`, "")), /^the check aggregate must need edict-replace-range/],
    ["aggregate step shell", workflow.replace(`      - name: ${AGGREGATE_STEP}\n`, `      - name: ${AGGREGATE_STEP}\n        shell: ${ignoringShell}\n`), /^the Verify required jobs step must not set shell\n/],
    ["aggregate tolerated", workflow.replace(`      - name: ${AGGREGATE_STEP}\n`, `      - name: ${AGGREGATE_STEP}\n        continue-on-error: true\n`), /^the Verify required jobs step must not set continue-on-error\n/],
    ["aggregate not always", workflow.replace("    if: always()\n", ""), /^job check must run with if: always\(\)\n/],
    ["chain result ignored", workflow.replace('for result in "$EDICT_REPLACE_RANGE_RESULT" ', "for result in "), /^the Verify required jobs step must fail when edict-replace-range fails/],
    ["failure not propagated", workflow.replace('          exit "$failed"\n', "          exit 0\n"), /^the Verify required jobs step must fail when edict-replace-range fails/],
    ["failure reset", workflow.replace('          exit "$failed"\n', '          failed=0\n          exit "$failed"\n'), /^the Verify required jobs step must fail when edict-replace-range fails/],
    ["swallowed by a pipe", workflow.replace('          exit "$failed"\n', '          if [[ "$failed" != 0 ]]; then\n            false | true\n            exit 0\n          fi\n          exit 0\n'), /^the Verify required jobs step must fail when edict-replace-range fails/],
    // A trailing space after the backslash ends the line, so `exit 0` runs.
    ["trailing whitespace", workflow.replace('          exit "$failed"\n', '          echo \\ \n          exit 0\n          exit "$failed"\n'), /^the Verify required jobs step must fail when edict-replace-range fails/],
    ["aggregate job default shell", workflow.replace("    if: always()\n", `    if: always()\n    defaults:\n      run:\n        shell: ${ignoringShell}\n`), /^job check must use the default shell/],
    ["host tests not required", workflow.replace(needs[0], needs[0].replace(`, ${HOST_TESTS_JOB}`, "")), /^the check aggregate must need echo-host-tests/],
    ["host tests result ignored", workflow.replace(' "$ECHO_HOST_TESTS_RESULT" "$CONSTELLATION_RESULT"; do', ' "$CONSTELLATION_RESULT"; do'), /^the Verify required jobs step must fail when echo-host-tests fails/],
    ["no-text result ignored", workflow.replace(' "$ECHO_NO_TEXT_INTRINSIC_RESULT" "$ECHO_HOST', ' "$ECHO_HOST'), /^the Verify required jobs step must fail when echo-no-text-intrinsic fails/],
    ["plan result ignored", workflow.replace('for result in "$PLAN_RESULT" ', "for result in "), /^the Verify required jobs step must fail when plan fails/],
    ["skip accepted whatever the plan says", workflow.replace('! ( "$PLAN_HEAVY" == "false" && "$result" == "skipped" )', '"$result" != "skipped"'), /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is "true"/],
    ["skip accepted unless heavy is true", workflow.replace('"$PLAN_HEAVY" == "false"', '"$PLAN_HEAVY" != "true"'), /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is ""/],
    ["heavy matched as a pattern", workflow.replace('"$PLAN_HEAVY" == "false"', '"$PLAN_HEAVY" == *false*'), /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is "false "/],
    ["failure accepted when heavy is false", workflow.replace('"$result" == "skipped" )', '"$result" != "success" )'), /^the Verify required jobs step must fail when edict-replace-range is failure, even when heavy is false/],
    ["heavy never read", workflow.replace("          PLAN_HEAVY: ${{ needs.plan.outputs.heavy }}\n", ""), /^the Verify required jobs step must pass when the plan skips/],
    ["heavy read from another job", workflow.replace("${{ needs.plan.outputs.heavy }}", "${{ needs.build.outputs.heavy }}"), /^the Verify required jobs step must pass when the plan skips/],
    ["always-required job may be skipped", workflow.replace('"$QUALITY_RESULT"; do\n            if [[ "$result" != "success" ]]; then', '"$QUALITY_RESULT"; do\n            if [[ "$result" != "success" && "$result" != "skipped" ]]; then'), /^the Verify required jobs step must fail when quality is skipped, even when heavy is false/],
    ["chain job gate widened", workflow.replace(chainGate, `${chainGate.trimEnd()} || true\n`), /^job edict-replace-range must set if to exactly: /],
    ["chain job gate removed", workflow.replace(chainGate, chainGate.replace(`    if: ${HEAVY_IF}\n`, "")), /^job edict-replace-range must set if to exactly: /],
    ["chain job gate reads another output", workflow.replace(`    if: ${HEAVY_IF}\n    runs-on: ubuntu-latest\n    timeout-minutes: 45`, "    if: needs.plan.outputs.full == 'true'\n    runs-on: ubuntu-latest\n    timeout-minutes: 45"), /^job edict-replace-range must set if to exactly: /],
    ["host job gate removed", workflow.replace("  echo-host-tests:\n    name: echo / jedit-echo-host tests\n    needs: [ plan ]\n    if: needs.plan.outputs.heavy == 'true'\n", "  echo-host-tests:\n    name: echo / jedit-echo-host tests\n    needs: [ plan ]\n"), /^job echo-host-tests must set if to exactly: /],
    ["no-text job needs no plan", workflow.replace("  echo-no-text-intrinsic:\n    name: echo / no text intrinsic\n    needs: [ plan ]\n", "  echo-no-text-intrinsic:\n    name: echo / no text intrinsic\n    needs: [ build ]\n"), /^job echo-no-text-intrinsic must need plan/],
    ["no-text step removed", workflow.replace(`        run: ${NO_TEXT_COMMAND}\n`, "        run: node --version\n"), /^job echo-no-text-intrinsic must run .* in exactly one step\n/],
    ["push to a side branch may skip", workflow.replace("github.event_name == 'push' || ", "github.event_name == 'push' && github.ref == 'refs/heads/main' || "), /^every push, and only a pull request, may skip the heavy jobs/],
    ["plan stops publishing heavy", workflow.replace(HEAVY_OUTPUT_LINE, ""), /^the plan job must publish the heavy output/],
    ["no-text job not required", workflow.replace(needs[0], needs[0].replace(`, ${NO_TEXT_JOB}`, "")), /^the check aggregate must need echo-no-text-intrinsic/],
    ["host tests removed", workflow.replace(`        run: ${HOST_TESTS_COMMAND}\n`, "        run: cargo --version\n"), /^job echo-host-tests must run .* in exactly one step\n/],
    ["constellation not required", workflow.replace(needs[0], needs[0].replace(`, ${CONSTELLATION_JOB}`, "")), /^the check aggregate must need constellation/],
    ["constellation result ignored", workflow.replace(' "$CONSTELLATION_RESULT"; do', "; do"), /^the Verify required jobs step must fail when constellation fails/],
    ["promotion check removed", workflow.replace(`        run: ${CONSTELLATION_COMMANDS[0]}\n`, "        run: node --version\n"), /^job constellation must run .* in exactly one step\n/],
    ["bijou check removed", workflow.replace(`        run: ${CONSTELLATION_COMMANDS[1]}\n`, "        run: node --version\n"), /^job constellation must run .* in exactly one step\n/],
    ["wiring check removed", workflow.replace(`        run: ${WIRING_COMMAND}\n`, "        run: node --version\n"), /^job quality must run .* in exactly one step\n/],
  ]) {
    assert.notEqual(mutated, workflow, label);
    assert.throws(() => assertWired(mutated), { message: diagnostic }, label);
  }
});

test("the low-U mutation run is a labelled step that never builds in the ordinary target directory", async () => {
  const workflow = await workflowText();
  assert.ok(workflow.includes(`      - name: ${MUTATION_STEP}\n`), "the step carries its label");
  const step = workflow.slice(workflow.indexOf(`- name: ${MUTATION_STEP}`)).split("\n      - name:")[0];
  assert.ok(!step.includes("CARGO_TARGET_DIR"), "the step takes no shared target directory");
});
