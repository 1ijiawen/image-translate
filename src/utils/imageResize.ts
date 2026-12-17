import type { ExportImageFormat } from '../types';

export type SizeFitMode = 'contain-stretch' | 'cover';

export interface AlignedImageResult {
  dataUri: string;
  width: number;
  height: number;
  rawWidth: number;
  rawHeight: number;
  aligned: boolean;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      resolve(img);
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      reject(new Error('无法解码生成图片以对齐尺寸'));
    };
    img.src = src;
  });
}

let resizeQueue: Promise<void> = Promise.resolve();

function runSerializedResize<T>(task: () => Promise<T>): Promise<T> {
  const run = resizeQueue.then(task, task);
  resizeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * High-quality multi-step canvas resample from a source canvas/image to exact (targetW, targetH).
 * Stepping down by 0.5x when shrinking > 2x avoids aliasing on sharp App Store UI typography.
 */
function resampleToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  let cur: HTMLCanvasElement | HTMLImageElement = source;
  let curSx = sx;
  let curSy = sy;
  let curSw = sw;
  let curSh = sh;
  const tempCanvases: HTMLCanvasElement[] = [];

  try {
    // First extract crop region if needed, then step down progressively for large downscales
    while (curSw / targetW > 2 || curSh / targetH > 2) {
      const nextW = Math.max(targetW, Math.round(curSw / 2));
      const nextH = Math.max(targetH, Math.round(curSh / 2));
      const stepCanvas = document.createElement('canvas');
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      const stepCtx = stepCanvas.getContext('2d');
      if (!stepCtx) {
        releaseCanvas(stepCanvas);
        break;
      }
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(cur, curSx, curSy, curSw, curSh, 0, 0, nextW, nextH);
      tempCanvases.push(stepCanvas);
      cur = stepCanvas;
      curSx = 0;
      curSy = 0;
      curSw = nextW;
      curSh = nextH;
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetW;
    outCanvas.height = targetH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      releaseCanvas(outCanvas);
      throw new Error('浏览器不支持 Canvas 2D 图像处理');
    }

    // Opaque white fill ensures zero transparent pixels (App Store Connect rejects alpha transparency)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, curSx, curSy, curSw, curSh, 0, 0, targetW, targetH);

    return outCanvas;
  } finally {
    for (const c of tempCanvases) {
      releaseCanvas(c);
    }
  }
}

/**
 * Read pixel dimensions of an image Data URI without modifying it.
 */
