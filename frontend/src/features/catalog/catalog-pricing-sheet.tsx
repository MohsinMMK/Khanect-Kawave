import { useEffect, useMemo, useState, type KeyboardEvent } from "react"
import { CheckmarkCircle02Icon, Money03Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RECORD_ROW_VALUE,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  createPriceGroup,
  fetchItemPricing,
  fetchPriceGroups,
  replaceItemPricing,
  updatePriceGroup,
} from "@/lib/api"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { Service, Variant } from "@/lib/types"
import { shopPriceRule } from "./catalog-utils"

type SelectedItem = { kind: "variant" | "service"; id: string }

function parseSelection(value: string): SelectedItem | null {
  const [kind, id] = value.split(":", 2)
  if ((kind !== "variant" && kind !== "service") || !id) return null
  return { kind, id }
}

export function CatalogPricingSheet({
  open,
  onOpenChange,
  initialVariantId,
  variants,
  services,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialVariantId?: string | null
  variants: Variant[]
  services: Service[]
}) {
  const queryClient = useQueryClient()
  const [selection, setSelection] = useState(
    initialVariantId ? `variant:${initialVariantId}` : ""
  )
  const selected = parseSelection(selection)
  const [basePrice, setBasePrice] = useState("")
  const [groupPrices, setGroupPrices] = useState<Record<string, string>>({})
  const [groupName, setGroupName] = useState("")
  const [groupDefault, setGroupDefault] = useState(false)
  const [editingGroupId, setEditingGroupId] = useState("")
  const [editingGroupName, setEditingGroupName] = useState("")
  const [editingGroupDefault, setEditingGroupDefault] = useState(false)
  const [editingGroupActive, setEditingGroupActive] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)

  const priceGroups = useQuery({
    queryKey: keys.priceGroups,
    queryFn: fetchPriceGroups,
    enabled: open,
  })
  const itemPricing = useQuery({
    queryKey: selected
      ? keys.itemPricing(selected.kind, selected.id)
      : ["pricing", "items", "none"],
    queryFn: () => fetchItemPricing(selected!.kind, selected!.id),
    enabled: open && Boolean(selected),
  })

  /* oxlint-disable react/set-state-in-effect -- hydrate an editable draft when async item pricing changes */
  useEffect(() => {
    if (!itemPricing.data) {
      setBasePrice("")
      setGroupPrices({})
      return
    }
    setBasePrice(itemPricing.data.base_selling_price ?? "")
    setGroupPrices(
      Object.fromEntries(
        itemPricing.data.group_prices.map((price) => [
          price.price_group_id,
          price.selling_price,
        ])
      )
    )
    setFormError(null)
  }, [itemPricing.data])
  /* oxlint-enable react/set-state-in-effect */

  const itemOptions = useMemo(
    () => [
      ...variants.map((variant) => ({
        value: `variant:${variant.id}`,
        label: `${variant.sku} · ${variant.name}`,
      })),
      ...services.map((service) => ({
        value: `service:${service.id}`,
        label: `Service · ${service.name}`,
      })),
    ],
    [services, variants]
  )

  const savedSignature = itemPricing.data
    ? JSON.stringify({
        base: itemPricing.data.base_selling_price ?? "",
        groups: Object.fromEntries(
          itemPricing.data.group_prices.map((price) => [
            price.price_group_id,
            price.selling_price,
          ])
        ),
      })
    : ""
  const draftSignature = JSON.stringify({
    base: basePrice,
    groups: Object.fromEntries(
      Object.entries(groupPrices).filter(([, price]) => price.trim())
    ),
  })
  const editingGroup = (priceGroups.data ?? []).find(
    (group) => group.id === editingGroupId
  )
  const editingGroupDirty = Boolean(
    editingGroup &&
    (editingGroupName !== editingGroup.name ||
      editingGroupDefault !== editingGroup.is_default ||
      editingGroupActive !== editingGroup.is_active)
  )
  const dirty = Boolean(
    groupName.trim() ||
    editingGroupDirty ||
    (itemPricing.data && savedSignature !== draftSignature)
  )

  const savePricing = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Choose an item to price")
      const canonicalBase = basePrice.trim() ? parseStaffMoney(basePrice) : null
      if (basePrice.trim() && !moneyPositive(basePrice)) {
        throw new Error(`Enter a base price above zero, ${shopPriceRule()}.`)
      }
      const prices = Object.entries(groupPrices)
        .filter(([, value]) => value.trim())
        .map(([priceGroupId, value]) => {
          if (!moneyPositive(value)) {
            throw new Error(
              `Enter each group price above zero, ${shopPriceRule()}.`
            )
          }
          return {
            price_group_id: priceGroupId,
            selling_price: parseStaffMoney(value)!,
          }
        })
      return replaceItemPricing(selected.kind, selected.id, {
        base_selling_price: canonicalBase,
        group_prices: prices,
      })
    },
    onSuccess: async (saved) => {
      queryClient.setQueryData(
        keys.itemPricing(saved.item_kind, saved.item_id),
        saved
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.variants }),
        queryClient.invalidateQueries({ queryKey: keys.services }),
      ])
      toast.success("Prices saved.")
      setFormError(null)
    },
    onError: (error) => setFormError(errorMessage(error)),
  })

  const addGroup = useMutation({
    mutationFn: () => {
      if (!groupName.trim()) throw new Error("Price group name is required")
      return createPriceGroup({
        name: groupName.trim(),
        is_default: groupDefault,
      })
    },
    onSuccess: async (group) => {
      setGroupName("")
      setGroupDefault(false)
      await queryClient.invalidateQueries({ queryKey: keys.priceGroups })
      toast.success(`${group.name} saved.`)
      setFormError(null)
    },
    onError: (error) => setFormError(errorMessage(error)),
  })

  const editGroup = useMutation({
    mutationFn: () => {
      if (!editingGroupId || !editingGroupName.trim()) {
        throw new Error("Choose a price group and enter its name")
      }
      return updatePriceGroup(editingGroupId, {
        name: editingGroupName.trim(),
        is_default: editingGroupDefault,
        is_active: editingGroupActive,
      })
    },
    onSuccess: async (group) => {
      await queryClient.invalidateQueries({ queryKey: keys.priceGroups })
      setEditingGroupName(group.name)
      setEditingGroupDefault(group.is_default)
      setEditingGroupActive(group.is_active)
      toast.success(`${group.name} saved.`)
      setFormError(null)
    },
    onError: (error) => setFormError(errorMessage(error)),
  })

  const pending =
    savePricing.isPending || addGroup.isPending || editGroup.isPending
  // The price group fields have their own buttons: Enter in them must not
  // save the item's pricing through the sheet's form.
  function keepEnterInGroups(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement)
      event.preventDefault()
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Pricing"
      icon={Money03Icon}
      dirty={dirty}
      pending={pending}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          if (!selected || itemPricing.isPending || pending) return
          savePricing.mutate()
        },
      }}
      footer={
        <RecordAddFooter>
          <Button
            type="submit"
            disabled={!selected || itemPricing.isPending || pending}
          >
            Save item pricing
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Item price">
          <RecordFieldRow label="Catalog item" htmlFor="pricing-item">
            <AppSelect
              id="pricing-item"
              value={selection}
              onChange={setSelection}
              placeholder="Choose an item or service"
              options={itemOptions}
            />
            <FieldDescription>
              Customer group price first, then default group price, then base
              price. With no saved price, staff type the price.
            </FieldDescription>
          </RecordFieldRow>
          {selected && itemPricing.data ? (
            <RecordFieldRow label="Base selling price" htmlFor="pricing-base">
              <Input
                id="pricing-base"
                value={basePrice}
                onChange={(event) => setBasePrice(event.target.value)}
                placeholder="No saved price"
                inputMode="decimal"
                autoComplete="off"
              />
            </RecordFieldRow>
          ) : null}
        </RecordFieldSection>

        {selected && itemPricing.isPending ? (
          <LoadingBlock label="Loading item pricing" />
        ) : null}
        {selected && itemPricing.error ? (
          <ErrorAlert
            error={itemPricing.error}
            title="Item pricing unavailable"
            recovery="Retry without losing your selected item."
            onRetry={() => void itemPricing.refetch()}
            isRetrying={itemPricing.isFetching}
          />
        ) : null}
        {selected && itemPricing.data ? (
          priceGroups.isPending ? (
            <LoadingBlock label="Loading price groups" />
          ) : priceGroups.error ? (
            <ErrorAlert
              error={priceGroups.error}
              title="Price groups unavailable"
              recovery="Try again to set up group prices."
              onRetry={() => void priceGroups.refetch()}
              isRetrying={priceGroups.isFetching}
            />
          ) : (priceGroups.data ?? []).length ? (
            <div className="flex min-w-0 flex-col gap-2">
              <RecordFieldSection title="Price groups">
                {(priceGroups.data ?? []).map((group) => (
                  <RecordFieldRow
                    key={group.id}
                    label={`${group.name}${group.is_default ? " · default" : ""}${
                      !group.is_active ? " · inactive" : ""
                    }`}
                    icon={Money03Icon}
                    htmlFor={`pricing-group-${group.id}`}
                  >
                    <Input
                      id={`pricing-group-${group.id}`}
                      value={groupPrices[group.id] ?? ""}
                      onChange={(event) =>
                        setGroupPrices((current) => ({
                          ...current,
                          [group.id]: event.target.value,
                        }))
                      }
                      placeholder="No group price"
                      inputMode="decimal"
                      autoComplete="off"
                    />
                  </RecordFieldRow>
                ))}
              </RecordFieldSection>
              <p className="px-2 text-sm text-muted-foreground">
                Leave a group blank to remove its price for this item.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No price groups yet.
            </p>
          )
        ) : null}

        <div
          className="flex min-w-0 flex-col gap-2"
          onKeyDown={keepEnterInGroups}
        >
          <RecordFieldSection title="Add price group">
            <RecordFieldRow label="Name" htmlFor="new-price-group">
              <Input
                id="new-price-group"
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                placeholder="Retail, Trade, VIP…"
                autoComplete="off"
              />
            </RecordFieldRow>
            <RecordFieldRow
              label="Default"
              icon={CheckmarkCircle02Icon}
              htmlFor="new-price-group-default"
            >
              <span className={RECORD_ROW_VALUE}>
                <Checkbox
                  id="new-price-group-default"
                  checked={groupDefault}
                  onCheckedChange={(checked) =>
                    setGroupDefault(checked === true)
                  }
                />
              </span>
              <FieldDescription>
                The default group prices walk-in sales.
              </FieldDescription>
            </RecordFieldRow>
          </RecordFieldSection>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            disabled={!groupName.trim() || pending}
            onClick={() => addGroup.mutate()}
          >
            Add price group
          </Button>
        </div>

        {(priceGroups.data ?? []).length ? (
          <div
            className="flex min-w-0 flex-col gap-2"
            onKeyDown={keepEnterInGroups}
          >
            <RecordFieldSection title="Edit price group">
              <RecordFieldRow label="Group" htmlFor="edit-price-group">
                <AppSelect
                  id="edit-price-group"
                  value={editingGroupId}
                  onChange={(value) => {
                    setEditingGroupId(value)
                    const group = (priceGroups.data ?? []).find(
                      (candidate) => candidate.id === value
                    )
                    setEditingGroupName(group?.name ?? "")
                    setEditingGroupDefault(group?.is_default ?? false)
                    setEditingGroupActive(group?.is_active ?? true)
                  }}
                  placeholder="Choose a price group"
                  clearLabel="Cancel group editing"
                  options={(priceGroups.data ?? []).map((group) => ({
                    value: group.id,
                    label: group.name,
                  }))}
                />
              </RecordFieldRow>
              {editingGroup ? (
                <>
                  <RecordFieldRow label="Name" htmlFor="edit-price-group-name">
                    <Input
                      id="edit-price-group-name"
                      value={editingGroupName}
                      onChange={(event) =>
                        setEditingGroupName(event.target.value)
                      }
                      autoComplete="off"
                    />
                  </RecordFieldRow>
                  <RecordFieldRow
                    label="Default"
                    icon={CheckmarkCircle02Icon}
                    htmlFor="edit-price-group-default"
                  >
                    <span className={RECORD_ROW_VALUE}>
                      <Checkbox
                        id="edit-price-group-default"
                        checked={editingGroupDefault}
                        onCheckedChange={(checked) =>
                          setEditingGroupDefault(checked === true)
                        }
                      />
                    </span>
                  </RecordFieldRow>
                  <RecordFieldRow
                    label="Active"
                    htmlFor="edit-price-group-active"
                  >
                    <span className={RECORD_ROW_VALUE}>
                      <Checkbox
                        id="edit-price-group-active"
                        checked={editingGroupActive}
                        onCheckedChange={(checked) =>
                          setEditingGroupActive(checked === true)
                        }
                      />
                    </span>
                    <FieldDescription>
                      Turning a group off keeps its earlier prices.
                    </FieldDescription>
                  </RecordFieldRow>
                </>
              ) : null}
            </RecordFieldSection>
            {editingGroup ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={!editingGroupDirty || pending}
                onClick={() => editGroup.mutate()}
              >
                Save group changes
              </Button>
            ) : null}
          </div>
        ) : null}

        {formError ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}
