export type Page = 'home' | 'apps' | 'settings';
export type Wallpaper =
  | 'dunes'
  | 'san-francisco'
  | 'midnight'
  | 'summit'
  | 'slate'
  | 'forest'
  | 'prism'
  | 'yosemite'
  | 'northern-lights';
export type Category = 'Streaming' | 'Music' | 'Gaming' | 'Utilities';
export type TemperatureUnit = 'celsius' | 'fahrenheit';
export type Language = 'en' | 'de' | 'zh';
export type InputVisibility = 'on' | 'off' | 'auto';
export type AppSort = 'name' | 'recent' | 'used';

// Which Home content sections can be reordered and the order they ship in.
export type HomeSection = 'favorites' | 'recent' | 'shortcuts' | 'inputs';
export const HOME_SECTIONS: readonly HomeSection[] = ['favorites', 'recent', 'shortcuts', 'inputs'];

// Where a rotating background draws its photos from.
export type PhotoSource = 'wallpapers' | 'immich';
export const SLIDESHOW_INTERVALS: readonly number[] = [15, 30, 60, 300, 900, 1800];

// A read-only Immich shared-album link: the server origin plus the share key.
export interface ImmichShare {
  origin: string;
  key: string;
}

// The webOS picture modes shortcuts can select. Availability varies by model.
export type PictureMode = 'normal' | 'vivid' | 'cinema' | 'game' | 'sports' | 'filmMaker' | 'eco';
export const PICTURE_MODES: readonly PictureMode[] = [
  'normal',
  'vivid',
  'cinema',
  'game',
  'sports',
  'filmMaker',
  'eco',
];

// One action in an automation shortcut. 'launch' and 'input' use the same
// app-manager bridge as normal launches; 'volume' and 'picture' go through the
// elevated Homebrew exec path; 'delay' pauses between steps.
export type ShortcutStep =
  | { kind: 'launch'; appId: string }
  | { kind: 'input'; inputId: string }
  | { kind: 'volume'; value: number }
  | { kind: 'picture'; mode: PictureMode }
  | { kind: 'delay'; seconds: number };
export type ShortcutStepKind = ShortcutStep['kind'];

export interface Shortcut {
  id: string;
  name: string;
  steps: ShortcutStep[];
}

export interface TVApp {
  id: string;
  title: string;
  category: Category;
  brand: string;
}

export interface TVInput {
  id: string;
  title: string;
  port: string;
  connected: boolean | null;
  kind: 'console' | 'streamer' | 'computer' | 'hdmi';
}

export interface Preferences {
  version: 1;
  favorites: string[] | null;
  hidden: string[];
  recent: string[];
  usage: Record<string, number>;
  appSort: AppSort;
  showRecent: boolean;
  shortcuts: Shortcut[];
  homeOrder: HomeSection[];
  wallpaper: Wallpaper;
  slideshow: boolean;
  slideshowSeconds: number;
  photoSource: PhotoSource;
  immichShare: ImmichShare | null;
  reducedMotion: boolean;
  clock24: boolean;
  showGreeting: boolean;
  showClock: boolean;
  showHomeAppNames: boolean;
  showWeather: boolean;
  temperatureUnit: TemperatureUnit;
  language: Language;
  weatherLocation: WeatherLocation | null;
  inputVisibility: Record<string, InputVisibility>;
}

export interface WeatherLocation {
  name: string;
  region: string;
  country: string;
  latitude: number;
  longitude: number;
}

export interface WeatherReading {
  // API readings and cached temperatures are always Celsius.
  temperature: number;
  code: number;
  isDay: boolean;
}

export interface Inventory {
  apps: TVApp[];
  inputs: TVInput[];
  warnings: string[];
}

export interface NativeBridge {
  onservicecallback: (raw: string) => void;
  call(uri: string, payload: string): void;
  cancel(): void;
}

declare global {
  interface Window {
    PalmServiceBridge?: new () => NativeBridge;
    webOSServiceBridge?: new () => NativeBridge;
    PalmSystem?: { identifier?: string; platformBack?: () => void };
    webOSSystem?: { identifier?: string; platformBack?: () => void };
  }
}
