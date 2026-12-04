/**
 * Client-side privacy-preserving photo pipeline:
 * - Decodes image via createImageBitmap
 * - Scales longest side to <= 1280px
 * - Re-encodes as JPEG (quality 0.75) via canvas to strip EXIF/GPS metadata
 * - Computes SHA-256 digest via crypto.subtle
 */

const MAX_DIM = 1280;
const JPEG_QUALITY = 0.75;

/**
 * Process an image File into a stripped JPEG Blob + metadata.
 * @param {File} file
 * @returns {Promise<{blob: Blob, width: number, height: number, size_bytes: number, sha256: string}>}
 */
export async function processPhotoFile(file) {
  if (!file || !file.type || !file.type.startsWith("image/")) {
    throw new Error("Please select an image file (JPEG, PNG, or WebP).");
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (_) {
    throw new Error("Could not read this image. Please try another photo.");
  }

  let width = bitmap.width;
  let height = bitmap.height;
  if (width > MAX_DIM || height > MAX_DIM) {
    if (width >= height) {
      height = Math.round((height * MAX_DIM) / width);
      width = MAX_DIM;
    } else {
      width = Math.round((width * MAX_DIM) / height);
      height = MAX_DIM;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  if (typeof bitmap.close === "function") {
    bitmap.close();
  }

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to encode JPEG photo."))),
      "image/jpeg",
      JPEG_QUALITY
    );
  });

  if (blob.size > 1_572_864) {
    throw new Error("Compressed photo is still over 1.5 MB. Please capture a closer shot.");
  }

  const buf = await blob.arrayBuffer();
  const hashBuf = await crypto.subtle.digest("SHA-256", buf);
  const sha256 = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return {
    blob,
    width,
    height,
    size_bytes: blob.size,
    sha256,
  };
}
