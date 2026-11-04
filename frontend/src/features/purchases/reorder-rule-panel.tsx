import { useMemo, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"
import { Cancel01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { InlineField } from "@/components/inline-field"
import { ErrorAlert } from "@/components/query-state"
import { RECORD_ROWS, RecordFieldRow } from "@/components/record-profile"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { FieldDescription, FieldGroup } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { deleteReorderPolicy, upsertReorderPolicy } from "@/lib/api"
import { displayQuantity } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { Party, ReorderSuggestion, Variant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { variantOptionLabel } from "./use-variant-title"

const QUANTITY_PATTERN = /^\d+(?:\.\d{1,4})?$/
const QUANTITY_MESSAGE = "Enter a quantity with up to four decimals."
const TARGET_MESSAGE = "Must be at least the reorder point."

const RULE_HINT =
  "Limits are counted in units and can have up to four decimals. A plan uses a pack only when its exact size is known."

function supplierOptions(suppliers: readonly Party[]) {
  return [
    { value: "", label: "No preferred supplier" },
    ...suppliers.map((supplier) => ({
      value: supplier.id,
      label: supplier.display_name,
    })),
  ]
}

/**
 * A reorder rule beside the planner. A saved rule is open fields, as on
 * every saved record (owner decision N10, 30 Oct 2026): the reorder point
 * and target save on leave or Enter, Escape undoes, the supplier saves on
 * choice and Remove rule sits in its More menu behind a confirm. A new rule
 * is an add form, since a rule needs its accessory and both limits at once.
 */
export function ReorderRulePanel({
  rule,
  accessories,
  itemTitle,
  suppliers,
  onClose,
}: {
  /** The saved rule being changed; null adds one. */
  rule: ReorderSuggestion | null
  /** Quantity-tracked accessories without a rule yet. */
  accessories: readonly Variant[]
  /** A variant's name with its product. */
  itemTitle: (variant: Variant) => string
  suppliers: readonly Party[]
  onClose: () => void
}) {
  return (
    <RecordPanel
      padding="default"
      className="@container/record flex flex-col"
      spacing="default"
    >
      {rule ? (
        <SavedReorderRule rule={rule} suppliers={suppliers} onClose={onClose} />
      ) : (
        <NewReorderRule
          accessories={accessories}
          itemTitle={itemTitle}
          suppliers={suppliers}
          onClose={onClose}
        />
      )}
    </RecordPanel>
  )
}

function RuleHeading({
  title,
  actions,
}: {
  title: string
  actions: ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="font-medium">
          <bdi>{title}</bdi>
        </h3>
        <p className="text-sm text-muted-foreground">{RULE_HINT}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">{actions}</div>
    </div>
  )
}

function CloseRuleButton({ onClose }: { onClose: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Close reorder rule"
      onClick={onClose}
    >
      <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
    </Button>
  )
}

function SavedReorderRule({
  rule,
  suppliers,
  onClose,
}: {
  rule: ReorderSuggestion
  suppliers: readonly Party[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const businessAction = useBusinessAction()
  const [confirmRemove, setConfirmRemove] = useState(false)
  const itemName = `${rule.product_name} · ${rule.variant_name}`
  // An inactive supplier is not offered, so a save leaves it out, as the
  // planner does for new drafts.
  const supplierId = rule.preferred_supplier_eligible
    ? (rule.preferred_supplier_id ?? "")
    : ""

  async function save(change: {
    reorder_point?: string
    target_quantity?: string
    preferred_supplier_id?: string
  }) {
    await businessAction(() =>
      upsertReorderPolicy(rule.variant_id, {
        reorder_point: change.reorder_point ?? rule.reorder_point,
        target_quantity: change.target_quantity ?? rule.target_quantity,
        preferred_supplier_id:
          (change.preferred_supplier_id ?? supplierId) || null,
      })
    )
    await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
  }
  const remove = useMutation({
    mutationFn: () => deleteReorderPolicy(rule.variant_id),
    onSuccess: async () => {
      setConfirmRemove(false)
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      toast.success("Reorder rule removed.")
      onClose()
    },
  })

  return (
    <>
      <RuleHeading
        title={itemName}
        actions={
          <>
            <SheetMoreMenu label="More reorder rule actions">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setConfirmRemove(true)}
                >
                  <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                  Remove rule
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </SheetMoreMenu>
            <CloseRuleButton onClose={onClose} />
          </>
        }
      />
      <dl className={RECORD_ROWS}>
        <InlineField
          label="Reorder point"
          value={displayQuantity(rule.reorder_point)}
          editor={{ kind: "text", suffix: rule.base_unit_symbol }}
          canEdit
          half
          validate={(value) => {
            const next = value.trim()
            if (!QUANTITY_PATTERN.test(next)) return QUANTITY_MESSAGE
            return Number(rule.target_quantity) >= Number(next)
              ? undefined
              : "Must be at most the target quantity."
          }}
          onSave={(value) => save({ reorder_point: value.trim() })}
        />
        <InlineField
          label="Target quantity"
          value={displayQuantity(rule.target_quantity)}
          editor={{ kind: "text", suffix: rule.base_unit_symbol }}
          canEdit
          half
          validate={(value) => {
            const next = value.trim()
            if (!QUANTITY_PATTERN.test(next)) return QUANTITY_MESSAGE
            return Number(next) >= Number(rule.reorder_point)
              ? undefined
              : TARGET_MESSAGE
          }}
          onSave={(value) => save({ target_quantity: value.trim() })}
        />
        <InlineField
          label="Preferred supplier"
          value={supplierId}
          editor={{ kind: "select", options: supplierOptions(suppliers) }}
          canEdit
          onSave={(value) => save({ preferred_supplier_id: value })}
        />
      </dl>
      <AlertDialog
        open={confirmRemove}
        onOpenChange={(next) => {
          if (remove.isPending) return
          setConfirmRemove(next)
          if (!next) remove.reset()
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove the reorder rule for <bdi>{itemName}</bdi>?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Reorder planning stops suggesting it. Stock and orders stay as
              they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.error ? (
            <ErrorAlert
              error={remove.error}
              title="Could not remove reorder rule"
              recovery="Check the connection and try again."
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? "Removing…" : "Remove rule"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function NewReorderRule({
  accessories,
  itemTitle,
  suppliers,
  onClose,
}: {
  accessories: readonly Variant[]
  itemTitle: (variant: Variant) => string
  suppliers: readonly Party[]
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [variantId, setVariantId] = useState("")
  const [reorderPoint, setReorderPoint] = useState("")
  const [targetQuantity, setTargetQuantity] = useState("")
  const [preferredSupplierId, setPreferredSupplierId] = useState("")
  const formValid = Boolean(
    variantId &&
    QUANTITY_PATTERN.test(reorderPoint.trim()) &&
    QUANTITY_PATTERN.test(targetQuantity.trim()) &&
    Number(targetQuantity) >= Number(reorderPoint)
  )
  const addRule = useMutation({
    mutationFn: () =>
      upsertReorderPolicy(variantId, {
        reorder_point: reorderPoint.trim(),
        target_quantity: targetQuantity.trim(),
        preferred_supplier_id: preferredSupplierId || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      toast.success("Reorder rule added.")
      onClose()
    },
  })

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (formValid && !addRule.isPending) addRule.mutate()
      }}
    >
      <RuleHeading
        title="New reorder rule"
        actions={<CloseRuleButton onClose={onClose} />}
      />
      {addRule.error ? (
        <ErrorAlert
          error={addRule.error}
          title="Could not save reorder rule"
          recovery="Review the threshold and active supplier, then try again."
        />
      ) : null}
      <FieldGroup layout="rows" className="min-w-0">
        <RecordFieldRow label="Accessory" htmlFor="reorder-variant">
          <AccessoryPicker
            id="reorder-variant"
            value={variantId}
            onChange={setVariantId}
            accessories={accessories}
            itemTitle={itemTitle}
            disabled={addRule.isPending}
          />
        </RecordFieldRow>
        <RecordFieldRow label="Reorder point" htmlFor="reorder-point">
          <Input
            id="reorder-point"
            inputMode="decimal"
            value={reorderPoint}
            onChange={(event) => setReorderPoint(event.target.value)}
            placeholder="0.0000"
          />
        </RecordFieldRow>
        <RecordFieldRow label="Target quantity" htmlFor="reorder-target">
          <Input
            id="reorder-target"
            inputMode="decimal"
            value={targetQuantity}
            onChange={(event) => setTargetQuantity(event.target.value)}
            placeholder="0.0000"
          />
          <FieldDescription>{TARGET_MESSAGE}</FieldDescription>
        </RecordFieldRow>
        <RecordFieldRow label="Preferred supplier" htmlFor="reorder-supplier">
          <AppSelect
            id="reorder-supplier"
            value={preferredSupplierId}
            onChange={setPreferredSupplierId}
            placeholder="No preferred supplier"
            options={supplierOptions(suppliers)}
          />
          <FieldDescription>
            Optional. Cost is never copied into a draft.
          </FieldDescription>
        </RecordFieldRow>
      </FieldGroup>
      <div className="flex justify-end">
        <Button type="submit" disabled={!formValid || addRule.isPending}>
          Add rule
        </Button>
      </div>
    </form>
  )
}

/** The accessory a new rule is for, found by name or item code. */
function AccessoryPicker({
  id,
  value,
  onChange,
  accessories,
  itemTitle,
  disabled,
}: {
  id: string
  value: string
  onChange: (variantId: string) => void
  accessories: readonly Variant[]
  itemTitle: (variant: Variant) => string
  disabled: boolean
}) {
  const items = useMemo(
    () => accessories.map((variant) => variant.id),
    [accessories]
  )
  const labelFor = (variantId: string) => {
    const variant = accessories.find((candidate) => candidate.id === variantId)
    return variant ? variantOptionLabel(itemTitle(variant), variant) : ""
  }
  return (
    <Combobox<string>
      items={items}
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      itemToStringLabel={labelFor}
      filter={(variantId, search) => {
        const needle = search.trim().toLocaleLowerCase()
        return (
          !needle || labelFor(variantId).toLocaleLowerCase().includes(needle)
        )
      }}
      disabled={disabled}
      autoHighlight
    >
      <ComboboxInput
        id={id}
        placeholder="Accessory name or item code"
        disabled={disabled}
        className="w-full"
        triggerLabel="Show accessories"
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {accessories.length
            ? "No matching accessory"
            : "No accessory needs a rule"}
        </ComboboxEmpty>
        <ComboboxList>
          {(variantId: string) => (
            <ComboboxItem key={variantId} value={variantId}>
              <bdi className="min-w-0 truncate">{labelFor(variantId)}</bdi>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
