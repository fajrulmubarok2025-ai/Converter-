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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#131822] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Enlarged Permanent Family Photo */}
        <div className="relative bg-slate-950">
          <img
            src={FAMILY_PHOTO_URL}
            alt={t.familyDefaultTitle}
            className="w-full aspect-square object-cover block"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Permanent Caption */}
        <div className="p-5 sm:p-6 space-y-1.5 text-center">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50 leading-snug">
            {t.familyDefaultTitle}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t.familyDefaultMessage}
          </p>
        </div>
      </div>
    </div>
  );
};
