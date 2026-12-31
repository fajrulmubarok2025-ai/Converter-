export interface SpeechSegment {
  start: number;
  end: number;
}

/**
 * Detects non-silent speech/audio segments using WebAudio RMS energy analysis.
 * Used for Auto-Cut Silence (vlog/podcast) in the converter engine.
 */
export async function detectSpeechSegments(
  file: File,
  opts?: {
    thresholdDb?: number;
    minSilenceSec?: number;
    paddingSec?: number;
    minSegmentSec?: number;
  },
): Promise<SpeechSegment[]> {
  const thresholdDb = opts?.thresholdDb ?? -32;
  const thresholdAmp = Math.pow(10, thresholdDb / 20);
  const minSilenceSec = opts?.minSilenceSec ?? 0.65;
  const paddingSec = opts?.paddingSec ?? 0.14;
  const minSegmentSec = opts?.minSegmentSec ?? 0.3;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return [];

  const ctx = new AudioCtx();
  try {
    const raw = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(raw.slice(0));
    const totalDur = audioBuf.duration;
    if (!Number.isFinite(totalDur) || totalDur < 1.2) return [];

    const sr = audioBuf.sampleRate;
    const ch0 = audioBuf.getChannelData(0);
    const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
    const winSize = Math.max(256, Math.round(sr * 0.05)); // 50ms windows
    const winDur = winSize / sr;
    const totalWindows = Math.floor(ch0.length / winSize);
    if (totalWindows < 4) return [];

    const active: boolean[] = new Array(totalWindows);
    let rmsSum = 0;
    const rmsVals = new Float32Array(totalWindows);

    for (let w = 0; w < totalWindows; w++) {
      const start = w * winSize;
      const end = start + winSize;
      let sumSq = 0;
      for (let i = start; i < end; i++) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / winSize);
      rmsVals[w] = rms;
      rmsSum += rms;
    }

    // Adaptive threshold so quiet mics aren't wiped out completely
    const avgRms = rmsSum / totalWindows;
    const effThreshold = Math.min(thresholdAmp, Math.max(0.008, avgRms * 0.42));

    for (let w = 0; w < totalWindows; w++) {
      active[w] = rmsVals[w] >= effThreshold;
    }

    // Build initial raw speech spans
    const rawSegs: SpeechSegment[] = [];
    let segStart = -1;
    for (let w = 0; w < totalWindows; w++) {
      if (active[w] && segStart < 0) {
        segStart = w * winDur;
      } else if (!active[w] && segStart >= 0) {
        rawSegs.push({start: segStart, end: w * winDur});
        segStart = -1;
      }
    }
    if (segStart >= 0) {
      rawSegs.push({start: segStart, end: totalDur});
    }
    if (rawSegs.length === 0) return [];

    // Apply padding and merge segments separated by short pauses
    const padded = rawSegs.map((s) => ({
      start: Math.max(0, s.start - paddingSec),
      end: Math.min(totalDur, s.end + paddingSec),
    }));

    const merged: SpeechSegment[] = [padded[0]];
    for (let i = 1; i < padded.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = padded[i];
      if (cur.start - prev.end <= minSilenceSec) {
        prev.end = Math.max(prev.end, cur.end);
      } else {
        merged.push(cur);
      }
    }

    const filtered = merged.filter((s) => s.end - s.start >= minSegmentSec);
    // Keep segment count bounded so FFmpeg filtergraph stays fast on mobile
    if (filtered.length > 24) {
      return filtered.slice(0, 24);
    }
    return filtered;
  } catch {
    return [];
  } finally {
    await ctx.close().catch(() => {});
  }
}
