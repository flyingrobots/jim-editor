/**
 * The demo page's modal-editing tutorial. Pure logic: the page feeds it the
 * keys the learner presses, the buffer text the editor reports and the save
 * callback; each step completes only when the real keystrokes and edit happened.
 */

const KEY_DOWN = 'j';
const KEY_WORD = 'w';
const KEY_LAST_LINE = 'G';
const KEY_DELETE = 'd';
const KEY_INSERT = 'i';
const KEY_ESCAPE = 'Escape';
const MOVE_DOWN_COUNT = 3;
const WORD_COUNT = 2;

export interface TutorialObservation {
  /** DOM key names pressed since the step began. */
  readonly keys: readonly string[];
  /** Buffer text when the step began. */
  readonly baseline: string;
  /** Latest buffer text reported by the editor. */
  readonly text: string;
  readonly saved: boolean;
}

export interface TutorialStep {
  readonly id: string;
  readonly title: string;
  readonly instruction: string;
  readonly isDone: (observation: TutorialObservation) => boolean;
}

export interface TutorialState {
  readonly index: number;
  readonly done: boolean;
  readonly step: TutorialStep | undefined;
}

const count = (keys: readonly string[], wanted: string): number => keys.filter((k) => k === wanted).length;

function hasSequence(keys: readonly string[], first: string, second: string): boolean {
  return keys.some((k, i) => k === first && keys[i + 1] === second);
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = Object.freeze([
  {
    id: 'move',
    title: 'Move',
    instruction: 'You start in normal mode, where keys are commands. Press j three times to move down.',
    isDone: (o) => count(o.keys, KEY_DOWN) >= MOVE_DOWN_COUNT,
  },
  {
    id: 'words',
    title: 'Jump by word',
    instruction: 'Press w twice to jump forward word by word.',
    isDone: (o) => count(o.keys, KEY_WORD) >= WORD_COUNT,
  },
  {
    id: 'last-line',
    title: 'Jump to the end',
    instruction: 'Press shift+g (G) to jump to the last line.',
    isDone: (o) => o.keys.includes(KEY_LAST_LINE),
  },
  {
    id: 'delete-word',
    title: 'Delete a word',
    instruction: 'Press d then w (dw) to delete from the cursor to the next word.',
    isDone: (o) => hasSequence(o.keys, KEY_DELETE, KEY_WORD) && o.text.length < o.baseline.length,
  },
  {
    id: 'insert',
    title: 'Insert text',
    instruction: 'Press i to start inserting, type a few letters, then press Escape to return to normal mode.',
    isDone: (o) => {
      const at = o.keys.indexOf(KEY_INSERT);
      return at >= 0 && o.keys.indexOf(KEY_ESCAPE, at) > at && o.text !== o.baseline;
    },
  },
  {
    id: 'save',
    title: 'Save',
    instruction: 'Press ctrl+s to save into this tab. Nothing is sent to a server.',
    isDone: (o) => o.saved,
  },
]);

export interface Tutorial {
  state(): TutorialState;
  observeKey(key: string): void;
  observeText(text: string): void;
  observeSave(): void;
  skip(): void;
  reset(): void;
  onAdvance(listener: (step: TutorialStep) => void): void;
}

export function createTutorial(steps: readonly TutorialStep[], initialText: string): Tutorial {
  let index = 0;
  let keys: string[] = [];
  let baseline = initialText;
  let text = initialText;
  let saved = false;
  const listeners: Array<(step: TutorialStep) => void> = [];

  const begin = (next: number): void => {
    index = next;
    keys = [];
    baseline = text;
    saved = false;
  };
  const advance = (): void => {
    const finished = steps[index];
    begin(index + 1);
    if (finished) for (const listener of listeners) listener(finished);
  };
  const check = (): void => {
    const step = steps[index];
    if (step?.isDone({ keys, baseline, text, saved })) advance();
  };

  return {
    state: () => ({ index, done: index >= steps.length, step: steps[index] }),
    observeKey(key) {
      keys.push(key);
      check();
    },
    observeText(next) {
      text = next;
      check();
    },
    observeSave() {
      saved = true;
      check();
    },
    skip() {
      if (index < steps.length) begin(index + 1);
    },
    reset() {
      begin(0);
    },
    onAdvance(listener) {
      listeners.push(listener);
    },
  };
}
