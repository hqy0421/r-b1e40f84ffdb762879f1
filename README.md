# InputSpan

InputSpan records document edits in a local Chromium browser. An editor can inspect which command caused each revision, what main-thread cost it was exposed to, and the browser callbacks that followed the preview update. The release reviewer can issue a JSON edition only after the current revision meets the selected interaction budget.

## Windows setup

Use Node.js 22.13 or later, npm, and an installed Chromium browser. The project has no npm package dependencies. The included lockfile records the package and Node requirement.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Open http://127.0.0.1:4173 in Chrome or Edge. The server listens only on the local loopback interface. Set `PORT` to change the port or `INPUTSPAN_WEB_ROOT=dist` to serve the checked build. Build output contains the local ESM graph, sample manuscripts and an asset manifest with SHA-256 digests.

## Try an editorial recording

1. Open **Field notes** for a small document or **Survey ledger** for a 432-block proof with heavier indexing work. Set **Release profile** to **Capture rehearsal** for this walkthrough.
2. Choose **Start recording**, type a character into the active block, cycle the heading and undo that change. The editor also supports split, join, move and passage search. Use Ctrl+Enter to split and Ctrl+Z or Ctrl+Y to navigate history.
3. Choose **Finish recording**. In **Interaction evidence**, select a command to inspect input delay, handler timing, the following preview callback, and any overlapping task or animation-frame entries. A shared time span can be visible to multiple operations. The total reports its union once.
4. Open **Adjust owner limits** and lower the writing result limit to zero. The budget blocks issuance. Restore a higher limit and choose **Issue edition** to download the current version and its approval. An additional edit makes the old evidence stale.
5. Open a recording from **Local archive** to download the evidence or compare it with a second completed recording. The archive is held in IndexedDB for the loopback origin.

## Preview-script execution budget

Each owner policy also carries an **Own preview-script peak (ms)** limit. The measurement uses the script evidence reported by the Long Animation Frames API (`PerformanceScriptTiming`): the app's own body-preview pipeline is the `requestAnimationFrame` callback in `capture/frames.js` that runs `ManuscriptPreview.apply` (the renderer lives in `workbench/preview.js`). Other scripts in the same frame — editor input handlers, toolbar clicks — and the frame's render/style/layout time never count against this limit.

For every edit window the matching script intervals are clipped to that window (time outside the window is not charged) and overlapping or duplicate intervals are merged into a union, so repeated coverage is counted once. The owner metric is the largest charged preview-script time across that owner's confirmed edits; the evidence pane lists every contributing script with its clipped amount, and the audit totals report the union across all windows. If the browser does not support Long Animation Frame script evidence, the decision stays on **hold** so the recording can be backfilled in a Chromium browser. A capable browser that reports no qualifying long frame (or no matching preview script) measures zero and can pass a zero limit.

## Run the native checks

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run test:browser
```

The browser test launches a real installed Chromium in a fresh profile and sends keyboard and pointer input through the local DevTools protocol. It opens the built app on an ephemeral loopback port and applies 4× CPU throttling to make long-task observation reproducible. Set `CHROME_PATH` for a nonstandard installation. The default evidence path is `.inputspan-run/browser-evidence.json`. Set `INPUTSPAN_EVIDENCE` to select its output path.

The preview observation uses a second `requestAnimationFrame` callback after applying the DOM update. It is a presentability proxy, with elapsed values that depend on the current system. Chromium Event Timing can omit short events and quantizes eligible durations. Long Tasks omits tasks below its reporting threshold. A missing short record does not imply zero work. The signed-off edition includes SHA-256 content and evidence fingerprints for local inspection.
