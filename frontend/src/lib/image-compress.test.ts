import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { compressAvatar, compressProductPhoto } from "./image-compress"

const OPEN_FAILED =
  "This picture could not be opened. Choose a JPEG, PNG or WebP image."

type Encoded = { width: number; type: string; quality: number | undefined }

/**
 * jsdom can't decode or draw pictures: stands in for the browser's bitmap,
 * canvas and encoder. `sizeOf` says how big a canvas encodes, and
 * `writesWebp` whether the browser can write WebP (else it returns PNG).
 */
function stubBrowser({
  width,
  height,
  sizeOf,
  writesWebp = true,
}: {
  width: number
  height: number
  sizeOf: (canvas: HTMLCanvasElement) => number
  writesWebp?: boolean
}) {
  const close = vi.fn()
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width, height, close }))
  )
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    imageSmoothingQuality: "low",
  } as unknown as CanvasRenderingContext2D)
  const encoded: Encoded[] = []
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
    quality?: unknown
  ) {
    encoded.push({
      width: this.width,
      type: type ?? "",
      quality: typeof quality === "number" ? quality : undefined,
    })
    const written = type === "image/webp" && !writesWebp ? "image/png" : type
    callback(new Blob([new Uint8Array(sizeOf(this))], { type: written }))
  })
  return { close, encoded }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("compressProductPhoto", () => {
  const photo = new Blob(["photo"], { type: "image/jpeg" })

  it("says in plain words when the browser cannot open the picture and refuses other file types", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new DOMException("The source image could not be decoded.")
      })
    )
    await expect(compressProductPhoto(photo)).rejects.toThrow(OPEN_FAILED)
    await expect(
      compressProductPhoto(new Blob(["x"], { type: "image/gif" }))
    ).rejects.toThrow("Choose a PNG, WebP, or JPEG image.")
  })

  it("scales the whole picture down until it is within 1 MB", async () => {
    const { close, encoded } = stubBrowser({
      width: 3200,
      height: 2400,
      // About 2 MB, then 1.1 MB, then 0.6 MB as the picture shrinks.
      sizeOf: (canvas) => canvas.width * canvas.height,
    })

    const result = await compressProductPhoto(photo)

    const photos = encoded.slice(0, 3)
    expect(photos.map((entry) => entry.width)).toEqual([1600, 1200, 900])
    expect(photos.map((entry) => entry.quality)).toEqual([0.85, 0.78, 0.71])
    // Then the small copy, until it is within 64 KB.
    expect(encoded.slice(3).map((entry) => entry.width)[0]).toBe(480)
    expect(result.small?.mime).toBe("image/webp")
    expect(result.mime).toBe("image/webp")
    expect(close).toHaveBeenCalledOnce()
  })

  it("writes JPEG where the browser cannot write WebP", async () => {
    const { encoded } = stubBrowser({
      width: 800,
      height: 600,
      sizeOf: () => 1000,
      writesWebp: false,
    })

    const result = await compressProductPhoto(photo)

    expect(result.mime).toBe("image/jpeg")
    expect(encoded.map((entry) => entry.type)).toEqual([
      "image/webp",
      "image/jpeg",
      "image/webp",
      "image/jpeg",
    ])
  })

  it("says so when it stays over 1 MB at every size, and still frees the bitmap", async () => {
    const { close } = stubBrowser({
      width: 800,
      height: 600,
      sizeOf: () => 2 * 1024 * 1024,
    })

    await expect(compressProductPhoto(photo)).rejects.toThrow(
      "Image remains over 1 MB after compression. Choose a smaller image."
    )
    expect(close).toHaveBeenCalledOnce()
  })
})

describe("compressAvatar", () => {
  const avatar = new File(["photo"], "me.jpg", { type: "image/jpeg" })

  it("says in plain words when the browser cannot open the picture, and writes JPEG where the browser cannot write WebP", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new DOMException("The source image could not be decoded.")
      })
    )
    await expect(compressAvatar(avatar)).rejects.toThrow(OPEN_FAILED)

    stubBrowser({
      width: 600,
      height: 600,
      sizeOf: () => 1000,
      writesWebp: false,
    })
    expect((await compressAvatar(avatar)).mime).toBe("image/jpeg")
  })

  it("lowers the quality, then the size, until the square is within 96 KB", async () => {
    const { encoded } = stubBrowser({
      width: 4000,
      height: 3000,
      sizeOf: (canvas) => (canvas.width * canvas.width) / 2,
    })

    const result = await compressAvatar(avatar)

    // 512 px is 128 KB at every quality; 384 px is 72 KB at the first.
    expect(encoded.map((entry) => entry.width)).toEqual([
      512, 512, 512, 512, 512, 384,
    ])
    expect(result.mime).toBe("image/webp")
  })
})
