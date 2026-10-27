/**
 * Suggested specification names for a new product, by what it is. A phone
 * suggests Display, Processor, cameras and the rest; a charger suggests
 * Output power and Ports. Staff fill the ones they know and leave the rest
 * blank; only filled rows are saved. The kind is read from the item type,
 * then the product name and its category ("Anker 737 Power Bank" in
 * Chargers is a power bank), so a new category name works too.
 */

import type { NewItemKind } from "./add-item-model"

export type ProductSpecKind =
  | "phone"
  | "tablet"
  | "laptop"
  | "watch"
  | "device"
  | "power-bank"
  | "memory-card"
  | "screen-protector"
  | "case"
  | "cable"
  | "charger"
  | "speaker"
  | "audio"
  | "accessory"

const DEVICE_RULES: readonly [ProductSpecKind, RegExp][] = [
  ["laptop", /laptop|notebook|macbook|chromebook|computer|ultrabook/],
  ["tablet", /tablet|ipad|\btab\b|\bpad\b/],
  ["watch", /watch|wearable/],
  ["phone", /phone|mobile|iphone|galaxy|pixel|vivo|redmi|oppo/],
]

const ACCESSORY_RULES: readonly [ProductSpecKind, RegExp][] = [
  ["power-bank", /power ?bank|powercore|portable charger|battery pack/],
  ["memory-card", /memory card|micro ?sd|\bsd card|sdxc|sdhc|flash drive/],
  ["screen-protector", /screen protector|tempered glass|glass protector/],
  ["case", /\bcase\b|cases|cover|folio|sleeve/],
  ["cable", /cable|cord|\blead\b/],
  ["charger", /charger|adapter|charging/],
  ["speaker", /speaker|soundbar|boombox|\bflip\b|\bcharge \d/],
  ["audio", /audio|earbud|earphone|headphone|headset|\bbuds\b|airpods/],
]

export const SPEC_NAMES: Record<ProductSpecKind, readonly string[]> = {
  phone: [
    "Display",
    "Processor",
    "Rear camera",
    "Front camera",
    "Battery",
    "Charging",
    "Operating system",
    "SIM",
    "Network",
    "Water resistance",
    "Dimensions",
    "Weight",
  ],
  tablet: [
    "Display",
    "Processor",
    "Rear camera",
    "Front camera",
    "Battery",
    "Connectivity",
    "Operating system",
    "Pen and keyboard",
    "Dimensions",
    "Weight",
  ],
  laptop: [
    "Display",
    "Processor",
    "Graphics",
    "Ports",
    "Keyboard",
    "Camera",
    "Battery life",
    "Wireless",
    "Operating system",
    "Dimensions",
    "Weight",
  ],
  watch: [
    "Case size",
    "Display",
    "Processor",
    "Sensors",
    "Battery life",
    "Connectivity",
    "Water resistance",
    "Band",
    "Works with",
  ],
  device: [
    "Display",
    "Processor",
    "Battery",
    "Connectivity",
    "Dimensions",
    "Weight",
  ],
  "power-bank": [
    "Capacity",
    "Output power",
    "Ports",
    "Recharge input",
    "Display",
    "Weight",
  ],
  "memory-card": [
    "Capacity",
    "Card type",
    "Read speed",
    "Write speed",
    "Speed class",
    "Adapter included",
  ],
  "screen-protector": ["Fits", "Material", "Hardness", "Finish", "Pack size"],
  case: ["Fits", "Material", "Protection", "MagSafe", "Features"],
  cable: ["Connectors", "Length", "Power rating", "Data speed", "Material"],
  charger: [
    "Output power",
    "Ports",
    "Fast charging",
    "Plug type",
    "Cable included",
  ],
  speaker: [
    "Output power",
    "Battery life",
    "Bluetooth",
    "Water resistance",
    "Weight",
  ],
  audio: [
    "Type",
    "Noise cancelling",
    "Battery life",
    "Charging case",
    "Bluetooth",
    "Water resistance",
    "Works with",
  ],
  accessory: ["Works with", "Material", "Dimensions", "Weight"],
}

/** What a product is, from its item type, name and category name. */
export function productSpecKind({
  kind,
  productName,
  categoryName,
}: {
  kind: NewItemKind | null
  productName: string
  categoryName: string
}): ProductSpecKind | null {
  if (kind !== "device" && kind !== "accessory") return null
  const rules = kind === "device" ? DEVICE_RULES : ACCESSORY_RULES
  // The product name decides first: a power bank filed under Chargers.
  for (const text of [productName, categoryName]) {
    const lower = text.toLocaleLowerCase()
    const match = rules.find(([, pattern]) => pattern.test(lower))
    if (match) return match[0]
  }
  return kind
}

/** Laptops and watches have no IMEI: their devices are recorded by serial. */
export function suggestedIdentifier(
  specKind: ProductSpecKind | null
): "imei" | "serial" {
  return specKind === "laptop" || specKind === "watch" ? "serial" : "imei"
}
