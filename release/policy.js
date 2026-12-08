const ownerNames = ["writing", "structure", "history"];
const limitFields = ["latency", "exclusive", "shared", "previewScript"];
const fieldNames = [...limitFields, "minimum"];

// Accept the metric under the names used by earlier/alternative evidence
// shapes; every policy is normalized to the canonical previewScript field.
const fieldAliases = {
  previewScript: ["preview", "script", "previewTime", "previewScriptTime"]
};

export const policyFields = Object.freeze({
  latency: "End-to-end p95 (ms)",
  exclusive: "Exclusive long-task peak (ms)",
  shared: "Shared long-task exposure peak (ms)",
  previewScript: "Own preview-script peak (ms)",
  minimum: "Minimum completed edits"
});

const profiles = {
  editorial: {
    name: "Editorial review",
    writing: [180, 100, 120, 120, 1],
    structure: [240, 150, 150, 120, 0],
    history: [180, 100, 120, 120, 0]
  },
  interactive: {
    name: "Interactive release",
    writing: [100, 50, 65, 80, 2],
    structure: [150, 90, 85, 80, 1],
    history: [100, 50, 65, 80, 1]
  },
  rehearsal: {
    name: "Capture rehearsal",
    writing: [1500, 1200, 1200, 1200, 1],
    structure: [1500, 1200, 1200, 1200, 0],
    history: [1500, 1200, 1200, 1200, 0]
  }
};

export function profileNames() {
  return Object.entries(profiles).map(([id, value]) => ({ id, name: value.name }));
}

export function presetPolicy(id) {
  if (!Object.hasOwn(profiles, id)) {
    throw new RangeError("Unknown budget profile");
  }
  const preset = profiles[id];
  const owners = {};
  for (const owner of ownerNames) {
    owners[owner] = Object.fromEntries(fieldNames.map((field, index) => {
      return [field, preset[owner][index]];
    }));
  }
  return readPolicy({ name: preset.name, owners });
}

function readLimit(value, field) {
  const upper = field === "minimum" ? 4000 : 60000;
  if (!Number.isFinite(value) || value < 0 || value > upper) {
    throw new RangeError("Out-of-range " + policyFields[field]);
  }
  if (field === "minimum" && !Number.isInteger(value)) {
    throw new RangeError("Sample count must be a whole number");
  }
  return value;
}

function readField(limits, field) {
  // Aliases are checked first so a policy shaped with the metric's short
  // name (for example `preview`) is honored; canonical policies only carry
  // the canonical field and fall through to it.
  for (const key of [...(fieldAliases[field] ?? []), field]) {
    if (limits[key] !== undefined) {
      return limits[key];
    }
  }
  return undefined;
}

export function readPolicy(input) {
  if (typeof input?.name !== "string" || !input.name.trim()) {
    throw new TypeError("A named budget is required");
  }
  const owners = {};
  for (const owner of ownerNames) {
    const limits = input.owners?.[owner];
    if (!limits) {
      throw new TypeError("Budget missing for " + owner);
    }
    const checked = {};
    for (const field of fieldNames) {
      checked[field] = readLimit(readField(limits, field), field);
    }
    owners[owner] = checked;
  }
  return { name: input.name.trim().slice(0, 80), owners };
}
