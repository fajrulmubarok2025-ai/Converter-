import React from 'react';
import {FileAudio, FileVideo, Image as ImageIcon, Trash2} from 'lucide-react';
import type {AppTab, HistoryRecord, LanguageCode} from '../types';
import type {TranslationKeys} from '../i18n';
import {formatBytes, formatRelativeTime} from '../utils/mediaUtils';

interface HistoryViewProps {
  t: TranslationKeys;
  lang: LanguageCode;
  records: HistoryRecord[];
  onClearAll: () => void;
  onNavigate: (tab: AppTab) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  t,
  lang,
  records,
  onClearAll,
  onNavigate,
}) => {
  const totalSaved = records.reduce(
    (sum, r) => sum + Math.max(0, r.originalSize - r.outputSize),
    0,
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.historyTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400">
            {t.historySubtitle}
          </p>
        </div>

        {records.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>{t.historyClearAll}</span>
          </button>
        )}
      </div>

      {/* Summary metrics row */}
      <div className="grid grid-cols-2 gap-4 max-w-xl">
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t.historyTotalFiles}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-slate-900 dark:text-white">
            {records.length}
          </div>
        </div>
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t.historyTotalSaved}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
            {formatBytes(totalSaved)}
          </div>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="cinema-card rounded-3xl px-6 py-12 text-center space-y-5">
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {t.historyEmpty}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('converter')}
              className="btn-cinema min-h-[44px] px-5 rounded-xl text-white text-sm font-semibold cursor-pointer"
            >
              {t.historyGoVideo}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('photo')}
              className="min-h-[44px] px-5 rounded-xl border border-slate-200/80 dark:border-white/[0.1] text-slate-800 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-white/[0.06] active:scale-[0.97] transition-all cursor-pointer"
            >
              {t.historyGoPhoto}
            </button>
          </div>
        </div>
      ) : (
        <div className="cinema-card rounded-3xl divide-y divide-slate-100 dark:divide-white/[0.06] overflow-hidden">
          {records.map((item) => {
            const Icon =
              item.kind === 'photo'
                ? ImageIcon
                : item.kind === 'audio'
                  ? FileAudio
                  : FileVideo;
            const kindLabel =
              item.kind === 'photo'
                ? t.historyKindPhoto
                : item.kind === 'audio'
                  ? t.historyKindAudio
                  : t.historyKindVideo;
            const savedPct =
              item.originalSize > item.outputSize && item.originalSize > 0
                ? Math.round(((item.originalSize - item.outputSize) / item.originalSize) * 100)
                : 0;

            return (
              <div key={item.id} className="px-5 py-4 flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {item.outputName}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    <span>{kindLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num uppercase">{item.format}</span>
                    {item.dimensions && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{item.dimensions}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(item.timestamp, lang)}</span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-sm font-semibold font-mono-num text-slate-900 dark:text-slate-100">
                    {formatBytes(item.outputSize)}
                  </div>
                  {savedPct > 0 && (
                    <div className="text-xs font-medium font-mono-num text-emerald-600 dark:text-emerald-400">
                      -{savedPct}%
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
