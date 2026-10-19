import type { Brand, Product } from "@/lib/types"

/** Logo file types a brand accepts. */
export const logoTypes = [
  "image/png",
  "image/webp",
  "image/jpeg",
  "image/svg+xml",
]

export async function encodeLogo(file: File): Promise<string> {
  if (!logoTypes.includes(file.type) || file.size > 512 * 1024) {
    throw new Error("Choose a PNG, WebP, JPEG, or SVG logo under 512 KB.")
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result.split(",")[1] ?? "")
      } else {
        reject(new Error("Logo could not be read. Choose another file."))
      }
    }
    reader.onerror = () =>
      reject(new Error("Logo could not be read. Choose another file."))
    reader.readAsDataURL(file)
  })
}

/** A blank product carrying only the brand, to start Add item on it. */
export function brandTemplate(brand: Brand): Product {
  return {
    id: "",
    name: "",
    brand: brand.name,
    brand_id: brand.id,
    brand_name: brand.name,
    brand_has_logo: brand.has_logo,
    category_id: null,
    category_name: null,
    attributes: [],
    notes: "",
    is_active: true,
  }
}
