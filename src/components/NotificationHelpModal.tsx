import React from 'react';
import {BellOff, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert, Smartphone, X} from 'lucide-react';
import type {TranslationKeys} from '../i18n';
import type {NotificationStatus} from '../utils/mediaUtils';

interface NotificationHelpModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
  status: NotificationStatus;
  onRecheck: () => void;
}

export const NotificationHelpModal: React.FC<NotificationHelpModalProps> = ({
  open,
  onClose,
  t,
  status,
  onRecheck,
}) => {
  if (!open) return null;

  const isIframe = status === 'iframe_blocked';
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-md p-0 sm:p-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white/95 dark:bg-[#0E131E]/95 border border-slate-200/80 dark:border-white/[0.08] p-6 space-y-5 shadow-2xl animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200/80 dark:border-amber-900/60 flex items-center justify-center shrink-0">
              {isIframe ? (
                <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              ) : (
                <BellOff className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              )}
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              {t.notifHelpTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isIframe ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 p-4 space-y-1.5">
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                {t.notifHelpIframeTitle}
              </div>
              <p className="text-xs sm:text-sm text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                {t.notifHelpIframeDesc}
              </p>
            </div>

            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[46px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              <span>{t.notifHelpOpenNewTab}</span>
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.notifHelpDeniedTitle}
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {t.notifHelpDeniedDesc}
              </p>
            </div>

            <ol className="space-y-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              <li>{t.notifHelpStep1}</li>
              <li>{t.notifHelpStep2}</li>
              <li>{t.notifHelpStep3}</li>
            </ol>

            <div className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400">
              <Smartphone className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <span>{t.notifHelpApkNote}</span>
            </div>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 p-3.5 text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <span>{t.notifHelpFallbackNote}</span>
        </div>

        <div className="flex items-center gap-2.5">
          {!isIframe && (
            <button
              type="button"
              onClick={onRecheck}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.notifHelpRecheck}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={`${isIframe ? 'w-full' : 'px-5'} min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer`}
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
};
