<script lang="ts">
    import { onMount, untrack } from "svelte";
    import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
    import * as m from "#lib/paraglide/messages.js";
    import { toast } from "svelte-sonner";
    import { Button } from "#lib/components/ui/button/index.js";
    import { goto, refreshAll } from "$app/navigation";
    import { ChefHat, Plus, Trash2, Scale, Tag as TagIcon, Package } from "@lucide/svelte";
    import CurrencyIcon from "#lib/components/ui/CurrencyIcon.svelte";
    import { formatCurrency, getCurrencySymbol } from "@ac/validations";
    import type { Consumable } from "@ac/validations";
    import { TagManager, handleDelete, getLastListUrl, useFormValidationFeedback, translateIssue } from "@ac/ui";
    import * as Dialog from "#lib/components/ui/dialog/index.js";
    import { listConsumables } from "../../../routes/consumables/list.remote";
    import { createConsumable } from "../../../routes/consumables/new/create.remote";
    import { deleteRecipes } from "../../../routes/recipes/[id]/delete.remote";
    import { listTags as listTagsRemote } from "../../../routes/tags/list.remote";
    import { createTag as createTagRemote } from "../../../routes/tags/new/create.remote";
    import { updateTag as updateTagRemote } from "../../../routes/tags/[id]/update.remote";
    import { deleteTag as deleteTagRemote } from "../../../routes/tags/[id]/delete.remote";
    import { readTag as readTagRemote } from "../../../routes/tags/[id]/read.remote";
    import {
        listTagCategories as listTagCategoriesRemote,
        createTagCategoryCommand,
        updateTagCategoryCommand,
        deleteTagCategoryAction
    } from "../../../routes/tags/categories.remote";
    import { createTagSchema, updateTagSchema, createConsumableSchema } from "@ac/validations";
    import ConsumableForm from "../consumables/ConsumableForm.svelte";

    let {
        remoteFunction,
        validationSchema,
        isUpdating = false,
        initialData = null,
        allConsumables = [],
        onSuccess = undefined,
        onCancel = undefined,
        onDelete = undefined,
        isDeleting = false,
        onDeleted = undefined,
        cancelHref = "/recipes",
    }: {
        remoteFunction: any;
        validationSchema: any;
        isUpdating?: boolean;
        initialData?: any;
        allConsumables?: Consumable[];
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
    } = $props();

    const effectiveCancelHref = $derived(getLastListUrl("recipes", cancelHref ?? "/recipes"));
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
                    deleteFn: deleteRecipes,
                    itemName: (m.recipe?.() || "recipe").toLowerCase(),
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

    let portions = $state(untrack(() => initialData?.portions ?? 1));

    interface FormIngredient {
        consumableId: string;
        amount: number;
        unit?: string;
    }

    let ingredients = $state<FormIngredient[]>(untrack(() => {
        if (!initialData?.consumables) return [];
        return initialData.consumables.map((c: any) => ({
            consumableId: c.consumableId,
            amount: c.amount,
            unit: c.unit || c.consumable?.unit || '',
        }));
    }));

    let fetchedConsumables = $state<Consumable[]>([]);
    let localAddedConsumables = $state<Consumable[]>([]);
    const consumablesList = $derived([
        ...localAddedConsumables,
        ...(allConsumables.length > 0 ? allConsumables : fetchedConsumables),
    ]);

    let showQuickCreateConsumable = $state(false);

    onMount(async () => {
        if (allConsumables.length === 0) {
            try {
                const res = await listConsumables({ limit: 200 });
                if (res?.data) fetchedConsumables = res.data;
            } catch (e) {
                console.error('Failed to load consumables in RecipeForm:', e);
            }
        }
    });

    // Find consumable by ID helper
    function getConsumable(id: string): Consumable | undefined {
        return consumablesList.find(c => c.id === id);
    }

    function getCostPerUnit(c?: Consumable | null): number {
        if (!c) return 0;
        const p = c.purchasePrice || 0;
        const a = c.amount || 1;
        return a > 0 ? p / a : p;
    }

    let selectedConsumableId = $state<string>('');

    function handleAddIngredient() {
        if (!selectedConsumableId) {
            toast.error(m.select_consumable?.() || 'Please select a consumable');
            return;
        }
        const c = getConsumable(selectedConsumableId);
        if (!c) return;

        ingredients = [
            ...ingredients,
            {
                consumableId: c.id,
                amount: 1,
                unit: c.unit || 'piece',
            }
        ];
        selectedConsumableId = '';
        toast.success(m.added_item_toast({ name: c.name }));
    }

    function handleConsumableQuickCreated(res: any) {
        const newConsumable = res?.consumable || res?.data || (res?.id ? res : null);
        if (newConsumable) {
            localAddedConsumables = [newConsumable, ...localAddedConsumables];
            selectedConsumableId = newConsumable.id;
            ingredients = [
                ...ingredients,
                {
                    consumableId: newConsumable.id,
                    amount: 1,
                    unit: newConsumable.unit || 'piece',
                }
            ];
            toast.success(m.created_and_added_ingredient_toast({ name: newConsumable.name }));
        }
        showQuickCreateConsumable = false;
    }

    function removeIngredientRow(index: number) {
        ingredients = ingredients.filter((_, i) => i !== index);
    }

    // Calculations
    const ingredientCalculations = $derived.by(() => {
        let total = 0;
        const list = ingredients.map(ing => {
            const c = getConsumable(ing.consumableId);
            const cpu = getCostPerUnit(c);
            const lineCost = cpu * (Number(ing.amount) || 0);
            total += lineCost;
            return {
                ...ing,
                consumableName: c?.name || m.unknown_item(),
                unit: ing.unit || c?.unit || m.unit_fallback(),
                costPerUnit: cpu,
                lineCost: Math.round(lineCost * 100) / 100,
            };
        });
        const p = Number(portions) > 0 ? Number(portions) : 1;
        const costPerPortion = Math.round((total / p) * 100) / 100;
        return {
            items: list,
            totalBatchCost: Math.round(total * 100) / 100,
            costPerPortion,
        };
    });

    const recipeCurrency = $derived.by(() => {
        for (const ing of ingredients) {
            const c = getConsumable(ing.consumableId);
            if (c?.currency) return c.currency;
        }
        return 'EUR';
    });

    const ingredientsJson = $derived(JSON.stringify(ingredients.map(i => ({
        consumableId: i.consumableId,
        amount: Number(i.amount) || 1,
        unit: i.unit || null,
    }))));
