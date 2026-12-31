import React, {useRef} from 'react';
import {Bell, Download, Globe, Monitor, Moon, Sun, Upload, X} from 'lucide-react';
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
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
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
  onExportBackup,
  onImportBackup,
}) => {
  const backupInputRef = useRef<HTMLInputElement>(null);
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
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[#FFFDF9]/98 dark:bg-[#101522]/98 border border-[#8A6028]/20 dark:border-[#DFB365]/20 p-6 space-y-6 shadow-2xl animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-bold text-[#1E1610] dark:text-[#FAF4E8]">
            {t.settingsTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-white/[0.08] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Theme selector */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-[#685847] dark:text-[#A89F8F]">
            {t.themeLabel}
          </div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#EFE8DB] dark:bg-white/[0.05]">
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
                      ? 'bg-[#FFFDF9] dark:bg-[#192033] text-[#8E5F1E] dark:text-[#E5BC70] shadow-sm'
                      : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#FAF4E8]'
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
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#685847] dark:text-[#A89F8F]">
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
                    ? 'border-[#C99646] bg-[#F5EBDA] dark:bg-[#C99646]/15 text-[#6F4A15] dark:text-[#F0CF8E]'
                    : 'border-[#8A6028]/15 dark:border-white/[0.1] text-[#3B2E22] dark:text-[#E5DEC9] hover:bg-[#F5EFE3] dark:hover:bg-white/[0.06]'
                }`}
              >
                <div className="text-sm font-semibold">{opt.native}</div>
                <div className="text-[11px] opacity-70">{opt.label}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Background notification toggle & one-tap test */}
        <div className="space-y-2.5 pt-3 border-t border-[#8A6028]/12 dark:border-white/[0.08]">
          <div>
            <div className="text-sm font-semibold text-[#1E1610] dark:text-[#FAF4E8] flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-[#9A6B25] dark:text-[#E5BC70]" />
              <span>{t.notificationsLabel}</span>
            </div>
            <p className="text-xs text-[#685847] dark:text-[#A89F8F] mt-0.5">
              {t.notificationDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={onEnableNotifications}
            disabled={notificationStatus === 'unsupported'}
            className={`w-full min-h-[44px] rounded-xl text-sm font-semibold transition-all cursor-pointer active:scale-[0.98] ${
              notificationStatus === 'granted'
                ? 'bg-emerald-50 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-100/70'
                : notificationStatus === 'denied' || notificationStatus === 'iframe_blocked'
                  ? 'bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 hover:bg-amber-100/70'
                  : 'btn-cinema'
            }`}
          >
            {notificationStatus === 'granted'
              ? `${t.notificationsEnabled} · Tes`
              : notificationStatus === 'iframe_blocked'
                ? t.notificationsIframeBlocked
                : notificationStatus === 'denied'
                  ? t.notificationsDenied
                  : notificationStatus === 'unsupported'
                    ? t.notificationsUnsupported
                    : t.notificationsEnable}
          </button>
          {(notificationStatus === 'denied' || notificationStatus === 'iframe_blocked' || notificationStatus === 'unsupported') && (
            <p className="text-[11px] text-[#685847] dark:text-[#A89F8F]">
              {t.notifInAppFallbackBadge}
            </p>
          )}
        </div>

        {/* Backup & Restore settings/history JSON */}
        <div className="space-y-2.5 pt-3 border-t border-[#8A6028]/12 dark:border-white/[0.08]">
          <div>
            <div className="text-sm font-semibold text-[#1E1610] dark:text-[#FAF4E8]">
              {t.backupTitle}
            </div>
            <p className="text-xs text-[#685847] dark:text-[#A89F8F] mt-0.5">
              {t.backupDesc}
            </p>
          </div>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportBackup(f);
              e.target.value = '';
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FBF4E6]/70 dark:bg-[#161D2F] text-xs font-semibold text-[#7F5318] dark:text-[#DFB365] hover:bg-[#F3E9D8] dark:hover:bg-[#1D253B] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.backupExportBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#8A6028]/20 dark:border-white/[0.12] text-xs font-semibold text-[#3B2E22] dark:text-[#E5DEC9] hover:bg-[#F5EFE3] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t.backupImportBtn}</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl border border-[#8A6028]/20 dark:border-white/[0.1] text-sm font-medium text-[#3B2E22] dark:text-[#E5DEC9] hover:bg-[#F5EFE3] dark:hover:bg-white/[0.06] cursor-pointer"
        >
          {t.close}
        </button>
      </div>
    </div>
  );
};
