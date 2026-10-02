import type { CatalogAttribute } from "@/lib/types"

export function attributeError(
  attributes: CatalogAttribute[]
): string | undefined {
  const names = new Set<string>()
  for (const attribute of attributes) {
    if (!attribute.name.trim() || !attribute.value.trim()) {
      return "Each attribute needs both a name and value."
    }
    const name = attribute.name.trim().toLocaleLowerCase()
    if (names.has(name)) return "Attribute names must be unique."
    names.add(name)
  }
  return undefined
}
