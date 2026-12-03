<script lang="ts">
    import { untrack } from "svelte";
    import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
    import * as m from "#lib/paraglide/messages.js";
    import { toast } from "svelte-sonner";
    import { Button } from "#lib/components/ui/button/index.js";
    import { goto, refreshAll } from "$app/navigation";
    import { Calendar, MapPin, Package, Scale, Tag as TagIcon, Trash2 } from "@lucide/svelte";
    import CurrencyIcon from "#lib/components/ui/CurrencyIcon.svelte";
    import { SUPPORTED_CURRENCIES, getCurrencySymbol } from "@ac/validations";
    import { TagManager, handleDelete, getLastListUrl, useFormValidationFeedback, translateIssue } from "@ac/ui";
    import { listTags as listTagsRemote } from "../../../routes/tags/list.remote";
    import { createTag as createTagRemote } from "../../../routes/tags/new/create.remote";
    import { updateTag as updateTagRemote } from "../../../routes/tags/[id]/update.remote";
    import { deleteTag as deleteTagRemote } from "../../../routes/tags/[id]/delete.remote";
    import { readTag as readTagRemote } from "../../../routes/tags/[id]/read.remote";
    import { deleteConsumables } from "../../../routes/consumables/[id]/delete.remote";
    import {
        listTagCategories as listTagCategoriesRemote,
        createTagCategoryCommand,
        updateTagCategoryCommand,
        deleteTagCategoryAction
    } from "../../../routes/tags/categories.remote";
    import { createTagSchema, updateTagSchema } from "@ac/validations";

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
        cancelHref = "/consumables",
    }: {
        remoteFunction: any;
        validationSchema: any;
        isUpdating?: boolean;
        initialData?: any;
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
    } = $props();

    const effectiveCancelHref = $derived(getLastListUrl("consumables", cancelHref ?? "/consumables"));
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
                    deleteFn: deleteConsumables,
                    itemName: (m.consumable?.() || "consumable").toLowerCase(),
                });
                if (ok) {
                    if (onDeleted) onDeleted(targetId);
                    else {
                        await refreshAll();
                        await goto(effectiveCancelHref);
                    }
                }
            }
        } finally {
            deleting = false;
        }
    }

    // svelte-ignore state_referenced_locally
    const rf = (remoteFunction as any).preflight(validationSchema);

    const tagCategoriesQuery = $derived(listTagCategoriesRemote({ limit: 100 }));
    const availableTagCategories = $derived(tagCategoriesQuery.current?.data ?? []);

    const feedback = useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation?.() || 'Please fix validation errors',
    });

    let purchasePrice = $state(untrack(() => initialData?.purchasePrice ?? 0));
    let currency = $state(untrack(() => initialData?.currency || 'EUR'));
    let amount = $state(untrack(() => initialData?.amount ?? 1));
    let unit = $state(untrack(() => initialData?.unit ?? 'piece'));

    const calculatedCostPerUnit = $derived.by(() => {
        const p = Number(purchasePrice) || 0;
        const a = Number(amount) || 1;
        if (a <= 0) return p;
        return p / a;
    });

    function formatForInput(dateVal: any): string {
        if (!dateVal) return "";
        try {
            const d = new Date(dateVal);
            if (isNaN(d.getTime())) return "";
            return d.toISOString().slice(0, 10);
        } catch {
            return "";
        }
    }
</script>

