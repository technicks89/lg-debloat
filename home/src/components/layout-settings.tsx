import { ChevronDown, ChevronUp, Clock3, LayoutList, MessageSquare } from 'lucide-react';
import type { HomeSection, Preferences } from '../types';
import { useTranslation } from '../i18n';
import type { MessageKey } from '../i18n';

const sectionLabelKey: Record<HomeSection, MessageKey> = {
  favorites: 'favorites',
  recent: 'recent',
  shortcuts: 'shortcuts',
  inputs: 'inputs',
};

interface Props {
  preferences: Preferences;
  onUpdate: (patch: Partial<Preferences>) => void;
}

export function LayoutSettings({ preferences, onUpdate }: Props) {
  const { t } = useTranslation();
  const order = preferences.homeOrder;

  const move = (index: number, delta: number) => {
    const next = [...order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onUpdate({ homeOrder: next });
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `[data-focusable="section-order-${next[target]}-${delta < 0 ? 'up' : 'down'}"]`,
        )
        ?.focus({ preventScroll: true }),
    );
  };

  return (
    <section className="settings-content" aria-label={t('layout')}>
      <div className="settings-group">
        <button
          className="setting-row"
          role="switch"
          aria-checked={preferences.showGreeting}
          data-focusable="setting-greeting"
          data-focus-down="setting-clock"
          onClick={() => onUpdate({ showGreeting: !preferences.showGreeting })}
        >
          <MessageSquare />
          <span>
            <strong>{t('showGreeting')}</strong>
            <small>{t('showGreetingHint')}</small>
          </span>
          <span className="setting-state" aria-hidden="true">
            {t(preferences.showGreeting ? 'stateOn' : 'stateOff')}
          </span>
        </button>
        <button
          className="setting-row"
          role="switch"
          aria-checked={preferences.showClock}
          data-focusable="setting-clock"
          data-focus-up="setting-greeting"
          data-focus-down={`section-order-${order[0]}-up`}
          onClick={() => onUpdate({ showClock: !preferences.showClock })}
        >
          <Clock3 />
          <span>
            <strong>{t('showClock')}</strong>
            <small>{t('showClockHint')}</small>
          </span>
          <span className="setting-state" aria-hidden="true">
            {t(preferences.showClock ? 'stateOn' : 'stateOff')}
          </span>
        </button>
      </div>
      <div className="settings-group">
        <div className="settings-group-heading">
          <LayoutList aria-hidden="true" />
          <span>
            <strong>{t('homeSections')}</strong>
            <small>{t('homeSectionsHint')}</small>
          </span>
        </div>
        <ul className="section-order-list">
          {order.map((id, index) => {
            const name = t(sectionLabelKey[id]);
            return (
              <li className="section-order-row" key={id}>
                <span className="section-order-name">{name}</span>
                <span className="section-order-actions">
                  <button
                    className="shortcut-step-action"
                    data-focusable={`section-order-${id}-up`}
                    aria-label={t('moveUp', { name })}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ChevronUp size={18} />
                  </button>
                  <button
                    className="shortcut-step-action"
                    data-focusable={`section-order-${id}-down`}
                    aria-label={t('moveDown', { name })}
                    disabled={index === order.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ChevronDown size={18} />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
