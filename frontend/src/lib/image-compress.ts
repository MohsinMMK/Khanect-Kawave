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

/** The server keeps item photos of at most 1 MB. */
const PRODUCT_PHOTO_MAX_BYTES = 1024 * 1024
const PRODUCT_PHOTO_SIDE = 1600
const PRODUCT_PHOTO_ATTEMPTS = 7
/** The small copy for cards and lists; the server refuses over 64 KB. */
const SMALL_PHOTO_SIDE = 480
const SMALL_PHOTO_MAX_BYTES = 64 * 1024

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

async function openBitmap(source: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(source)
  } catch {
    throw new Error(
      "This picture could not be opened. Choose a JPEG, PNG or WebP image."
    )
  }
}

/** The picture drawn at one size, and the qualities to try it at. */
type Attempt = { canvas: HTMLCanvasElement; qualities: readonly number[] }

function drawCanvas(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D) => void
): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) {
    throw new Error("Pictures cannot be processed in this browser.")
  }
  draw(context)
  return canvas
}

/** The centered square of the picture at each avatar size, largest first. */
function* avatarAttempts(bitmap: ImageBitmap): Generator<Attempt> {
  const square = Math.min(bitmap.width, bitmap.height)
  const left = (bitmap.width - square) / 2
  const top = (bitmap.height - square) / 2
  for (const limit of AVATAR_SIDES) {
    const side = Math.max(1, Math.min(limit, square))
    yield {
      canvas: drawCanvas(side, side, (context) => {
        context.imageSmoothingQuality = "high"
        context.drawImage(bitmap, left, top, square, square, 0, 0, side, side)
      }),
      qualities: QUALITIES,
    }
  }
}

/** The whole picture, at most `side` px on its longer side, then 25% smaller each time. */
function* productPhotoAttempts(
  bitmap: ImageBitmap,
  side = PRODUCT_PHOTO_SIDE
): Generator<Attempt> {
  let scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  for (let attempt = 0; attempt < PRODUCT_PHOTO_ATTEMPTS; attempt += 1) {
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    yield {
      canvas: drawCanvas(width, height, (context) =>
        context.drawImage(bitmap, 0, 0, width, height)
      ),
      qualities: [Math.max(0.45, 0.85 - attempt * 0.07)],
    }
    scale *= 0.75
  }
}

/**
 * Encodes the picture as WebP at each attempt's size and qualities, in
 * turn, until one fits `maxBytes`. Browsers that cannot write WebP hand back
 * PNG; JPEG is used from then on. Null when none fits.
 */
async function encodeWithin(
  maxBytes: number,
  attempts: Iterable<Attempt>
): Promise<EncodedImage | null> {
  let type = "image/webp"
  for (const { canvas, qualities } of attempts) {
    for (const quality of qualities) {
      let blob = await encode(canvas, type, quality)
      if (blob.type !== type) {
        type = "image/jpeg"
        blob = await encode(canvas, type, quality)
      }
      if (blob.size <= maxBytes) {
        return { bytes_base64: await readBase64(blob), mime: blob.type }
      }
    }
  }
  return null
}

/** Opens the picture, encodes it within `maxBytes` and frees the bitmap. */
async function compress(
  source: Blob,
  maxBytes: number,
  attempts: (bitmap: ImageBitmap) => Iterable<Attempt>,
  tooLarge: string
): Promise<EncodedImage> {
  const bitmap = await openBitmap(source)
  try {
    const encoded = await encodeWithin(maxBytes, attempts(bitmap))
    if (!encoded) throw new Error(tooLarge)
    return encoded
  } finally {
    bitmap.close()
  }
}

export async function compressAvatar(file: File): Promise<EncodedImage> {
  if (file.type && !file.type.startsWith("image/")) {
    throw new Error("Choose a photo or image file.")
  }
  if (file.size > AVATAR_SOURCE_MAX_BYTES) {
    throw new Error("Choose a picture under 30 MB.")
  }
  return compress(
    file,
    AVATAR_TARGET_BYTES,
    avatarAttempts,
    "This picture stays too large. Choose a simpler one."
  )
}

/**
 * An item's product photo: the whole picture, scaled to at most 1600 px on
 * its longer side and encoded as WebP (JPEG where the browser cannot write
 * WebP), lowering quality and then size until it is at most 1 MB. With it
 * comes the small copy that cards and lists show.
 */
export async function compressProductPhoto(
  image: Blob
): Promise<EncodedImage & { small: EncodedImage | null }> {
  if (!["image/png", "image/webp", "image/jpeg"].includes(image.type)) {
    throw new Error("Choose a PNG, WebP, or JPEG image.")
  }
  if (image.size > 20 * 1024 * 1024) {
    throw new Error("Choose a source image under 20 MB.")
  }
  const bitmap = await openBitmap(image)
  try {
    const photo = await encodeWithin(
      PRODUCT_PHOTO_MAX_BYTES,
      productPhotoAttempts(bitmap)
    )
    if (!photo)
      throw new Error(
        "Image remains over 1 MB after compression. Choose a smaller image."
      )
    const small = await encodeWithin(
      SMALL_PHOTO_MAX_BYTES,
      productPhotoAttempts(bitmap, SMALL_PHOTO_SIDE)
    )
    return { ...photo, small }
  } finally {
    bitmap.close()
  }
}