<form
    {...rf.enhance(async ({ submit }: any) => {
        try {
            const res = await submit();
            if (res === true || res?.success || (rf as any).result?.success) {
                toast.success(
                    isUpdating
                        ? (m.item_updated?.({ item: m.consumable?.() || 'Consumable' }) || 'Consumable updated successfully')
                        : (m.item_created?.({ item: m.consumable?.() || 'Consumable' }) || 'Consumable created successfully')
                );
                if (onSuccess) {
                    onSuccess(res && typeof res === 'object' ? res : ((rf as any).result || res));
                } else {
                    await refreshAll();
                    await goto(effectiveCancelHref);
                }
            } else if (res === false) {
                toast.error(m.please_fix_validation?.() || 'Please fix validation errors');
            } else {
                const err = res?.error || (rf as any).result?.error;
                const errorMsg = typeof err === 'string' ? err : (err?.message || m.action_failed());
                toast.error(errorMsg);
            }
        } catch (err: any) {
            console.error('Error submitting consumable form:', err);
            toast.error(err.message || m.error_submitting_form());
        }
    })}
    class="space-y-6"
>
    {#if isUpdating && initialData?.id}
        <input {...rf.fields.id.as('hidden', initialData.id)} />
    {/if}

    <input
        {...rf.fields.tags.as(
            "text",
            isUpdating && initialData?.tags
                ? initialData.tags.map((t: any) => t.name).join(", ")
                : "",
        )}
        class="hidden"
    />

    <div class="bg-white p-6 rounded-xl border border-gray-100 shadow-xs space-y-4">
        <div>
            <label for="name" class="block text-sm font-semibold text-gray-700 mb-1">
                {m.name?.() || 'Name'} <span class="text-red-500">*</span>
            </label>
            <input
                id="name"
                {...rf.fields.name.as('text', initialData?.name ?? '')}
                placeholder={m.consumable_name_placeholder()}
                class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
            />
            {#each rf.fields.name.issues() as issue (issue.message)}
                <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
            {/each}
        </div>

        <div>
            <label for="description" class="block text-sm font-semibold text-gray-700 mb-1">
                {m.description?.() || 'Description'}
            </label>
            <textarea
                id="description"
                {...rf.fields.description.as('text', initialData?.description ?? '')}
                rows="2"
                placeholder={m.consumable_description_placeholder()}
                class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
            ></textarea>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
                <label for="purchasePrice" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <CurrencyIcon {currency} size={15} class="text-emerald-600" />
                    {m.purchase_price?.() || 'Purchase Price'} ({getCurrencySymbol(currency)}) <span class="text-red-500">*</span>
                </label>
                <input
                    id="purchasePrice"
                    type="number"
                    step="0.01"
                    min="0"
                    {...rf.fields.purchasePrice.as('number', initialData?.purchasePrice ?? 0)}
                    oninput={(e: any) => purchasePrice = parseFloat(e.target.value) || 0}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.purchasePrice.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            <div>
                <label for="currency" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <CurrencyIcon {currency} size={15} class="text-emerald-600" />
                    {m.currency?.() || 'Currency'}
                </label>
                <select
                    id="currency"
                    {...rf.fields.currency.as('text', initialData?.currency || 'EUR')}
                    onchange={(e: any) => currency = e.target.value}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm bg-white"
                >
                    {#each SUPPORTED_CURRENCIES as c (c.code)}
                        <option value={c.code}>{c.label}</option>
                    {/each}
                </select>
                {#each rf.fields.currency.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            <div>
                <label for="amount" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <Package size={15} class="text-blue-600" />
                    {m.amount?.() || 'Amount / Size'} <span class="text-red-500">*</span>
                </label>
                <input
                    id="amount"
                    type="number"
                    step="any"
                    min="0"
                    {...rf.fields.amount.as('number', initialData?.amount ?? 1)}
                    oninput={(e: any) => amount = parseFloat(e.target.value) || 1}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.amount.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            <div>
                <label for="unit" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <Scale size={15} class="text-purple-600" />
                    {m.unit?.() || 'Unit'} <span class="text-red-500">*</span>
                </label>
                <input
                    id="unit"
                    {...rf.fields.unit.as('text', initialData?.unit ?? 'piece')}
                    oninput={(e: any) => unit = e.target.value}
                    placeholder={m.consumable_unit_placeholder()}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.unit.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>
        </div>

        <!-- Calculated cost preview card -->
        <div class="p-3 bg-emerald-50/60 rounded-lg border border-emerald-100 flex items-center justify-between text-sm">
            <span class="text-emerald-800 font-medium flex items-center gap-1.5">
                <CurrencyIcon {currency} size={16} class="text-emerald-600" />
                {m.cost_per_unit?.() || 'Cost per Unit'}:
            </span>
            <span class="text-base font-bold text-emerald-900">
                {getCurrencySymbol(currency)}{calculatedCostPerUnit > 0 && calculatedCostPerUnit < 0.01 ? calculatedCostPerUnit.toFixed(4) : calculatedCostPerUnit.toFixed(2)} / {unit || m.unit_fallback()}
            </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
                <label for="storageLocation" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <MapPin size={15} class="text-orange-500" />
                    {m.storage_location?.() || 'Storage Location'}
                </label>
                <input
                    id="storageLocation"
                    {...rf.fields.storageLocation.as('text', initialData?.storageLocation ?? '')}
                    placeholder={m.consumable_storage_placeholder()}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
            </div>

            <div>
                <label for="expirationDate" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <Calendar size={15} class="text-red-500" />
                    {m.expiration_date?.() || 'Expiration Date'}
                </label>
                <input
                    id="expirationDate"
                    type="date"
                    {...rf.fields.expirationDate.as('text', formatForInput(initialData?.expirationDate))}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
            </div>
        </div>
    </div>

    <!-- Tags Section -->
    <div>
        <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
            <TagIcon size={18} class="text-blue-600" />
            {m.tags?.() || 'Tags'}
        </h3>
        {#key initialData?.id || "new"}
            <TagManager
                title={m.tags?.() || 'Tags'}
                icon={TagIcon}
                mode="embedded"
                preferenceKey="em_filters_consumable_tags"
                initialItems={initialData?.tags || []}
                listItemsRemote={listTagsRemote}
                onchange={(ids: any, items: any[]) => {
                    rf.fields.tags.set(items.map((i: any) => i.name).join(", "));
                }}
                createRemote={createTagRemote}
                createSchema={createTagSchema}
                updateRemote={updateTagRemote}
                updateSchema={updateTagSchema}
                readItemRemote={readTagRemote}
                deleteItemRemote={deleteTagRemote}
                categories={availableTagCategories}
                categoriesRemote={listTagCategoriesRemote}
                createCategoryRemote={createTagCategoryCommand}
                updateCategoryRemote={updateTagCategoryCommand}
                deleteCategoryRemote={deleteTagCategoryAction}
                onCategoryCreated={() => { void tagCategoriesQuery.refresh(); }}
                onCategoryUpdated={() => { void tagCategoriesQuery.refresh(); }}
                onCategoryDeleted={() => { void tagCategoriesQuery.refresh(); }}
                {m}
            />
        {/key}
    </div>

    <div class="flex items-center justify-between gap-3 pt-2">
        <div>
            {#if canDelete}
                <AsyncButton
                    type="button"
                    variant="destructive"
                    loading={isDeleting || deleting}
                    loadingLabel={m.deleting?.() || 'Deleting...'}
                    onclick={handleDeleteClick}
                >
                    <Trash2 size={16} class="mr-1.5" />
                    {m.delete?.() || 'Delete'}
                </AsyncButton>
            {/if}
        </div>
        <div class="flex items-center gap-3 ml-auto">
            {#if onCancel}
                <Button variant="outline" onclick={onCancel}>
                    {m.cancel?.() || 'Cancel'}
                </Button>
            {:else if cancelHref}
                <Button variant="outline" href={effectiveCancelHref}>
                    {m.cancel?.() || 'Cancel'}
                </Button>
            {/if}

            <AsyncButton loading={rf.pending} loadingLabel={isUpdating ? m.saving() : m.creating()} type="submit">
                {isUpdating ? (m.save_changes?.() || 'Save Changes') : (m.create?.() || 'Create')}
            </AsyncButton>
        </div>
    </div>
</form>
