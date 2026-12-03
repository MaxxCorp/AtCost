<script lang="ts">
    // @ts-ignore
    import AsyncButton from "../AsyncButton.svelte";
    import { toast } from "svelte-sonner";
    import { Button } from "../button/index.js";
    import { goto } from "$app/navigation";
    import { translateIssue } from "../../utils.js";
    import { handleDelete } from "../../hooks/handleDelete.svelte.ts";
    import { useFormValidationFeedback } from "../../hooks/formValidationFeedback.svelte.ts";
    import { Trash2 } from "@lucide/svelte";

    let {
        remoteFunction,
        validationSchema,
        isUpdating = false,
        initialData = null,
        onSuccess = undefined,
        onCancel = undefined,
        onDelete = undefined,
        isDeleting = false,
        deleteRemote = undefined,
        onDeleted = undefined,
        cancelHref = "/tags",
        labels = {},
        m = undefined,
    }: {
        remoteFunction: any;
        validationSchema: any;
        isUpdating?: boolean;
        initialData?: any;
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        deleteRemote?: (ids: string[]) => Promise<any>;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
        labels?: any;
        m?: any;
    } = $props();

    const colorPresets = [
        { name: "Indigo", value: "indigo", bg: "bg-indigo-500" },
        { name: "Emerald", value: "emerald", bg: "bg-emerald-500" },
        { name: "Blue", value: "blue", bg: "bg-blue-500" },
        { name: "Amber", value: "amber", bg: "bg-amber-500" },
        { name: "Rose", value: "rose", bg: "bg-rose-500" },
        { name: "Purple", value: "purple", bg: "bg-purple-500" },
        { name: "Teal", value: "teal", bg: "bg-teal-500" },
        { name: "Slate", value: "slate", bg: "bg-slate-500" },
    ];

    const effectiveIsUpdating = $derived(isUpdating || !!initialData?.id || !!initialData?.data?.id);
    const targetId = $derived(initialData?.id || initialData?.data?.id || "");
    const canDelete = $derived(effectiveIsUpdating && Boolean(targetId) && Boolean(onDelete || deleteRemote));
    let deleting = $state(false);

    async function handleDeleteClick() {
        if (!targetId || deleting || isDeleting) return;
        deleting = true;
        try {
            if (onDelete) {
                await onDelete();
            } else if (deleteRemote) {
                const ok = await handleDelete({
                    ids: [targetId],
                    deleteFn: deleteRemote,
                    itemName: (m?.category?.() ?? "category").toLowerCase(),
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
    // svelte-ignore state_referenced_locally
    let selectedColor = $state(initialData?.data?.color || initialData?.color || "indigo");

    const feedback = useFormValidationFeedback(() => remoteFunction, {
        message: () => m?.please_fix_validation?.() ?? "Please fix the validation errors in the form.",
    });
</script>

<form
    class="space-y-4 text-xs"
    {...remoteFunction
        .preflight(validationSchema)
        .enhance(async ({ submit }: { submit: any }) => {
            try {
                await submit();
                const result = (remoteFunction as any).result;
                const error = (remoteFunction as any).error;

                if (error || (result && result.success === false)) {
                    toast.error(error?.message || result?.error || (m?.error_saving?.() ?? "Error saving"));
                    return;
                }

                toast.success(m?.category_created?.() ?? "Category saved successfully!");
                if (onSuccess) onSuccess(result);
                else await goto(cancelHref);
            } catch (error: any) {
                toast.error(error?.message || (m?.error_saving?.() ?? "Error saving"));
            }
        })}
>
    {#if (effectiveIsUpdating || initialData?.id || initialData?.data?.id) && remoteFunction.fields.id}
        <input {...remoteFunction.fields.id.as("hidden", initialData?.id || initialData?.data?.id)} />
    {/if}

    <div>
        <label for="cat-name" class="block font-semibold text-gray-700 mb-1">
            {m?.category_name?.() ?? "Category Name"} *
        </label>
        <input
            id="cat-name"
            {...remoteFunction.fields.name.as("text", initialData?.data?.name || initialData?.name || "")}
            placeholder={m?.category_name_placeholder?.() ?? "e.g. Accounting, Permanent Staff, Sales..."}
            class="w-full px-3.5 py-2 border rounded-xl text-xs focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-hidden {(remoteFunction.fields.name.issues() ?? []).length > 0 ? 'border-rose-500' : 'border-gray-200'}"
            onblur={() => { void remoteFunction.validate().catch(() => {}); }}
        />
        {#each remoteFunction.fields.name.issues() ?? [] as issue, i (`${i}-${issue.message}`)}
            <p class="mt-1 text-[11px] text-rose-600">{translateIssue(issue.message, m)}</p>
        {/each}
    </div>

    <div>
        <label for="cat-slug" class="block font-semibold text-gray-700 mb-1">
            Code / Slug ({m?.optional?.() ?? "optional"})
        </label>
        <input
            id="cat-slug"
            {...remoteFunction.fields.slug.as("text", initialData?.data?.slug || initialData?.slug || "")}
            placeholder="e.g. payroll, department"
            class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-hidden font-mono"
        />
    </div>

    <div>
        <span class="block font-semibold text-gray-700 mb-1.5">
            {m?.color?.() ?? "Color"}
        </span>
        <div class="flex items-center gap-2 flex-wrap">
            {#each colorPresets as preset (preset.value)}
                <button
                    type="button"
                    onclick={() => {
                        selectedColor = preset.value;
                        if (remoteFunction.fields.color) {
                            remoteFunction.fields.color.set(preset.value);
                        }
                    }}
                    class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all {selectedColor === preset.value ? 'border-gray-900 bg-gray-900 text-white shadow-xs font-bold' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}"
                >
                    <span class="w-2.5 h-2.5 rounded-full {preset.bg}"></span>
                    {preset.name}
                </button>
            {/each}
        </div>
        {#if remoteFunction.fields.color}
            <input {...remoteFunction.fields.color.as("hidden", selectedColor)} />
        {/if}
    </div>

    <div>
        <label for="cat-desc" class="block font-semibold text-gray-700 mb-1">
            {m?.description_optional?.() ?? "Description (optional)"}
        </label>
        <textarea
            id="cat-desc"
            {...remoteFunction.fields.description.as("text", initialData?.data?.description || initialData?.description || "")}
            rows="2"
            placeholder={m?.category_description_placeholder?.() ?? "Optional description for this tag category..."}
            class="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-hidden"
        ></textarea>
    </div>

    <div class="flex items-center justify-between gap-2 mt-6 border-t pt-4">
        <div>
            {#if canDelete}
                <AsyncButton
                    type="button"
                    variant="outline"
                    size="sm"
                    onclick={handleDeleteClick}
                    loading={isDeleting || deleting}
                    loadingLabel={m?.deleting?.() ?? "Deleting..."}
                    class="text-rose-600 hover:bg-rose-50 border-rose-200 hover:border-rose-300"
                >
                    <Trash2 class="w-3.5 h-3.5 mr-1" />
                    {m?.delete?.() ?? "Delete"}
                </AsyncButton>
            {/if}
        </div>
        <div class="flex items-center gap-2">
            {#if onCancel}
                <Button variant="outline" type="button" size="sm" onclick={onCancel}>
                    {m?.cancel?.() ?? "Cancel"}
                </Button>
            {:else}
                <Button variant="outline" href={cancelHref} size="sm">
                    {m?.cancel?.() ?? "Cancel"}
                </Button>
            {/if}
            <AsyncButton
                type="submit"
                size="sm"
                loadingLabel={effectiveIsUpdating ? (m?.saving?.() ?? "Saving...") : (m?.creating?.() ?? "Creating...")}
                loading={(remoteFunction as any).pending}
                class="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
                {effectiveIsUpdating ? (m?.save_changes?.() ?? "Save Changes") : (m?.create_category?.() ?? "Create Category")}
            </AsyncButton>
        </div>
    </div>
</form>
