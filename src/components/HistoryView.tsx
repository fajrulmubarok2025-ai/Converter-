import React, {useMemo, useState} from 'react';
import {FileAudio, FileVideo, Image as ImageIcon, Search, Trash2, X} from 'lucide-react';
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

type KindFilter = 'all' | 'video' | 'audio' | 'photo';

export const HistoryView: React.FC<HistoryViewProps> = ({
  t,
  lang,
  records,
  onClearAll,
  onNavigate,
}) => {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');

  const totalSaved = useMemo(
    () => records.reduce((sum, r) => sum + Math.max(0, r.originalSize - r.outputSize), 0),
    [records],
  );

  const counts = useMemo(() => {
    let video = 0;
    let audio = 0;
    let photo = 0;
    for (const r of records) {
      if (r.kind === 'video') video++;
      else if (r.kind === 'audio') audio++;
      else photo++;
    }
    return {all: records.length, video, audio, photo};
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        item.outputName.toLowerCase().includes(q) ||
        item.originalName.toLowerCase().includes(q) ||
        item.format.toLowerCase().includes(q)
      );
    });
  }, [records, kindFilter, query]);

  const filterOptions: {id: KindFilter; label: string; count: number}[] = [
    {id: 'all', label: lang === 'id' ? 'Semua' : 'All', count: counts.all},
    {id: 'video', label: t.historyKindVideo, count: counts.video},
    {id: 'audio', label: t.historyKindAudio, count: counts.audio},
    {id: 'photo', label: t.historyKindPhoto, count: counts.photo},
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#1E1610] dark:text-[#F6F0E4]">
            {t.historyTitle}
          </h1>
          <p className="text-sm sm:text-[15px] text-[#685847] dark:text-[#A89F8F]">
            {t.historySubtitle}
          </p>
        </div>

        {records.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-sm font-medium text-[#4A3B2C] dark:text-[#DDD4C4] hover:text-red-600 dark:hover:text-red-400 hover:border-red-300 dark:hover:border-red-900/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>{t.historyClearAll}</span>
          </button>
        )}
      </div>

      {/* Summary metrics row */}
      <div className="grid grid-cols-2 gap-4 max-w-xl">
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
            {t.historyTotalFiles}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-[#1E1610] dark:text-[#F6F0E4]">
            {records.length}
          </div>
        </div>
        <div className="cinema-card rounded-2xl p-5">
          <div className="text-xs font-medium text-[#685847] dark:text-[#A89F8F]">
            {t.historyTotalSaved}
          </div>
          <div className="mt-1 font-display text-3xl font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
            {formatBytes(totalSaved)}
          </div>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="cinema-card rounded-3xl px-6 py-12 text-center space-y-5">
          <p className="text-sm text-[#685847] dark:text-[#A89F8F] max-w-md mx-auto">
            {t.historyEmpty}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('converter')}
              className="btn-cinema min-h-[44px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
            >
              {t.historyGoVideo}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('photo')}
              className="min-h-[44px] px-5 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 text-[#2E231A] dark:text-[#EAE2D3] text-sm font-semibold hover:bg-[#EFE8DB]/60 dark:hover:bg-[#181F31] active:scale-[0.97] transition-all cursor-pointer"
            >
              {t.historyGoPhoto}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search & Media Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#8E5F1E] dark:text-[#DFB365] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  lang === 'id'
                    ? 'Cari nama file atau format...'
                    : 'Search filename or format...'
                }
                aria-label={lang === 'id' ? 'Cari riwayat' : 'Search history'}
                className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-[#8A6028]/20 dark:border-[#DFB365]/20 bg-[#FFFDF9] dark:bg-[#101522] text-sm text-[#1E1610] dark:text-[#F6F0E4] placeholder:text-[#8E7D6A] dark:placeholder:text-[#7F776A] focus:outline-none focus:border-[#8E5F1E] dark:focus:border-[#DFB365]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t.close}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#685847] hover:text-[#1E1610] dark:text-[#A89F8F] dark:hover:text-[#F6F0E4] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFE8DB]/80 dark:bg-[#141A29] border border-[#8A6028]/12 dark:border-[#DFB365]/12 overflow-x-auto no-scrollbar">
              {filterOptions.map((opt) => {
                const active = kindFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setKindFilter(opt.id)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-[#FFFDF9] dark:bg-[#1E2538] text-[#8E5F1E] dark:text-[#DFB365] shadow-sm'
                        : 'text-[#685847] dark:text-[#A89F8F] hover:text-[#1E1610] dark:hover:text-[#F6F0E4]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="font-mono-num text-[11px] opacity-70">{opt.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="cinema-card rounded-3xl px-6 py-10 text-center space-y-3">
              <p className="text-sm text-[#685847] dark:text-[#A89F8F]">
                {lang === 'id'
                  ? 'Tidak ada riwayat yang cocok dengan pencarian atau filter.'
                  : 'No history items match your search or filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setKindFilter('all');
                }}
                className="text-xs font-semibold text-[#8E5F1E] dark:text-[#DFB365] hover:underline cursor-pointer"
              >
                {lang === 'id' ? 'Atur ulang filter' : 'Reset filters'}
              </button>
            </div>
          ) : (
            <div className="cinema-card rounded-3xl divide-y divide-[#8A6028]/10 dark:divide-[#DFB365]/10 overflow-hidden">
              {filteredRecords.map((item) => {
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
                    <div className="w-10 h-10 rounded-xl bg-[#EFE8DB]/90 dark:bg-[#1A2133] text-[#8E5F1E] dark:text-[#DFB365] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[#1E1610] dark:text-[#F6F0E4] truncate">
                        {item.outputName}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#685847] dark:text-[#A89F8F]">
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
                      <div className="text-sm font-semibold font-mono-num text-[#1E1610] dark:text-[#F6F0E4]">
                        {formatBytes(item.outputSize)}
                      </div>
                      {savedPct > 0 && (
                        <div className="text-xs font-medium font-mono-num text-emerald-700 dark:text-emerald-400">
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
      )}
    </div>
  );
};
