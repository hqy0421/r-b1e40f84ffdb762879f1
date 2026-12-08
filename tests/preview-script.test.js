import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isOwnPreviewScript,
  partitionPreviewScripts,
  scriptExecutionInterval
} from "../attribution/preview-script.js";
import { partitionPreviewScripts as fromIntervals } from "../attribution/intervals.js";
import { analyseCapture } from "../attribution/report.js";
import { presetPolicy, readPolicy } from "../release/policy.js";
import { evaluateBudget, explainReason } from "../release/gate.js";

const previewScript = (overrides = {}) => ({
  start: 1000,
  duration: 40,
  executionStart: 1000,
  invoker: "FrameRequestCallback",
  functionName: "",
  path: "/capture/frames.js",
  forcedStyle: 0,
  ...overrides
});

const frame = (scripts, over = {}) => ({
  type: "long-animation-frame",
  start: 990,
  duration: 200,
  blocking: 80,
  renderStart: 1000,
  styleAndLayoutStart: 1040,
  firstUIEventTimestamp: null,
  scripts,
  ...over
});

test("only the workbench own preview pipeline scripts match", () => {
  assert.ok(isOwnPreviewScript(previewScript()));
  assert.ok(isOwnPreviewScript(previewScript({ path: "/workbench/preview.js" })));
  assert.ok(isOwnPreviewScript(previewScript({ path: "/app/workbench/preview.js" })));
  assert.ok(isOwnPreviewScript(previewScript({ path: null, sourceURL: "http://127.0.0.1:4173/workbench/preview.js" })));
  assert.ok(isOwnPreviewScript(previewScript({ path: "/served/workbench/preview.js" })));
  assert.equal(isOwnPreviewScript(previewScript({ path: "/workbench/editor-pane.js", invoker: "TEXTAREA#block-text.oninput" })), false);
  assert.equal(isOwnPreviewScript(previewScript({ path: "/workbench/application.js", invoker: "BUTTON#start.onclick" })), false);
  assert.equal(isOwnPreviewScript(previewScript({ path: "/capture/input.js" })), false);
  assert.equal(isOwnPreviewScript(previewScript({ path: "/vendor/third-party.js", invoker: "FrameRequestCallback" })), false);
  assert.equal(isOwnPreviewScript(previewScript({ path: null })), false);
  assert.equal(fromIntervals, partitionPreviewScripts);
});

test("charges the whole reported preview interval inside the edit window", () => {
  const animations = [frame([previewScript({ start: 1010, duration: 40 })])];
  const windows = [{ id: 1, start: 1000, end: 1100 }];
  const result = partitionPreviewScripts(animations, windows);
  assert.equal(result.accounts.get(1), 40);
  assert.equal(result.total, 40);
  assert.equal(result.evidence.length, 1);
  assert.equal(result.details.get(1)[0].charged, 40);
});

test("clips preview time to both edit-window boundaries and drops outside parts", () => {
  const animations = [frame([previewScript({ start: 1050, duration: 150 })])];
  const windows = [{ id: 1, start: 1000, end: 1100 }];
  const result = partitionPreviewScripts(animations, windows);
  assert.equal(result.accounts.get(1), 50);
  assert.equal(result.details.get(1)[0].clipStart, 1050);
  assert.equal(result.details.get(1)[0].clipEnd, 1100);

  const outside = partitionPreviewScripts(
    [frame([previewScript({ start: 2000, duration: 50 })])],
    [{ id: 9, start: 100, end: 200 }]
  );
  assert.equal(outside.accounts.get(9), 0);
  assert.deepEqual(outside.details.get(9), []);
  assert.equal(outside.total, 0);

  // Interval starting before the window and ending inside keeps the tail.
  const head = partitionPreviewScripts(
    [frame([previewScript({ start: 900, duration: 150 })])],
    [{ id: 2, start: 1000, end: 1100 }]
  );
  assert.equal(head.accounts.get(2), 50);
});

