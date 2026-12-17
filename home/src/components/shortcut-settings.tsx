import { useState } from 'react';
import { ChevronRight, GripVertical, Minus, Pencil, Plus, Trash2, Zap } from 'lucide-react';
import type {
  PictureMode,
  Shortcut,
  ShortcutStep,
  ShortcutStepKind,
  TVApp,
  TVInput,
} from '../types';
import { PICTURE_MODES } from '../types';
import {
  MAX_DELAY_SECONDS,
  MAX_SHORTCUTS,
  MAX_STEPS,
  SHORTCUT_STEP_KINDS,
  describeStep,
  newShortcutId,
} from '../shortcuts';
import { useTranslation, type MessageKey } from '../i18n';

const stepLabelKey: Record<ShortcutStepKind, MessageKey> = {
  launch: 'stepLaunch',
  input: 'stepInput',
  volume: 'stepVolume',
  picture: 'stepPicture',
  delay: 'stepDelay',
};
const pictureLabelKey: Record<PictureMode, MessageKey> = {
  normal: 'pictureNormal',
  vivid: 'pictureVivid',
  cinema: 'pictureCinema',
  game: 'pictureGame',
  sports: 'pictureSports',
  filmMaker: 'pictureFilmMaker',
  eco: 'pictureEco',
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const cycle = <T,>(list: readonly T[], current: T, direction = 1): T => {
  const index = list.indexOf(current);
  return list[(index + direction + list.length) % list.length] ?? list[0];
};

interface Props {
  shortcuts: Shortcut[];
  apps: TVApp[];
  inputs: TVInput[];
  onUpdate: (shortcuts: Shortcut[]) => void;
}

interface Draft {
  id: string;
  name: string;
  steps: ShortcutStep[];
  existing: boolean;
}

export function ShortcutSettings({ shortcuts, apps, inputs, onUpdate }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);

  const appName = (id: string) => apps.find((app) => app.id === id)?.title ?? id;
  const inputName = (id: string) => inputs.find((input) => input.id === id)?.title ?? id;

  const startNew = () => setDraft({ id: newShortcutId(), name: '', steps: [], existing: false });
  const startEdit = (shortcut: Shortcut) =>
    setDraft({ ...shortcut, steps: [...shortcut.steps], existing: true });

  const save = () => {
    if (!draft) return;
    const name = draft.name.trim().slice(0, 40);
    if (!name || !draft.steps.length) return;
    const entry: Shortcut = { id: draft.id, name, steps: draft.steps };
    onUpdate(
      draft.existing
        ? shortcuts.map((s) => (s.id === draft.id ? entry : s))
        : [...shortcuts, entry],
    );
    setDraft(null);
  };
  const remove = (id: string) => onUpdate(shortcuts.filter((s) => s.id !== id));

  const defaultStep = (kind: ShortcutStepKind): ShortcutStep | null => {
    switch (kind) {
      case 'launch':
        return apps[0] ? { kind, appId: apps[0].id } : null;
      case 'input':
        return inputs[0] ? { kind, inputId: inputs[0].id } : null;
      case 'volume':
        return { kind, value: 10 };
      case 'picture':
        return { kind, mode: 'cinema' };
      case 'delay':
        return { kind, seconds: 3 };
    }
  };
  const addStep = (kind: ShortcutStepKind) =>
    setDraft((current) => {
      if (!current || current.steps.length >= MAX_STEPS) return current;
      const step = defaultStep(kind);
      return step ? { ...current, steps: [...current.steps, step] } : current;
    });
  const updateStep = (index: number, step: ShortcutStep) =>
    setDraft((current) =>
      current
        ? { ...current, steps: current.steps.map((s, i) => (i === index ? step : s)) }
        : current,
    );
  const removeStep = (index: number) =>
    setDraft((current) =>
      current ? { ...current, steps: current.steps.filter((_, i) => i !== index) } : current,
    );
  const moveStep = (index: number, direction: number) =>
    setDraft((current) => {
      if (!current) return current;
      const target = index + direction;
      if (target < 0 || target >= current.steps.length) return current;
      const steps = [...current.steps];
      [steps[index], steps[target]] = [steps[target], steps[index]];
      return { ...current, steps };
    });

  if (!draft) {
    return (
      <section className="settings-content" aria-label={t('manageShortcuts')}>
        <div className="settings-group">
          {shortcuts.length ? (
            shortcuts.map((shortcut) => (
              <div className="setting-row shortcut-setting-row" key={shortcut.id}>
                <Zap aria-hidden="true" />
                <span>
                  <strong>{shortcut.name}</strong>
                  <small>{t('stepCount', { count: shortcut.steps.length })}</small>
                </span>
                <button
                  className="shortcut-row-action"
                  data-focusable={`shortcut-edit-${shortcut.id}`}
                  aria-label={t('editShortcut', { name: shortcut.name })}
                  onClick={() => startEdit(shortcut)}
                >
                  <Pencil size={18} />
                </button>
                <button
                  className="shortcut-row-action shortcut-row-delete"
                  data-focusable={`shortcut-delete-${shortcut.id}`}
                  aria-label={t('deleteShortcut', { name: shortcut.name })}
                  onClick={() => remove(shortcut.id)}
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ))
          ) : (
            <p className="settings-empty">{t('noShortcuts')}</p>
          )}
          <button
            className="setting-row settings-list-item"
            data-focusable="shortcut-add"
            disabled={shortcuts.length >= MAX_SHORTCUTS}
            onClick={startNew}
          >
            <Plus aria-hidden="true" />
            <span>
              <strong>{t('addShortcut')}</strong>
              {shortcuts.length >= MAX_SHORTCUTS ? <small>{t('shortcutLimit')}</small> : null}
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }

  const canSave = draft.name.trim().length > 0 && draft.steps.length > 0;
  return (
    <section className="settings-content shortcut-editor" aria-label={t('newShortcut')}>
      <label className="shortcut-name-field">
        <span>{t('shortcutNameLabel')}</span>
        <input
          type="text"
          maxLength={40}
          data-focusable="shortcut-name"
          value={draft.name}
          placeholder={t('shortcutNamePlaceholder')}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </label>

      <h3 className="shortcut-steps-heading">{t('steps')}</h3>
      {draft.steps.length ? (
        <ol className="shortcut-step-list">
          {draft.steps.map((step, index) => (
            <li className="shortcut-step" key={index}>
              <span className="shortcut-step-kind">
                <GripVertical size={16} aria-hidden="true" />
                {t(stepLabelKey[step.kind])}
              </span>
              <span className="shortcut-step-value">{renderValueControl(step, index)}</span>
              <span className="shortcut-step-actions">
                <button
                  className="shortcut-step-action"
                  data-focusable={`step-up-${index}`}
                  aria-label={t('moveStepUp')}
                  disabled={index === 0}
                  onClick={() => moveStep(index, -1)}
                >
                  ↑
                </button>
                <button
                  className="shortcut-step-action"
                  data-focusable={`step-down-${index}`}
                  aria-label={t('moveStepDown')}
                  disabled={index === draft.steps.length - 1}
                  onClick={() => moveStep(index, 1)}
                >
                  ↓
                </button>
                <button
                  className="shortcut-step-action shortcut-step-remove"
                  data-focusable={`step-remove-${index}`}
                  aria-label={t('removeStep')}
                  onClick={() => removeStep(index)}
                >
                  <Trash2 size={16} />
                </button>
              </span>
              <span className="sr-only">
                {describeStep(step, { app: appName, input: inputName })}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="settings-empty">{t('noSteps')}</p>
      )}

      <div className="shortcut-add-steps" role="group" aria-label={t('addStep')}>
        {SHORTCUT_STEP_KINDS.map((kind) => (
          <button
            key={kind}
            className="chip-button"
            data-focusable={`add-step-${kind}`}
            disabled={
              draft.steps.length >= MAX_STEPS ||
              (kind === 'launch' && !apps.length) ||
              (kind === 'input' && !inputs.length)
            }
            onClick={() => addStep(kind)}
          >
            <Plus size={14} /> {t(stepLabelKey[kind])}
          </button>
        ))}
      </div>

      <div className="shortcut-editor-actions">
        <button
          className="primary-button"
          data-focusable="shortcut-save"
          disabled={!canSave}
          onClick={save}
        >
          {t('saveShortcut')}
        </button>
        <button
          className="secondary-button"
          data-focusable="shortcut-cancel"
          onClick={() => setDraft(null)}
        >
          {t('cancelEdit')}
        </button>
      </div>
    </section>
  );

  function renderValueControl(step: ShortcutStep, index: number) {
    switch (step.kind) {
      case 'launch':
        return (
          <button
            className="shortcut-value-cycle"
            data-focusable={`step-value-${index}`}
            aria-label={t('cycleTarget')}
            onClick={() =>
              updateStep(index, {
                kind: 'launch',
                appId: cycle(apps, apps.find((a) => a.id === step.appId) ?? apps[0]).id,
              })
            }
          >
            {appName(step.appId)}
          </button>
        );
      case 'input':
        return (
          <button
            className="shortcut-value-cycle"
            data-focusable={`step-value-${index}`}
            aria-label={t('cycleTarget')}
            onClick={() =>
              updateStep(index, {
                kind: 'input',
                inputId: cycle(inputs, inputs.find((i) => i.id === step.inputId) ?? inputs[0]).id,
              })
            }
          >
            {inputName(step.inputId)}
          </button>
        );
      case 'volume':
        return (
          <span className="shortcut-stepper">
            <button
              className="shortcut-step-action"
              data-focusable={`step-value-${index}`}
              aria-label={t('decrease')}
              onClick={() =>
                updateStep(index, { kind: 'volume', value: clamp(step.value - 5, 0, 100) })
              }
            >
              <Minus size={14} />
            </button>
            <span className="shortcut-stepper-value">{step.value}</span>
            <button
              className="shortcut-step-action"
              data-focusable={`step-value-up-${index}`}
              aria-label={t('increase')}
              onClick={() =>
                updateStep(index, { kind: 'volume', value: clamp(step.value + 5, 0, 100) })
              }
            >
              <Plus size={14} />
            </button>
          </span>
        );
      case 'picture':
        return (
          <button
            className="shortcut-value-cycle"
            data-focusable={`step-value-${index}`}
            aria-label={t('cycleTarget')}
            onClick={() =>
              updateStep(index, { kind: 'picture', mode: cycle(PICTURE_MODES, step.mode) })
            }
          >
            {t(pictureLabelKey[step.mode])}
          </button>
        );
      case 'delay':
        return (
          <span className="shortcut-stepper">
            <button
              className="shortcut-step-action"
              data-focusable={`step-value-${index}`}
              aria-label={t('decrease')}
              onClick={() =>
                updateStep(index, {
                  kind: 'delay',
                  seconds: clamp(step.seconds - 1, 1, MAX_DELAY_SECONDS),
                })
              }
            >
              <Minus size={14} />
            </button>
            <span className="shortcut-stepper-value">{step.seconds}s</span>
            <button
              className="shortcut-step-action"
              data-focusable={`step-value-up-${index}`}
              aria-label={t('increase')}
              onClick={() =>
                updateStep(index, {
                  kind: 'delay',
                  seconds: clamp(step.seconds + 1, 1, MAX_DELAY_SECONDS),
                })
              }
            >
              <Plus size={14} />
            </button>
          </span>
        );
    }
  }
}
