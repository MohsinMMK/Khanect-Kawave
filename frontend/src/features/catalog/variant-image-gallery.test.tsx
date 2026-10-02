import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { VariantImageGallery } from "./variant-image-gallery"

const first = {
  id: "first",
  variant_id: "variant-1",
  mime: "image/webp",
  position: 0,
  is_primary: true,
  is_active: true,
}
const second = {
  id: "second",
  variant_id: "variant-1",
  mime: "image/webp",
  position: 1,
  is_primary: false,
  is_active: true,
}

afterEach(() => vi.unstubAllGlobals())

function renderGallery(canWrite = true) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <VariantImageGallery variantId="variant-1" canWrite={canWrite} />
    </QueryClientProvider>
  )
}

describe("VariantImageGallery", () => {
  it("uploads compressed local bytes, sets primary, reorders, then deletes", async () => {
    let images = [{ ...first }, { ...second }]
    const requests: {
      method: string
      url: string
      body?: Record<string, unknown>
    }[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        const method = options?.method ?? "GET"
        const body = options?.body
          ? (JSON.parse(options.body as string) as Record<string, unknown>)
          : undefined
        requests.push({ method, url, body })
        if (method === "POST") {
          const added = {
            ...second,
            id: "third",
            position: Number(body?.position),
          }
          images = [...images, added]
          return new Response(JSON.stringify(added))
        }
        if (method === "PATCH") {
          const id = url.split("/").at(-1)
          images = images.map((image) =>
            image.id === id ? ({ ...image, ...body } as typeof image) : image
          )
          if (body?.is_primary)
            images = images.map((image) => ({
              ...image,
              is_primary: image.id === id,
            }))
          return new Response(
            JSON.stringify(images.find((image) => image.id === id))
          )
        }
        if (method === "DELETE") {
          images = images.filter((image) => image.id !== url.split("/").at(-1))
          return new Response(null, { status: 204 })
        }
        return new Response(JSON.stringify(images))
      })
    )
    const bitmap = { width: 2000, height: 1000, close: vi.fn() }
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap)
    )
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    const canvasWidths: number[] = []
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      function (this: HTMLCanvasElement, callback) {
        canvasWidths.push(this.width)
        callback(new Blob(["compressed"], { type: "image/webp" }))
      }
    )
    const user = userEvent.setup()
    renderGallery()
    await screen.findByRole("button", { name: "Set image 2 as primary" })
    await user.upload(
      screen.getByLabelText(/Add image/),
      new File(["original"], "phone.jpg", { type: "image/jpeg" })
    )
    await waitFor(() =>
      expect(requests.some((entry) => entry.method === "POST")).toBe(true)
    )
    expect(
      requests.find((entry) => entry.method === "POST")?.body
    ).toMatchObject({
      bytes_base64: "Y29tcHJlc3NlZA==",
      mime: "image/webp",
      position: 2,
    })
    expect(canvasWidths).toEqual([1600])
    expect(bitmap.close).toHaveBeenCalled()
    await user.click(
      screen.getByRole("button", { name: "Set image 2 as primary" })
    )
    await waitFor(() =>
      expect(
        requests.some(
          (entry) => entry.method === "PATCH" && entry.body?.is_primary === true
        )
      ).toBe(true)
    )
    await user.click(
      screen.getByRole("button", { name: "Move image 2 earlier" })
    )
    await waitFor(() =>
      expect(
        requests.filter(
          (entry) =>
            entry.method === "PATCH" && typeof entry.body?.position === "number"
        ).length
      ).toBe(2)
    )
    await user.click(screen.getByRole("button", { name: "Delete image 2" }))
    await user.click(
      screen.getByRole("button", { name: "Confirm delete image 2" })
    )
    await waitFor(() =>
      expect(requests.some((entry) => entry.method === "DELETE")).toBe(true)
    )
  })

  it("shows local gallery but hides all writes from cashier", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify([first])))
    )
    renderGallery(false)
    expect(
      await screen.findByRole("img", { name: "Primary image for this variant" })
    ).toHaveAttribute("src", "/api/variants/variant-1/images/first")
    expect(screen.queryByLabelText(/Add image/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Delete image/ })
    ).not.toBeInTheDocument()
  })
})
