import { PICTURE_MODES } from './types';
import type { PictureMode, Shortcut, ShortcutStep, ShortcutStepKind } from './types';

export const MAX_SHORTCUTS = 12;
export const MAX_STEPS = 10;
export const MAX_DELAY_SECONDS = 30;
const ID = /^[a-zA-Z0-9._-]{1,128}$/;
export const SHORTCUT_STEP_KINDS: readonly ShortcutStepKind[] = [
  'launch',
  'input',
  'volume',
  'picture',
  'delay',
];

const isPictureMode = (value: unknown): value is PictureMode =>
  typeof value === 'string' && (PICTURE_MODES as readonly string[]).includes(value);

const clampInt = (value: unknown, min: number, max: number): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded < min || rounded > max ? null : rounded;
};

// Validate one step, dropping anything malformed so a corrupt stored shortcut
// can never launch an unexpected action.
function parseStep(raw: unknown): ShortcutStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const step = raw as Record<string, unknown>;
  switch (step.kind) {
    case 'launch':
      return typeof step.appId === 'string' && ID.test(step.appId)
        ? { kind: 'launch', appId: step.appId }
        : null;
    case 'input':
      return typeof step.inputId === 'string' && ID.test(step.inputId)
        ? { kind: 'input', inputId: step.inputId }
        : null;
    case 'volume': {
      const value = clampInt(step.value, 0, 100);
      return value === null ? null : { kind: 'volume', value };
    }
    case 'picture':
      return isPictureMode(step.mode) ? { kind: 'picture', mode: step.mode } : null;
    case 'delay': {
      const seconds = clampInt(step.seconds, 1, MAX_DELAY_SECONDS);
      return seconds === null ? null : { kind: 'delay', seconds };
    }
    default:
      return null;
  }
}

export function parseShortcuts(raw: unknown): Shortcut[] {
  if (!Array.isArray(raw)) return [];
  const result: Shortcut[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const value = entry as Record<string, unknown>;
    const id = value.id;
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, 40) : '';
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id) || !name) continue;
    const steps = Array.isArray(value.steps)
      ? value.steps.flatMap((step) => parseStep(step) ?? []).slice(0, MAX_STEPS)
      : [];
    if (!steps.length) continue;
    seen.add(id);
    result.push({ id, name, steps });
    if (result.length >= MAX_SHORTCUTS) break;
  }
  return result;
}

export function newShortcutId(): string {
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `sc-${random}`;
}

// A human summary of one step, used in the editor and for accessible labels.
// The caller resolves app/input ids to titles.
export function describeStep(
  step: ShortcutStep,
  names: { app?: (id: string) => string; input?: (id: string) => string },
): string {
  switch (step.kind) {
    case 'launch':
      return `Open ${names.app?.(step.appId) ?? step.appId}`;
    case 'input':
      return `Switch to ${names.input?.(step.inputId) ?? step.inputId}`;
    case 'volume':
      return `Set volume to ${step.value}`;
    case 'picture':
      return `Picture mode: ${step.mode}`;
    case 'delay':
      return `Wait ${step.seconds}s`;
  }
}

export interface ShortcutRunner {
  launch: (id: string) => Promise<void>;
  // Elevated luna call through Homebrew exec, for volume/picture.
  system: (uri: string, payload: Record<string, unknown>) => Promise<void>;
  wait: (ms: number) => Promise<void>;
}

// Run a shortcut's steps in order. The first failing step aborts the run and
// the error is surfaced, so a shortcut never silently half-completes.
export async function runShortcut(shortcut: Shortcut, runner: ShortcutRunner): Promise<void> {
  for (const step of shortcut.steps) {
    switch (step.kind) {
      case 'launch':
        await runner.launch(step.appId);
        break;
      case 'input':
        await runner.launch(step.inputId);
        break;
      case 'volume':
        await runner.system('luna://audio/setVolume', { volume: step.value });
        break;
      case 'picture':
        await runner.system('luna://com.webos.settingsservice/setSystemSettings', {
          category: 'picture',
          settings: { pictureMode: step.mode },
        });
        break;
      case 'delay':
        await runner.wait(step.seconds * 1000);
        break;
    }
  }
}
