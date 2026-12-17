import { useState } from 'react';
import { Clapperboard, Images, Server, Timer, X } from 'lucide-react';
import type { Preferences } from '../types';
import { SLIDESHOW_INTERVALS } from '../types';
import { useTranslation } from '../i18n';
import { clearImmichCache, parseShareUrl } from '../immich';

const formatInterval = (seconds: number): string =>
  seconds < 60 ? `${seconds}s` : `${seconds / 60} min`;

interface Props {
  preferences: Preferences;
  onUpdate: (patch: Partial<Preferences>) => void;
}

export function SlideshowSettings({ preferences, onUpdate }: Props) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);

  const cycleInterval = () => {
    const index = SLIDESHOW_INTERVALS.indexOf(preferences.slideshowSeconds);
    const next = SLIDESHOW_INTERVALS[(index + 1) % SLIDESHOW_INTERVALS.length];
    onUpdate({ slideshowSeconds: next });
  };

  const saveShare = () => {
    const share = parseShareUrl(draft);
    if (!share) {
      setInvalid(true);
      return;
    }
    clearImmichCache();
    setInvalid(false);
    setDraft('');
    onUpdate({ immichShare: share, photoSource: 'immich' });
  };

  const removeShare = () => {
    clearImmichCache();
    onUpdate({ immichShare: null });
  };

  return (
    <div className="settings-group slideshow-group">
      <button
        className="setting-row"
        role="switch"
        aria-checked={preferences.slideshow}
        data-focusable="setting-slideshow"
        onClick={() => onUpdate({ slideshow: !preferences.slideshow })}
      >
        <Clapperboard />
        <span>
          <strong>{t('slideshow')}</strong>
          <small>{t('slideshowHint')}</small>
        </span>
        <span className="setting-state" aria-hidden="true">
          {t(preferences.slideshow ? 'stateOn' : 'stateOff')}
        </span>
      </button>
      {preferences.slideshow ? (
        <>
          <button
            className="setting-row"
            data-focusable="setting-slideshow-interval"
            aria-label={`${t('changeEvery')}: ${formatInterval(preferences.slideshowSeconds)}`}
            onClick={cycleInterval}
          >
            <Timer />
            <span>
              <strong>{t('changeEvery')}</strong>
            </span>
            <span className="setting-value">{formatInterval(preferences.slideshowSeconds)}</span>
          </button>
          <div className="setting-row setting-row-static">
            <Images />
            <span>
              <strong>{t('photosFrom')}</strong>
            </span>
            <span className="source-toggle">
              <button
                className={`source-option${preferences.photoSource === 'wallpapers' ? ' selected' : ''}`}
                data-focusable="source-wallpapers"
                aria-pressed={preferences.photoSource === 'wallpapers'}
                onClick={() => onUpdate({ photoSource: 'wallpapers' })}
              >
                {t('sourceWallpapers')}
              </button>
              <button
                className={`source-option${preferences.photoSource === 'immich' ? ' selected' : ''}`}
                data-focusable="source-immich"
                aria-pressed={preferences.photoSource === 'immich'}
                onClick={() => onUpdate({ photoSource: 'immich' })}
              >
                {t('sourceImmich')}
              </button>
            </span>
          </div>
          {preferences.photoSource === 'immich' ? (
            <div className="immich-panel">
              {preferences.immichShare ? (
                <div className="immich-connected">
                  <Server aria-hidden="true" />
                  <span>{t('immichConnected', { origin: preferences.immichShare.origin })}</span>
                  <button
                    className="immich-remove"
                    data-focusable="immich-remove"
                    aria-label={t('immichRemove')}
                    onClick={removeShare}
                  >
                    <X size={18} />
                  </button>
                </div>
              ) : null}
              <label className="immich-field">
                <span>{t('immichLink')}</span>
                <small>{t('immichLinkHint')}</small>
                <input
                  type="url"
                  inputMode="url"
                  data-focusable="immich-link"
                  value={draft}
                  placeholder={t('immichLinkPlaceholder')}
                  aria-invalid={invalid}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    if (invalid) setInvalid(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      saveShare();
                    }
                  }}
                />
              </label>
              {invalid ? (
                <p className="immich-error" role="alert">
                  {t('immichInvalid')}
                </p>
              ) : null}
              <button
                className="primary-button immich-save"
                data-focusable="immich-save"
                disabled={!draft.trim()}
                onClick={saveShare}
              >
                {t('immichSave')}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