</script>

<form
    {...rf.enhance(async ({ submit }: any) => {
        try {
            const res = await submit();
            if (res === true || res?.success || (rf as any).result?.success) {
                toast.success(
                    isUpdating
                        ? (m.item_updated?.({ item: m.recipe?.() || 'Recipe' }) || 'Recipe updated successfully')
                        : (m.item_created?.({ item: m.recipe?.() || 'Recipe' }) || 'Recipe created successfully')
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
            console.error('Error submitting recipe form:', err);
            toast.error(err.message || m.error_submitting_form());
        }
    })}
    class="space-y-6"
>
    {#if isUpdating && initialData?.id}
        <input {...rf.fields.id.as('hidden', initialData.id)} />
    {/if}

    <input {...rf.fields.ingredients.as('hidden', ingredientsJson)} />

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
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="sm:col-span-2">
                <label for="name" class="block text-sm font-semibold text-gray-700 mb-1">
                    {m.name?.() || 'Recipe Name'} <span class="text-red-500">*</span>
                </label>
                <input
                    id="name"
                    {...rf.fields.name.as('text', initialData?.name ?? '')}
                    placeholder={m.recipe_name_placeholder()}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.name.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            <div>
                <label for="portions" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <ChefHat size={15} class="text-emerald-600" />
                    {m.portions?.() || 'Portions Yield'} <span class="text-red-500">*</span>
                </label>
                <input
                    id="portions"
                    type="number"
                    step="1"
                    min="1"
                    {...rf.fields.portions.as('number', initialData?.portions ?? 1)}
                    oninput={(e: any) => portions = parseFloat(e.target.value) || 1}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.portions.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>
        </div>

        <div>
            <label for="description" class="block text-sm font-semibold text-gray-700 mb-1">
                {m.description?.() || 'Description'}
            </label>
            <input
                id="description"
                {...rf.fields.description.as('text', initialData?.description ?? '')}
                placeholder={m.recipe_description_placeholder()}
                class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
            />
        </div>

        <div>
            <label for="instructions" class="block text-sm font-semibold text-gray-700 mb-1">
                {m.instructions?.() || 'Preparation Instructions'}
            </label>
            <textarea
                id="instructions"
                {...rf.fields.instructions.as('text', initialData?.instructions ?? '')}
                rows="4"
                placeholder={m.recipe_instructions_placeholder()}
                class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm font-mono"
            ></textarea>
        </div>
    </div>

    <!-- Ingredients Section -->
    <div class="bg-white p-6 rounded-xl border border-gray-100 shadow-xs space-y-4">
        <div class="flex items-center justify-between">
            <div>
                <h3 class="text-base font-bold text-gray-900 flex items-center gap-2">
                    <Scale size={18} class="text-blue-600" />
                    {m.ingredients?.() || 'Ingredients'}
                </h3>
                <p class="text-xs text-gray-500 mt-0.5">
                    {m.recipe_ingredients_description()}
                </p>
            </div>
            <Button
                type="button"
                variant="outline"
                size="sm"
                onclick={() => (showQuickCreateConsumable = true)}
                class="flex items-center gap-1.5 text-amber-700 border-amber-200 hover:bg-amber-50"
            >
                <Package size={15} />
                {m.create_item_label?.({ item: m.consumable?.() || 'Consumable' }) || 'New Consumable'}
            </Button>
        </div>

        <!-- Consumable Selector Bar -->
        <div class="p-3 bg-gray-50/75 rounded-xl border border-gray-200/70">
            {#if consumablesList.length === 0}
                <div class="flex items-center justify-between py-1">
                    <p class="text-xs text-gray-500">{m.no_consumables_in_system()}</p>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onclick={() => (showQuickCreateConsumable = true)}
                        class="text-amber-700 border-amber-200 hover:bg-amber-50 text-xs"
                    >
                        <Package size={14} class="mr-1 text-amber-600" />
                        {m.create_item_label?.({ item: m.consumable?.() || 'Consumable' }) || 'New Consumable'}
                    </Button>
                </div>
            {:else}
                <div class="flex flex-col sm:flex-row gap-2">
                    <select
                        bind:value={selectedConsumableId}
                        class="flex-1 px-3 py-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-900 focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="">{m.select_consumable?.() || 'Select a consumable...'}</option>
                        {#each consumablesList as c (c.id)}
                            {@const rawCost = c.amount > 0 ? (c.purchasePrice / c.amount) : Number(c.purchasePrice || 0)}
                            {@const unitCost = rawCost > 0 && rawCost < 0.01 ? rawCost.toFixed(4) : rawCost.toFixed(2)}
                            <option value={c.id}>
                                {c.name} — {formatCurrency(Number(unitCost), c.currency)} / {c.unit || m.unit_fallback()} ({m.package_short()}: {formatCurrency(Number(c.purchasePrice), c.currency)} / {c.amount} {c.unit || ''})
                            </option>
                        {/each}
                    </select>

                    <Button
                        type="button"
                        onclick={handleAddIngredient}
                        disabled={!selectedConsumableId}
                        class="flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs whitespace-nowrap disabled:opacity-50"
                    >
                        <Plus size={14} />
                        {m.add_ingredient?.() || 'Add Ingredient'}
                    </Button>
                </div>
            {/if}
        </div>

        {#if ingredients.length === 0}
            <div class="py-6 text-center border-2 border-dashed border-gray-200 rounded-xl space-y-1">
                <p class="text-sm text-gray-400">{m.no_ingredients_added()}</p>
                <p class="text-xs text-gray-400">{m.no_ingredients_hint({ action: m.add_ingredient?.() || 'Add Ingredient' })}</p>
            </div>
        {:else}
            <div class="overflow-x-auto">
                <table class="w-full text-sm text-left border-collapse">
                    <thead>
                        <tr class="border-b border-gray-200 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                            <th class="py-2.5 px-3">{m.consumable()}</th>
                            <th class="py-2.5 px-3 w-32">{m.amount()}</th>
                            <th class="py-2.5 px-3 w-28">{m.unit()}</th>
                            <th class="py-2.5 px-3 w-32 text-right">{m.cost()}</th>
                            <th class="py-2.5 px-2 w-12"></th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-gray-100">
                        {#each ingredients as ing, index (index)}
                            {@const c = getConsumable(ing.consumableId)}
                            {@const calc = ingredientCalculations.items[index]}
                            <tr class="hover:bg-gray-50/50">
                                <td class="py-2 px-3">
                                    <select
                                        bind:value={ing.consumableId}
                                        onchange={() => {
                                            const selected = getConsumable(ing.consumableId);
                                            if (selected) {
                                                ing.unit = selected.unit;
                                            }
                                        }}
                                        class="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                                    >
                                        {#each consumablesList as item (item.id)}
                                            <option value={item.id}>
                                                {item.name} ({formatCurrency(item.purchasePrice, item.currency)}/{item.amount} {item.unit})
                                            </option>
                                        {/each}
                                    </select>
                                </td>
                                <td class="py-2 px-3">
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        bind:value={ing.amount}
                                        class="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                                    />
                                </td>
                                <td class="py-2 px-3">
                                    <span class="inline-block px-2 py-1 bg-gray-100 text-gray-700 text-xs rounded-md">
                                        {ing.unit || c?.unit || '-'}
                                    </span>
                                </td>
                                <td class="py-2 px-3 text-right font-medium text-gray-900">
                                    {formatCurrency(calc?.lineCost ?? 0, c?.currency || recipeCurrency)}
                                </td>
                                <td class="py-2 px-2 text-right">
                                    <button
                                        type="button"
                                        onclick={() => removeIngredientRow(index)}
                                        class="p-1 text-gray-400 hover:text-red-600 rounded-md transition-colors"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            <!-- Cost Summary Box -->
            <div class="mt-4 p-4 bg-emerald-50/70 border border-emerald-100 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="flex items-center gap-6">
                    <div>
                        <span class="text-xs text-gray-500 uppercase font-semibold">{m.total_batch_cost()}</span>
                        <p class="text-lg font-bold text-gray-900">{formatCurrency(ingredientCalculations.totalBatchCost, recipeCurrency)}</p>
                    </div>
                    <div class="border-l border-emerald-200 pl-6">
                        <span class="text-xs text-gray-500 uppercase font-semibold">{m.portions()}</span>
                        <p class="text-lg font-bold text-gray-900">{portions}</p>
                    </div>
                </div>
                <div class="text-right">
                    <span class="text-xs text-emerald-700 uppercase font-bold flex items-center justify-end gap-1">
                        <CurrencyIcon currency={recipeCurrency} size={14} /> {m.cost_per_portion?.() || 'Cost per Portion'}
                    </span>
                    <p class="text-2xl font-extrabold text-emerald-900">
                        {formatCurrency(ingredientCalculations.costPerPortion, recipeCurrency)}
                    </p>
                </div>
            </div>
        {/if}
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
                preferenceKey="em_filters_recipe_tags"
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

<!-- Quick Create Consumable Dialog -->
<Dialog.Root bind:open={showQuickCreateConsumable}>
    <Dialog.Content class="max-w-2xl max-h-[85vh] overflow-y-auto z-[70]">
        <Dialog.Header>
            <Dialog.Title class="text-xl font-bold flex items-center gap-2 text-amber-900">
                <Package size={22} class="text-amber-600" />
                {m.create_item_label?.({ item: m.consumable?.() || 'Consumable' }) || 'New Consumable'}
            </Dialog.Title>
        </Dialog.Header>
        <ConsumableForm
            remoteFunction={createConsumable}
            validationSchema={createConsumableSchema}
            isUpdating={false}
            onSuccess={handleConsumableQuickCreated}
            onCancel={() => {
                showQuickCreateConsumable = false;
            }}
        />
    </Dialog.Content>
</Dialog.Root>
