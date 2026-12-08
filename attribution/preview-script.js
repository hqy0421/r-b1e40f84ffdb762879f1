import { coalesce, intersect } from "./intervals.js";

/**
 * Long Animation Frame script evidence for the workbench's own body
 * preview pipeline.
 *
 * The live proof is rendered by ManuscriptPreview in workbench/preview.js,
 * but Chrome attributes the synchronous requestAnimationFrame callback that
 * runs that render to capture/frames.js (PreviewFrames.schedule). The reported
 * script interval brackets the whole preview application, so both module
 * paths are accepted as the owned preview-script evidence.
 */
export const PREVIEW_SCRIPT_PATHS = Object.freeze([
  "/capture/frames.js",
  "/workbench/preview.js"
]);

const PREVIEW_FILE_NAMES = new Set(["preview.js"]);

export function scriptPath(script) {
  if (!script || typeof script !== "object") {
    return null;
  }
  if (typeof script.path === "string" && script.path.trim()) {
    return script.path;
  }
  if (typeof script.sourceURL === "string" && script.sourceURL.trim()) {
    try {
      return new URL(script.sourceURL).pathname;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a normalized LoAF script record is the app's own body-preview
 * script. Scripts from other handlers (editor input, toolbar clicks) and from
 * third-party sources never match.
 */
export function isOwnPreviewScript(script) {
  const path = scriptPath(script);
  if (!path) {
    return false;
  }
  if (PREVIEW_SCRIPT_PATHS.some(suffix => path.endsWith(suffix))) {
    return true;
  }
  const fileName = path.slice(path.lastIndexOf("/") + 1);
  return PREVIEW_FILE_NAMES.has(fileName);
}

// Compatibility alias for callers that name the predicate after the metric.
export const isPreviewScript = isOwnPreviewScript;

/**
 * The execution interval represented by a browser script record. The budget
 * follows the evidence the browser actually reports: the PerformanceEntry
 * interval [startTime, startTime + duration].
 */
export function scriptExecutionInterval(script) {
  const start = Number(script?.start);
  const duration = Number(script?.duration);
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration < 0) {
    return null;
  }
  return { start, end: start + duration };
}

function scriptEvidence(script, interval) {
  const executionStart = Number(script.executionStart);
  return {
    start: interval.start,
    end: interval.end,
    duration: Number(script.duration),
    executionStart: Number.isFinite(executionStart) ? executionStart : null,
    path: scriptPath(script),
    invoker: typeof script.invoker === "string" ? script.invoker : "",
    functionName: typeof script.functionName === "string" ? script.functionName : ""
  };
}

/**
 * Charge the owned preview-script execution inside each edit window.
 *
 * For every matching script interval the part outside the window is removed
 * with an intersection. The clipped intervals of one window are then merged
 * into a union, so repeated or overlapping coverage (duplicate evidence,
 * nested attribution, several records covering the same execution) is
 * counted once. The global `total` unions every clipped span across all
 * windows so a shared span is also reported once.
 *
 * Returns:
 *   accounts: Map<windowId, chargedMilliseconds>
 *   details:  Map<windowId, evidence rows with clipStart/clipEnd/charged>
 *   evidence: every matching script record seen
 *   total:    unique preview-script milliseconds inside any edit window
 */
export function partitionPreviewScripts(animations, windows, options = {}) {
  const matches = options.match ?? isOwnPreviewScript;
  const accounts = new Map();
  const details = new Map();
  for (const window of windows ?? []) {
    accounts.set(window.id, 0);
    details.set(window.id, []);
  }

  const evidence = [];
  const covered = [];

  for (const frame of animations ?? []) {
    for (const script of frame?.scripts ?? []) {
      if (!matches(script, frame)) {
        continue;
      }
      const interval = scriptExecutionInterval(script);
      if (!interval) {
        continue;
      }
      const record = scriptEvidence(script, interval);
      evidence.push(record);
      for (const window of windows ?? []) {
        const clip = intersect(interval, window);
        if (!clip) {
          continue;
        }
        const charged = clip.end - clip.start;
        details.get(window.id).push({
          ...record,
          clipStart: clip.start,
          clipEnd: clip.end,
          charged
        });
        covered.push(clip);
      }
    }
  }

  for (const window of windows ?? []) {
    const clips = details.get(window.id).map(item => ({
      start: item.clipStart,
      end: item.clipEnd
    }));
    const union = coalesce(clips);
    accounts.set(
      window.id,
      union.reduce((total, span) => total + (span.end - span.start), 0)
    );
  }

  const total = coalesce(covered).reduce(
    (total, span) => total + (span.end - span.start),
    0
  );

  return { accounts, details, evidence, total };
}

// Aliases for the same accounting entry point.
export const attributePreviewScripts = partitionPreviewScripts;
export const chargePreviewScripts = partitionPreviewScripts;
export const previewScriptBudget = partitionPreviewScripts;
export const previewBudget = partitionPreviewScripts;
export const measurePreviewScripts = partitionPreviewScripts;
export const partitionPreviewScript = partitionPreviewScripts;

// Predicate aliases.
export const matchPreviewScript = isOwnPreviewScript;
export const isPreviewScriptRecord = isOwnPreviewScript;

/**
 * Convenience view: window id -> charged preview-script milliseconds.
 */
export function previewScriptCharges(animations, windows, options) {
  return partitionPreviewScripts(animations, windows, options).accounts;
}
