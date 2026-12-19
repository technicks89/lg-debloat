import {
  Accessibility,
  Check,
  ChevronRight,
  Clock3,
  History,
  Languages,
  MapPin,
  Power,
  RefreshCw,
  Thermometer,
  Type,
} from 'lucide-react';
import { WeatherSettings } from './weather-settings';
import { InputSettings, InputVisibilitySettings } from './input-settings';
import { ShortcutSettings } from './shortcut-settings';
import { LayoutSettings } from './layout-settings';
import { SlideshowSettings } from './background-settings';
import type { Language, Preferences, TVApp, TVInput } from '../types';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { wallpapers, wallpaperThumbnail } from '../wallpapers';
import { useTranslation, wallpaperLabel } from '../i18n';
import type { MessageKey } from '../i18n';
import { getInputVisibility } from '../inputs';
import { IDLE_OFF_CHOICES, readIdleOff, writeIdleOff } from '../power';

type SettingsSection = 'interface' | 'layout' | 'background' | 'weather' | 'inputs' | 'shortcuts';
type SettingsSubpage =
  | 'language'
  | 'weather-location'
  | 'temperature'
  | 'clock-format'
  | 'input-visibility'
  | 'idle-off';

const subpageTitles = {
  language: 'language',
  'weather-location': 'location',
  temperature: 'temperature',
  'clock-format': 'clockFormat',
  'idle-off': 'idleOff',
} as const;

const idleOffLabel = (minutes: number): [MessageKey, Record<string, number>?] =>
  minutes === 0
    ? ['stateOff']
    : minutes === 60
      ? ['idleOneHour']
      : minutes % 60 === 0
        ? ['idleHours', { count: minutes / 60 }]
        : ['idleMinutes', { count: minutes }];

