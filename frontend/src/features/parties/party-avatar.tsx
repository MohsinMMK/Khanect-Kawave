import { useId, useRef, useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Camera01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { errorMessage } from "@/components/form-utils"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { partyAvatarUrl, removePartyAvatar, setPartyAvatar } from "@/lib/api"
import { compressAvatar } from "@/lib/image-compress"
import { keys, refreshPartyViews } from "@/lib/query-keys"
import type { Party } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { customerInitials } from "./customer-register-views"
import { savePartyField } from "./party-sheet-model"

/** The profile picture, or the name's initials without one. */
export function PartyAvatar({
  party,
  size = "default",
}: {
  party: Pick<Party, "id" | "display_name" | "avatar_version">
  size?: "default" | "sm" | "lg" | "profile" | "hero"
}) {
  return (
    <Avatar size={size}>
      {party.avatar_version ? (
        <AvatarImage
          src={partyAvatarUrl(party.id, party.avatar_version)}
          alt=""
        />
      ) : null}
      <AvatarFallback>{customerInitials(party.display_name)}</AvatarFallback>
    </Avatar>
  )
}

/**
 * The header picture. With the contacts permission it opens the profile:
 * change or remove the picture (shrunk and compressed here before upload)
 * and rename. Without it, it is only the picture.
 */
export function PartyProfileButton({
  party,
  canEdit,
  size = "default",
}: {
  party: Party
  canEdit: boolean
  /** `hero` is the 64px picture under a full record page's header. */
  size?: "default" | "hero"
}) {
  const [open, setOpen] = useState(false)
  if (!canEdit) return <PartyAvatar party={party} size={size} />
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="avatar-trigger"
            size={size === "hero" ? "avatar-hero" : "avatar"}
            aria-label={`Edit profile of ${party.display_name}`}
          />
        }
      >
        <PartyAvatar party={party} size={size} />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <PopoverTitle>Profile</PopoverTitle>
        </PopoverHeader>
        {/* Keyed so reopening starts from the saved name. */}
        {open ? (
          <PartyProfileForm
            key={party.display_name}
            party={party}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function PartyProfileForm({
  party,
  onDone,
}: {
  party: Party
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const nameId = useId()
  const [name, setName] = useState(party.display_name)
  const [problem, setProblem] = useState<string | null>(null)

  async function saved(next: Party) {
    queryClient.setQueryData(keys.party(party.id), next)
    await refreshPartyViews(queryClient)
  }

  const picture = useMutation({
    mutationFn: async (file: File) =>
      setPartyAvatar(party.id, await compressAvatar(file)),
    onSuccess: async (next) => {
      setProblem(null)
      toast.success("Picture saved.")
      await saved(next)
    },
    onError: (error) => setProblem(errorMessage(error)),
  })
  const removal = useMutation({
    mutationFn: () => removePartyAvatar(party.id),
    onSuccess: async (next) => {
      setProblem(null)
      toast.success("Picture removed.")
      await saved(next)
    },
    onError: (error) => setProblem(errorMessage(error)),
  })
  const rename = useMutation({
    // Sends the loaded version back; a newer save elsewhere reloads the
    // record and explains instead of overwriting it.
    mutationFn: (value: string) =>
      savePartyField(queryClient, party, { field: "display_name", value }),
    onSuccess: () => {
      toast.success("Name saved.")
      onDone()
    },
    onError: (error) => setProblem(errorMessage(error)),
  })
  const busy = picture.isPending || removal.isPending || rename.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = name.trim()
    if (!value) {
      setProblem("Enter a name.")
      return
    }
    if (value === party.display_name) {
      onDone()
      return
    }
    rename.mutate(value)
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="flex items-center gap-3">
        <PartyAvatar party={party} size="profile" />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {picture.isPending ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : (
              <HugeiconsIcon
                icon={Camera01Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
            )}
            {party.avatar_version ? "Change picture" : "Add picture"}
          </Button>
          {party.avatar_version ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => removal.mutate()}
            >
              <HugeiconsIcon
                icon={Delete02Icon}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Remove
            </Button>
          ) : null}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a picture"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (file) picture.mutate(file)
          }}
        />
      </div>
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
        <Input
          id={nameId}
          dir="auto"
          value={name}
          maxLength={200}
          disabled={busy}
          aria-invalid={problem ? true : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {problem ? <FieldError>{problem}</FieldError> : null}
      </Field>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onDone}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </div>
    </form>
  )
}
