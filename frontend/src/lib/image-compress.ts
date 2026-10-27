/**
 * Shrinks pictures in the browser before they upload, so large camera photos
 * upload quickly and the server keeps small images: a square profile picture
 * (`compressAvatar`) or an item's product photo (`compressProductPhoto`).
 */

/** Largest photo accepted before shrinking; phones can take 20 MB+ shots. */
const AVATAR_SOURCE_MAX_BYTES = 30 * 1024 * 1024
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

/** The server keeps item photos of at most 1 MB. */
const PRODUCT_PHOTO_MAX_BYTES = 1024 * 1024
const PRODUCT_PHOTO_SIDE = 1600

/**
 * An item's product photo: the whole picture, scaled to at most 1600 px on
 * its longer side and encoded as WebP, lowering quality and then size until
 * it is at most 1 MB.
 */
export async function compressProductPhoto(image: Blob): Promise<EncodedImage> {
  if (!["image/png", "image/webp", "image/jpeg"].includes(image.type)) {
    throw new Error("Choose a PNG, WebP, or JPEG image.")
  }
  if (image.size > 20 * 1024 * 1024) {
    throw new Error("Choose a source image under 20 MB.")
  }
  const bitmap = await createImageBitmap(image)
  try {
    let scale = Math.min(
      1,
      PRODUCT_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height)
    )
    for (let attempt = 0; attempt < 7; attempt++) {
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext("2d")
      if (!context)
        throw new Error("Image processing unavailable in this browser.")
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await encode(
        canvas,
        "image/webp",
        Math.max(0.45, 0.85 - attempt * 0.07)
      )
      if (blob.size <= PRODUCT_PHOTO_MAX_BYTES) {
        return { bytes_base64: await readBase64(blob), mime: blob.type }
      }
      scale *= 0.75
    }
    throw new Error(
      "Image remains over 1 MB after compression. Choose a smaller image."
    )
  } finally {
    bitmap.close()
  }
}
