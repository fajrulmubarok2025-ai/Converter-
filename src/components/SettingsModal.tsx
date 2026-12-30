import React from 'react';
import {Bell, Globe, Monitor, Moon, Sun, X} from 'lucide-react';
import type {LanguageCode, ThemePreference} from '../types';
import {LANGUAGE_OPTIONS, type TranslationKeys} from '../i18n';
import type {NotificationStatus} from '../utils/mediaUtils';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  themePref: ThemePreference;
  onChangeTheme: (pref: ThemePreference) => void;
  lang: LanguageCode;
  onChangeLang: (lang: LanguageCode) => void;
  notificationStatus: NotificationStatus;
  onEnableNotifications: () => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  t,
  themePref,
  onChangeTheme,
  lang,
  onChangeLang,
  notificationStatus,
  onEnableNotifications,
}) => {
  if (!open) return null;

  const themeOptions: {value: ThemePreference; label: string; icon: React.ComponentType<{className?: string}>}[] = [
    {value: 'auto', label: t.themeAuto, icon: Monitor},
    {value: 'light', label: t.themeLight, icon: Sun},
    {value: 'dark', label: t.themeDark, icon: Moon},
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md p-0 sm:p-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white/95 dark:bg-[#0E131E]/95 border border-slate-200/80 dark:border-white/[0.08] p-6 space-y-6 shadow-2xl animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.settingsTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Theme selector */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {t.themeLabel}
          </div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const active = themePref === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeTheme(opt.value)}
                  className={`flex items-center justify-center gap-1.5 min-h-[42px] rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#131822] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Language selector */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Globe className="w-3.5 h-3.5" />
            <span>{t.languageLabel}</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => onChangeLang(opt.code)}
                className={`min-h-[44px] px-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  lang === opt.code
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <div className="text-sm font-semibold">{opt.native}</div>
                <div className="text-[11px] opacity-70">{opt.label}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Background notification toggle */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>{t.notificationsLabel}</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.notificationDesc}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onEnableNotifications}
            disabled={notificationStatus === 'unsupported'}
            className={`w-full min-h-[44px] rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
              notificationStatus === 'granted'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60'
                : notificationStatus === 'denied' || notificationStatus === 'iframe_blocked'
                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 hover:bg-amber-100/70 dark:hover:bg-amber-900/40'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
            }`}
          >
            {notificationStatus === 'granted'
              ? t.notificationsEnabled
              : notificationStatus === 'iframe_blocked'
                ? t.notificationsIframeBlocked
                : notificationStatus === 'denied'
                  ? t.notificationsDenied
                  : notificationStatus === 'unsupported'
                    ? t.notificationsUnsupported
                    : t.notificationsEnable}
          </button>
          {(notificationStatus === 'denied' || notificationStatus === 'iframe_blocked' || notificationStatus === 'unsupported') && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {t.notifInAppFallbackBadge}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          {t.close}
        </button>
      </div>
    </div>
  );
};
