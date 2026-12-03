<script lang="ts">
    import { untrack } from "svelte";
    import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
    import * as m from "#lib/paraglide/messages.js";
    import { toast } from "svelte-sonner";
    import { Button } from "#lib/components/ui/button/index.js";
    import { goto, refreshAll } from "$app/navigation";
    import {
        Tag,
        Receipt,
        ChefHat,
        Package,
        Plus,
        Trash2,
        Users,
        Layers,
        Calculator,
        Sparkles,
        TrendingUp,
        Percent,
        RotateCcw,
        Info,
    } from "@lucide/svelte";
    import { listConsumables } from "../../../routes/consumables/list.remote";
    import { listRecipes } from "../../../routes/recipes/list.remote";
    import { listPrices } from "../../../routes/prices/list.remote";
    import { deletePrices } from "../../../routes/prices/[id]/delete.remote";
    import { createConsumable } from "../../../routes/consumables/new/create.remote";
    import { createRecipe } from "../../../routes/recipes/new/create.remote";
    import { createConsumableSchema, createRecipeSchema, SUPPORTED_CURRENCIES, formatCurrency, getCurrencySymbol } from "@ac/validations";
    import CurrencyIcon from "#lib/components/ui/CurrencyIcon.svelte";
    import type { Consumable, Recipe, PriceItem } from "@ac/validations";
    import { handleDelete, getLastListUrl, useFormValidationFeedback, translateIssue } from "@ac/ui";
    import * as Dialog from "#lib/components/ui/dialog/index.js";
    import ConsumableForm from "../consumables/ConsumableForm.svelte";
    import RecipeForm from "../recipes/RecipeForm.svelte";

    let {
        remoteFunction,
        validationSchema,
        isUpdating = false,
        initialData = null,
        allConsumables = [],
        allRecipes = [],
        participantsCount = 1,
        onSuccess = undefined,
        onCancel = undefined,
        onDelete = undefined,
        isDeleting = false,
        onDeleted = undefined,
        cancelHref = "/prices",
    }: {
        remoteFunction: any;
        validationSchema: any;
        isUpdating?: boolean;
        initialData?: any;
        allConsumables?: Consumable[];
        allRecipes?: Recipe[];
        participantsCount?: number;
        onSuccess?: (result: any) => void;
        onCancel?: () => void;
        onDelete?: () => Promise<boolean | void> | boolean | void;
        isDeleting?: boolean;
        onDeleted?: (id: string) => void;
        cancelHref?: string;
    } = $props();

    const effectiveCancelHref = $derived(getLastListUrl("prices", cancelHref ?? "/prices"));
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
                    deleteFn: deletePrices,
                    itemName: (m.price_list?.() || "price list").toLowerCase(),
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

    const feedback = useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation?.() || 'Please fix validation errors',
    });

    const consumablesQuery = listConsumables({ limit: 200 });
    const recipesQuery = listRecipes({ limit: 200 });
    const templatesQuery = listPrices({ isTemplate: true, limit: 100 });

    let localConsumables = $state<Consumable[]>([]);
    let localRecipes = $state<Recipe[]>([]);

    const consumablesList = $derived([
        ...localConsumables,
        ...(allConsumables.length > 0 ? allConsumables : (consumablesQuery.current?.data ?? [])),
    ]);
    const recipesList = $derived([
        ...localRecipes,
        ...(allRecipes.length > 0 ? allRecipes : (recipesQuery.current?.data ?? [])),
    ]);
    const templatesList = $derived(templatesQuery.current?.data ?? []);

    let showQuickCreateConsumable = $state(false);
    let showQuickCreateRecipe = $state(false);

    let currentParticipants = $state(untrack(() => participantsCount > 0 ? participantsCount : 1));

    // When the prop updates (e.g. user typing participants count in event form), reflect it
    $effect(() => {
        if (participantsCount > 0) {
            currentParticipants = participantsCount;
        }
    });

    // Default isTemplate to false if embedded in an event form, true if creating from standalone /prices
    let isTemplate = $state(untrack(() => {
        if (initialData?.isTemplate !== undefined) return Boolean(initialData.isTemplate);
        return onSuccess ? false : true;
    }));

    let currency = $state(untrack(() => initialData?.currency || 'EUR'));

    interface FormPriceItem {
        id?: string;
        itemType: 'consumable' | 'recipe';
        consumableId?: string | null;
        recipeId?: string | null;
        name: string;
        description?: string;
        tags?: any[];
        portionAmount: number;
        unit?: string;
        costPrice: number;
        factor: number;
        unitPrice: number;
        sortOrder: number;
        currency?: string;
    }

    let defaultFactor = $state(2.0);

    let items = $state<FormPriceItem[]>(untrack(() => {
        if (!initialData?.items) return [];
        return initialData.items.map((it: any, index: number) => {
            const factor = it.factor !== undefined && it.factor !== null ? Number(it.factor) : 2.0;
            let costPrice = it.costPrice !== undefined && it.costPrice !== null
                ? Number(it.costPrice)
                : (it.unitPrice ? Math.round((Number(it.unitPrice) / (factor || 2)) * 100) / 100 : 0);
            let unitPrice = it.unitPrice !== undefined && it.unitPrice !== null
                ? Number(it.unitPrice)
                : Math.round(costPrice * factor * 100) / 100;

            // If an existing consumable item was zeroed out due to past division precision bug,
            // recover its cost from the associated consumable purchasePrice if available
            if (costPrice === 0 && unitPrice === 0 && it.itemType === 'consumable' && it.consumable?.purchasePrice) {
                const pp = Number(it.consumable.purchasePrice) || 0;
                if (pp > 0) {
                    costPrice = pp;
                    unitPrice = Math.round(costPrice * factor * 100) / 100;
                }
            }

            return {
                id: it.id,
                itemType: it.itemType || 'consumable',
                consumableId: it.consumableId || null,
                recipeId: it.recipeId || null,
                name: it.name || '',
                description: it.description || '',
                tags: it.tags || [],
                portionAmount: it.portionAmount !== undefined ? it.portionAmount : 1,
                unit: it.unit || '',
                costPrice,
                factor,
                unitPrice,
                sortOrder: it.sortOrder !== undefined ? it.sortOrder : index,
                currency: it.currency || it.consumable?.currency || initialData?.currency || 'EUR',
            };
        });
    }));

    // New item selection states
    let activeTab = $state<'consumable' | 'recipe'>('consumable');
    let selectedConsumableId = $state<string>('');
    let selectedRecipeId = $state<string>('');

    function handleAddFromConsumable() {
        if (!selectedConsumableId) {
            toast.error(m.select_consumable?.() || 'Please select a consumable');
            return;
        }
        const c = consumablesList.find(x => x.id === selectedConsumableId);
        if (!c) return;

        const purchasePrice = Number(c.purchasePrice) || 0;
        const itemFactor = defaultFactor > 0 ? defaultFactor : 2.0;
        const finalUnitPrice = Math.round(purchasePrice * itemFactor * 100) / 100;
        const displayUnit = c.amount > 1 && c.unit && c.unit !== 'piece'
            ? `${c.amount} ${c.unit}`
            : (c.unit || 'piece');

        items = [
            ...items,
            {
                itemType: 'consumable',
                consumableId: c.id,
                recipeId: null,
                name: c.name,
                description: c.description || '',
                tags: c.tags || [],
                portionAmount: 1,
                unit: displayUnit,
                costPrice: purchasePrice,
                factor: itemFactor,
                unitPrice: finalUnitPrice,
                sortOrder: items.length,
                currency: (c as any).currency || currency,
            }
        ];
        selectedConsumableId = '';
        toast.success(m.added_item_toast({ name: c.name }));
    }

    function handleAddFromRecipe() {
        if (!selectedRecipeId) {
            toast.error(m.select_recipe?.() || 'Please select a recipe');
            return;
        }
        const r = recipesList.find(x => x.id === selectedRecipeId);
        if (!r) return;

        const portionCost = Math.round((r.costPerPortion ?? 0) * 100) / 100;
        const itemFactor = defaultFactor > 0 ? defaultFactor : 2.0;
        const finalUnitPrice = Math.round(portionCost * itemFactor * 100) / 100;

        items = [
            ...items,
            {
                itemType: 'recipe',
                consumableId: null,
                recipeId: r.id,
                name: r.name,
                description: r.description || '',
                tags: r.tags || [],
                portionAmount: 1,
                unit: 'portion',
                costPrice: portionCost,
                factor: itemFactor,
                unitPrice: finalUnitPrice,
                sortOrder: items.length,
                currency: (r as any).currency || currency,
            }
        ];
        selectedRecipeId = '';
        toast.success(m.added_item_toast({ name: r.name }));
    }

    async function onConsumableQuickCreated(res: any) {
        const item = res?.consumable || res?.data || (res?.id ? res : null);
        if (item) {
            localConsumables = [item, ...localConsumables];
            const purchasePrice = Number(item.purchasePrice) || 0;
            const itemFactor = defaultFactor > 0 ? defaultFactor : 2.0;
            const finalUnitPrice = Math.round(purchasePrice * itemFactor * 100) / 100;
            const displayUnit = item.amount > 1 && item.unit && item.unit !== 'piece'
                ? `${item.amount} ${item.unit}`
                : (item.unit || 'piece');

            items = [
                ...items,
                {
                    itemType: 'consumable',
                    consumableId: item.id,
                    recipeId: null,
                    name: item.name,
                    description: item.description || '',
                    tags: item.tags || [],
                    portionAmount: 1,
                    unit: displayUnit,
                    costPrice: purchasePrice,
                    factor: itemFactor,
                    unitPrice: finalUnitPrice,
                    sortOrder: items.length,
                    currency: item.currency || currency,
                }
            ];
            toast.success(m.created_and_added_toast({ name: item.name }));
        }
        showQuickCreateConsumable = false;
        try {
            await consumablesQuery.refresh();
        } catch {}
    }

    async function onRecipeQuickCreated(res: any) {
        const item = res?.recipe || res?.data || (res?.id ? res : null);
        let fullRecipe = item;
        try {
            await recipesQuery.refresh();
            const found = recipesQuery.current?.data?.find((r: any) => r.id === item?.id);
            if (found) fullRecipe = found;
        } catch {}

        if (fullRecipe) {
            localRecipes = [fullRecipe, ...localRecipes];
            const portionCost = Math.round((Number(fullRecipe.costPerPortion) || 0) * 100) / 100;
            const itemFactor = defaultFactor > 0 ? defaultFactor : 2.0;
            const finalUnitPrice = Math.round(portionCost * itemFactor * 100) / 100;

            items = [
                ...items,
                {
                    itemType: 'recipe',
                    consumableId: null,
                    recipeId: fullRecipe.id,
                    name: fullRecipe.name,
                    description: fullRecipe.description || '',
                    tags: fullRecipe.tags || [],
                    portionAmount: 1,
                    unit: 'portion',
                    costPrice: portionCost,
                    factor: itemFactor,
                    unitPrice: finalUnitPrice,
                    sortOrder: items.length,
                    currency: fullRecipe.currency || currency,
                }
            ];
            toast.success(m.created_and_added_toast({ name: fullRecipe.name }));
        }
        showQuickCreateRecipe = false;
    }

    function loadFromTemplate(templateId: string) {
        const tpl = templatesList.find(t => t.id === templateId);
        if (!tpl || !tpl.items) return;

        items = tpl.items.map((it: any, idx: number) => {
            const factor = it.factor !== undefined && it.factor !== null ? Number(it.factor) : defaultFactor;
            let costPrice = it.costPrice !== undefined && it.costPrice !== null ? Number(it.costPrice) : 0;
            let unitPrice = it.unitPrice !== undefined && it.unitPrice !== null
                ? Number(it.unitPrice)
                : Math.round(costPrice * factor * 100) / 100;

            if (costPrice === 0 && unitPrice === 0 && it.itemType === 'consumable' && it.consumable?.purchasePrice) {
                const pp = Number(it.consumable.purchasePrice) || 0;
                if (pp > 0) {
                    costPrice = pp;
                    unitPrice = Math.round(costPrice * factor * 100) / 100;
                }
            }

            return {
                id: undefined,
                itemType: it.itemType || 'consumable',
                consumableId: it.consumableId || null,
                recipeId: it.recipeId || null,
                name: it.name || '',
                description: it.description || '',
                tags: it.tags || [],
                portionAmount: it.portionAmount !== undefined ? it.portionAmount : 1,
                unit: it.unit || '',
                costPrice,
                factor,
                unitPrice,
                sortOrder: idx,
        currency: it.currency || currency,
            };
        });
        toast.success(m.loaded_template_toast({ name: tpl.name }));
    }

    function updateFactor(index: number, newFactor: number) {
        const item = items[index];
        if (!item) return;
        const f = Math.max(0, Number(newFactor) || 0);
        item.factor = f;
        item.unitPrice = Math.round(item.costPrice * f * 100) / 100;
    }

    function updateUnitPrice(index: number, newPrice: number) {
        const item = items[index];
        if (!item) return;
        const p = Math.max(0, Number(newPrice) || 0);
        item.unitPrice = p;
        if (item.costPrice > 0) {
            item.factor = Math.round((p / item.costPrice) * 100) / 100;
        }
    }

    function updateCostPrice(index: number, newCost: number) {
        const item = items[index];
        if (!item) return;
        const c = Math.max(0, Number(newCost) || 0);
        item.costPrice = c;
        item.unitPrice = Math.round(c * item.factor * 100) / 100;
    }

    function applyDefaultFactorToAll() {
        items = items.map(item => ({
            ...item,
            factor: defaultFactor,
            unitPrice: Math.round(item.costPrice * defaultFactor * 100) / 100,
        }));
        toast.success(m.applied_factor_toast({ factor: defaultFactor }));
    }

    function removeItem(index: number) {
        items = items.filter((_, i) => i !== index);
    }

    // Calculations
    const calculations = $derived.by(() => {
        const p = currentParticipants > 0 ? currentParticipants : 1;
        let perPersonCost = 0;
        let perPersonSales = 0;

        const lines = items.map(it => {
            const cost = Number(it.costPrice) || 0;
            const price = Number(it.unitPrice) || 0;
            const pa = Number(it.portionAmount) || 1;

            const lineCostPerPerson = cost * pa;
            const linePricePerPerson = price * pa;

            perPersonCost += lineCostPerPerson;
            perPersonSales += linePricePerPerson;

            const totalCost = lineCostPerPerson * p;
            const totalPrice = linePricePerPerson * p;
            const grossProfit = totalPrice - totalCost;
            const marginPercent = totalPrice > 0 ? (grossProfit / totalPrice) * 100 : 0;

            return {
                ...it,
                lineCostPerPerson: Math.round(lineCostPerPerson * 100) / 100,
                linePricePerPerson: Math.round(linePricePerPerson * 100) / 100,
                totalCost: Math.round(totalCost * 100) / 100,
                totalPrice: Math.round(totalPrice * 100) / 100,
                grossProfit: Math.round(grossProfit * 100) / 100,
                marginPercent: Math.round(marginPercent * 10) / 10,
            };
        });

        const grandCost = perPersonCost * p;
        const grandTotal = perPersonSales * p;
        const totalProfit = grandTotal - grandCost;
        const totalMarginPercent = grandTotal > 0 ? (totalProfit / grandTotal) * 100 : 0;

        return {
            lines,
            perPersonCost: Math.round(perPersonCost * 100) / 100,
            perPersonSales: Math.round(perPersonSales * 100) / 100,
            totalCost: Math.round(grandCost * 100) / 100,
            grandTotal: Math.round(grandTotal * 100) / 100,
            grossProfit: Math.round(totalProfit * 100) / 100,
            marginPercent: Math.round(totalMarginPercent * 10) / 10,
        };
    });

    const itemsJson = $derived(JSON.stringify(items.map((it, idx) => ({
        id: it.id,
        itemType: it.itemType,
        consumableId: it.consumableId || null,
        recipeId: it.recipeId || null,
        name: it.name,
        description: it.description || null,
        portionAmount: Number(it.portionAmount) || 1,
        unit: it.unit || null,
        costPrice: Number(it.costPrice) || 0,
        factor: Number(it.factor) || 2,
        unitPrice: Number(it.unitPrice) || 0,
        sortOrder: idx,
        currency: it.currency || currency,
    }))));