// Match the two-column gallery breakpoint in settings.css without measuring on keypresses.
const galleryLayoutQuery = '(max-width: 600px)';
const getGalleryColumns = () => (window.matchMedia(galleryLayoutQuery).matches ? 2 : 3);
const subscribeGalleryLayout = (onChange: () => void) => {
  const query = window.matchMedia(galleryLayoutQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

interface Props {
  preferences: Preferences;
  apps: TVApp[];
  inputs: TVInput[];
  inputsLoading: boolean;
  inputsWarning?: string;
  onUpdate: (patch: Partial<Preferences>) => void;
  onRefresh: () => void;
}

export function Settings({
  preferences,
  apps,
  inputs,
  inputsLoading,
  inputsWarning,
  onUpdate,
  onRefresh,
}: Props) {
  const { t, language } = useTranslation();
  const galleryColumns = useSyncExternalStore(subscribeGalleryLayout, getGalleryColumns);
  const [section, setSection] = useState<SettingsSection>('interface');
  const [subpage, setSubpage] = useState<SettingsSubpage | null>(null);
  const [selectedInputId, setSelectedInputId] = useState<string | null>(null);
  // null: the idle power-off watcher is not installed on this TV.
  const [idleOff, setIdleOff] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    readIdleOff()
      .then((minutes) => current && setIdleOff(minutes))
      .catch(() => current && setIdleOff(null));
    return () => {
      current = false;
    };
  }, []);
  const idleChoices =
    idleOff === null || IDLE_OFF_CHOICES.includes(idleOff)
      ? IDLE_OFF_CHOICES
      : [...IDLE_OFF_CHOICES, idleOff].sort((a, b) => a - b);
  const selectedInput = inputs.find((input) => input.id === selectedInputId);
  const subpageTitle =
    subpage === 'input-visibility'
      ? (selectedInput?.port ?? t('inputs'))
      : subpage
        ? t(subpageTitles[subpage])
        : '';
  const [subpageReturnFocus, setSubpageReturnFocus] = useState('setting-language');
  const chooseLanguage = (next: Language) => {
    onUpdate({ language: next });
    setSubpage(null);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-focusable="setting-language"]')
        ?.focus({ preventScroll: true }),
    );
  };
  const subpageReturnFocusId = (target: SettingsSubpage) => {
    switch (target) {
      case 'language':
        return 'setting-language';
      case 'temperature':
        return 'setting-temperature';
      case 'clock-format':
        return 'setting-clock-format';
      case 'weather-location':
        return 'setting-weather-location';
      case 'input-visibility':
        return 'settings-section-inputs';
      case 'idle-off':
        return 'setting-idle-off';
    }
  };
  const openSubpage = (next: SettingsSubpage, focusable: string, returnFocus?: string) => {
    setSubpage(next);
    setSubpageReturnFocus(returnFocus ?? subpageReturnFocusId(next));
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-focusable="${focusable}"]`)
        ?.focus({ preventScroll: true });
    });
  };
  const closeSubpage = () => {
    const focusable = subpageReturnFocus;
    setSubpage(null);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-focusable="${focusable}"]`)
        ?.focus({ preventScroll: true }),
    );
  };
  const chooseTemperature = (unit: Preferences['temperatureUnit']) => {
    onUpdate({ temperatureUnit: unit });
    setSubpage(null);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-focusable="setting-temperature"]')
        ?.focus({ preventScroll: true }),
    );
  };
  const chooseClockFormat = (clock24: boolean) => {
    onUpdate({ clock24 });
    setSubpage(null);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-focusable="setting-clock-format"]')
        ?.focus({ preventScroll: true }),
    );
  };
  const chooseIdleOff = (minutes: number) => {
    const previous = idleOff;
    setIdleOff(minutes);
    closeSubpage();
    writeIdleOff(minutes).catch(() => setIdleOff(previous));
  };
  useEffect(() => {
    if (!subpage && section !== 'background') return;
    const onBack = (event: KeyboardEvent) => {
      if (
        !subpage &&
        (!(event.target instanceof HTMLElement) || !event.target.closest('.wallpaper-options'))
      )
        return;
      if (event.key === 'ArrowLeft') {
        if (
          !(event.target instanceof HTMLElement) ||
          !event.target.closest('[data-settings-subpage]')
        )
          return;
      } else if (event.key !== 'Escape' && event.keyCode !== 461 && event.key !== 'Backspace')
        return;
      if (event.target instanceof HTMLInputElement && event.key === 'Backspace') return;
      event.preventDefault();
      event.stopPropagation();
      if (!subpage) {
        document.querySelector('main')?.scrollTo({ top: 0, behavior: 'instant' });
        document
          .querySelector<HTMLElement>('[data-focusable="settings-section-background"]')
          ?.focus({ preventScroll: true });
        return;
      }
      const focusable = subpageReturnFocus;
      setSubpage(null);
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`[data-focusable="${focusable}"]`)
          ?.focus({ preventScroll: true }),
      );
    };
    document.addEventListener('keydown', onBack);
    return () => document.removeEventListener('keydown', onBack);
  }, [section, subpage, subpageReturnFocus]);
  const sectionOrder = [
    'interface',
    'layout',
    'background',
    'weather',
    'inputs',
    'shortcuts',
  ] as const;
  const sectionTitle = (id: (typeof sectionOrder)[number]) => t(id);
  const enterSection = (next: (typeof sectionOrder)[number]) => {
    setSection(next);
    setSubpage(null);
    requestAnimationFrame(() => {
      const first = document.querySelector<HTMLElement>(`[data-focusable="${sectionFirst[next]}"]`);
      first?.focus({ preventScroll: true });
    });
  };
  const sectionFirst = {
    interface: 'setting-home-app-names',
    layout: 'setting-greeting',
    background: `wallpaper-${preferences.wallpaper}`,
    weather: 'setting-show-weather',
    inputs: inputs[0] ? `setting-input-${inputs[0].id}` : 'setting-inputs-refresh',
    shortcuts: preferences.shortcuts[0]
      ? `shortcut-edit-${preferences.shortcuts[0].id}`
      : 'shortcut-add',
  };
  const sectionNext = {
    interface: 'layout',
    layout: 'background',
    background: 'weather',
    weather: 'inputs',
    inputs: 'shortcuts',
    shortcuts: 'interface',
  };
  return (
    <section className="settings-page" aria-label={t('settingsRegion')}>
      <h1 className="sr-only">{t('settings')}</h1>
      <div className="settings-layout">
        <nav className="settings-sidebar" aria-label={t('settingsSections')}>
          {sectionOrder.map((id, index) => (
            <button
              key={id}
              className={`settings-sidebar-item${section === id ? ' selected' : ''}`}
              data-focusable={`settings-section-${id}`}
              tabIndex={section === id ? 0 : -1}
              data-focus-up={index ? `settings-section-${sectionOrder[index - 1]}` : 'nav-settings'}
              data-focus-down={`settings-section-${sectionNext[id]}`}
              data-focus-right={sectionFirst[id]}
              aria-current={section === id ? 'page' : undefined}
              aria-label={
                section === id && subpage ? `${sectionTitle(id)}: ${subpageTitle}` : undefined
              }
              onFocus={() => {
                if (section !== id) {
                  setSection(id);
                }
                setSubpage(null);
              }}
              onClick={() => enterSection(id)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  event.stopPropagation();
                  const first = document.querySelector<HTMLElement>(
                    `[data-focusable="${sectionFirst[id]}"]`,
                  );
                  first?.focus({ preventScroll: true });
                  return;
                }
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                setSection(id);
                setSubpage(null);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>(`[data-focusable="${sectionFirst[id]}"]`)
                    ?.focus({ preventScroll: true }),
                );
              }}
            >
              {section === id && subpage ? (
                <span className="settings-sidebar-path">
                  <span className="settings-sidebar-parent">{sectionTitle(id)}</span>
                  <ChevronRight className="settings-sidebar-separator" aria-hidden="true" />
                  <span className="settings-sidebar-subpage">{subpageTitle}</span>
                </span>
              ) : (
                <span>{sectionTitle(id)}</span>
              )}
              {section === id && !subpage ? <ChevronRight aria-hidden="true" /> : null}
            </button>
          ))}
        </nav>
        <div
          className="settings-pane"
          data-focus-left={`settings-section-${section}`}
          key={section}
        >
          {!subpage && section === 'background' ? (
            <section className="settings-content" aria-label={t('background')}>
              <div className="wallpaper-options">
                {wallpapers.map((wallpaper, index) => (
                  <button
                    key={wallpaper.id}
                    className={`wallpaper-option${preferences.wallpaper === wallpaper.id ? ' selected' : ''}`}
                    data-focusable={`wallpaper-${wallpaper.id}`}
                    data-focus-left={
                      index % galleryColumns === 0
                        ? 'settings-section-background'
                        : `wallpaper-${wallpapers[index - 1].id}`
                    }
                    data-focus-right={`wallpaper-${(wallpapers[index + 1] ?? wallpaper).id}`}
                    aria-pressed={preferences.wallpaper === wallpaper.id}
                    onClick={() => onUpdate({ wallpaper: wallpaper.id })}
                  >
                    <span className="wallpaper-thumbnail">
                      <img
                        src={wallpaperThumbnail(wallpaper.image)}
                        alt=""
                        draggable={false}
                        decoding="async"
                      />
                      {preferences.wallpaper === wallpaper.id ? (
                        <span className="wallpaper-check">
                          <Check size={18} />
                        </span>
                      ) : null}
                    </span>
                    <span>{wallpaperLabel(language, wallpaper.id, wallpaper.title)}</span>
                  </button>
                ))}
              </div>
              <SlideshowSettings preferences={preferences} onUpdate={onUpdate} />
            </section>
          ) : null}
          {!subpage && section === 'layout' ? (
            <LayoutSettings preferences={preferences} onUpdate={onUpdate} />
          ) : null}
          {!subpage && section === 'interface' ? (
            <section className="settings-content" aria-label={t('interface')}>
              <div className="settings-group">
                <button
                  className="setting-row"
                  role="switch"
                  aria-checked={preferences.showHomeAppNames}
                  data-focusable="setting-home-app-names"
                  data-focus-down="setting-recent"
                  onClick={() => onUpdate({ showHomeAppNames: !preferences.showHomeAppNames })}
                >
                  <Type />
                  <span>
                    <strong>{t('showAppNames')}</strong>
                  </span>
                  <span className="setting-state" aria-hidden="true">
                    {t(preferences.showHomeAppNames ? 'stateOn' : 'stateOff')}
                  </span>
                </button>
                <button
                  className="setting-row"
                  role="switch"
                  aria-checked={preferences.showRecent}
                  data-focusable="setting-recent"
                  data-focus-up="setting-home-app-names"
                  data-focus-down="setting-clock-format"
                  onClick={() => onUpdate({ showRecent: !preferences.showRecent })}
                >
                  <History />
                  <span>
                    <strong>{t('showRecent')}</strong>
                    <small>{t('showRecentHint')}</small>
                  </span>
                  <span className="setting-state" aria-hidden="true">
                    {t(preferences.showRecent ? 'stateOn' : 'stateOff')}
                  </span>
                </button>
                <button
                  className="setting-row settings-list-item"
                  data-focusable="setting-clock-format"
                  data-focus-up="setting-recent"
                  data-focus-down="setting-motion"
                  onClick={() =>
                    openSubpage(
                      'clock-format',
                      preferences.clock24 ? 'clock-format-option-24' : 'clock-format-option-12',
                    )
                  }
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowRight' && event.key !== 'Enter' && event.key !== ' ')
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    openSubpage(
                      'clock-format',
                      preferences.clock24 ? 'clock-format-option-24' : 'clock-format-option-12',
                    );
                  }}
                >
                  <Clock3 aria-hidden="true" />
                  <span>
                    <strong>{t('clockFormat')}</strong>
                  </span>
                  <span className="setting-value">
                    {t(preferences.clock24 ? 'hour24' : 'hour12')}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
                <button
                  className="setting-row"
                  role="switch"
                  aria-checked={preferences.reducedMotion}
                  data-focusable="setting-motion"
                  data-focus-up="setting-clock-format"
                  data-focus-down="setting-language"
                  onClick={() => onUpdate({ reducedMotion: !preferences.reducedMotion })}
                >
                  <Accessibility />
                  <span>
                    <strong>{t('reducedMotion')}</strong>
                  </span>
                  <span className="setting-state" aria-hidden="true">
                    {t(preferences.reducedMotion ? 'stateOn' : 'stateOff')}
                  </span>
                </button>
                <button
                  className="setting-row settings-list-item"
                  data-focusable="setting-language"
                  data-focus-up="setting-motion"
                  data-focus-down={idleOff === null ? 'setting-refresh' : 'setting-idle-off'}
                  onClick={() => openSubpage('language', `language-option-${preferences.language}`)}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowRight' && event.key !== 'Enter' && event.key !== ' ')
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    openSubpage('language', `language-option-${preferences.language}`);
                  }}
                >
                  <Languages aria-hidden="true" />
                  <span>
                    <strong>{t('language')}</strong>
                  </span>
                  <span className="setting-value">
                    {t(
                      preferences.language === 'en'
                        ? 'english'
                        : preferences.language === 'de'
                          ? 'german'
                          : 'chinese',
                    )}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
                {idleOff === null ? null : (
                  <button
                    className="setting-row settings-list-item"
                    data-focusable="setting-idle-off"
                    data-focus-up="setting-language"
                    data-focus-down="setting-refresh"
                    onClick={() => openSubpage('idle-off', `idle-off-option-${idleOff}`)}
                    onKeyDown={(event) => {
                      if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
                      event.preventDefault();
                      event.stopPropagation();
                      openSubpage('idle-off', `idle-off-option-${idleOff}`);
                    }}
                  >
                    <Power aria-hidden="true" />
                    <span>
                      <strong>{t('idleOff')}</strong>
                      <small>{t('idleOffHint')}</small>
                    </span>
                    <span className="setting-value">{t(...idleOffLabel(idleOff))}</span>
                    <ChevronRight aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="settings-group">
                <button
                  className="setting-row"
                  data-focusable="setting-refresh"
                  data-focus-up={idleOff === null ? 'setting-language' : 'setting-idle-off'}
                  onClick={onRefresh}
                >
                  <RefreshCw />
                  <span>
                    <strong>{t('refreshApps')}</strong>
                  </span>
                </button>
              </div>
            </section>
          ) : null}
          {!subpage && section === 'weather' ? (
            <section
              className="settings-content settings-weather-content"
              aria-label={t('weather')}
            >
              <WeatherSettings
                location={preferences.weatherLocation}
                onChange={(weatherLocation) => onUpdate({ weatherLocation })}
                enabled={preferences.showWeather}
                onEnabledChange={(showWeather) => onUpdate({ showWeather })}
                unit={preferences.temperatureUnit}
                onUnitChange={(temperatureUnit) => onUpdate({ temperatureUnit })}
                focusUp="settings-section-weather"
                showTemperature={false}
                showLocationSearch={false}
              />
              <div className="settings-group">
                <button
                  className="setting-row settings-list-item"
                  data-focusable="setting-weather-location"
                  data-focus-up="setting-show-weather"
                  data-focus-down="setting-temperature"
                  onClick={() =>
                    openSubpage(
                      'weather-location',
                      'weather-location-query',
                      'setting-weather-location',
                    )
                  }
                  onKeyDown={(event) => {
                    if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    openSubpage(
                      'weather-location',
                      'weather-location-query',
                      'setting-weather-location',
                    );
                  }}
                >
                  <MapPin aria-hidden="true" />
                  <span>
                    <strong>{t('location')}</strong>
                  </span>
                  {preferences.weatherLocation ? (
                    <span className="setting-value">{preferences.weatherLocation.name}</span>
                  ) : null}
                  <ChevronRight aria-hidden="true" />
                </button>
                <button
                  className="setting-row settings-list-item"
                  data-focusable="setting-temperature"
                  data-focus-up="setting-weather-location"
                  onClick={() =>
                    openSubpage('temperature', `temperature-option-${preferences.temperatureUnit}`)
                  }
                  onKeyDown={(event) => {
                    if (!['ArrowRight', 'Enter', ' '].includes(event.key)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    openSubpage('temperature', `temperature-option-${preferences.temperatureUnit}`);
                  }}
                >
                  <Thermometer aria-hidden="true" />
                  <span>
                    <strong>{t('temperature')}</strong>
                  </span>
                  <span className="setting-value">
                    {preferences.temperatureUnit === 'celsius' ? '°C' : '°F'}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              </div>
            </section>
          ) : null}
          {!subpage && section === 'inputs' ? (
            <InputSettings
              inputs={inputs}
              visibility={preferences.inputVisibility}
              loading={inputsLoading}
              warning={inputsWarning}
              onRefresh={onRefresh}
              onOpen={(input) => {
                setSelectedInputId(input.id);
                openSubpage(
                  'input-visibility',
                  `input-visibility-option-${getInputVisibility(input.id, preferences.inputVisibility)}`,
                  `setting-input-${input.id}`,
                );
              }}
            />
          ) : null}
          {!subpage && section === 'shortcuts' ? (
            <ShortcutSettings
              shortcuts={preferences.shortcuts}
              apps={apps}
              inputs={inputs}
              onUpdate={(shortcuts) => onUpdate({ shortcuts })}
            />
          ) : null}
          {subpage ? (
            <div
              key={subpage}
              className={`settings-subpage settings-subpage-${subpage}`}
              data-settings-subpage="true"
              role="region"
              aria-label={subpageTitle}
            >
              {subpage === 'language' ? (
                <div className="settings-subpage-options" role="listbox" aria-label={t('language')}>
                  {(
                    [
                      ['en', 'english'],
                      ['de', 'german'],
                      ['zh', 'chinese'],
                    ] as const
                  ).map(([option, label]) => (
                    <button
                      key={option}
                      type="button"
                      role="option"
                      aria-selected={preferences.language === option}
                      className="setting-row settings-list-item"
                      data-focusable={`language-option-${option}`}
                      data-focus-up={
                        option === 'en'
                          ? 'nav-settings'
                          : `language-option-${option === 'de' ? 'en' : 'de'}`
                      }
                      data-focus-down={`language-option-${option === 'en' ? 'de' : option === 'de' ? 'zh' : 'en'}`}
                      onClick={() => chooseLanguage(option)}
                    >
                      <span>
                        <strong>{t(label)}</strong>
                      </span>
                      {preferences.language === option ? <Check aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
              ) : subpage === 'clock-format' ? (
                <div
                  className="settings-subpage-options"
                  role="listbox"
                  aria-label={t('clockFormat')}
                >
                  {(
                    [
                      [false, 'clock-format-option-12', 'hour12'],
                      [true, 'clock-format-option-24', 'hour24'],
                    ] as const
                  ).map(([clock24, focusId, label]) => (
                    <button
                      key={focusId}
                      type="button"
                      role="option"
                      aria-selected={preferences.clock24 === clock24}
                      className="setting-row settings-list-item"
                      data-focusable={focusId}
                      data-focus-up={clock24 ? 'clock-format-option-12' : 'nav-settings'}
                      data-focus-down={
                        clock24 ? 'clock-format-option-12' : 'clock-format-option-24'
                      }
                      onClick={() => chooseClockFormat(clock24)}
                    >
                      <span>
                        <strong>{t(label)}</strong>
                      </span>
                      {preferences.clock24 === clock24 ? <Check aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
              ) : subpage === 'temperature' ? (
                <div
                  className="settings-subpage-options"
                  role="listbox"
                  aria-label={t('temperature')}
                >
                  {(
                    [
                      ['celsius', 'temperature-option-celsius', 'celsius'],
                      ['fahrenheit', 'temperature-option-fahrenheit', 'fahrenheit'],
                    ] as const
                  ).map(([unit, focusId, label]) => (
                    <button
                      key={focusId}
                      type="button"
                      role="option"
                      aria-selected={preferences.temperatureUnit === unit}
                      className="setting-row settings-list-item"
                      data-focusable={focusId}
                      data-focus-up={
                        unit === 'celsius' ? 'nav-settings' : 'temperature-option-celsius'
                      }
                      data-focus-down={
                        unit === 'celsius'
                          ? 'temperature-option-fahrenheit'
                          : 'temperature-option-celsius'
                      }
                      onClick={() => chooseTemperature(unit)}
                    >
                      <span>
                        <strong>{t(label)}</strong>
                      </span>
                      {preferences.temperatureUnit === unit ? <Check aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
              ) : subpage === 'idle-off' && idleOff !== null ? (
                <div className="settings-subpage-options" role="listbox" aria-label={t('idleOff')}>
                  {idleChoices.map((minutes, index) => (
                    <button
                      key={minutes}
                      type="button"
                      role="option"
                      aria-selected={idleOff === minutes}
                      className="setting-row settings-list-item"
                      data-focusable={`idle-off-option-${minutes}`}
                      data-focus-up={
                        index === 0 ? 'nav-settings' : `idle-off-option-${idleChoices[index - 1]}`
                      }
                      data-focus-down={`idle-off-option-${idleChoices[(index + 1) % idleChoices.length]}`}
                      onClick={() => chooseIdleOff(minutes)}
                    >
                      <span>
                        <strong>{t(...idleOffLabel(minutes))}</strong>
                      </span>
                      {idleOff === minutes ? <Check aria-hidden="true" /> : null}
                    </button>
                  ))}
                </div>
              ) : subpage === 'input-visibility' && selectedInput ? (
                <InputVisibilitySettings
                  input={selectedInput}
                  value={getInputVisibility(selectedInput.id, preferences.inputVisibility)}
                  onChange={(mode) => {
                    onUpdate({
                      inputVisibility: { ...preferences.inputVisibility, [selectedInput.id]: mode },
                    });
                    closeSubpage();
                  }}
                />
              ) : subpage === 'weather-location' ? (
                <section className="settings-weather-subpage" aria-label={t('weather')}>
                  <WeatherSettings
                    location={preferences.weatherLocation}
                    onChange={(weatherLocation) => onUpdate({ weatherLocation })}
                    enabled={preferences.showWeather}
                    onEnabledChange={(showWeather) => onUpdate({ showWeather })}
                    unit={preferences.temperatureUnit}
                    onUnitChange={(temperatureUnit) => onUpdate({ temperatureUnit })}
                    focusUp="nav-settings"
                    showControls={false}
                    showTemperature={false}
                    showLocationSearch
                  />
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
