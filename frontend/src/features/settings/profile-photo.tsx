import { Camera01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { SettingsMediaRow } from "@/components/settings-rows"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import {
  accountQueryKeys,
  avatarVersionOf,
  fetchAvatarDirectory,
  removeOwnAvatar,
  setOwnAvatar,
  staffAvatarUrl,
} from "@/lib/account-api"
import { useT } from "@/lib/i18n/i18n"
import { compressAvatar } from "@/lib/image-compress"
import { STALE } from "@/lib/query-policy"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { errorMessage } from "./settings-model"
import { personInitials } from "./team-access"

/** Which people in this shop have a picture, and its version. */
function useAvatarDirectory() {
  return useQuery({
    queryKey: accountQueryKeys.avatars(),
    queryFn: ({ signal }) => fetchAvatarDirectory(signal),
    staleTime: STALE.reference,
    retry: false,
  })
}

/** A person's picture from the directory, or the initials of `name`. */
export function PersonAvatar({
  userId,
  name,
  size = "default",
}: {
  userId: string
  name: string
  size?: "default" | "sm" | "lg" | "profile" | "hero"
}) {
  const directory = useAvatarDirectory()
  const version = avatarVersionOf(directory.data, userId)
  return (
    <Avatar size={size}>
      {version ? (
        <AvatarImage src={staffAvatarUrl(userId, version)} alt="" />
      ) : null}
      <AvatarFallback>{personInitials(name)}</AvatarFallback>
    </Avatar>
  )
}

/**
 * Settings › Profile › Profile photo: upload (made smaller here first),
 * change or remove the signed-in person's picture. Teammates see it in
 * Settings › Team.
 */
export function ProfilePhotoRow({
  userId,
  name,
}: {
  userId: string
  name: string
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const directory = useAvatarDirectory()
  const hasPhoto = Boolean(avatarVersionOf(directory.data, userId))

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: accountQueryKeys.avatars(),
    })
  }

  const upload = useMutation({
    mutationFn: async (file: File) => setOwnAvatar(await compressAvatar(file)),
    onSuccess: async () => {
      setProblem(null)
      toast.success(t("settings.profile.photoSaved"))
      await refresh()
    },
    onError: (error) =>
      setProblem(
        t("settings.profile.photoNotSaved", { reason: errorMessage(error) })
      ),
  })
  const removal = useMutation({
    mutationFn: removeOwnAvatar,
    onSuccess: async () => {
      setProblem(null)
      toast.success(t("settings.profile.photoRemoved"))
      await refresh()
    },
    onError: (error) =>
      setProblem(
        t("settings.profile.photoNotSaved", { reason: errorMessage(error) })
      ),
  })
  const busy = upload.isPending || removal.isPending

  return (
    <div className="flex flex-col gap-2">
      <SettingsMediaRow
        media={<PersonAvatar userId={userId} name={name} size="profile" />}
        title={t("settings.profile.photo")}
        description={t("settings.profile.photoHelp")}
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) upload.mutate(file)
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              aria-busy={upload.isPending || undefined}
              onClick={() => fileRef.current?.click()}
            >
              {upload.isPending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <HugeiconsIcon icon={Camera01Icon} data-icon="inline-start" />
              )}
              {hasPhoto
                ? t("settings.profile.photoChange")
                : t("settings.profile.photoUpload")}
            </Button>
            {hasPhoto ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-busy={removal.isPending || undefined}
                onClick={() => removal.mutate()}
              >
                <HugeiconsIcon icon={Delete02Icon} data-icon="inline-start" />
                {t("settings.profile.photoRemove")}
              </Button>
            ) : null}
          </>
        }
      />
      {problem ? <FieldError>{problem}</FieldError> : null}
    </div>
  )
}
