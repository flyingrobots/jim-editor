import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BijouI18nAdapter } from '../dist/adapters/bijou-i18n-adapter.js';
import { createWebEchoHost } from '../dist/adapters/web/web-echo-host.js';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { EchoReceiptLogEntryKinds, EchoRefusalIssuers } from '../dist/ports/echo-receipt-log.js';
import { workspaceCommandDescriptors, workspaceCommandHelpLines } from '../dist/app/workspace/workspace-command-catalog.js';
import { commandLineInputInvalid } from '../dist/app/workspace/command-line-validation.js';
import { jimRuntime, pressAll, runCommand, startedModel } from './support/jim-runtime-driver.mjs';

const PROBE_COMMANDS = ['receipts', 'try-stale', 'try-unknown'];
// The inline panel is 74 columns wide at most; its border and padding leave this many for a row.
const PANEL_ROW_COLUMNS = 70;
const OPEN = { bufferKey: 'k', initialText: 'abc', projectionPath: '/p', hostBasis: { kind: 'missing' } };
// Phrases that hand a refusal to Echo unconditionally.
const ECHO_OVERCLAIM = /probe echo|ask echo|echo's answer|echo has returned|echo returned|shows? it refusing|refus\w* (?:by|from) echo/i;

describe('help text does not attribute host refusals to Echo (#669)', () => {
  const i18n = new BijouI18nAdapter();
  for (const name of PROBE_COMMANDS) {
    it(`:${name} help and detail say the host may refuse`, () => {
      const descriptor = workspaceCommandDescriptors().find((d) => d.name === name);
      const text = [i18n.t(descriptor.detailKey), descriptor.detail, ...workspaceCommandHelpLines(name)].join('\n');
      assert.doesNotMatch(text, ECHO_OVERCLAIM);
      assert.match(text, /host/i);
    });
  }

  it('keeps every locale free of the overclaim', () => {
    const catalog = JSON.parse(readFileSync(new URL('../translations.json', import.meta.url), 'utf8'));
    for (const [id, locale] of Object.entries(catalog.locales)) {
      const { commandDetail, hostCommand } = { commandDetail: locale.messages.command?.detail ?? {}, hostCommand: locale.messages.hostCommand };
      const text = [commandDetail.receipts, commandDetail.try_stale, commandDetail.try_unknown, hostCommand.receipts_empty, hostCommand.probe_unknown_title]
        .filter((s) => s !== undefined).join('\n');
      assert.doesNotMatch(text, ECHO_OVERCLAIM, id);
    }
  });

  it('keeps the welcome comment accurate', () => {
    const welcome = readFileSync(new URL('../web-demo/welcome.rs', import.meta.url), 'utf8');
    assert.doesNotMatch(welcome, /show it refusing/);
    assert.match(welcome, /:try-stale and :try-unknown show a refused read/);
  });
});

describe('the receipt log names who refused (#669)', () => {
  it('marks a read refused for its basis as the host, and an edit refusal Echo supplied as Echo', async () => {
    const { host, receiptLog } = withEchoReceiptLog(createWebEchoHost());
    const opened = await host.openBuffer(OPEN);
    await host.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'never-held', startByte: 0, endByte: 1, maxBytes: 8 });
    const echoSide = withEchoReceiptLog({
      ...createWebEchoHost(),
      replaceRange: async () => ({ kind: 'obstructed', code: 'too-large', message: 'too large' }),
    });
    await echoSide.host.replaceRange({ bufferId: 'b', startByte: 0, endByte: 0, insertText: '' });
    assert.deepEqual(receiptLog.entries(), [{ kind: EchoReceiptLogEntryKinds.Refused, code: 'stale-basis', issuer: EchoRefusalIssuers.Host }]);
    assert.deepEqual(echoSide.receiptLog.entries(), [{ kind: EchoReceiptLogEntryKinds.Refused, code: 'too-large', issuer: EchoRefusalIssuers.Echo }]);
  });
});

describe(':receipts is one compact row per receipt (#669)', () => {
  it('shows tick, shortened digest and outcome in one row at the default width', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    model = await runCommand(runtime, model, 'try-stale');
    model = await runCommand(runtime, model, 'receipts');
    const entries = logged.receiptLog.entries();
    const applied = entries.filter((e) => e.kind === EchoReceiptLogEntryKinds.Applied);
    const rows = model.inlinePanel.message.split('\n');
    assert.equal(rows.length, entries.length, 'one row per receipt');
    for (const row of rows) assert.ok(row.length <= PANEL_ROW_COLUMNS, `${row.length} columns: ${row}`);
    assert.match(rows.find((r) => /applied/.test(r)), /^tick \S+\s+\S+\s+applied$/);
    assert.match(rows.find((r) => /refused/.test(r)), /^refused\s+stale-basis\s+host$/);
    assert.ok(applied.length >= 1);
  });

  it('keeps the full receipt id reachable through :receipts full', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await pressAll(runtime, await startedModel(runtime), ['i', 'x', 'escape']);
    model = await runCommand(runtime, model, 'receipts full');
    const applied = logged.receiptLog.entries().filter((e) => e.kind === EchoReceiptLogEntryKinds.Applied);
    for (const entry of applied) assert.ok(model.inlinePanel.message.includes(entry.receiptId), entry.receiptId);
    assert.equal(commandLineInputInvalid({ active: true, input: 'receipts full' }), false);
    assert.equal(commandLineInputInvalid({ active: true, input: 'receipts all' }), true);
  });
});