</script>

<form
    {...rf.enhance(async ({ submit }: any) => {
        try {
            const res = await submit();
            const resultData = (rf as any).result ?? (typeof res === 'object' ? res : null);
            if (res === true || res?.success || (rf as any).result?.success) {
                toast.success(
                    isUpdating
                        ? (m.item_updated?.({ item: m.price_list?.() || 'Price List' }) || 'Price list updated successfully')
                        : (m.item_created?.({ item: m.price_list?.() || 'Price List' }) || 'Price list created successfully')
                );
                if (onSuccess) {
                    onSuccess(resultData ?? res);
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
            console.error('Error submitting price form:', err);
            toast.error(err.message || m.error_submitting_form());
        }
    })}
    class="space-y-6"
>
    {#if isUpdating && initialData?.id}
        <input {...rf.fields.id.as('hidden', initialData.id)} />
    {/if}

    <input {...rf.fields.items.as('hidden', itemsJson)} />
    <input {...rf.fields.isTemplate.as('hidden', isTemplate ? 'true' : 'false')} />

    <!-- Shared Template Notice (when editing template from an event context) -->
    {#if isUpdating && initialData?.isTemplate && onSuccess}
        <div class="p-3 bg-amber-50/90 border border-amber-200/90 rounded-xl flex items-center gap-2.5 text-xs text-amber-900">
            <Info size={16} class="text-amber-600 shrink-0" />
            <span>{m.shared_template_notice?.() || 'This price list is a shared template. Saving changes will update it everywhere, or you can create an event-specific copy.'}</span>
        </div>
    {/if}

    <!-- Basic Information -->
    <div class="bg-white p-6 rounded-xl border border-gray-100 shadow-xs space-y-4">
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div class="sm:col-span-2">
                <label for="name" class="block text-sm font-semibold text-gray-700 mb-1">
                    {m.name?.() || 'Price List Name'} <span class="text-red-500">*</span>
                </label>
                <input
                    id="name"
                    {...rf.fields.name.as('text', initialData?.name ?? '')}
                    placeholder={m.price_name_placeholder()}
                    class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {#each rf.fields.name.issues() as issue (issue.message)}
                    <p class="text-xs text-red-500 mt-1">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            <div>
                <label for="currency" class="block text-sm font-semibold text-gray-700 mb-1 flex items-center gap-1.5">
                    <CurrencyIcon {currency} size={15} class="text-violet-600" />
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
                <label class="block text-sm font-semibold text-gray-700 mb-2 flex items-center gap-1.5">
                    <Layers size={15} class="text-indigo-600" />
                    {m.is_template?.() || 'Template'}
                </label>
                <label class="flex items-center gap-2.5 cursor-pointer mt-1">
                    <input
                        type="checkbox"
                        checked={isTemplate}
                        onchange={(e: any) => isTemplate = e.target.checked}
                        class="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                    />
                    <span class="text-sm text-gray-700">
                        {m.price_template?.() || 'Reusable Template'}
                    </span>
                </label>
            </div>
        </div>

        <div>
            <label for="description" class="block text-sm font-semibold text-gray-700 mb-1">
                {m.description?.() || 'Description'}
            </label>
            <input
                id="description"
                {...rf.fields.description.as('text', initialData?.description ?? '')}
                placeholder={m.price_description_placeholder()}
                class="w-full px-3.5 py-2 rounded-lg border border-gray-300 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
            />
        </div>
    </div>

    <!-- Price Items Selection Section -->
    <div class="bg-white p-6 rounded-xl border border-gray-100 shadow-xs space-y-5">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-gray-100">
            <div>
                <h3 class="text-base font-bold text-gray-900 flex items-center gap-2">
                    <Tag size={18} class="text-blue-600" />
                    {m.price_items?.() || 'Price Items'}
                </h3>
                <p class="text-xs text-gray-500 mt-0.5">
                    {m.price_factor_hint({ label: m.markup_factor?.() || 'Pricing Factor', factor: defaultFactor })}
                </p>
            </div>

            <!-- Controller Bar: Default Factor & Participants -->
            <div class="flex flex-wrap items-center gap-3">
                <!-- Default Factor Selector -->
                <div class="flex items-center gap-1.5 bg-violet-50/80 border border-violet-200/80 px-3 py-1.5 rounded-lg text-xs">
                    <TrendingUp size={15} class="text-violet-600 shrink-0" />
                    <span class="font-semibold text-violet-900">{m.default_factor?.() || 'Default Factor'}:</span>
                    <input
                        type="number"
                        min="0.1"
                        step="0.1"
                        bind:value={defaultFactor}
                        class="w-14 px-1.5 py-0.5 text-xs text-center font-bold bg-white rounded border border-violet-200 focus:outline-hidden focus:ring-1 focus:ring-violet-500"
                    />
                    <div class="hidden sm:flex items-center gap-1 ml-1">
                        {#each [1.5, 2.0, 2.5, 3.0] as preset (preset)}
                            <button
                                type="button"
                                onclick={() => defaultFactor = preset}
                                class="px-1.5 py-0.5 text-[10px] font-bold rounded transition-colors {defaultFactor === preset ? 'bg-violet-600 text-white' : 'bg-white hover:bg-violet-100 text-violet-800 border border-violet-200'}"
                            >
                                {preset}×
                            </button>
                        {/each}
                    </div>
                    {#if items.length > 0}
                        <button
                            type="button"
                            onclick={applyDefaultFactorToAll}
                            title={m.apply_to_all?.() || 'Apply to all items'}
                            class="ml-1 p-1 rounded hover:bg-violet-200/70 text-violet-700 transition-colors flex items-center gap-1 text-[11px] font-semibold"
                        >
                            <RotateCcw size={12} />
                            <span class="hidden md:inline">{m.apply_to_all?.() || 'Apply to all'}</span>
                        </button>
                    {/if}
                </div>

                <!-- Participant count controller -->
                <div class="flex items-center gap-2 bg-blue-50/70 border border-blue-100 px-3 py-1.5 rounded-lg">
                    <Users size={15} class="text-blue-600 shrink-0" />
                    <label for="participantsInput" class="text-xs font-semibold text-blue-900">
                        {m.participants?.() || 'Participants'}:
                    </label>
                    <input
                        id="participantsInput"
                        type="number"
                        min="1"
                        step="1"
                        bind:value={currentParticipants}
                        class="w-16 px-2 py-0.5 text-xs text-center font-bold bg-white rounded border border-blue-200 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                    />
                </div>
            </div>
        </div>

        <!-- Add Items Bar (Consumables vs Recipes tabs) -->
        <div class="p-4 bg-gray-50/75 rounded-xl border border-gray-200/70 space-y-3">
            <div class="flex items-center justify-between">
                <div class="flex items-center gap-1 p-1 bg-white rounded-lg border border-gray-200 shadow-2xs">
                    <button
                        type="button"
                        onclick={() => activeTab = 'consumable'}
                        class="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors {activeTab === 'consumable' ? 'bg-amber-100 text-amber-900 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
                    >
                        <Package size={13} class="text-amber-600" />
                        {m.consumables?.() || 'Consumables'} ({consumablesList.length})
                    </button>
                    <button
                        type="button"
                        onclick={() => activeTab = 'recipe'}
                        class="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors {activeTab === 'recipe' ? 'bg-emerald-100 text-emerald-900 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
                    >
                        <ChefHat size={13} class="text-emerald-600" />
                        {m.recipes?.() || 'Recipes'} ({recipesList.length})
                    </button>
                </div>

                <!-- Template quick-loader (when templates exist) -->
                {#if templatesList.length > 0}
                    <div class="flex items-center gap-2">
                        <select
                            onchange={(e: any) => {
                                if (e.target.value) {
                                    loadFromTemplate(e.target.value);
                                    e.target.value = '';
                                }
                            }}
                            class="px-2.5 py-1 text-xs rounded-lg border border-indigo-200 bg-white text-indigo-900 font-medium focus:ring-2 focus:ring-indigo-500"
                        >
                            <option value="">{m.load_from_template?.() || 'Import from Template...'}</option>
                            {#each templatesList as tpl (tpl.id)}
                                {@const tplCount = (tpl.items || []).length}
                                <option value={tpl.id}>{tpl.name} ({tplCount} {tplCount === 1 ? m.item_singular() : m.items_plural()})</option>
                            {/each}
                        </select>
                    </div>
                {/if}
            </div>

            {#if activeTab === 'consumable'}
                <div class="flex flex-col sm:flex-row gap-2">
                    <select
                        bind:value={selectedConsumableId}
                        class="flex-1 px-3 py-2 text-xs rounded-lg border border-gray-300 bg-white text-gray-900 focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="">{m.select_consumable?.() || 'Select a consumable...'}</option>
                        {#each consumablesList as c (c.id)}
                            {@const displayUnit = c.amount > 1 && c.unit && c.unit !== 'piece' ? `${c.amount} ${c.unit}` : (c.unit || m.unit_fallback())}
                            <option value={c.id}>
                                {c.name} — {formatCurrency(Number(c.purchasePrice || 0), c.currency || currency)} / {displayUnit}
                            </option>
                        {/each}
                    </select>

                    <div class="flex items-center gap-2">
                        <Button
                            type="button"
                            onclick={handleAddFromConsumable}
                            class="flex items-center justify-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs whitespace-nowrap"
                        >
                            <Plus size={14} />
                            {m.add_item_label?.({ item: m.consumable?.() || 'Consumable' }) || 'Add Consumable'}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onclick={() => (showQuickCreateConsumable = true)}
                            class="flex items-center justify-center gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-100/60 bg-amber-50/60 text-xs whitespace-nowrap"
                        >
                            <Plus size={14} />
                            {m.create_item_label?.({ item: m.consumable?.() || 'Consumable' }) || 'New Consumable'}
                        </Button>
                    </div>
                </div>
            {:else}
                <div class="flex flex-col sm:flex-row gap-2">
                    <select
                        bind:value={selectedRecipeId}
                        class="flex-1 px-3 py-2 text-xs rounded-lg border border-gray-300 bg-white text-gray-900 focus:ring-2 focus:ring-blue-500"
                    >
                        <option value="">{m.select_recipe?.() || 'Select a prepared recipe...'}</option>
                        {#each recipesList as r (r.id)}
                            <option value={r.id}>
                                {r.name} — {formatCurrency(r.costPerPortion ?? 0, currency)} / {m.portion()} ({r.portions} {r.portions === 1 ? m.portions_unit_singular() : m.portions_unit_plural()})
                            </option>
                        {/each}
                    </select>

                    <div class="flex items-center gap-2">
                        <Button
                            type="button"
                            onclick={handleAddFromRecipe}
                            class="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs whitespace-nowrap"
                        >
                            <Plus size={14} />
                            {m.add_item_label?.({ item: m.recipe?.() || 'Recipe' }) || 'Add Recipe'}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onclick={() => (showQuickCreateRecipe = true)}
                            class="flex items-center justify-center gap-1.5 border-emerald-300 text-emerald-800 hover:bg-emerald-100/60 bg-emerald-50/60 text-xs whitespace-nowrap"
                        >
                            <Plus size={14} />
                            {m.create_item_label?.({ item: m.recipe?.() || 'Recipe' }) || 'New Recipe'}
                        </Button>
                    </div>
                </div>
            {/if}
        </div>

        <!-- Items Table -->
        {#if items.length === 0}
            <div class="py-8 text-center border-2 border-dashed border-gray-200 rounded-xl">
                <Receipt size={32} class="mx-auto text-gray-300 mb-2" />
                <p class="text-sm font-medium text-gray-500">{m.no_items_in_price_list?.() || 'No price items added yet.'}</p>
                <p class="text-xs text-gray-400 mt-1">{m.no_items_in_price_list_hint()}</p>
            </div>
        {:else}
            <div class="overflow-x-auto">
                <table class="w-full text-sm text-left border-collapse">
                    <thead>
                        <tr class="border-b border-gray-200 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                            <th class="py-2.5 px-3 min-w-[160px]">{m.item_label()}</th>
                            <th class="py-2.5 px-2.5 w-24">{m.type_column()}</th>
                            <th class="py-2.5 px-2.5 w-28">{m.base_cost?.() || 'Base Cost'}</th>
                            <th class="py-2.5 px-2.5 w-44">{m.factor?.() || 'Markup Factor'}</th>
                            <th class="py-2.5 px-2.5 w-32">{m.selling_price?.() || 'Selling Price'}</th>
                            <th class="py-2.5 px-2.5 w-28">{m.portion_size?.() || 'Portion'}</th>
                            <th class="py-2.5 px-3 w-36 text-right">{m.total_for_participants_short({ count: currentParticipants })}</th>
                            <th class="py-2.5 px-2 w-10"></th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-gray-100">
                        {#each items as item, index (index)}
                            {@const calc = calculations.lines[index]}
                            {@const lineMargin = (item.unitPrice || 0) - (item.costPrice || 0)}
                            {@const marginPct = (item.unitPrice || 0) > 0 ? (lineMargin / item.unitPrice) * 100 : 0}
                            <tr class="align-top hover:bg-gray-50/60 transition-colors">
                                <!-- Item name -->
                                <td class="align-top py-2.5 px-3">
                                    <input
                                        type="text"
                                        bind:value={item.name}
                                        class="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 text-sm font-medium text-gray-900 focus:ring-2 focus:ring-blue-500"
                                    />
                                    {#if item.description}
                                        <p class="text-xs text-gray-400 mt-0.5 truncate">{item.description}</p>
                                    {/if}
                                    {#if item.tags && item.tags.length > 0}
                                        <div class="flex flex-wrap gap-1 mt-1">
                                            {#each item.tags as t (t.id || t.name)}
                                                <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                                                    {t.name}
                                                </span>
                                            {/each}
                                        </div>
                                    {/if}
                                </td>

                                <!-- Type badge -->
                                <td class="align-top py-2.5 px-2.5 pt-3.5">
                                    {#if item.itemType === 'recipe'}
                                        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                                            <ChefHat size={12} /> {m.recipe()}
                                        </span>
                                    {:else}
                                        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                                            <Package size={12} /> {m.consumable()}
                                        </span>
                                    {/if}
                                </td>

                                <!-- Base Cost (Purchase Cost) -->
                                <td class="align-top py-2.5 px-2.5">
                                    <div class="relative">
                                        <span class="absolute left-2.5 top-2 text-gray-400 text-xs">{getCurrencySymbol(item.currency || currency)}</span>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={item.costPrice}
                                            oninput={(e: any) => updateCostPrice(index, parseFloat(e.target.value) || 0)}
                                            class="w-full pl-6 pr-2 py-1.5 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 bg-gray-50/60 focus:bg-white focus:ring-2 focus:ring-blue-500"
                                            title={m.cost_per_unit_portion_title()}
                                        />
                                    </div>
                                </td>

                                <!-- Factor (Multiplier) with quick presets -->
                                <td class="align-top py-2.5 px-2.5">
                                    <div class="space-y-1">
                                        <div class="relative">
                                            <input
                                                type="number"
                                                step="0.05"
                                                min="0.1"
                                                value={item.factor}
                                                oninput={(e: any) => updateFactor(index, parseFloat(e.target.value) || 0)}
                                                class="w-full pr-6 pl-2 py-1.5 rounded-lg border border-indigo-200 text-sm font-bold text-indigo-900 bg-indigo-50/40 focus:bg-white focus:ring-2 focus:ring-indigo-500"
                                            />
                                            <span class="absolute right-2.5 top-2 text-indigo-400 text-xs font-bold">×</span>
                                        </div>
                                        <div class="flex items-center gap-1">
                                            {#each [1.5, 2.0, 2.5, 3.0] as preset (preset)}
                                                <button
                                                    type="button"
                                                    onclick={() => updateFactor(index, preset)}
                                                    class="px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors {Math.abs(item.factor - preset) < 0.01 ? 'bg-indigo-600 text-white' : 'bg-gray-100 hover:bg-indigo-50 text-gray-600 hover:text-indigo-700'}"
                                                >
                                                    {preset}×
                                                </button>
                                            {/each}
                                        </div>
                                    </div>
                                </td>

                                <!-- Selling Price (Bidirectional with factor) -->
                                <td class="align-top py-2.5 px-2.5">
                                    <div class="relative">
                                        <span class="absolute left-2.5 top-2 text-gray-400 text-xs">{getCurrencySymbol(item.currency || currency)}</span>
                                        <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={item.unitPrice}
                                            oninput={(e: any) => updateUnitPrice(index, parseFloat(e.target.value) || 0)}
                                            class="w-full pl-6 pr-2 py-1.5 rounded-lg border border-gray-300 text-sm font-bold text-gray-900 focus:ring-2 focus:ring-blue-500"
                                        />
                                    </div>
                                    <span class="text-[10px] font-semibold text-emerald-600 block mt-1 leading-tight">
                                        +{getCurrencySymbol(item.currency || currency)}{lineMargin.toFixed(2)} ({marginPct.toFixed(0)}%)
                                    </span>
                                </td>

                                <!-- Portion Amount -->
                                <td class="align-top py-2.5 px-2.5">
                                    <div class="flex items-center gap-1">
                                        <input
                                            type="number"
                                            step="any"
                                            min="0"
                                            bind:value={item.portionAmount}
                                            class="w-16 px-2 py-1.5 rounded-lg border border-gray-300 text-sm text-center font-medium focus:ring-2 focus:ring-blue-500"
                                        />
                                        <span class="text-xs text-gray-500 truncate">{item.unit || ''}</span>
                                    </div>
                                </td>

                                <!-- Total for Participants -->
                                <td class="align-top py-2.5 px-3 text-right">
                                    <span class="text-sm font-black text-gray-900 block pt-1">
                                        {formatCurrency(calc?.totalPrice ?? 0, item.currency || currency)}
                                    </span>
                                    <span class="text-[10px] text-gray-500 font-normal block leading-tight mt-0.5">
                                        {m.cost()}: {formatCurrency(calc?.totalCost ?? 0, item.currency || currency)} • {m.profit()}: <span class="text-emerald-600 font-semibold">+{formatCurrency(calc?.grossProfit ?? 0, item.currency || currency)}</span>
                                    </span>
                                </td>

                                <!-- Remove -->
                                <td class="align-top py-2.5 px-2 text-right pt-2.5">
                                    <button
                                        type="button"
                                        onclick={() => removeItem(index)}
                                        class="p-1 text-gray-400 hover:text-red-600 rounded-md transition-colors"
                                        title={m.remove()}
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            <!-- Grand Totals & Margin Executive Card -->
            <div class="mt-4 p-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl shadow-md border border-indigo-900/60 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-6">
                    <div>
                        <span class="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block">
                            {m.price_items?.() || 'Items'} & {m.participants?.() || 'Participants'}
                        </span>
                        <p class="text-xl font-bold text-white mt-0.5">
                            {items.length} {items.length === 1 ? m.item_singular() : m.items_plural()}
                            <span class="text-sm font-normal text-slate-400">({currentParticipants} {m.participants?.() || 'p'})</span>
                        </p>
                    </div>

                    <div class="sm:border-l sm:border-slate-800 sm:pl-6">
                        <span class="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block">
                            {m.base_cost?.() || 'Total Base Cost'}
                        </span>
                        <p class="text-xl font-bold text-slate-200 mt-0.5">
                            {formatCurrency(calculations.totalCost, currency)}
                        </p>
                        <span class="text-[10px] text-slate-400 block">
                            {formatCurrency(calculations.perPersonCost, currency)} / {m.person()}
                        </span>
                    </div>

                    <div class="col-span-2 sm:col-span-1 border-t sm:border-t-0 sm:border-l border-slate-800 pt-3 sm:pt-0 sm:pl-6">
                        <span class="text-[11px] text-emerald-400 font-semibold uppercase tracking-wider block flex items-center gap-1">
                            <TrendingUp size={13} />
                            {m.gross_profit?.() || 'Gross Profit'}
                        </span>
                        <p class="text-xl font-bold text-emerald-300 mt-0.5">
                            +{formatCurrency(calculations.grossProfit, currency)}
                        </p>
                        <span class="text-[10px] text-emerald-400/80 font-medium block">
                            {calculations.marginPercent.toFixed(1)}% {m.margin?.() || 'margin'}
                        </span>
                    </div>
                </div>

                <div class="text-left md:text-right border-t md:border-t-0 border-slate-800 pt-4 md:pt-0 md:border-l md:border-slate-800 md:pl-6">
                    <span class="text-xs text-indigo-300 font-bold uppercase tracking-wider flex items-center md:justify-end gap-1.5">
                        <Calculator size={14} class="text-indigo-400" />
                        {m.selling_price?.() || 'Grand Total Selling Price'}
                    </span>
                    <p class="text-3xl font-black text-white mt-1">
                        {formatCurrency(calculations.grandTotal, currency)}
                    </p>
                    <span class="text-xs text-indigo-300/80 block mt-0.5">
                        {formatCurrency(calculations.perPersonSales, currency)} / {m.person()}
                    </span>
                </div>
            </div>
        {/if}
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
            onSuccess={onConsumableQuickCreated}
            onCancel={() => {
                showQuickCreateConsumable = false;
            }}
        />
    </Dialog.Content>
</Dialog.Root>

<!-- Quick Create Recipe Dialog -->
<Dialog.Root bind:open={showQuickCreateRecipe}>
    <Dialog.Content class="max-w-3xl max-h-[85vh] overflow-y-auto z-[70]">
        <Dialog.Header>
            <Dialog.Title class="text-xl font-bold flex items-center gap-2 text-emerald-900">
                <ChefHat size={22} class="text-emerald-600" />
                {m.create_item_label?.({ item: m.recipe?.() || 'Recipe' }) || 'New Recipe'}
            </Dialog.Title>
        </Dialog.Header>
        <RecipeForm
            remoteFunction={createRecipe}
            validationSchema={createRecipeSchema}
            isUpdating={false}
            allConsumables={consumablesList}
            onSuccess={onRecipeQuickCreated}
            onCancel={() => {
                showQuickCreateRecipe = false;
            }}
        />
    </Dialog.Content>
</Dialog.Root>
