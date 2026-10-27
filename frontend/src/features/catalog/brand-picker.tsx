import { useBusinessAction } from "@/lib/use-business-action"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { Add01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { SELECT_ACTION_VALUE } from "@/components/app-select"
import { RecordFieldRow } from "@/components/record-profile"
import { RecordPanel } from "@/components/ui/record-panel"
import { FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { brandLogoUrl, createBrand, fetchBrands } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { errorMessage } from "@/components/form-utils"

/**
 * The required Brand row of the catalog's add and edit forms. For writers,
 * New brand, the list's last choice, opens an inline panel for its name and
 * logo.
 */
export function BrandPicker({
  id,
  brandId,
  brandName,
  onChange,
  canWrite,
  error: problem,
  suggestedName = "",
}: {
  id: string
  brandId: string | null
  brandName: string
  onChange: (id: string | null, name: string) => void
  canWrite: boolean
  /** A problem shown under the picker, for example after a submit. */
  error?: string
  /** A name New brand starts with, such as a scanned product's brand. */
  suggestedName?: string
}) {
  const businessAction = useBusinessAction()

  const client = useQueryClient()
  const brands = useQuery({ queryKey: keys.brands, queryFn: fetchBrands })
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [logo, setLogo] = useState<File | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // New brand was chosen; the panel opens once the list has closed, so its
  // name field keeps the focus.
  const newChosen = useRef(false)
  const offerNew = canWrite && !creating
  const active = brands.data?.filter((brand) => brand.is_active) ?? []
  const [legacy] = useState(() => (brandId ? "" : brandName.trim()))
  const selectedBrand = active.find((brand) => brand.id === brandId)
  const inactiveSelection =
    brandId && !active.some((brand) => brand.id === brandId)

  async function saveBrand() {
    if (!canWrite || !name.trim() || pending) return
    setError(null)
    setPending(true)
    try {
      const data = logo
        ? await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => {
              if (typeof reader.result === "string")
                resolve(reader.result.split(",")[1] ?? "")
              else
                reject(
                  new Error("Logo could not be read. Choose another file.")
                )
            }
            reader.onerror = () =>
              reject(new Error("Logo could not be read. Choose another file."))
            reader.readAsDataURL(logo)
          })
        : undefined
      const brand = await businessAction(() =>
        createBrand({
          name: name.trim(),
          ...(data ? { logo_base64: data, logo_mime: logo?.type } : {}),
        })
      )
      await client.invalidateQueries({ queryKey: keys.brands })
      onChange(brand.id, brand.name)
      setCreating(false)
      setName("")
      setLogo(null)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  const select = (
    <Select
      value={brandId ?? (brandName.trim() && legacy ? "__legacy__" : null)}
      onValueChange={(next) => {
        if (next === SELECT_ACTION_VALUE) {
          newChosen.current = true
          return
        }
        const brand = active.find((entry) => entry.id === next)
        onChange(
          brand?.id ?? null,
          brand?.name ?? (next === "__legacy__" ? legacy : "")
        )
      }}
      onOpenChangeComplete={(open) => {
        if (open || !newChosen.current) return
        newChosen.current = false
        setCreating(true)
        if (!name.trim()) setName(suggestedName.trim())
      }}
      items={[
        ...(legacy ? [{ value: "__legacy__", label: legacy }] : []),
        ...(inactiveSelection ? [{ value: brandId, label: brandName }] : []),
        ...active.map((brand) => ({ value: brand.id, label: brand.name })),
        ...(offerNew
          ? [{ value: SELECT_ACTION_VALUE, label: "New brand" }]
          : []),
      ]}
    >
      <SelectTrigger
        id={id}
        className="w-full min-w-0"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-error` : undefined}
      >
        {selectedBrand?.has_logo ? (
          <img
            src={brandLogoUrl(selectedBrand.id)}
            alt=""
            className="size-6 shrink-0 object-contain"
          />
        ) : selectedBrand ? (
          <Avatar size="sm" aria-hidden="true">
            <AvatarFallback>
              {selectedBrand.name.slice(0, 2).toLocaleUpperCase()}
            </AvatarFallback>
          </Avatar>
        ) : null}
        <SelectValue placeholder="Choose brand" />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectGroup>
          {legacy ? (
            <SelectItem value="__legacy__">{legacy} (legacy)</SelectItem>
          ) : null}
          {inactiveSelection ? (
            <SelectItem value={brandId} disabled>
              {brandName} (unavailable)
            </SelectItem>
          ) : null}
          {active.map((brand) => (
            <SelectItem key={brand.id} value={brand.id}>
              {brand.has_logo ? (
                <img
                  src={brandLogoUrl(brand.id)}
                  alt=""
                  className="size-6 shrink-0 object-contain"
                />
              ) : (
                <Avatar size="sm" aria-hidden="true">
                  <AvatarFallback>
                    {brand.name.slice(0, 2).toLocaleUpperCase()}
                  </AvatarFallback>
                </Avatar>
              )}
              <bdi>{brand.name}</bdi>
            </SelectItem>
          ))}
        </SelectGroup>
        {offerNew ? (
          <>
            <SelectSeparator />
            <SelectGroup>
              <SelectItem value={SELECT_ACTION_VALUE}>
                <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                New brand
              </SelectItem>
            </SelectGroup>
          </>
        ) : null}
      </SelectContent>
    </Select>
  )
  return (
    <RecordFieldRow label="Brand" htmlFor={id}>
      {select}
      {brands.isError ? (
        <div
          className="flex items-center gap-2 text-sm text-destructive"
          role="alert"
        >
          Brands unavailable.
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void brands.refetch()}
          >
            Retry brands
          </Button>
        </div>
      ) : null}
      {problem ? <FieldError id={`${id}-error`}>{problem}</FieldError> : null}
      {canWrite && creating ? (
        <RecordPanel padding="sm" spacing="compact" className="flex flex-col">
          <FieldLabel htmlFor={`${id}-new`}>New brand name</FieldLabel>
          <Input
            id={`${id}-new`}
            value={name}
            maxLength={200}
            // Opened by New brand: typing goes straight to the name.
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              // This panel sits inside the surrounding sheet's form: Enter
              // creates the brand instead of submitting that form.
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              void saveBrand()
            }}
          />
          <FieldLabel htmlFor={`${id}-logo`}>
            Logo (optional, max 512 KB)
          </FieldLabel>
          <Input
            id={`${id}-logo`}
            type="file"
            accept="image/png,image/webp,image/jpeg,image/svg+xml"
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null
              if (
                file &&
                (![
                  "image/png",
                  "image/webp",
                  "image/jpeg",
                  "image/svg+xml",
                ].includes(file.type) ||
                  file.size > 512 * 1024)
              ) {
                setError("Choose a PNG, WebP, JPEG, or SVG logo under 512 KB.")
                setLogo(null)
                event.target.value = ""
              } else {
                setError(null)
                setLogo(file)
              }
            }}
          />
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!name.trim() || pending}
              onClick={() => void saveBrand()}
            >
              {pending ? "Creating…" : "Create brand"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCreating(false)
                setError(null)
                setLogo(null)
              }}
            >
              Cancel
            </Button>
          </div>
        </RecordPanel>
      ) : null}
    </RecordFieldRow>
  )
}
