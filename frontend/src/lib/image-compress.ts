/**
 * Shrinks a chosen photo into a small square profile picture in the browser,
 * so large camera photos upload quickly and the server keeps one tiny image.
 * The centre square is kept, scaled to at most 512 px and encoded as WebP
 * (JPEG where the browser cannot write WebP), lowering quality and then size
 * until it fits.
 */

/** Largest photo accepted before shrinking; phones can take 20 MB+ shots. */
export const AVATAR_SOURCE_MAX_BYTES = 30 * 1024 * 1024
/** Aim for this size; the server refuses anything over 128 KB. */
const AVATAR_TARGET_BYTES = 96 * 1024
const AVATAR_SIDES = [512, 384, 256, 192] as const
const QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5] as const

export type EncodedImage = { bytes_base64: string; mime: string }

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("The picture could not be compressed.")),
      type,
      quality
    )
  })
}

function readBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string")
        resolve(reader.result.split(",")[1] ?? "")
      else reject(new Error("The picture could not be read."))
    }
    reader.onerror = () => reject(new Error("The picture could not be read."))
    reader.readAsDataURL(blob)
  })
}

export async function compressAvatar(file: File): Promise<EncodedImage> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error("Choose a photo or image file.")
  }
  if (file.size > AVATAR_SOURCE_MAX_BYTES) {
    throw new Error("Choose a picture under 30 MB.")
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(
      "This picture could not be opened. Choose a JPEG, PNG or WebP image."
    )
  }
  try {
    const square = Math.min(bitmap.width, bitmap.height)
    const left = (bitmap.width - square) / 2
    const top = (bitmap.height - square) / 2
    let type = "image/webp"
    for (const limit of AVATAR_SIDES) {
      const side = Math.max(1, Math.min(limit, square))
      const canvas = document.createElement("canvas")
      canvas.width = side
      canvas.height = side
      const context = canvas.getContext("2d")
      if (!context) {
        throw new Error("Pictures cannot be processed in this browser.")
      }
      context.imageSmoothingQuality = "high"
      context.drawImage(bitmap, left, top, square, square, 0, 0, side, side)
      for (const quality of QUALITIES) {
        let blob = await encode(canvas, type, quality)
        // Browsers that cannot write WebP hand back PNG; use JPEG instead.
        if (blob.type !== type) {
          type = "image/jpeg"
          blob = await encode(canvas, type, quality)
        }
        if (blob.size <= AVATAR_TARGET_BYTES) {
          return { bytes_base64: await readBase64(blob), mime: blob.type }
        }
      }
    }
    throw new Error("This picture stays too large. Choose a simpler one.")
  } finally {
    bitmap.close()
  }
}
