import { RecordPanel } from "@/components/ui/record-panel"
import { useMemo, useState } from "react"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { FormSheet } from "@/components/form-sheet"
import { StatusBadge } from "@/components/staff-status"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  configureVariantUnit,
  createCatalogPack,
  createCatalogBaseUnit,
  reviseCatalogPack,
  updateCatalogBaseUnit,
} from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import type {
  CatalogBaseUnit,
  CatalogPackVersion,
  Product,
  Variant,
  VariantUnitProfile,
} from "@/lib/types"

export function CatalogBaseUnitsSheet({
  open,
  onOpenChange,
  units,
  products,
  variants,
  profiles,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  units: CatalogBaseUnit[]
  products: Product[]
  variants: Variant[]
  profiles: VariantUnitProfile[]
  onChanged: () => Promise<void>
}) {
  const [name, setName] = useState("")
  const [symbol, setSymbol] = useState("")
  const [variantId, setVariantId] = useState("")
  const [baseUnitId, setBaseUnitId] = useState("")
  const [precision, setPrecision] = useState<"whole" | "measured">("whole")
  const [packName, setPackName] = useState("")
  const [packSymbol, setPackSymbol] = useState("")
  const [packNumerator, setPackNumerator] = useState("")
  const [packDenominator, setPackDenominator] = useState("1")
  const [editingPack, setEditingPack] = useState<CatalogPackVersion | null>(
    null
  )
  const [configurationIdempotencyKey, setConfigurationIdempotencyKey] =
    useState(() => newIdempotencyKey("catalog-unit"))
  const [packIdempotencyKey, setPackIdempotencyKey] = useState(() =>
    newIdempotencyKey("catalog-pack")
  )
  const [error, setError] = useState<string | null>(null)
  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )
  const quantityVariants = variants.filter(
    (variant) => variant.tracking_mode === "quantity"
  )
  const selectedVariant = quantityVariants.find(
    (variant) => variant.id === variantId
  )
  const selectedProfile = profiles.find(
    (profile) => profile.variant_id === variantId
  )

  const createUnit = useMutation({
    mutationFn: () =>
      createCatalogBaseUnit({ name: name.trim(), symbol: symbol.trim() }),
    onSuccess: async (unit) => {
      toast.success(`${unit.name} (${unit.symbol}) saved`)
      setName("")
      setSymbol("")
      setError(null)
      await onChanged()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const updateUnit = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      updateCatalogBaseUnit(id, isActive),
    onSuccess: async (unit) => {
      toast.success(
        `${unit.name} is now ${unit.is_active ? "active" : "inactive"}`
      )
      setError(null)
      await onChanged()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const configureUnit = useMutation({
    mutationFn: () =>
      configureVariantUnit(variantId, {
        idempotency_key: configurationIdempotencyKey,
        expected_version: selectedProfile?.configuration_version ?? 0,
        base_unit_id: baseUnitId,
        stock_precision_class: precision,
      }),
    onSuccess: async (profile) => {
      toast.success(
        `${selectedVariant?.sku ?? "Variant"} now uses ${profile.base_unit_symbol} as ${profile.stock_precision_class} stock`
      )
      setError(null)
      setConfigurationIdempotencyKey(newIdempotencyKey("catalog-unit"))
      await onChanged()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const savePack = useMutation({
    mutationFn: () => {
      const body = {
        idempotency_key: packIdempotencyKey,
        expected_variant_version: selectedProfile?.configuration_version ?? 0,
        name: packName.trim(),
        symbol: packSymbol.trim(),
        stock_numerator: packNumerator.trim(),
        stock_denominator: packDenominator.trim(),
      }
      return editingPack
        ? reviseCatalogPack(editingPack.id, body)
        : createCatalogPack(variantId, body)
    },
    onSuccess: async (pack) => {
      toast.success(
        `${pack.name} version ${pack.version} saved without rewriting earlier versions`
      )
      setPackName("")
      setPackSymbol("")
      setPackNumerator("")
      setPackDenominator("1")
      setEditingPack(null)
      setError(null)
      setPackIdempotencyKey(newIdempotencyKey("catalog-pack"))
      await onChanged()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  const pending =
    createUnit.isPending ||
    updateUnit.isPending ||
    configureUnit.isPending ||
    savePack.isPending
  const profileChanged = Boolean(
    variantId &&
    (baseUnitId !== (selectedProfile?.base_unit_id ?? "") ||
      precision !== (selectedProfile?.stock_precision_class ?? "whole"))
  )

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Base units"
      description="Set stock units, quantity precision, and buying or selling packs."
      size="lg"
      dirty={Boolean(
        name || symbol || profileChanged || packName || packSymbol
      )}
      pending={pending}
      footer={null}
    >
      <div className="flex flex-col gap-7">
        <section
          className="flex flex-col gap-4"
          aria-labelledby="unit-create-heading"
        >
          <div>
            <h3 id="unit-create-heading" className="font-heading font-semibold">
              Add reusable unit
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Examples: Each (ea), Kilogram (kg), Metre (m). Names and symbols
              are unique.
            </p>
          </div>
          <FieldGroup
            density="comfortable"
            className="grid sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end"
          >
            <Field>
              <FieldLabel htmlFor="base-unit-name">Name</FieldLabel>
              <Input
                id="base-unit-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Kilogram"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="base-unit-symbol">Symbol</FieldLabel>
              <Input
                id="base-unit-symbol"
                value={symbol}
                onChange={(event) => setSymbol(event.target.value)}
                placeholder="kg"
              />
            </Field>
            <Button
              type="button"
              disabled={!name.trim() || !symbol.trim() || pending}
              onClick={() => createUnit.mutate()}
            >
              Add unit
            </Button>
          </FieldGroup>
        </section>

        <section
          className="flex flex-col gap-3"
          aria-labelledby="unit-list-heading"
        >
          <div>
            <h3 id="unit-list-heading" className="font-heading font-semibold">
              Unit directory
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Units assigned to variants cannot be deactivated.
            </p>
          </div>
          {units.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              No base units yet.
            </p>
          ) : (
            <RecordPanel divided>
              {units.map((unit) => (
                <div
                  key={unit.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      <bdi>{unit.name}</bdi> · <bdi>{unit.symbol}</bdi>
                    </p>
                    <StatusBadge
                      value={unit.is_active ? "active" : "inactive"}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      updateUnit.mutate({
                        id: unit.id,
                        isActive: !unit.is_active,
                      })
                    }
                  >
                    {unit.is_active ? "Deactivate" : "Reactivate"}
                  </Button>
                </div>
              ))}
            </RecordPanel>
          )}
        </section>

        <section
          className="flex flex-col gap-4"
          aria-labelledby="unit-assign-heading"
        >
          <div>
            <h3 id="unit-assign-heading" className="font-heading font-semibold">
              Configure variant stock unit
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Existing variants stay Legacy / unconfigured until explicitly
              saved. Stock or document history locks semantic changes.
            </p>
          </div>
          <FieldGroup density="comfortable" className="grid sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="unit-variant">Quantity variant</FieldLabel>
              <AppSelect
                id="unit-variant"
                value={variantId}
                onChange={(value) => {
                  setVariantId(value)
                  const profile = profiles.find(
                    (item) => item.variant_id === value
                  )
                  setBaseUnitId(profile?.base_unit_id ?? "")
                  setPrecision(profile?.stock_precision_class ?? "whole")
                  setEditingPack(null)
                  setConfigurationIdempotencyKey(
                    newIdempotencyKey("catalog-unit")
                  )
                  setPackIdempotencyKey(newIdempotencyKey("catalog-pack"))
                }}
                placeholder="Select variant"
                options={quantityVariants.map((variant) => ({
                  value: variant.id,
                  label: `${productsById.get(variant.product_id)?.name ?? "Unknown product"} · ${variant.name} · ${variant.sku}`,
                }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="unit-assignment">Base unit</FieldLabel>
              <AppSelect
                id="unit-assignment"
                value={baseUnitId}
                onChange={setBaseUnitId}
                placeholder="No recorded unit"
                disabled={!variantId}
                options={units
                  .filter((unit) => unit.is_active)
                  .map((unit) => ({
                    value: unit.id,
                    label: `${unit.name} (${unit.symbol})`,
                  }))}
              />
              <FieldDescription>
                {selectedProfile?.status === "configured"
                  ? `Configured · version ${selectedProfile.configuration_version}`
                  : "Legacy / unconfigured · existing quantities keep their original meaning."}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="stock-precision">Stock precision</FieldLabel>
              <AppSelect
                id="stock-precision"
                value={precision}
                placeholder="Select stock precision"
                onChange={(value) =>
                  setPrecision(value as "whole" | "measured")
                }
                disabled={!variantId}
                options={[
                  { value: "whole", label: "Whole pieces only" },
                  { value: "measured", label: "Measured · up to 4 decimals" },
                ]}
              />
              <FieldDescription>
                Conversions must land exactly at this precision. Values are
                never rounded silently.
              </FieldDescription>
            </Field>
          </FieldGroup>
          <Button
            type="button"
            className="self-start"
            disabled={!variantId || !baseUnitId || pending}
            onClick={() => configureUnit.mutate()}
          >
            Save stock configuration
          </Button>
        </section>

        <section
          className="flex flex-col gap-4"
          aria-labelledby="pack-management-heading"
        >
          <div>
            <h3
              id="pack-management-heading"
              className="font-heading font-semibold"
            >
              Buying and selling packs
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Define an exact rational multiplier, such as 1 box = 12 pieces.
              Editing creates a new version and preserves the old definition.
            </p>
          </div>

          {!variantId ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Select a quantity variant to manage its packs.
            </p>
          ) : selectedProfile?.status !== "configured" ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Save the stock unit and precision before adding packs.
            </p>
          ) : (
            <>
              {selectedProfile.packs.filter((pack) => pack.is_active).length ===
              0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">
                  No configured packs. Base-unit workflows remain unchanged.
                </p>
              ) : (
                <RecordPanel divided>
                  {selectedProfile.packs
                    .filter((pack) => pack.is_active)
                    .map((pack) => (
                      <div
                        key={pack.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="font-medium">
                            <bdi>{pack.name}</bdi> · <bdi>{pack.symbol}</bdi>
                          </p>
                          <p className="text-sm text-muted-foreground tabular-nums">
                            <bdi dir="ltr">
                              1 {pack.symbol} = {pack.stock_numerator}/
                              {pack.stock_denominator}{" "}
                              {selectedProfile.base_unit_symbol} · version{" "}
                              {pack.version}
                            </bdi>
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => {
                            setEditingPack(pack)
                            setPackIdempotencyKey(
                              newIdempotencyKey("catalog-pack")
                            )
                            setPackName(pack.name)
                            setPackSymbol(pack.symbol)
                            setPackNumerator(pack.stock_numerator)
                            setPackDenominator(pack.stock_denominator)
                          }}
                        >
                          Create new version
                        </Button>
                      </div>
                    ))}
                </RecordPanel>
              )}

              <FieldGroup density="comfortable" className="grid sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="pack-name">Pack name</FieldLabel>
                  <Input
                    id="pack-name"
                    value={packName}
                    onChange={(event) => setPackName(event.target.value)}
                    placeholder="Box"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="pack-symbol">Symbol</FieldLabel>
                  <Input
                    id="pack-symbol"
                    value={packSymbol}
                    onChange={(event) => setPackSymbol(event.target.value)}
                    placeholder="box"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="pack-numerator">
                    Stock-unit numerator
                  </FieldLabel>
                  <Input
                    id="pack-numerator"
                    inputMode="numeric"
                    value={packNumerator}
                    onChange={(event) => setPackNumerator(event.target.value)}
                    placeholder="12"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="pack-denominator">
                    Stock-unit denominator
                  </FieldLabel>
                  <Input
                    id="pack-denominator"
                    inputMode="numeric"
                    value={packDenominator}
                    onChange={(event) => setPackDenominator(event.target.value)}
                    placeholder="1"
                  />
                </Field>
              </FieldGroup>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={
                    !packName.trim() ||
                    !packSymbol.trim() ||
                    !packNumerator.trim() ||
                    !packDenominator.trim() ||
                    pending
                  }
                  onClick={() => savePack.mutate()}
                >
                  {editingPack ? "Save new version" : "Add pack"}
                </Button>
                {editingPack ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      setEditingPack(null)
                      setPackIdempotencyKey(newIdempotencyKey("catalog-pack"))
                      setPackName("")
                      setPackSymbol("")
                      setPackNumerator("")
                      setPackDenominator("1")
                    }}
                  >
                    Cancel edit
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </section>

        {error ? <FieldError role="alert">{error}</FieldError> : null}
      </div>
    </FormSheet>
  )
}
