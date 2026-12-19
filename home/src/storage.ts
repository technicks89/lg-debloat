import type { AppSort, HomeSection, PhotoSource, Preferences } from './types';
import { HOME_SECTIONS, SLIDESHOW_INTERVALS } from './types';
import { parseLocation } from './weather';
import { wallpapers } from './wallpapers';
import { parseInputVisibility } from './inputs';
import { parseShortcuts } from './shortcuts';
import { parseShare } from './immich';

export const STORAGE_KEY = 'luma.preferences.v1';
export const defaults: Preferences = {
  version: 1,
  favorites: null,
  hidden: [],
  recent: [],
  usage: {},
  appSort: 'name',
  showRecent: true,
  shortcuts: [],
  homeOrder: [...HOME_SECTIONS],
  wallpaper: 'dunes',
  slideshow: false,
  slideshowSeconds: 60,
  photoSource: 'wallpapers',
  immichShare: null,
  reducedMotion: false,
  clock24: false,
  showGreeting: true,
  showClock: true,
  showHomeAppNames: false,
  showWeather: true,
  temperatureUnit: 'celsius',
  language: 'en',
  weatherLocation: null,
  inputVisibility: {},
};

const APP_SORTS: readonly AppSort[] = ['name', 'recent', 'used'];
const parseAppSort = (value: unknown): AppSort =>
  APP_SORTS.includes(value as AppSort) ? (value as AppSort) : 'name';

const parsePhotoSource = (value: unknown): PhotoSource =>
  value === 'immich' ? 'immich' : 'wallpapers';

const parseSlideshowSeconds = (value: unknown): number =>
  typeof value === 'number' && SLIDESHOW_INTERVALS.includes(value) ? value : 60;

// Keep homeOrder a complete permutation of the known sections: drop unknown or
// duplicate entries, then append any that a stored order left out.
const parseHomeOrder = (value: unknown): HomeSection[] => {
  const seen = new Set<HomeSection>();
  if (Array.isArray(value))
    for (const entry of value)
      if (HOME_SECTIONS.includes(entry as HomeSection)) seen.add(entry as HomeSection);
  return [...seen, ...HOME_SECTIONS.filter((section) => !seen.has(section))];
};

// Launch counts: keep only valid ids with finite non-negative integer counts,
// capped so a tampered store cannot grow without bound.
const parseUsage = (value: unknown): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, number> = {};
  for (const [id, count] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9._-]{1,128}$/.test(id)) continue;
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) continue;
    result[id] = Math.min(Math.round(count), 1_000_000);
    if (Object.keys(result).length >= 1000) break;
  }
  return result;
};

const ids = (value: unknown): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (id): id is string => typeof id === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(id),
          ),
        ),
      ].slice(0, 1000)
    : [];

export function parsePreferences(raw: string | null): Preferences {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!value || value.version !== 1) return { ...defaults };
    return {
      version: 1,
      favorites: !Array.isArray(value.favorites) ? null : ids(value.favorites),
      hidden: ids(value.hidden),
      recent: ids(value.recent).slice(0, 12),
      usage: parseUsage(value.usage),
      appSort: parseAppSort(value.appSort),
      showRecent: value.showRecent !== false,
      shortcuts: parseShortcuts(value.shortcuts),
      homeOrder: parseHomeOrder(value.homeOrder),
      wallpaper: wallpapers.some((wallpaper) => wallpaper.id === value.wallpaper)
        ? value.wallpaper
        : 'dunes',
      slideshow: value.slideshow === true,
      slideshowSeconds: parseSlideshowSeconds(value.slideshowSeconds),
      photoSource: parsePhotoSource(value.photoSource),
      immichShare: parseShare(value.immichShare),
      reducedMotion: value.reducedMotion === true,
      clock24: value.clock24 === true,
      showGreeting: value.showGreeting !== false,
      showClock: value.showClock !== false,
      showHomeAppNames: value.showHomeAppNames === true,
      showWeather: value.showWeather !== false,
      temperatureUnit: value.temperatureUnit === 'fahrenheit' ? 'fahrenheit' : 'celsius',
      language: value.language === 'de' || value.language === 'zh' ? value.language : 'en',
      weatherLocation: parseLocation(value.weatherLocation),
      inputVisibility: parseInputVisibility(value.inputVisibility),
    };
  } catch {
    return { ...defaults };
  }
}

export function loadPreferences(): Preferences {
  try {
    return parsePreferences(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...defaults };
  }
}

export function hasStoredPreferences(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function savePreferences(value: Preferences): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
