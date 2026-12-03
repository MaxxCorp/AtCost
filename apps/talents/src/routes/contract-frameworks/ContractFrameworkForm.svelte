<script lang="ts">
    import { toast } from "svelte-sonner";
    import { goto } from "$app/navigation";
    import { untrack } from "svelte";
    import * as m from "#lib/paraglide/messages.js";
    import { AsyncButton, Button, handleDelete, translateIssue, useFormValidationFeedback } from "@ac/ui";
    import { Trash2 } from "@lucide/svelte";
    import { deleteContractFramework } from "./frameworks.remote";

    let {
        remoteFunction,
        validationSchema,
        isUpdating = false,
        initialData = null,
        onSuccess = undefined,
        onCancel = undefined,
        onDelete = undefined,
        isDeleting = false,
        onDeleted = undefined,
        cancelHref = "/contract-frameworks",
    }: any = $props();

    const rf = $derived((typeof remoteFunction === "function" ? remoteFunction() : remoteFunction) as any);
    const targetId = $derived(initialData?.id ?? "");
    const canDelete = $derived(isUpdating && Boolean(targetId));
    let deleting = $state(false);

    async function handleDeleteClick() {
        if (!targetId || deleting || isDeleting) return;
        deleting = true;
        try {
            if (onDelete) {
                await onDelete();
            } else {
                const ok = await handleDelete({
                    ids: [targetId],
                    deleteFn: deleteContractFramework,
                    itemName: "contract framework",
                });
                if (ok) {
                    if (onDeleted) onDeleted(targetId);
                    else await goto(cancelHref);
                }
            }
        } finally {
            deleting = false;
        }
    }

    const feedback = useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation(),
    });
</script>

<form
    class="space-y-4"
    {...rf.preflight(validationSchema).enhance(async ({ submit }: any) => {
        try {
            await submit();
            const result = untrack(() => rf.result);
            if (untrack(() => rf.error)) {
                toast.error(untrack(() => rf.error.message) || m.something_went_wrong());
                return;
            }

            toast.success(m.successfully_saved());
            if (onSuccess) onSuccess(result);
            else await goto(cancelHref);
        } catch (error: any) {
            toast.error(error?.message || m.something_went_wrong());
        }
    })}
>
    {#if rf?.fields}
        {#if isUpdating && initialData && rf.fields.id}
            <input {...rf.fields.id.as("hidden", initialData.id)} />
        {/if}
    {/if}

    {#if rf?.fields?.name}
        <label class="block">
            <span class="text-sm font-medium text-gray-700 mb-2">{m.name()}</span>
            <input
                {...rf.fields.name.as("text")}
                class="mt-2 w-full px-4 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 {(rf.fields.name.issues?.() ?? []).length > 0 ? 'border-red-500' : 'border-gray-300'}"
                placeholder={m.enter_framework_name()}
                onblur={() => { void rf.validate().catch(() => {}); }}
                value={initialData?.name ?? ""}
            />
            {#each rf.fields.name.issues?.() ?? [] as issue}
                <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
            {/each}
        </label>
    {/if}

    {#if rf?.fields?.description}
        <label class="block">
            <span class="text-sm font-medium text-gray-700 mb-2">{m.description()}</span>
            <textarea
                {...rf.fields.description.as("text")}
                class="mt-2 w-full px-4 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                placeholder={m.describe_framework()}
                rows="3"
                value={initialData?.description ?? ""}
            ></textarea>
        </label>
    {/if}

    <div class="flex items-center justify-between gap-3 mt-6">
        <div>
            {#if canDelete}
                <AsyncButton
                    type="button"
                    variant="destructive"
                    loading={isDeleting || deleting}
                    loadingLabel={m.deleting ? m.deleting() : "Deleting..."}
                    onclick={handleDeleteClick}
                >
                    <Trash2 class="w-4 h-4 mr-1.5" />
                    {m.delete ? m.delete() : "Delete"}
                </AsyncButton>
            {/if}
        </div>
        <div class="flex justify-end gap-3 ml-auto">
            <AsyncButton type="submit" loadingLabel={isUpdating ? m.save_changes() : m.creating()} loading={rf && rf.pending}>
                {isUpdating ? m.save_changes() : m.create_framework()}
            </AsyncButton>
            {#if onCancel}
                <Button variant="secondary" type="button" size="default" onclick={onCancel}>
                    {m.cancel()}
                </Button>
            {:else}
                <Button variant="secondary" href={cancelHref} size="default">
                    {m.cancel()}
                </Button>
            {/if}
        </div>
    </div>
</form>
