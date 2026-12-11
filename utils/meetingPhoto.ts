export type MeetingPhotoLimits = {
  lowMemory: boolean;
  maxEdge: number;
  quality: number;
  maxPhotos: number;
  maxInputBytes: number;
};

type ImageSize = { width: number; height: number };

export function isLowMemoryDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.deviceMemory === 'number') return nav.deviceMemory <= 2;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 8;
  return mobile && cores <= 4;
}

export function meetingPhotoLimits(): MeetingPhotoLimits {
  const lowMemory = isLowMemoryDevice();
  return {
    lowMemory,
    maxEdge: lowMemory ? 960 : 1280,
    quality: lowMemory ? 0.5 : 0.65,
    maxPhotos: lowMemory ? 2 : 4,
    maxInputBytes: (lowMemory ? 12 : 20) * 1024 * 1024,
  };
}

function readSize(view: DataView): ImageSize | null {
  if (view.byteLength >= 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 9 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) {
      offset += 2;
      continue;
    }
    const size = view.getUint16(offset + 2);
    if (size < 2) break;
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    }
    offset += 2 + size;
  }
  return null;
}

async function readImageSize(file: Blob): Promise<ImageSize | null> {
  try {
    const view = new DataView(await file.slice(0, 512 * 1024).arrayBuffer());
    return readSize(view);
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the prepared photo'));
    reader.readAsDataURL(blob);
  });
}

function canvasToJpeg(source: CanvasImageSource, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return Promise.reject(new Error('This phone could not prepare the photo'));
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (!blob) reject(new Error('Could not prepare the photo'));
      else resolve(blob);
    }, 'image/jpeg', quality);
  });
}

export function meetingPhotoCount(
  record: {
    checkInPhotos?: unknown;
    completionPhotos?: unknown;
    checkInPhotoCount?: number;
    completionPhotoCount?: number;
  } | null | undefined,
  which: 'checkIn' | 'completion' | 'all' = 'all'
): number {
  if (!record) return 0;
  const one = (
    field: 'checkInPhotos' | 'completionPhotos',
    countField: 'checkInPhotoCount' | 'completionPhotoCount'
  ) => {
    const photos = record[field];
    if (Array.isArray(photos) && photos.length > 0) return photos.length;
    const count = Number(record[countField]);
    if (Number.isFinite(count) && count > 0) return count;
    return Array.isArray(photos) ? photos.length : 0;
  };
  const checkIn = one('checkInPhotos', 'checkInPhotoCount');
  const completion = one('completionPhotos', 'completionPhotoCount');
  if (which === 'checkIn') return checkIn;
  if (which === 'completion') return completion;
  return checkIn + completion;
}

/** Decode a photo already scaled down, so a 2GB phone never holds the full camera frame. */
export async function decodeScaledBitmap(file: Blob, maxEdge: number): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('This phone cannot prepare photos. Try a smaller picture from the gallery.');
  }
  const size = await readImageSize(file);
  const longEdge = size ? Math.max(size.width, size.height) : maxEdge;
  const scale = Math.min(1, maxEdge / Math.max(longEdge, 1));
  const targetWidth = size ? Math.max(1, Math.round(size.width * scale)) : maxEdge;
  const targetHeight = size ? Math.max(1, Math.round(size.height * scale)) : maxEdge;
  const resize = scale < 1
    ? (size && size.width >= size.height
      ? { resizeWidth: targetWidth, resizeQuality: 'low' as const }
      : { resizeHeight: targetHeight, resizeQuality: 'low' as const })
    : undefined;
  try {
    return resize ? await createImageBitmap(file, resize) : await createImageBitmap(file);
  } catch (error) {
    if (file.size > 2 * 1024 * 1024) {
      throw new Error('This phone cannot open a photo this large. Take the picture again.');
    }
    return createImageBitmap(file);
  }
}

/** Shrink a camera photo without decoding the full picture into memory. */
export async function prepareMeetingPhoto(file: Blob, limits = meetingPhotoLimits()): Promise<string> {
  if (file.size > limits.maxInputBytes) {
    throw new Error(`This photo is too large for this phone. Use one under ${Math.round(limits.maxInputBytes / (1024 * 1024))}MB.`);
  }

  const bitmap = await decodeScaledBitmap(file, limits.maxEdge);
  try {
    let quality = limits.quality;
    let blob = await canvasToJpeg(bitmap, bitmap.width, bitmap.height, quality);
    while (blob.size > 380 * 1024 && quality > 0.35) {
      quality -= 0.1;
      blob = await canvasToJpeg(bitmap, bitmap.width, bitmap.height, quality);
    }
    return blobToDataUrl(blob);
  } finally {
    bitmap.close();
  }
}
