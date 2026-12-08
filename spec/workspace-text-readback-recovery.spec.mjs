import assert from "node:assert/strict";
import test from "node:test";
import { createNotificationState } from "@flyingrobots/bijou-tui";
import {
  fixtureProjectionBasis,
  fixtureTextWindowMaterialization,
  importDist,
  mockDeps,
  mockRuntime,
} from "./workspace-helpers.mjs";

test("an admitted edit whose read-back fails recovers the head from its receipt", async () => {
  const [viewerKey, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const inserts = [];
  const observed = [];
  let readBackFailures = 1;
  const productionTextSession = {
    insertText: async (request) => {
      inserts.push(request);
      return appliedTextOutcome(`receipt:${inserts.length}`, "aXbc");
    },
    observeWindow: async (request) => {
      observed.push(request);
      if (readBackFailures > 0) {
        readBackFailures -= 1;
        return {
          kind: "obstructed",
          obstruction: {
            issue: { message: "read-back failed", level: "error", source: "command", atMs: 12 },
          },
        };
      }
      return {
        kind: "observed",
        observed: {
          value: textWindowReading({
            readingId: `reading:${observed.length}`,
            lines: ["aXbc"],
            textBasis: { basisHeadId: request.basisHeadId, byteRange: request.byteRange },
          }),
        },
      };
    },
    observeCausalLineDiff: async (request) => ({
      kind: "causal-line-diff-observed",
      reading: {
        worldlineId: "fixture:worldline",
        basisHeadId: request.basisHeadId,
        nextHeadId: request.nextHeadId,
        insertedLineCount: 0,
        deletedLineCount: 0,
        tickReceiptIds: [],
        rewriteIds: [],
        diffIds: [],
        markers: [],
        deletions: [],
        observerVersion: "test-fixture",
      },
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const model = textWorkspaceModel(modeModule, authority, profile, {
    mode: modeModule.EditorModes.Insert,
    lines: ["abc"],
    cursorCol: 1,
  });
  const key = { key: "X", ctrl: false, alt: false, shift: true };

  const [pending, editCommands] = viewerKey.updateViewerFromKey(
    key, model, mockDeps().sourceHighlighter, productionTextSession,
  );
  const [afterFailure, recoveryCommands] = runtime.update(await editCommands[0](), pending);
  assert.equal(afterFailure.textAuthority.lastObstruction.message, "read-back failed");
  const recoveryMessages = [];
  for (const command of recoveryCommands) {
    const message = await command();
    if (message?.type === "text-read-result") {
      recoveryMessages.push(message);
    }
  }
  assert.equal(recoveryMessages.length, 1);
  assert.equal(observed.at(-1).basisHeadId, "fixture:head:receipt:1");
  const [recovered] = runtime.update(recoveryMessages[0], afterFailure);

  const [, nextCommands] = viewerKey.updateViewerFromKey(
    key, recovered, mockDeps().sourceHighlighter, productionTextSession,
  );
  await nextCommands[0]();
  assert.equal(inserts.length, 2);
  assert.equal(inserts[1].basisHeadId, "fixture:head:receipt:1");
});

test("a second read-back failure still leaves the editor able to re-read before editing", async () => {
  const [viewerKey, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const inserts = [];
  const observed = [];
  let readBackFailures = 2;
  const productionTextSession = {
    insertText: async (request) => {
      inserts.push(request);
      return appliedTextOutcome(`receipt:${inserts.length}`, "aXbc");
    },
    observeWindow: async (request) => {
      observed.push(request);
      if (readBackFailures > 0) {
        readBackFailures -= 1;
        return {
          kind: "obstructed",
          obstruction: {
            issue: { message: "read-back failed", level: "error", source: "command", atMs: 12 },
          },
        };
      }
      return {
        kind: "observed",
        observed: {
          value: textWindowReading({
            readingId: `reading:${observed.length}`,
            lines: ["aXbc"],
            textBasis: { basisHeadId: request.basisHeadId, byteRange: request.byteRange },
          }),
        },
      };
    },
    observeCausalLineDiff: async () => {
      throw new Error("no line diff expected");
    },
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const model = textWorkspaceModel(modeModule, authority, profile, {
    mode: modeModule.EditorModes.Insert,
    lines: ["abc"],
    cursorCol: 1,
  });
  const key = { key: "X", ctrl: false, alt: false, shift: true };
  const [pending, editCommands] = viewerKey.updateViewerFromKey(
    key, model, mockDeps().sourceHighlighter, productionTextSession,
  );
  const [afterFailure, recoveryCommands] = runtime.update(await editCommands[0](), pending);
  for (const command of recoveryCommands) {
    const message = await command();
    if (message?.type === "text-read-result") {
      runtime.update(message, afterFailure);
    }
  }
  assert.equal(readBackFailures, 0);
  // The recovery read failed too; the next keystroke re-reads at the admitted head instead of editing at the old one.
  const [, rereadCommands] = viewerKey.updateViewerFromKey(
    key, afterFailure, mockDeps().sourceHighlighter, productionTextSession,
  );
  const reread = await rereadCommands[0]();
  assert.equal(reread.type, "text-read-result");
  assert.equal(inserts.length, 1);
  assert.equal(observed.at(-1).basisHeadId, "fixture:head:receipt:1");
});

function textWorkspaceModel(modeModule, authority, profile, editorOverrides) {
  return {
    editor: {
      path: "/repo/notes.txt",
      lines: ["abc"],
      cursorRow: 0,
      cursorCol: 0,
      scrollRow: 0,
      scrollCol: 0,
      dirty: false,
      readOnly: false,
      mode: modeModule.EditorModes.Normal,
      ...editorOverrides,
    },
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: false, importHeadId: "head:test",
      cache: workspaceReadingCache({
        bufferId: "buffer:notes",
        readingId: "reading:initial",
        lines: ["abc"],
      }),
    }),
    textRuntimeProfile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
    textRequestId: 0,
    time: 12,
    focusPane: "editor",
    fileDrawerOpen: false,
    graftDrawerOpen: false,
    graftInfo: undefined,
    graftLoading: false,
    graftRequestId: 0,
    graftSelectedIndex: 0,
    sourceHighlight: undefined,
    sourceHighlightLoading: false,
    sourceHighlightRequestId: 0,
    columns: 80,
    rows: 24,
    viewMode: "source",
    notifications: createNotificationState(),
    notificationLoopActive: false,
    workspaceRoot: "/repo",
    cwd: "/repo",
    entries: [],
    selectedIndex: 0,
  };
}

function workspaceReadingCache(overrides = {}) {
  const lines = overrides.lines ?? ["abc"];
  const startLine = overrides.startLine ?? 0;
  const returnedLineCount = overrides.returnedLineCount ?? lines.length;
  const totalLineCount = overrides.totalLineCount ?? lines.length;
  const truncated = overrides.truncated ?? false;
  const hasMoreBefore = overrides.hasMoreBefore ?? startLine > 0;
  const hasMoreAfter = overrides.hasMoreAfter ?? startLine + returnedLineCount < totalLineCount;
  const coverage = overrides.coverage
    ?? (
      startLine === 0 &&
      hasMoreBefore !== true &&
      hasMoreAfter !== true &&
      truncated !== true &&
      returnedLineCount === totalLineCount
        ? "full"
        : "window"
    );
  const projectionText = lines.join("\n");
  const textBasis = testTextBasis(projectionText);
  const readingId = overrides.readingId ?? "reading:test";
  const projection = fixtureProjectionBasis({
    basisHeadId: textBasis.basisHeadId,
    byteRange: { startByte: 0, endByte: Buffer.byteLength(projectionText, "utf8") },
    text: projectionText,
    support: [],
  }, totalLineCount);
  return {
    bufferId: "buffer:notes",
    readingId,
    textBasis,
    projection,
    materialization: fixtureTextWindowMaterialization(projection, readingId),
    lines,
    coverage,
    lineCount: totalLineCount,
    startLine,
    returnedLineCount,
    totalLineCount,
    hasMoreBefore,
    hasMoreAfter,
    cursorLine: startLine,
    viewportLineCount: 24,
    truncated,
    ...overrides,
  };
}

function textWindowReading(options) {
  const startLine = options.startLine ?? 0;
  const lines = options.lines ?? ["abc"];
  const totalLineCount = options.totalLineCount ?? lines.length;
  const projectionText = lines.join("\n");
  const textBasis = options.textBasis ?? testTextBasis(projectionText);
  const readingId = options.readingId ?? "reading:test";
  const projection = fixtureProjectionBasis({
    basisHeadId: textBasis.basisHeadId,
    byteRange: { startByte: 0, endByte: Buffer.byteLength(projectionText, "utf8") },
    text: projectionText,
    support: [],
  }, totalLineCount);
  return {
    readingId,
    textBasis,
    projection,
    materialization: fixtureTextWindowMaterialization(projection, readingId),
    lines: lines.map((text, index) => ({
      lineNumber: startLine + index,
      startByte: byteOffsetAtLine(lines, index),
      endByte: byteOffsetAtLine(lines, index) + text.length,
      text,
    })),
    startLine,
    lineCount: lines.length,
    totalLineCount,
    hasMoreBefore: startLine > 0,
    hasMoreAfter: startLine + lines.length < totalLineCount,
    cursorLine: startLine,
    viewportLineCount: lines.length,
    truncated: false,
  };
}

function appliedTextOutcome(receiptId, text) {
  const nextHeadId = `fixture:head:${receiptId}`;
  return {
    kind: "applied",
    result: {
      receiptId,
      textBasis: { ...testTextBasis(text), basisHeadId: nextHeadId },
      causalTransition: {
        admittedTickId: `fixture:tick:${receiptId}`,
        nextHeadId,
      },
    },
  };
}

function testTextBasis(text) {
  return {
    basisHeadId: "head:test",
    byteRange: {
      startByte: { kind: "utf8-byte-offset", value: 0 },
      endByte: { kind: "utf8-byte-offset", value: Buffer.byteLength(text, "utf8") },
    },
  };
}

function byteOffsetAtLine(lines, targetLine) {
  let offset = 0;
  for (let line = 0; line < targetLine; line += 1) {
    offset += (lines[line] ?? "").length + 1;
  }
  return offset;
}