test("overlapping or duplicate preview intervals are unioned, never double counted", () => {
  const windows = [{ id: 1, start: 900, end: 1300 }];
  const duplicate = partitionPreviewScripts([frame([
    previewScript({ start: 1010, duration: 40 }),
    previewScript({ start: 1010, duration: 40 })
  ])], windows);
  assert.equal(duplicate.accounts.get(1), 40);
  assert.equal(duplicate.total, 40);

  const overlapping = partitionPreviewScripts([frame([
    previewScript({ start: 1000, duration: 40 }),
    previewScript({ start: 1030, duration: 40 })
  ])], windows);
  assert.equal(overlapping.accounts.get(1), 70);
  assert.equal(overlapping.total, 70);

  // Touching intervals coalesce into one continuous span as well.
  const touching = partitionPreviewScripts([frame([
    previewScript({ start: 1000, duration: 30 }),
    previewScript({ start: 1030, duration: 20 })
  ])], windows);
  assert.equal(touching.accounts.get(1), 50);
});

test("a span shared by two edit windows is attributed per window but unioned once globally", () => {
  const animations = [frame([previewScript({ start: 140, duration: 70 })])];
  const windows = [
    { id: 1, start: 100, end: 200 },
    { id: 2, start: 150, end: 250 }
  ];
  const result = partitionPreviewScripts(animations, windows);
  assert.equal(result.accounts.get(1), 60); // [140, 200]
  assert.equal(result.accounts.get(2), 60); // [150, 210]
  assert.equal(result.total, 70); // union [140, 210]
});

test("invalid script evidence is ignored without producing negative time", () => {
  assert.deepEqual(scriptExecutionInterval({ start: 1, duration: 2 }), { start: 1, end: 3 });
  assert.equal(scriptExecutionInterval({ start: "nope", duration: 2 }), null);
  assert.equal(scriptExecutionInterval({ start: 1, duration: -1 }), null);
  const result = partitionPreviewScripts(
    [frame([{ start: NaN, duration: 10, path: "/capture/frames.js" }])],
    [{ id: 1, start: 0, end: 100 }]
  );
  assert.equal(result.accounts.get(1), 0);
});

function sealedRun(scriptRecords, { loafCapability = true } = {}) {
  return {
    version: 1,
    id: "preview-budget",
    label: "Preview proof",
    state: "sealed",
    documentId: "draft",
    firstRevision: 0,
    lastRevision: 1,
    origin: 0,
    start: 100,
    end: 500,
    capabilities: { event: true, longtask: true, "long-animation-frame": loafCapability },
    omittedNative: 0,
    omittedEdits: 0,
    dropped: {},
    native: [{
      type: "long-animation-frame",
      start: 150,
      duration: 100,
      blocking: 40,
      renderStart: 150,
      styleAndLayoutStart: 190,
      firstUIEventTimestamp: null,
      scripts: scriptRecords
    }],
    operations: [{
      id: 1,
      run: "preview-budget",
      kind: "replace",
      owner: "writing",
      target: "b1",
      touched: ["b1"],
      before: 0,
      after: 1,
      dispatch: 120,
      committed: 130,
      input: { name: "input", trusted: true, time: 110, clock: "dom" },
      receipt: {
        status: "frame", revision: 1, queued: 130, firstFrame: 140,
        renderStart: 150, applied: 190, nextFrame: 200, observed: 210
      }
    }]
  };
}

const draft = { id: "draft", revision: 1 };

test("analyseCapture reports the charged preview peak and evidence per edit", () => {
  const run = sealedRun([previewScript({ start: 150, duration: 40 })]);
  const report = analyseCapture(run);
  assert.equal(report.rows[0].previewScript, 40);
  assert.equal(report.rows[0].preview, 40);
  assert.equal(report.rows[0].previewScripts[0].charged, 40);
  assert.equal(report.owners[0].owner, "writing");
  assert.equal(report.owners[0].previewScript.max, 40);
  assert.equal(report.owners[0].preview.max, 40);
  assert.equal(report.totals.previewScript, 40);
  assert.equal(report.totals.previewScripts, 1);
});