export async function measureImageDataUri(
  dataUri: string
): Promise<{ width: number; height: number }> {
  try {
    const img = await loadHtmlImage(dataUri);
    return { width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return { width: 0, height: 0 };
  }
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function pngCrc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  view.setUint32(8 + data.length, pngCrc32(out.subarray(4, 8 + data.length)));
  return out;
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('编码 PNG 失败'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Encode a Canvas into a lossless 24-bit RGB PNG (colorType=2, NO alpha channel).
 * App Store Connect rejects PNG screenshots containing an alpha channel (colorType=6 RGBA).
 * Falls back gracefully to standard canvas.toDataURL('image/png') if CompressionStream is unavailable.
 */
export async function canvasToOpaqueRgbPngDataUri(canvas: HTMLCanvasElement): Promise<string> {
  if (typeof CompressionStream === 'undefined') {
    return canvas.toDataURL('image/png');
  }
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas.toDataURL('image/png');

    const w = canvas.width;
    const h = canvas.height;
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const stride = 1 + w * 3;
    const raw = new Uint8Array(h * stride);

    for (let y = 0; y < h; y++) {
      const rowOffset = y * stride;
      raw[rowOffset] = 0; // filter type: None
      let srcIdx = y * w * 4;
      let dstIdx = rowOffset + 1;
      for (let x = 0; x < w; x++) {
        raw[dstIdx++] = rgba[srcIdx++];
        raw[dstIdx++] = rgba[srcIdx++];
        raw[dstIdx++] = rgba[srcIdx++];
        srcIdx++; // drop alpha channel
      }
    }

    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const writePromise = writer.write(raw).then(() => writer.close());
    const compressedPromise = new Response(cs.readable).arrayBuffer();
    const [, compressedBuf] = await Promise.all([writePromise, compressedPromise]);
    const idatData = new Uint8Array(compressedBuf);

    const ihdrData = new Uint8Array(13);
    const ihdrView = new DataView(ihdrData.buffer);
    ihdrView.setUint32(0, w);
    ihdrView.setUint32(4, h);
    ihdrData[8] = 8; // bit depth
    ihdrData[9] = 2; // color type: Truecolor RGB (no alpha)
    ihdrData[10] = 0; // compression
    ihdrData[11] = 0; // filter
    ihdrData[12] = 0; // interlace

    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdrChunk = makePngChunk('IHDR', ihdrData);
    const idatChunk = makePngChunk('IDAT', idatData);
    const iendChunk = makePngChunk('IEND', new Uint8Array(0));

    const pngBlob = new Blob(
      [
        signature.buffer as ArrayBuffer,
        ihdrChunk.buffer as ArrayBuffer,
        idatChunk.buffer as ArrayBuffer,
        iendChunk.buffer as ArrayBuffer,
      ],
      { type: 'image/png' }
    );
    return await blobToDataUri(pngBlob);
  } catch {
    return canvas.toDataURL('image/png');
  }
}

/**
 * Infer the original image's format from its Data URI MIME header or filename extension.
 * Keeps PNG -> png, JPG/JPEG -> jpg, WebP -> webp (fallback: png).
 */
export function inferImageFormatFromSource(
  sourceDataUri?: string,
  sourceFileName?: string
): ExportImageFormat {
  const header = (sourceDataUri || '').slice(0, 32).toLowerCase();
  if (header.startsWith('data:image/jpeg') || header.startsWith('data:image/jpg')) {
    return 'jpg';
  }
  if (header.startsWith('data:image/webp')) {
    return 'webp';
  }
  if (header.startsWith('data:image/png')) {
    return 'png';
  }
  const lowerName = (sourceFileName || '').trim().toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    return 'jpg';
  }
  if (lowerName.endsWith('.webp')) {
    return 'webp';
  }
  return 'png';
}

export async function encodeCanvasByFormat(
  canvas: HTMLCanvasElement,
  format: ExportImageFormat = 'png'
): Promise<string> {
  if (format === 'jpg') {
    return canvas.toDataURL('image/jpeg', 0.92);
  }
  if (format === 'webp') {
    const encoded = canvas.toDataURL('image/webp', 0.92);
    if (encoded.startsWith('data:image/webp')) {
      return encoded;
    }
  }
  return canvasToOpaqueRgbPngDataUri(canvas);
}

/**
 * Convert an image Data URI to the requested export format (opaque 24-bit RGB PNG, JPG, or WebP).
 * Short-circuits with zero work when the input Data URI already matches the target format.
 */
export async function convertDataUriFormat(
  imageDataUri: string,
  format: ExportImageFormat = 'png'
): Promise<{ dataUri: string; ext: ExportImageFormat; mime: string }> {
  const mime =
    format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const lowerHeader = imageDataUri.slice(0, 32).toLowerCase();
  if (
    (format === 'jpg' &&
      (lowerHeader.startsWith('data:image/jpeg') || lowerHeader.startsWith('data:image/jpg'))) ||
    (format === 'webp' && lowerHeader.startsWith('data:image/webp')) ||
    (format === 'png' && lowerHeader.startsWith('data:image/png'))
  ) {
    return { dataUri: imageDataUri, ext: format, mime };
  }

  return runSerializedResize(async () => {
    const img = await loadHtmlImage(imageDataUri);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) {
      return { dataUri: imageDataUri, ext: format, mime };
    }
    const outCanvas = resampleToCanvas(img, 0, 0, w, h, w, h);
    try {
      const dataUri = await encodeCanvasByFormat(outCanvas, format);
      return { dataUri, ext: format, mime };
    } finally {
      releaseCanvas(outCanvas);
    }
  });
}

