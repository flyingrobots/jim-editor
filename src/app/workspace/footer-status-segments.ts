import { sourceLanguageForPath } from '../../domain/source-language.js';
import type { WorkspaceModel } from './model.js';
import { WorkspaceTextAuthorityKinds } from './workspace-text-authority.js';

const KEYS = Object.freeze({
  Wordmark: 'footer.status.wordmark',
  BadgeEcho: 'footer.status.badge_echo',
  BadgePreview: 'footer.status.badge_preview',
  Position: 'footer.status.position',
  Encoding: 'footer.status.encoding',
  LanguagePlain: 'footer.status.language_plain',
  AuthorityLocal: 'footer.status.authority_local',
  AuthorityEcho: 'footer.status.authority_echo',
  AuthorityEchoTick: 'footer.status.authority_echo_tick',
} as const);
const SEGMENT_SEPARATOR = '  ';
const ONE_BASED = 1;
const FRONTIER_SEPARATOR = ':';
const NOT_FOUND = -1;

/**
 * The status line every Jim shows, native and web: the wordmark, the authority
 * badge, the cursor position, the encoding, the language and the authority
 * state. Position, encoding and language need an open file.
 */
export function footerStatusLine(model: WorkspaceModel): string {
  const t = model.i18n;
  const echo = model.echoBacked === true;
  const editor = model.editor;
  const segments = [
    t.t(KEYS.Wordmark),
    t.t(echo ? KEYS.BadgeEcho : KEYS.BadgePreview),
    ...(editor == null ? [] : [
      t.t(KEYS.Position, { line: editor.cursorRow + ONE_BASED, column: editor.cursorCol + ONE_BASED }),
      t.t(KEYS.Encoding),
      sourceLanguageForPath(editor.path) ?? t.t(KEYS.LanguagePlain),
    ]),
    authorityState(model),
  ];
  return segments.join(SEGMENT_SEPARATOR);
}

function authorityState(model: WorkspaceModel): string {
  const t = model.i18n;
  if (model.echoBacked !== true) return t.t(KEYS.AuthorityLocal);
  const tick = observedWorldlineTick(model);
  return tick === undefined ? t.t(KEYS.AuthorityEcho) : t.t(KEYS.AuthorityEchoTick, { tick });
}

/**
 * The worldline tick of the host's last reading, which the adapter writes as
 * `<worldline>:<tick>` into the reading's frontier reference.
 */
function observedWorldlineTick(model: WorkspaceModel): number | undefined {
  const authority = model.textAuthority;
  const ref = authority.kind === WorkspaceTextAuthorityKinds.Opened
    ? authority.cache?.materialization.key.basis.requestFrontierRef
    : undefined;
  if (ref === undefined) return undefined;
  const tick = Number(ref.slice(ref.lastIndexOf(FRONTIER_SEPARATOR) + ONE_BASED));
  return ref.lastIndexOf(FRONTIER_SEPARATOR) !== NOT_FOUND && Number.isSafeInteger(tick) && tick >= 0
    ? tick
    : undefined;
}
