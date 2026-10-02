/** Reviewed manufacturer examples, not a live feed or a promise of local availability. */
export type MarketModel = {
  brand: string
  name: string
  category: "Phone" | "Tablet" | "Laptop"
  identifierKind: "imei" | "serial"
  configurations: readonly string[]
  colors: readonly string[]
  sourceUrl: string
}

export const marketModels: readonly MarketModel[] = [
  {
    brand: "Apple",
    name: "iPhone 16",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["128 GB", "256 GB", "512 GB"],
    colors: ["Black", "White", "Pink", "Teal", "Ultramarine"],
    sourceUrl: "https://www.apple.com/sa/iphone-16/specs/",
  },
  {
    brand: "Apple",
    name: "iPhone 16 Plus",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["128 GB", "256 GB", "512 GB"],
    colors: ["Black", "White", "Pink", "Teal", "Ultramarine"],
    sourceUrl: "https://www.apple.com/sa/iphone-16/specs/",
  },
  {
    brand: "Apple",
    name: "iPad Air 11-inch (M3)",
    category: "Tablet",
    identifierKind: "serial",
    configurations: ["128 GB", "256 GB", "512 GB", "1 TB"],
    colors: ["Blue", "Purple", "Starlight", "Space Gray"],
    sourceUrl:
      "https://www.apple.com/qa/newsroom/2025/03/apple-introduces-ipad-air-with-powerful-m3-chip-and-new-magic-keyboard/",
  },
  {
    brand: "Apple",
    name: "MacBook Air 13-inch (M4, 2025)",
    category: "Laptop",
    identifierKind: "serial",
    configurations: ["16 GB / 256 GB", "16 GB / 512 GB"],
    colors: ["Sky Blue", "Silver", "Starlight", "Midnight"],
    sourceUrl: "https://support.apple.com/en-ie/122209",
  },
  {
    brand: "Samsung",
    name: "Galaxy S25",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["128 GB", "256 GB", "512 GB"],
    colors: ["Icyblue", "Navy", "Silver Shadow", "Mint"],
    sourceUrl: "https://www.samsung.com/ae/smartphones/galaxy-s25/specs/",
  },
  {
    brand: "Samsung",
    name: "Galaxy S25+",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["256 GB", "512 GB"],
    colors: ["Icyblue", "Navy", "Silver Shadow", "Mint"],
    sourceUrl: "https://www.samsung.com/ae/smartphones/galaxy-s25/specs/",
  },
  {
    brand: "Samsung",
    name: "Galaxy S25 Ultra",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["256 GB", "512 GB", "1 TB"],
    colors: ["Titanium Silverblue", "Titanium Black", "Titanium Gray"],
    sourceUrl: "https://www.samsung.com/ae/smartphones/galaxy-s25/specs/",
  },
  {
    brand: "Xiaomi",
    name: "Redmi Note 14 Pro 5G",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["8 GB / 256 GB", "12 GB / 256 GB", "12 GB / 512 GB"],
    colors: ["Midnight Black", "Coral Green", "Lavender Purple", "Sand Gold"],
    sourceUrl: "https://www.mi.com/my/product/redmi-note-14-pro-5g/specs/",
  },
  {
    brand: "vivo",
    name: "X200 Pro",
    category: "Phone",
    identifierKind: "imei",
    configurations: ["16 GB / 512 GB"],
    colors: ["Titanium"],
    sourceUrl: "https://www.vivo.com/ae/en/products/param/x200-pro",
  },
]

export function marketModelsForBrand(brandName: string): MarketModel[] {
  return marketModels.filter(
    (model) => model.brand.toLowerCase() === brandName.trim().toLowerCase()
  )
}