test("capable browser with no reported qualifying frame passes a zero preview budget", () => {
  const run = sealedRun([]);
  const report = analyseCapture(run);
  assert.equal(report.rows[0].previewScript, 0);
  assert.equal(report.totals.previewScript, 0);
  const policy = presetPolicy("editorial");
  policy.owners.writing.previewScript = 0;
  const decision = evaluateBudget(report, policy, draft);
  assert.equal(decision.status, "pass", JSON.stringify(decision.reasons));
});

test("a preview-script peak over the owner limit blocks with the metric evidence", () => {
  const run = sealedRun([previewScript({ start: 150, duration: 40 })]);
  const report = analyseCapture(run);
  const policy = presetPolicy("editorial");
  policy.owners.writing.previewScript = 10;
  const decision = evaluateBudget(report, policy, draft);
  assert.equal(decision.status, "block");
  const finding = decision.reasons.find(item => item.code === "over-budget" && item.metric === "previewScript");
  assert.ok(finding);
  assert.equal(finding.observed, 40);
  assert.equal(finding.limit, 10);
  assert.match(explainReason(finding), /writing own preview-script peak 40\.0 ms exceeds 10 ms/);
});

test("a browser without LoAF script evidence holds for backfill instead of passing", () => {
  const run = sealedRun([previewScript({ start: 150, duration: 40 })], { loafCapability: false });
  const report = analyseCapture(run);
  const decision = evaluateBudget(report, presetPolicy("editorial"), draft);
  assert.equal(decision.status, "hold");
  assert.ok(decision.reasons.some(item => item.code === "missing-preview-evidence"));
  assert.match(explainReason({ code: "missing-preview-evidence" }), /Long Animation Frame script execution/);
});

test("policy carries the preview-script limit in every profile and accepts metric aliases", () => {
  for (const id of ["editorial", "interactive", "rehearsal"]) {
    const policy = presetPolicy(id);
    for (const owner of ["writing", "structure", "history"]) {
      assert.ok(Number.isFinite(policy.owners[owner].previewScript));
      assert.ok(policy.owners[owner].previewScript >= 0);
    }
  }
  const aliased = readPolicy({
    name: "Alias",
    owners: {
      writing: { latency: 1, exclusive: 2, shared: 3, preview: 42, minimum: 0 },
      structure: { latency: 1, exclusive: 2, shared: 3, script: 43, minimum: 0 },
      history: { latency: 1, exclusive: 2, shared: 3, previewScriptTime: 44, minimum: 0 }
    }
  });
  assert.equal(aliased.owners.writing.previewScript, 42);
  assert.equal(aliased.owners.structure.previewScript, 43);
  assert.equal(aliased.owners.history.previewScript, 44);
  assert.throws(() => readPolicy({
    name: "Missing",
    owners: {
      writing: { latency: 1, exclusive: 2, shared: 3, minimum: 0 },
      structure: { latency: 1, exclusive: 2, shared: 3, previewScript: 1, minimum: 0 },
      history: { latency: 1, exclusive: 2, shared: 3, previewScript: 1, minimum: 0 }
    }
  }), /Own preview-script peak/);
});

test("realistic harvested geometry charges the frames.js callback intervals exactly", () => {
  const windows = [
    { id: 1, start: 1539.7, end: 1803.5 },
    { id: 2, start: 1995, end: 2213 },
    { id: 3, start: 2406.3, end: 2633.6 }
  ];
  const animations = [
    frame([previewScript({ start: 1655.1, duration: 59.5 })], { start: 1544.6, duration: 235.9 }),
    frame([previewScript({ start: 2084.1, duration: 51 })], { start: 1999.1, duration: 198.7 }),
    frame([previewScript({ start: 2500.6, duration: 50.1 })], { start: 2408.7, duration: 210.5 })
  ];
  const result = partitionPreviewScripts(animations, windows);
  assert.ok(Math.abs(result.accounts.get(1) - 59.5) < 1e-9);
  assert.ok(Math.abs(result.accounts.get(2) - 51) < 1e-9);
  assert.ok(Math.abs(result.accounts.get(3) - 50.1) < 1e-9);
  assert.ok(Math.abs(result.total - 160.6) < 1e-9);
});
