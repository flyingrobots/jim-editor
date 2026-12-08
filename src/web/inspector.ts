import type { EchoInspection, EchoInspector } from '../adapters/web/echo-wasm-host.js';
import type { EchoEditCommitted, EchoEditRefusal } from '../ports/echo-edit-api.js';

const SHORT_HASH = 8;
const REPLAY_ROWS = 12;

const short = (hash: string): string => hash.slice(0, SHORT_HASH);

function line(tag: keyof HTMLElementTagNameMap, text: string, className?: string): HTMLElement {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

function replayRow(entry: EchoEditCommitted): HTMLElement {
  const { receipt } = entry;
  const edit = `bytes ${entry.start}..${entry.end}, ${entry.inserted} inserted`;
  const roots = `state ${short(receipt.stateRootBefore)} to ${short(receipt.stateRootAfter)}`;
  return line('li', `tick ${receipt.worldlineTickAfter}: commit ${short(receipt.commitId)}, ${edit}, ${roots}`);
}

function refusalRow(refusal: EchoEditRefusal): HTMLElement {
  return line('li', `${refusal.kind}: ${refusal.message}`);
}

function section(title: string, rows: readonly HTMLElement[], empty: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.append(line('h3', title));
  if (rows.length === 0) {
    wrap.append(line('p', empty, 'muted'));
    return wrap;
  }
  const list = document.createElement('ul');
  list.append(...rows);
  wrap.append(list);
  return wrap;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.addEventListener('click', onClick);
  return el;
}

function head(snapshot: EchoInspection): HTMLElement {
  const { basis, history } = snapshot;
  return line('p', `Head: tick ${basis.worldlineTick}, text digest ${short(basis.digest)}. Commits Echo reports: ${history.length}.`);
}

/** Re-renders the read-only inspector from what Echo reports now. */
export async function renderInspector(container: HTMLElement, inspector: EchoInspector): Promise<void> {
  const snapshot = await inspector.snapshot();
  if (!snapshot) return;
  const again = () => void renderInspector(container, inspector);
  const probes = document.createElement('div');
  probes.className = 'controls';
  probes.append(
    button('Propose on an older basis', () => void inspector.probeStaleBasis().then(again)),
    button('Propose on a basis Echo never saw', () => void inspector.probeUnknownBasis().then(again)),
  );
  container.replaceChildren(
    line('h2', 'Echo inspector'),
    head(snapshot),
    section('Replay: commits, oldest first', snapshot.history.slice(-REPLAY_ROWS).map(replayRow), 'No commits yet. Edit the buffer.'),
    section('Refusals Echo returned', snapshot.refusals.map(refusalRow), 'None yet. Use the buttons below.'),
    probes,
  );
}
