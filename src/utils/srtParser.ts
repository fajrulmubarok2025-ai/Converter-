export interface SubtitleCue {
  start: number; // seconds
  end: number; // seconds
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const ms = Number(m[4].padEnd(3, '0').slice(0, 3));
  if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(sec) || !Number.isFinite(ms)) {
    return null;
  }
  return h * 3600 + min * 60 + sec + ms / 1000;
}

function sanitizeCueText(raw: string): string {
  // Strip common SRT/ASS formatting tags safely and normalize whitespace.
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

export function parseSrt(raw: string): SubtitleCue[] {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = cleaned.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    let timeLineIdx = 0;
    if (!lines[0].includes('-->') && lines[1]?.includes('-->')) {
      timeLineIdx = 1;
    }
    const timeLine = lines[timeLineIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const parts = timeLine.split('-->');
    if (parts.length < 2) continue;

    const start = parseTimestamp(parts[0]);
    const endPart = parts[1].trim().split(/\s+/)[0] || '';
    const end = parseTimestamp(endPart);
    if (start === null || end === null || end <= start) continue;

    const text = sanitizeCueText(lines.slice(timeLineIdx + 1).join('\n'));
    if (!text) continue;

    cues.push({start, end, text});
  }

  return cues.sort((a, b) => a.start - b.start);
}

export function findActiveCue(cues: SubtitleCue[], timeSec: number): SubtitleCue | null {
  if (!cues.length) return null;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (timeSec >= cue.start && timeSec <= cue.end) {
      return cue;
    }
    if (cue.start > timeSec) break;
  }
  return null;
}
