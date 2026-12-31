import React, {useEffect, useRef, useState} from 'react';
import {RotateCcw} from 'lucide-react';
import type {MergeTransitionType} from '../types';

interface TransitionPreviewStageProps {
  transition: MergeTransitionType;
  durationSec: number;
  clipAThumb?: string;
  clipBThumb?: string;
  clipALabel: string;
  clipBLabel: string;
  transitionLabel: string;
  previewHeaderLabel: string;
  replayAriaLabel: string;
}

type StagePhase = 'clipA' | 'transition' | 'clipB';

function ClipPlate({
  thumb,
  label,
  variant,
}: {
  thumb?: string;
  label: string;
  variant: 'a' | 'b';
}) {
  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      {thumb ? (
        <img
          src={thumb}
          alt=""
          className="w-full h-full object-cover"
          draggable={false}
        />
      ) : (
        <div
          className={`w-full h-full flex items-center justify-center ${
            variant === 'a'
              ? 'bg-gradient-to-br from-[#3D2812] via-[#7A511B] to-[#C89340]'
              : 'bg-gradient-to-br from-[#0F1B33] via-[#1C325B] to-[#3B5990]'
          }`}
        >
          <span className="font-display text-2xl font-bold tracking-tight text-[#FFFDF9]/90 drop-shadow">
            {label}
          </span>
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/25 pointer-events-none" />
      <span className="absolute bottom-2 left-2.5 text-[11px] font-semibold tracking-wide text-[#FFFDF9] drop-shadow">
        {label}
      </span>
    </div>
  );
}

export const TransitionPreviewStage: React.FC<TransitionPreviewStageProps> = ({
  transition,
  durationSec,
  clipAThumb,
  clipBThumb,
  clipALabel,
  clipBLabel,
  transitionLabel,
  previewHeaderLabel,
  replayAriaLabel,
}) => {
  const [phase, setPhase] = useState<StagePhase>('transition');
  const [cycle, setCycle] = useState(0);
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    clearTimers();
    const durMs = Math.max(250, Math.round(durationSec * 1000));
    // Trigger the transition immediately when user selects a new effect or clicks replay
    setPhase('transition');
    const holdBTimer = window.setTimeout(() => {
      setPhase('clipB');
    }, transition === 'none' ? 50 : durMs);
    const holdATimer = window.setTimeout(() => {
      setPhase('clipA');
    }, (transition === 'none' ? 50 : durMs) + 850);
    const loopTimer = window.setTimeout(() => {
      setCycle((c) => c + 1);
    }, (transition === 'none' ? 50 : durMs) + 1500);

    timersRef.current = [holdBTimer, holdATimer, loopTimer];
    return clearTimers;
  }, [transition, durationSec, clipAThumb, clipBThumb, cycle]);

  const durStyle = {
    '--tr-dur': `${Math.max(250, Math.round(durationSec * 1000))}ms`,
  } as React.CSSProperties;

  let outClass = '';
  let inClass = '';
  if (phase === 'transition') {
    if (transition === 'fade') inClass = 'merge-tr-fade-in';
    else if (transition === 'dissolve') inClass = 'merge-tr-dissolve-in';
    else if (transition === 'slideleft') {
      outClass = 'merge-tr-slideleft-out';
      inClass = 'merge-tr-slideleft-in';
    } else if (transition === 'slideright') {
      outClass = 'merge-tr-slideright-out';
      inClass = 'merge-tr-slideright-in';
    } else if (transition === 'wipeleft') inClass = 'merge-tr-wipeleft-in';
    else if (transition === 'wiperight') inClass = 'merge-tr-wiperight-in';
    else if (transition === 'circleopen') inClass = 'merge-tr-circleopen-in';
    else if (transition === 'zoomin') {
      outClass = 'merge-tr-zoomin-out';
      inClass = 'merge-tr-zoomin-in';
    }
  }

  const showClipB = phase === 'clipB' || (phase === 'transition' && transition !== 'none');
  const stageKey = `${transition}-${durationSec}-${cycle}`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#3C2F22] dark:text-[#E7DFCE]">
          {previewHeaderLabel}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono-num text-[#7F5318] dark:text-[#DFB365]">
            {transitionLabel}
            {transition !== 'none' ? ` · ${durationSec}s` : ''}
          </span>
          <button
            type="button"
            onClick={() => setCycle((c) => c + 1)}
            aria-label={replayAriaLabel}
            title={replayAriaLabel}
            className="w-6 h-6 rounded-md flex items-center justify-center text-[#685847] dark:text-[#A89F8F] hover:bg-[#EFE8DB] dark:hover:bg-[#1D2538] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        className="relative aspect-video w-full max-h-44 rounded-2xl overflow-hidden bg-[#140F08] border border-[#8A6028]/20 dark:border-[#DFB365]/20 shadow-inner"
        style={durStyle}
      >
        {/* Base Clip A */}
        <div
          key={`a-${stageKey}`}
          className={`absolute inset-0 will-change-transform ${outClass}`}
          style={{opacity: phase === 'clipB' && transition !== 'none' ? 0 : 1}}
        >
          <ClipPlate thumb={clipAThumb} label={clipALabel} variant="a" />
        </div>

        {/* Incoming Clip B */}
        {showClipB && (
          <div
            key={`b-${stageKey}`}
            className={`absolute inset-0 will-change-transform ${inClass}`}
          >
            <ClipPlate thumb={clipBThumb} label={clipBLabel} variant="b" />
          </div>
        )}

        {/* Instant hard-cut state for 'none' */}
        {transition === 'none' && phase === 'transition' && (
          <div className="absolute inset-0">
            <ClipPlate thumb={clipBThumb} label={clipBLabel} variant="b" />
          </div>
        )}

        {/* Bottom subtle timeline bar */}
        <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-black/35 pointer-events-none">
          <div
            key={`bar-${stageKey}-${phase}`}
            className={`h-full bg-[#DFB365] origin-left ${
              phase === 'clipA'
                ? 'scale-x-0'
                : phase === 'clipB'
                  ? 'scale-x-100'
                  : transition === 'none'
                    ? 'scale-x-100'
                    : 'merge-tr-bar'
            }`}
          />
        </div>
      </div>
    </div>
  );
};
