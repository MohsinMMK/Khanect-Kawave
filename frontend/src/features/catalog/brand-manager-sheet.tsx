import { useBusinessAction } from "@/lib/use-business-action"
import { IconTile } from "@/components/icon-tile"
import { RecordPanel } from "@/components/ui/record-panel"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { Button, buttonVariants } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { brandLogoUrl, createBrand, fetchBrands, updateBrand } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { cn } from "@/lib/utils"
import type { Brand, Product } from "@/lib/types"

const logoTypes = ["image/png", "image/webp", "image/jpeg", "image/svg+xml"]

async function encodeLogo(file: File): Promise<string> {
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

export function BrandManagerSheet({
  open,
  onOpenChange,
  products,
  initialSearch = "",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: Product[]
  initialSearch?: string
}) {
  const businessAction = useBusinessAction()

  const queryClient = useQueryClient()
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })
  const [search, setSearch] = useState(initialSearch)
  const [name, setName] = useState("")
  const [logo, setLogo] = useState<File | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState("")
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const filtered = (brands.data ?? []).filter((brand) =>
    brand.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  )
  const productCount = (brand: Brand) =>
    products.filter((product) => product.brand_id === brand.id).length

  async function addBrand() {
    if (!name.trim() || pendingId) return
    setPendingId("new")
    setError(null)
    try {
      const logoBase64 = logo ? await encodeLogo(logo) : undefined
      await businessAction(() =>
        createBrand({
          name: name.trim(),
          ...(logoBase64
            ? { logo_base64: logoBase64, logo_mime: logo?.type }
            : {}),
        })
      )
      await queryClient.invalidateQueries({ queryKey: keys.brands })
      setName("")
      setLogo(null)
      toast.success("Brand added")
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPendingId(null)
    }
  }

  async function changeBrand(
    brand: Brand,
    patch: Parameters<typeof updateBrand>[1]
  ) {
    setPendingId(brand.id)
    setError(null)
    try {
      await businessAction(() => updateBrand(brand.id, patch))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.brands }),
        queryClient.invalidateQueries({ queryKey: keys.products }),
      ])
      setEditingId(null)
      toast.success(`${brand.name} updated`)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPendingId(null)
    }
  }

  async function changeLogo(brand: Brand, file: File | undefined) {
    if (!file) return
    try {
      const logoBase64 = await encodeLogo(file)
      await changeBrand(brand, {
        logo_base64: logoBase64,
        logo_mime: file.type,
      })
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Manage brands"
      description="Choose the brands this shop sells. Products keep their history when a brand is deactivated."
      size="lg"
      dirty={Boolean(name.trim() || logo || editingId)}
      pending={Boolean(pendingId)}
      onDiscard={() => {
        setName("")
        setLogo(null)
        setEditingId(null)
        setEditingName("")
        setError(null)
      }}
      footer={null}
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3 border-b pb-6">
          <Field>
            <FieldLabel htmlFor="new-catalog-brand">Add a brand</FieldLabel>
            <Input
              id="new-catalog-brand"
              value={name}
              maxLength={200}
              placeholder="Brand name"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="new-catalog-brand-logo">
              Logo (optional)
            </FieldLabel>
            <Input
              id="new-catalog-brand-logo"
              type="file"
              accept={logoTypes.join(",")}
              onChange={(event) => setLogo(event.target.files?.[0] ?? null)}
            />
          </Field>
          <Button
            type="button"
            className="self-start"
            disabled={!name.trim() || Boolean(pendingId)}
            onClick={() => void addBrand()}
          >
            Add brand
          </Button>
        </div>
        <Field>
          <FieldLabel htmlFor="find-catalog-brand">Your brands</FieldLabel>
          <Input
            id="find-catalog-brand"
            value={search}
            placeholder="Find brand"
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        {brands.isError ? (
          <div
            role="alert"
            className="flex items-center gap-2 text-sm text-destructive"
          >
            Brands could not be loaded.
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void brands.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : null}
        <RecordPanel divided>
          {filtered.map((brand) => (
            <div
              key={brand.id}
              className="flex flex-wrap items-center gap-3 p-3"
            >
              <IconTile
                size="sm"
                className="text-sm font-medium text-foreground"
              >
                {brand.has_logo ? (
                  <img
                    src={brandLogoUrl(brand.id)}
                    alt=""
                    className="size-7 object-contain"
                  />
                ) : (
                  brand.name.slice(0, 2).toLocaleUpperCase()
                )}
              </IconTile>
              <div className="min-w-0 flex-1">
                {editingId === brand.id ? (
                  <Input
                    aria-label={`Name for ${brand.name}`}
                    value={editingName}
                    maxLength={200}
                    onChange={(event) => setEditingName(event.target.value)}
                  />
                ) : (
                  <p className="font-medium [overflow-wrap:anywhere]">
                    <bdi>{brand.name}</bdi>
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {productCount(brand)} models ·{" "}
                  {brand.is_active ? "Shown in new items" : "Inactive"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {editingId === brand.id ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!editingName.trim() || Boolean(pendingId)}
                      onClick={() =>
                        void changeBrand(brand, { name: editingName.trim() })
                      }
                    >
                      Save
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(brand.id)
                        setEditingName(brand.name)
                      }}
                    >
                      Rename
                    </Button>
                    <label
                      className={cn(
                        buttonVariants({ variant: "ghost", size: "sm" }),
                        "cursor-pointer focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
                      )}
                    >
                      Logo
                      <input
                        type="file"
                        className="sr-only"
                        aria-label={`Change logo for ${brand.name}`}
                        accept={logoTypes.join(",")}
                        onChange={(event) =>
                          void changeLogo(brand, event.target.files?.[0])
                        }
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={Boolean(pendingId)}
                      onClick={() =>
                        void changeBrand(brand, { is_active: !brand.is_active })
                      }
                    >
                      {brand.is_active ? "Deactivate" : "Activate"}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
          {brands.isSuccess && filtered.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              {brands.data?.length
                ? "No matching brands."
                : "No brands yet. Add the first one above."}
            </p>
          ) : null}
        </RecordPanel>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </FormSheet>
  )
}
