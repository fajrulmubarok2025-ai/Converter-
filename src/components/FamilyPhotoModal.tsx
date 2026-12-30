import React, {useEffect} from 'react';
import {X} from 'lucide-react';
import type {TranslationKeys} from '../i18n';

export const FAMILY_PHOTO_URL = '/assets/aistudio/keluarga_fajrul_e96ed9d6.png';

interface FamilyPhotoModalProps {
  open: boolean;
  onClose: () => void;
  t: TranslationKeys;
}

export const FamilyPhotoModal: React.FC<FamilyPhotoModalProps> = ({open, onClose, t}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-backdrop-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-[28px] bg-white/95 dark:bg-[#0E131E]/95 border border-amber-200/40 dark:border-amber-300/20 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.8)] overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Enlarged Permanent Family Photo */}
        <div className="relative bg-slate-950">
          <img
            src={FAMILY_PHOTO_URL}
            alt={t.familyDefaultTitle}
            className="w-full aspect-square object-cover block"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="absolute top-3.5 right-3.5 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 active:scale-95 text-white flex items-center justify-center backdrop-blur-md border border-white/15 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="batik-rule w-full" />

        {/* Permanent Caption */}
        <div className="p-6 space-y-2 text-center bg-[#FFFDF9] dark:bg-[#101522]">
          <h2 className="font-display text-2xl font-bold text-[#1E1610] dark:text-[#F6E2B3] leading-snug">
            {t.familyDefaultTitle}
          </h2>
          <p className="text-sm text-[#5C4B3B] dark:text-[#CBC1AF] leading-relaxed">
            {t.familyDefaultMessage}
          </p>
        </div>
      </div>
    </div>
  );
};