/**
 * Align a generated image to exact (targetWidth, targetHeight) pixels,
 * exported as an opaque 24-bit RGB PNG or high-quality JPG (zero alpha channel, App Store Connect ready).
 * - 'contain-stretch' (default): keeps 100% of screenshot content without cropping edges.
 * - 'cover': preserves aspect ratio via centered crop (if aspect ratio differs > 1.5%).
 */
export async function alignImageToExactSize(
  imageDataUri: string,
  targetWidth: number,
  targetHeight: number,
  fitMode: SizeFitMode = 'contain-stretch',
  format: ExportImageFormat = 'png'
): Promise<AlignedImageResult> {
  return runSerializedResize(async () => {
    const img = await loadHtmlImage(imageDataUri);
    const rawWidth = img.naturalWidth;
    const rawHeight = img.naturalHeight;

    if (!targetWidth || !targetHeight || targetWidth <= 0 || targetHeight <= 0) {
      const outCanvas = resampleToCanvas(img, 0, 0, rawWidth, rawHeight, rawWidth, rawHeight);
      try {
        const outDataUri = await encodeCanvasByFormat(outCanvas, format);
        return {
          dataUri: outDataUri,
          width: rawWidth,
          height: rawHeight,
          rawWidth,
          rawHeight,
          aligned: false,
        };
      } finally {
        releaseCanvas(outCanvas);
      }
    }

    let sx = 0;
    let sy = 0;
    let sw = rawWidth;
    let sh = rawHeight;

    if (fitMode === 'cover') {
      const rawRatio = rawWidth / rawHeight;
      const targetRatio = targetWidth / targetHeight;
      const ratioDelta = Math.abs(rawRatio - targetRatio) / targetRatio;
      if (ratioDelta > 0.015) {
        if (rawRatio > targetRatio) {
          // Generated image is wider than target: crop left & right symmetrically
          sw = Math.round(rawHeight * targetRatio);
          sx = Math.round((rawWidth - sw) / 2);
        } else {
          // Generated image is taller than target: crop top & bottom symmetrically
          sh = Math.round(rawWidth / targetRatio);
          sy = Math.round((rawHeight - sh) / 2);
        }
      }
    }

    const outCanvas = resampleToCanvas(img, sx, sy, sw, sh, targetWidth, targetHeight);
    try {
      const outDataUri = await encodeCanvasByFormat(outCanvas, format);
      return {
        dataUri: outDataUri,
        width: targetWidth,
        height: targetHeight,
        rawWidth,
        rawHeight,
        aligned: rawWidth !== targetWidth || rawHeight !== targetHeight,
      };
    } finally {
      releaseCanvas(outCanvas);
    }
  });
}

/**
 * Create a lightweight JPEG Data URI (max side <= maxSide px) for fast VLM QC inspection
 * without mutating or degrading the actual full-resolution exported image.
 */
export async function createQcInspectionDataUri(
  imageDataUri: string,
  maxSide = 1536
): Promise<string> {
  if (!imageDataUri) return '';
  try {
    return await runSerializedResize(async () => {
      const img = await loadHtmlImage(imageDataUri);
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) return imageDataUri;
      const scale = Math.max(w, h) > maxSide ? maxSide / Math.max(w, h) : 1;
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const outCanvas = resampleToCanvas(img, 0, 0, w, h, targetW, targetH);
      try {
        return outCanvas.toDataURL('image/jpeg', 0.88);
      } finally {
        releaseCanvas(outCanvas);
      }
    });
  } catch {
    return imageDataUri;
  }
}
