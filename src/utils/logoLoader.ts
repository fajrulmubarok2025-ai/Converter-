const MAX_LOGO_FILE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_LOGO_EDGE_PX = 360;

export type LogoLoadError = 'invalid_type' | 'too_large' | 'decode_failed';

export async function loadWatermarkLogoDataUrl(
  file: File,
): Promise<{ok: true; dataUrl: string} | {ok: false; error: LogoLoadError}> {
  if (!file.type || !file.type.startsWith('image/')) {
    return {ok: false, error: 'invalid_type'};
  }
  if (file.size > MAX_LOGO_FILE_BYTES) {
    return {ok: false, error: 'too_large'};
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode'));
      el.src = objUrl;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return {ok: false, error: 'decode_failed'};

    const longest = Math.max(w, h);
    const scale = longest > MAX_LOGO_EDGE_PX ? MAX_LOGO_EDGE_PX / longest : 1;
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return {ok: false, error: 'decode_failed'};
    ctx.drawImage(img, 0, 0, outW, outH);

    // Keep PNG alpha channel intact for clean logo overlays
    const dataUrl = canvas.toDataURL('image/png');
    canvas.width = 0;
    canvas.height = 0;
    return {ok: true, dataUrl};
  } catch {
    return {ok: false, error: 'decode_failed'};
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}
