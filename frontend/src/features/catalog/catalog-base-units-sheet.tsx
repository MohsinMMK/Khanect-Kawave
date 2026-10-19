import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { useMemo, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { RulerIcon, TextIcon, TextSquareIcon } from "@hugeicons/core-free-icons"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { InlineField } from "@/components/inline-field"
import { StatusBadge } from "@/components/staff-status"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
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
  loading = false,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  units: CatalogBaseUnit[]
  products: Product[]
  variants: Variant[]
  profiles: VariantUnitProfile[]
  /** Units load when the sheet first opens. */
  loading?: boolean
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
      toast.success(`${unit.name} (${unit.symbol}) saved.`)
      setName("")
      setSymbol("")
      setError(null)
      await onChanged()
    },
    onError: (cause) => setError(errorMessage(cause)),
  })
  // Open renames with typed text count as unsaved work for the leave guard.
  const [unsavedRenames, setUnsavedRenames] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  function markRename(field: string, unsaved: boolean) {
    setUnsavedRenames((current) => {
      if (current.has(field) === unsaved) return current
      const next = new Set(current)
      if (unsaved) next.add(field)
      else next.delete(field)
      return next
    })
  }
  /** Renames in place; items keep the unit and recorded lines keep their symbol. */
  async function renameUnit(
    unit: CatalogBaseUnit,
    body: { name?: string; symbol?: string }
  ) {
    await updateCatalogBaseUnit(unit.id, body)
    await onChanged()
  }
  const updateUnit = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      updateCatalogBaseUnit(id, { is_active: isActive }),
    onSuccess: async (unit) => {
      toast.success(
        `${unit.name} is now ${unit.is_active ? "active" : "inactive"}.`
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
        `${selectedVariant?.name ?? "Item"} now counts stock in ${profile.base_unit_symbol}, ${profile.stock_precision_class === "measured" ? "measured to up to 4 decimals" : "whole pieces only"}.`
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
      toast.success(`${pack.name} version ${pack.version} saved.`)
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
      title="Units"
      headerLayout="record"
      titleLeading={
        <IconTile size="drawer">
          <HugeiconsIcon
            icon={RulerIcon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="lg"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      dirty={Boolean(
        name ||
        symbol ||
        profileChanged ||
        packName ||
        packSymbol ||
        unsavedRenames.size
      )}
      pending={pending}
      footer={null}
    >
      <div className="flex flex-col gap-6">
        <p className="text-sm text-muted-foreground">
          Set the units items are counted in, how exact quantities are, and the
          packs you buy or sell.
        </p>
        <section
          className="flex flex-col gap-4"
          aria-labelledby="unit-create-heading"
        >
          <div>
            <SectionTitle level={3} size="sm" id="unit-create-heading">
              Add reusable unit
            </SectionTitle>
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
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={!name.trim() || !symbol.trim() || pending}
                onClick={() => createUnit.mutate()}
              >
                Add unit
              </Button>
            </div>
          </FieldGroup>
        </section>

        <section
          className="flex flex-col gap-3"
          aria-labelledby="unit-list-heading"
        >
          <div>
            <SectionTitle level={3} size="sm" id="unit-list-heading">
              Unit directory
            </SectionTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Click a name or symbol to rename it. Units that items use can be
              renamed but not turned off.
            </p>
          </div>
          {units.length === 0 ? (
            <p
              role={loading ? "status" : undefined}
              className="p-4 text-center text-sm text-muted-foreground"
            >
              {loading ? "Loading units…" : "No units yet."}
            </p>
          ) : (
            <RecordPanel divided>
              {units.map((unit) => (
                <div
                  key={unit.id}
                  role="group"
                  aria-label={unit.name}
                  className="flex flex-col gap-1 px-4 py-3"
                >
                  <dl className="@container text-sm">
                    <InlineField
                      icon={TextIcon}
                      label="Name"
                      value={unit.name}
                      addLabel="Add name"
                      editor={{ kind: "text", maxLength: 80 }}
                      canEdit={!pending}
                      validate={(value) =>
                        value.trim() ? undefined : "Enter the unit name."
                      }
                      onSave={(value) =>
                        renameUnit(unit, { name: value.trim() })
                      }
                      onUnsavedChange={(unsaved) =>
                        markRename(`${unit.id}:name`, unsaved)
                      }
                    />
                    <InlineField
                      icon={TextSquareIcon}
                      label="Symbol"
                      value={unit.symbol}
                      addLabel="Add symbol"
                      editor={{ kind: "text", maxLength: 20, code: true }}
                      canEdit={!pending}
                      validate={(value) =>
                        value.trim() ? undefined : "Enter the unit symbol."
                      }
                      onSave={(value) =>
                        renameUnit(unit, { symbol: value.trim() })
                      }
                      onUnsavedChange={(unsaved) =>
                        markRename(`${unit.id}:symbol`, unsaved)
                      }
                    />
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <StatusBadge
                      value={unit.is_active ? "active" : "inactive"}
                    />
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
            <SectionTitle level={3} size="sm" id="unit-assign-heading">
              Set an item's unit
            </SectionTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Existing items have no unit until you save one. Once stock or
              documents exist, the unit's meaning cannot change.
            </p>
          </div>
          <FieldGroup density="comfortable" className="grid sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="unit-variant">Accessory</FieldLabel>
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
                placeholder="Select item"
                options={quantityVariants.map((variant) => ({
                  value: variant.id,
                  label: `${productsById.get(variant.product_id)?.name ?? "Unknown product"} · ${variant.name} · ${variant.sku}`,
                }))}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="unit-assignment">Unit</FieldLabel>
              <AppSelect
                id="unit-assignment"
                value={baseUnitId}
                onChange={setBaseUnitId}
                placeholder="No unit set"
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
                  ? "Unit saved"
                  : "No unit set · existing quantities keep their original meaning."}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="stock-precision">
                How stock is counted
              </FieldLabel>
              <AppSelect
                id="stock-precision"
                value={precision}
                placeholder="Choose how stock is counted"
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
                Packs must convert exactly into this. Quantities are never
                rounded without telling you.
              </FieldDescription>
            </Field>
          </FieldGroup>
          <Button
            type="button"
            className="self-start"
            disabled={!variantId || !baseUnitId || pending}
            onClick={() => configureUnit.mutate()}
          >
            Save unit
          </Button>
        </section>

        <section
          className="flex flex-col gap-4"
          aria-labelledby="pack-management-heading"
        >
          <div>
            <SectionTitle level={3} size="sm" id="pack-management-heading">
              Buying and selling packs
            </SectionTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              Say how many units are in each pack, such as 1 box = 12 pieces.
              Changing a pack saves a new version and keeps the old one for past
              records.
            </p>
          </div>

          {!variantId ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Select an accessory to manage its packs.
            </p>
          ) : selectedProfile?.status !== "configured" ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Save the unit and how stock is counted before adding packs.
            </p>
          ) : (
            <>
              {selectedProfile.packs.filter((pack) => pack.is_active).length ===
              0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">
                  No packs yet. Selling by single unit stays the same.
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
                    Units in the pack (top number)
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
                    Units in the pack (bottom number)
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

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </FormSheet>
  )
}
