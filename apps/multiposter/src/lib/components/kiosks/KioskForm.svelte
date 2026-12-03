<script lang="ts">
    import { listLocations } from "../../../routes/locations/list.remote";
    import { type Location } from "@ac/validations";
    import KioskMultiSelect from "./KioskMultiSelect.svelte";
    import { listEvents } from "../../../routes/events/list.remote";
    import { listAnnouncements } from "../../../routes/announcements/list.remote";
    import { listTags } from "../../../routes/tags/list.remote";

    import * as m from "#lib/paraglide/messages.js";
    import Button from "#lib/components/ui/button/button.svelte";
    import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
    import { EntityManager, LocationForm, handleDelete, translateIssue, getLastListUrl, useFormValidationFeedback } from "@ac/ui";
    import { createLocation } from "../../../routes/locations/new/create.remote";
    import { updateLocation } from "../../../routes/locations/[id]/update.remote";
    import { deleteLocation } from "../../../routes/locations/[id]/delete.remote";
    import { deleteKiosk } from "../../../routes/kiosks/[id]/delete.remote";
    import {
        createLocationSchema,
        updateLocationSchema,
    } from "@ac/validations";
    import { readLocation } from "../../../routes/locations/[id]/read.remote";
    import { MapPin, Lock, Trash2 } from "@lucide/svelte";
    import { getLocationFilterGroups } from "#lib/filters/index.js";
    import { onMount, untrack } from "svelte";
    import { toast } from "svelte-sonner";
    import { goto, refreshAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import {
        formatForInput,
        getNextWeekRange,
        getThisWeekRange,
        getNextMonthRange,
        getThisMonthRange,
        formatDateRangeDisplay,
    } from "#lib/utils/kiosk-dates.js";
 
    let {
        remoteFunction,
        validationSchema,
        initialData = null,
        isUpdating = false,
    }: {
        remoteFunction: any;
        validationSchema: any;
        initialData?: any;
        isUpdating?: boolean;
     } = $props();

    const type = "kiosk";
    const targetId = $derived(initialData?.id ?? "");
    const canDelete = $derived(isUpdating && Boolean(targetId));
    let deleting = $state(false);

    async function handleDeleteClick() {
        if (!targetId || deleting) return;
        deleting = true;
        try {
            const ok = await handleDelete({
                ids: [targetId],
                deleteFn: deleteKiosk,
                itemName: ((m as any).kiosk?.() || "kiosk").toLowerCase(),
            });
            if (ok) {
                await refreshAll();
                await goto(getLastListUrl("kiosks", "/kiosks"));
            }
        } finally {
            deleting = false;
        }
    }

    const locationsQuery = listLocations({ limit: 1000 });
    const tagsQuery = listTags({ limit: 1000 });
    const eventsQuery = listEvents({ limit: 1000 });
    const announcementsQuery = listAnnouncements({ limit: 1000 });

    let selectedLocationIds = $state<string[]>(untrack(() => initialData?.locationIds || (initialData?.locationId ? [initialData.locationId] : [])));
    let lookAheadDays = $state(untrack(() => initialData?.lookAhead ? Math.round(initialData.lookAhead / 86400) : 28));
    let lookPastDays = $state(untrack(() => initialData?.lookPast ? Math.round(initialData.lookPast / 86400) : 0));
    let uiMode = $state(untrack(() => initialData?.uiMode || "carousel"));
    let rangeMode = $state(untrack(() => initialData?.rangeMode === "relative" ? "rolling" : (initialData?.rangeMode || "rolling")));

    const isCalendarMode = $derived(
        rangeMode === "next_week" ||
        rangeMode === "this_week" ||
        rangeMode === "next_month" ||
        rangeMode === "this_month"
    );
    const isRollingDaysMode = $derived(rangeMode === "rolling" || rangeMode === "relative");
    const isFixedMode = $derived(rangeMode === "fixed");

    const calendarPreview = $derived.by(() => {
        const now = new Date();
        if (rangeMode === "next_week") {
            return getNextWeekRange(now);
        } else if (rangeMode === "this_week") {
            return getThisWeekRange(now);
        } else if (rangeMode === "next_month") {
            return getNextMonthRange(now);
        } else if (rangeMode === "this_month") {
            return getThisMonthRange(now);
        }
        return null;
    });

    function formatInitialDate(val: any): string {
        if (!val) return "";
        try {
            const d = new Date(val);
            if (isNaN(d.getTime())) return "";
            const year = d.getFullYear();
            if (year < 1970 || year > 2100) return "";
            return d.toISOString().slice(0, 16);
        } catch {
            return "";
        }
    }

    let startDate = $state(untrack(() => formatInitialDate(initialData?.startDate)));
    let endDate = $state(untrack(() => formatInitialDate(initialData?.endDate)));
 
    let excludeNonPublic = $state(untrack(() => initialData?.excludeNonPublic ?? true));
    let excludeTentative = $state(untrack(() => initialData?.excludeTentative ?? true));
    let excludeCancelled = $state(untrack(() => initialData?.excludeCancelled ?? false));
    let excludeSeries = $state(untrack(() => initialData?.excludeSeries ?? false));
    let compressSeries = $state(untrack(() => initialData?.compressSeries ?? true));
    
    let excludedEventIds = $state<string[]>(untrack(() => initialData?.excludedEventIds || []));
    let includedEventIds = $state<string[]>(untrack(() => initialData?.includedEventIds || []));
    let excludedAnnouncementIds = $state<string[]>(untrack(() => initialData?.excludedAnnouncementIds || []));
    let includedAnnouncementIds = $state<string[]>(untrack(() => initialData?.includedAnnouncementIds || []));
    let excludedTags = $state<string[]>(untrack(() => initialData?.excludedTags || ['Series']));
    let includedTags = $state<string[]>(untrack(() => initialData?.includedTags || []));

    // svelte-ignore state_referenced_locally
    const rf = (remoteFunction as any).preflight(validationSchema);

    const feedback = useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation(),
    });

    function applyNextWeek() {
        if (isFixedMode) {
            const { start, end } = getNextWeekRange();
            startDate = formatForInput(start);
            endDate = formatForInput(end);
        } else if (isRollingDaysMode) {
            lookAheadDays = 7;
            lookPastDays = 0;
        } else {
            rangeMode = "next_week";
        }
        validateForm();
    }

    function applyNextMonth() {
        if (isFixedMode) {
            const { start, end } = getNextMonthRange();
            startDate = formatForInput(start);
            endDate = formatForInput(end);
        } else if (isRollingDaysMode) {
            lookAheadDays = 30;
            lookPastDays = 0;
        } else {
            rangeMode = "next_month";
        }
        validateForm();
    }

    function applyThisWeek() {
        if (isFixedMode) {
            const { start, end } = getThisWeekRange();
            startDate = formatForInput(start);
            endDate = formatForInput(end);
        } else if (isRollingDaysMode) {
            lookAheadDays = 7;
            lookPastDays = 0;
        } else {
            rangeMode = "this_week";
        }
        validateForm();
    }

    function applyThisMonth() {
        if (isFixedMode) {
            const { start, end } = getThisMonthRange();
            startDate = formatForInput(start);
            endDate = formatForInput(end);
        } else if (isRollingDaysMode) {
            lookAheadDays = 30;
            lookPastDays = 0;
        } else {
            rangeMode = "this_month";
        }
        validateForm();
    }

    function applyDaysOffset(days: number) {
        if (isFixedMode) {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0);
            const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59);
            startDate = formatForInput(start);
            endDate = formatForInput(end);
        } else if (isRollingDaysMode) {
            lookAheadDays = days;
            lookPastDays = 0;
        } else {
            rangeMode = "rolling";
            lookAheadDays = days;
            lookPastDays = 0;
        }
        validateForm();
    }

    function validateForm() {
        void rf.validate().catch(() => {});
    }
</script>

<div class="max-w-2xl mx-auto bg-white p-6 rounded-lg shadow">
    <form
        {...rf.enhance(async ({ submit }: any) => {
            if (rangeMode === "fixed") {
                if (!startDate || !endDate) {
                    toast.error("Both start date and end date are required for fixed range mode");
                    return;
                }
                if (new Date(startDate) > new Date(endDate)) {
                    toast.error("Start date must be before or equal to end date");
                    return;
                }
            }
            try {
                const result: any = await submit();
                if (result?.error) {
                    toast.error(result.error);
                    return;
                }

                toast.success(isUpdating ? m.kiosk_updated() : m.kiosk_created());
                goto(getLastListUrl("kiosks", "/kiosks"));
            } catch(error: any) {
                toast.error(error?.message || m.something_went_wrong());
            }
        })}
        class="space-y-6"
    >
        {#if isUpdating && initialData?.id}
            <input {...rf.fields.id.as("text", initialData.id)} class="hidden" />
        {/if}

        <div class="space-y-2">
            <label for="name" class="block text-sm font-medium text-gray-700"
                >{m.kiosk_name()}</label
            >
            <input
                {...rf.fields.name.as("text", initialData?.name ?? "")}
                placeholder={m.kiosk_name_placeholder()}
                class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                onblur={validateForm}
            />
            {#each rf.fields.name.issues() ?? [] as issue (issue.message)}
                <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
            {/each}
        </div>

        <div class="space-y-2">
            <label
                for="description"
                class="block text-sm font-medium text-gray-700"
                >{m.description()} ({m.other_label()})</label
            >
            <textarea
                {...rf.fields.description.as("text", initialData?.description ?? "")}
                rows="3"
                class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                onblur={validateForm}
            ></textarea>
        </div>

        <div class="space-y-2">
            {#if locationsQuery.loading && !locationsQuery.current}
                <div class="animate-pulse h-10 bg-gray-100 rounded"></div>
            {:else if locationsQuery.error}
                <div class="text-red-600 p-4 border border-red-200 rounded">
                    {locationsQuery.error instanceof Error ? locationsQuery.error.message : m.something_went_wrong()}
                </div>
            {:else if locationsQuery.current}
                {@const locs = locationsQuery.current}
                <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
                    <MapPin size={18} class="text-blue-600" />
                    {m.feature_locations_title()}
                </h3>
                {#key initialData?.id || "new"}
                    <EntityManager
                        m={m}
                        title={m.feature_locations_title()}
                        icon={MapPin}
                        mode="embedded"
                        initialItems={locs.data.filter((l: any) => selectedLocationIds.includes(l.id))}
                        filters={getLocationFilterGroups(m)}
                        onchange={(ids: string[]) => {
                            const newlyAddedIds = ids.filter((id) => !selectedLocationIds.includes(id));
                            selectedLocationIds = ids;
                            if (newlyAddedIds.some((id) => locs.data.find((l: any) => l.id === id)?.isPublic === false)) {
                                excludeNonPublic = false;
                            }
                        }}
                        listItemsRemote={listLocations as any}
                        createRemote={createLocation}
                        createSchema={createLocationSchema}
                        updateRemote={updateLocation}
                        updateSchema={updateLocationSchema}
                        readItemRemote={readLocation}
                        deleteItemRemote={deleteLocation}
                        searchPredicate={(l: Location, q: string) => {
                            return l.name.toLowerCase().includes(q.toLowerCase()) || (l.roomId?.toLowerCase().includes(q.toLowerCase()) ?? false);
                        }}
                        loadingLabel={m.loading_item({
                            item: m.feature_locations_title(),
                        })}
                        noItemsLabel={m.no_items_associated_label({
                            item: m.feature_locations_title(),
                        })}
                        noItemsFoundLabel={m.no_items_found({
                            item: m.feature_locations_title(),
                        })}
                        searchPlaceholder={m.search_placeholder({
                            item: m.feature_locations_title(),
                        })}
                        linkItemLabel={m.link_item_label({
                            item: m.feature_locations_title(),
                        })}
                        associatedItemLabel={m.associated_item_label({
                            item: m.feature_locations_title(),
                        })}
                        quickCreateLabel={m.quick_create()}
                        closeSearchLabel={m.close_search()}
                        editLabel={m.edit()}
                        deleteLabel={m.delete()}
                        unlinkLabel={m.unlink()}
                        deleteForeverLabel={m.delete_forever({
                            item: m.location(),
                        })}
                        bulkDeleteLabel={m.delete_selected({ count: 0 })}
                        selectAllLabel={m.select_all()}
                        deselectAllLabel={m.deselect_all()}
                        confirmUnlinkLabel={m.confirm_unlink_label({
                            item: m.location(),
                        })}
                    >
                        {#snippet renderItemLabel(location: any)}
                            <span class="inline-flex items-center gap-1.5">
                                <span>
                                    {location.name}
                                    {location.roomId ? `(${location.roomId})` : ""}
                                </span>
                                {#if location.isPublic === false}
                                    <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                        <Lock class="w-2.5 h-2.5" />
                                        {m.private_label?.() ?? 'Internal'}
                                    </span>
                                {/if}
                            </span>
                        {/snippet}
                        {#snippet renderForm({
                            remoteFunction: rf,
                            schema,
                            id,
                            initialData: formData,
                            onSuccess,
                            onCancel,
                            onDelete,
                            isDeleting,
                        }: any)}
                            <LocationForm
                                remoteFunction={rf}
                                validationSchema={schema}
                                isUpdating={!!id}
                                initialData={formData}
                                onSuccess={onSuccess}
                                onCancel={onCancel}
                                onDelete={onDelete}
                                isDeleting={isDeleting}
                                labels={{
                                    name: m.location_name(),
                                    street: m.street(),
                                    houseNumber: m.house_number(),
                                    addressSuffix: m.address_suffix(),
                                    zip: m.zip_code(),
                                    city: m.city(),
                                    state: m.state_region(),
                                    country: m.country(),
                                    roomId: m.room_id(),
                                    latitude: m.latitude(),
                                    longitude: m.longitude(),
                                    what3words: m.what3words(),
                                    inclusivitySupport: m.inclusivity_support(),
                                    isPublic: m.public(),
                                    heroImage: m.hero_image(),
                                    saveChanges: m.save_changes(),
                                    createLocation: m.create_location(),
                                    cancel: m.cancel(),
                                    saving: m.loading(),
                                    creating: m.creating(),
                                    successfullySaved: m.successfully_saved(),
                                    errorSomethingWentWrong:
                                        m.something_went_wrong(),
                                    enterLocationName: m.enter_location_name(),
                                    streetName: m.street_placeholder(),
                                    houseNumberPlaceholder:
                                        m.house_number_placeholder(),
                                    addressSuffixPlaceholder:
                                        m.address_suffix_placeholder(),
                                    zipCodePlaceholder:
                                        m.zip_code_placeholder(),
                                    cityNamePlaceholder: m.city_placeholder(),
                                    statePlaceholder: m.state_placeholder(),
                                    countryPlaceholder: m.country_placeholder(),
                                    enterRoomId: m.room_id_placeholder(),
                                    latitudePlaceholder:
                                        m.latitude_placeholder(),
                                    longitudePlaceholder:
                                        m.longitude_placeholder(),
                                    what3wordsPlaceholder:
                                        m.what3words_placeholder(),
                                    inclusivitySupportPlaceholder:
                                        m.accessibility_info(),
                                }}
                            />
                        {/snippet}
                    </EntityManager>
                {/key}
                <input
                    {...rf.fields.locationIds.as(
                        "text",
                        JSON.stringify(selectedLocationIds),
                    )}
                    class="hidden"
                />
                {#each rf.fields.locationIds.issues() ?? [] as issue (issue.message)}
                    <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                {/each}
            {/if}

            <p class="text-xs text-gray-500">
                {m.linked_events_description()}
            </p>
        </div>

        <div class="space-y-4 border-t pt-6">
            <h3 class="text-lg font-medium text-gray-900">
                {m.display_configuration()}
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-2">
                    <label
                        for="uiMode"
                        class="block text-sm font-medium text-gray-700"
                        >{m.visualization()}</label
                    >
                    <select
                        {...rf.fields.uiMode.as("select", uiMode)}
                        bind:value={uiMode}
                        onchange={validateForm}
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                    >
                        <optgroup label={m.ui_group_standard()}>
                            <option value="carousel">{m.carousel_full_screen()}</option>
                            <option value="table">{m.table_view_list()}</option>
                            <option value="flat_list">{m.flat_list_print_export()}</option>
                            <option value="folded_flyer">{m.folded_flyer_print_template()}</option>
                            <option value="poster">{m.poster_print_template()}</option>
                        </optgroup>
                        <optgroup label={m.ui_group_ci()}>
                            <option value="folded_flyer_ci">{m.folded_flyer_ci_template()}</option>
                            <option value="poster_ci">{m.poster_ci_template()}</option>
                        </optgroup>
                        <optgroup label={m.ui_group_hier()}>
                            <option value="carousel_hier">{m.carousel_hier_template()}</option>
                            <option value="table_hier">{m.table_hier_template()}</option>
                            <option value="flat_list_hier">{m.flat_list_hier_template()}</option>
                            <option value="folded_flyer_hier">{m.folded_flyer_hier_template()}</option>
                            <option value="poster_hier">{m.poster_hier_template()}</option>
                        </optgroup>
                    </select>
                    {#if uiMode === "poster" || uiMode === "poster_ci"}
                        <p class="text-xs text-emerald-600 dark:text-emerald-400 mt-1">
                            {uiMode === 'poster_ci' ? m.poster_ci_template() : m.poster_print_template()} – Shows all events on one A4/A3 portrait page with corporate identity triangles, location & sponsor logos, and flexible print options.
                        </p>
                    {:else if uiMode === "folded_flyer_ci"}
                        <p class="text-xs text-indigo-600 dark:text-indigo-400 mt-1">
                            {m.folded_flyer_ci_template()} – Folded flyer with corporate identity triangles, line & background color presets, and cost-saving print options.
                        </p>
                    {:else if uiMode === "carousel_hier" || uiMode === "table_hier"}
                        <p class="text-xs text-[#6950fc] dark:text-indigo-400 mt-1">
                            {m.hier_ci_hint_digital()}
                        </p>
                    {:else if uiMode === "flat_list_hier" || uiMode === "folded_flyer_hier" || uiMode === "poster_hier"}
                        <p class="text-xs text-[#6950fc] dark:text-indigo-400 mt-1">
                            {m.hier_ci_hint_print()}
                        </p>
                    {/if}
                </div>

                <div class="space-y-2">
                    <label
                        for="rangeMode"
                        class="block text-sm font-medium text-gray-700"
                        >{m.time_range_mode()}</label
                    >
                    <select
                        {...rf.fields.rangeMode.as("select", rangeMode)}
                        bind:value={rangeMode}
                        onchange={validateForm}
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border bg-white"
                    >
                        <optgroup label={m.rolling_calendar()}>
                            <option value="next_week">{m.next_week()} ({m.auto_updating_badge()})</option>
                            <option value="next_month">{m.next_month()} ({m.auto_updating_badge()})</option>
                            <option value="this_week">{m.this_week()} ({m.auto_updating_badge()})</option>
                            <option value="this_month">{m.this_month()} ({m.auto_updating_badge()})</option>
                        </optgroup>
                        <optgroup label={m.rolling_window()}>
                            <option value="rolling">{m.rolling_days()}</option>
                        </optgroup>
                        <optgroup label={m.fixed_date_range()}>
                            <option value="fixed">{m.fixed_date_range()}</option>
                        </optgroup>
                    </select>
                </div>
            </div>

            <div class="pt-2">
                <label class="inline-flex items-start gap-2.5 text-sm text-gray-700 font-medium {excludeSeries ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}">
                    <input
                        type="checkbox"
                        bind:checked={compressSeries}
                        disabled={excludeSeries}
                        onchange={validateForm}
                        class="mt-0.5 rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50"
                    />
                    <span>
                        <span class="block text-gray-900">{m.compress_series()}</span>
                        <span class="block text-xs text-gray-500 font-normal">{m.compress_series_tooltip()}</span>
                    </span>
                </label>
                <input {...rf.fields.compressSeries.as("text", String(compressSeries))} class="hidden" />
            </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="space-y-2">
                <label
                    for="loopDuration"
                    class="block text-sm font-medium text-gray-700"
                    >{m.loop_duration_seconds()}</label
                >
                <input
                    {...rf.fields.loopDuration.as("number", initialData?.loopDuration ?? 5)}
                    min="3"
                    required
                    class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                    onblur={validateForm}
                />
                <p class="text-xs text-gray-500">{m.time_per_slide()}</p>
                {#each rf.fields.loopDuration.issues() ?? [] as issue (issue.message)}
                    <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                {/each}
            </div>

            {#if isCalendarMode}
                <div class="space-y-3 col-span-full border-t pt-4">
                    <div class="flex items-center justify-between">
                        <span class="block text-sm font-medium text-gray-700">{m.calendar_period()}</span>
                        <span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            {m.auto_updating_badge()}
                        </span>
                    </div>

                    <div class="flex flex-wrap gap-2">
                        <button
                            type="button"
                            class="text-xs px-3 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'next_week' ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
                            onclick={() => applyNextWeek()}
                        >
                            {m.next_week()}
                        </button>
                        <button
                            type="button"
                            class="text-xs px-3 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'next_month' ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
                            onclick={() => applyNextMonth()}
                        >
                            {m.next_month()}
                        </button>
                        <button
                            type="button"
                            class="text-xs px-3 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'this_week' ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
                            onclick={() => applyThisWeek()}
                        >
                            {m.this_week()}
                        </button>
                        <button
                            type="button"
                            class="text-xs px-3 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'this_month' ? 'bg-blue-600 text-white border-blue-600 shadow-sm' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
                            onclick={() => applyThisMonth()}
                        >
                            {m.this_month()}
                        </button>
                    </div>

                    {#if calendarPreview}
                        <div class="bg-blue-50/70 border border-blue-200 rounded-lg p-3 text-xs text-blue-900 space-y-1">
                            <div class="font-semibold flex items-center gap-1.5 text-blue-800">
                                <span>📅</span>
                                <span>{m.active_window_preview()}</span>
                                <span class="font-mono bg-blue-100/80 px-2 py-0.5 rounded border border-blue-200/60 text-blue-900 font-bold">
                                    {formatDateRangeDisplay(calendarPreview.start, calendarPreview.end)}
                                </span>
                            </div>
                            <p class="text-blue-700 leading-relaxed">
                                {m.rolling_calendar_description()}
                            </p>
                        </div>
                    {/if}
                </div>
            {:else if isRollingDaysMode}
                <div class="space-y-3 col-span-full border-t pt-4">
                    <span class="block text-sm font-medium text-gray-700">{m.quick_selectors()}</span>
                    <div class="flex flex-wrap gap-2">
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyNextWeek()}
                        >
                            {m.next_week()} ({m.days_7()})
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyDaysOffset(14)}
                        >
                            {m.days_14()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyNextMonth()}
                        >
                            {m.next_month()} ({m.days_30()})
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyDaysOffset(90)}
                        >
                            {m.days_90()}
                        </button>
                    </div>
                </div>

                <div class="space-y-2">
                    <label
                        for="lookAheadDays"
                        class="block text-sm font-medium text-gray-700"
                        >{m.look_ahead_days()}</label
                    >
                    <input
                        {...rf.fields.lookAheadDays.as("number", lookAheadDays)}
                        value={lookAheadDays}
                        min="0"
                        required
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                        oninput={(e) => {
                            lookAheadDays = Number(e.currentTarget.value);
                            validateForm();
                        }}
                        onblur={validateForm}
                    />

                    {#each rf.fields.lookAheadDays.issues() ?? [] as issue (issue.message)}
                        <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                    {/each}
                </div>

                <div class="space-y-2">
                    <label
                        for="lookPastDays"
                        class="block text-sm font-medium text-gray-700"
                        >{m.look_past_days()}</label
                    >
                    <input
                        {...rf.fields.lookPastDays.as("number", lookPastDays)}
                        value={lookPastDays}
                        min="0"
                        required
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                        oninput={(e) => {
                            lookPastDays = Number(e.currentTarget.value);
                            validateForm();
                        }}
                        onblur={validateForm}
                    />

                    {#each rf.fields.lookPastDays.issues() ?? [] as issue (issue.message)}
                        <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                    {/each}
                </div>

                <div class="col-span-full">
                    <p class="text-xs text-gray-500">
                        {m.tip_use_rolling_calendar()}
                    </p>
                </div>
            {:else}
                <div class="space-y-3 col-span-full border-t pt-4">
                    <span class="block text-sm font-medium text-gray-700"
                        >{m.quick_selectors()}</span
                    >
                    <div class="flex flex-wrap gap-2">
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyNextWeek()}
                        >
                            {m.next_week()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyNextMonth()}
                        >
                            {m.next_month()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyThisWeek()}
                        >
                            {m.this_week()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyThisMonth()}
                        >
                            {m.this_month()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyDaysOffset(7)}
                        >
                            {m.days_7()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => applyDaysOffset(30)}
                        >
                            {m.days_30()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => {
                                const val = startDate ? new Date(startDate) : new Date();
                                val.setHours(0, 0, 0, 0);
                                startDate = formatForInput(val);
                                validateForm();
                            }}
                        >
                            {m.reset_start_time()}
                        </button>
                        <button
                            type="button"
                            class="text-xs bg-gray-50 text-gray-700 hover:bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-md transition-colors"
                            onclick={() => {
                                const val = endDate ? new Date(endDate) : new Date();
                                val.setHours(23, 59, 0, 0);
                                endDate = formatForInput(val);
                                validateForm();
                            }}
                        >
                            {m.reset_end_time()}
                        </button>
                    </div>
                </div>

                <div class="space-y-2">
                    <label
                        for="startDate"
                        class="block text-sm font-medium text-gray-700"
                        >{m.start_date()}</label
                    >
                    <input
                        {...rf.fields.startDate.as("datetime-local", startDate)}
                        value={startDate}
                        min="1970-01-01T00:00"
                        max="2099-12-31T23:59"
                        oninput={(e) => {
                            startDate = e.currentTarget.value;
                            validateForm();
                        }}
                        required
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                    />
                    {#each rf.fields.startDate.issues() ?? [] as issue (issue.message)}
                        <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                    {/each}
                </div>

                <div class="space-y-2">
                    <label
                        for="endDate"
                        class="block text-sm font-medium text-gray-700"
                        >{m.end_date()}</label
                    >
                    <input
                        {...rf.fields.endDate.as("datetime-local", endDate)}
                        value={endDate}
                        min="1970-01-01T00:00"
                        max="2099-12-31T23:59"
                        oninput={(e) => {
                            endDate = e.currentTarget.value;
                            validateForm();
                        }}
                        required
                        class="mt-1 block w-full rounded-md border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm p-2 border"
                    />
                    {#each rf.fields.endDate.issues() ?? [] as issue (issue.message)}
                        <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
                    {/each}
                </div>

                {#if rangeMode === "fixed" && startDate && endDate && new Date(startDate) > new Date(endDate)}
                    <div class="col-span-full">
                        <p class="text-sm text-red-600 font-medium">
                            {m.start_date()} must be before or equal to {m.end_date()}
                        </p>
                    </div>
                {/if}

                <div class="col-span-full">
                    <p class="text-xs text-gray-500">
                        {m.tip_use_rolling_calendar()}
                    </p>
                </div>
            {/if}
        </div>

        <details class="space-y-4 border-t pt-6">
            <summary class="text-lg font-medium text-gray-900 cursor-pointer select-none">
                {m.fine_grained_display_selection()}
            </summary>
            
            <div class="mt-4 p-4 bg-gray-50 rounded-lg space-y-6">
                <div class="flex flex-col gap-3">
                    <label class="flex items-center gap-2 text-sm text-gray-700 font-medium">
                        <input type="checkbox" bind:checked={excludeNonPublic} class="rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50" />
                        {m.exclude_non_public_items()}
                    </label>
                    <label class="flex items-center gap-2 text-sm text-gray-700 font-medium">
                        <input type="checkbox" bind:checked={excludeTentative} class="rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50" />
                        {m.exclude_tentative_items()}
                    </label>
                    <label class="flex items-center gap-2 text-sm text-gray-700 font-medium">
                        <input type="checkbox" bind:checked={excludeCancelled} class="rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50" />
                        {m.exclude_cancelled_items()}
                    </label>
                    <label class="flex items-center gap-2 text-sm text-gray-700 font-medium">
                        <input type="checkbox" bind:checked={excludeSeries} class="rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50" />
                        {m.exclude_series_events()}
                    </label>
                </div>
                
                <input {...rf.fields.excludeNonPublic.as("text", String(excludeNonPublic))} class="hidden" />
                <input {...rf.fields.excludeTentative.as("text", String(excludeTentative))} class="hidden" />
                <input {...rf.fields.excludeCancelled.as("text", String(excludeCancelled))} class="hidden" />
                <input {...rf.fields.excludeSeries.as("text", String(excludeSeries))} class="hidden" />
                
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {#if tagsQuery.loading && !tagsQuery.current}
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                    {:else if tagsQuery.error}
                        <div class="col-span-full text-red-600 p-4 border border-red-200 rounded">
                            {tagsQuery.error instanceof Error ? tagsQuery.error.message : m.something_went_wrong()}
                        </div>
                    {:else if tagsQuery.current}
                        {@const tagsResult = tagsQuery.current}
                        <div class="space-y-2">
                            <KioskMultiSelect
                                title={m.included_tags()}
                                items={tagsResult.data}
                                bind:selectedIds={includedTags}
                                onToggle={(item, selected) => {
                                    if (selected && (item.isPublic === false || item.visibility === 'internal')) {
                                        excludeNonPublic = false;
                                    }
                                }}
                            />
                            <input {...rf.fields.includedTags.as("text", JSON.stringify(includedTags))} class="hidden" />
                        </div>
                        <div class="space-y-2">
                            <KioskMultiSelect title={m.excluded_tags()} items={tagsResult.data} bind:selectedIds={excludedTags} />
                            <input {...rf.fields.excludedTags.as("text", JSON.stringify(excludedTags))} class="hidden" />
                        </div>
                    {/if}
                    
                    {#if eventsQuery.loading && !eventsQuery.current}
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                    {:else if eventsQuery.error}
                        <div class="col-span-full text-red-600 p-4 border border-red-200 rounded">
                            {eventsQuery.error instanceof Error ? eventsQuery.error.message : m.something_went_wrong()}
                        </div>
                    {:else if eventsQuery.current}
                        {@const eventsResult = eventsQuery.current}
                        <div class="space-y-2">
                            <KioskMultiSelect
                                title={m.included_events()}
                                items={eventsResult.data}
                                labelKey="summary"
                                bind:selectedIds={includedEventIds}
                                onToggle={(item, selected) => {
                                    if (selected && (item.isPublic === false || item.visibility === 'internal')) {
                                        excludeNonPublic = false;
                                    }
                                }}
                            />
                            <input {...rf.fields.includedEventIds.as("text", JSON.stringify(includedEventIds))} class="hidden" />
                        </div>
                        <div class="space-y-2">
                            <KioskMultiSelect title={m.excluded_events()} items={eventsResult.data} labelKey="summary" bind:selectedIds={excludedEventIds} />
                            <input {...rf.fields.excludedEventIds.as("text", JSON.stringify(excludedEventIds))} class="hidden" />
                        </div>
                    {/if}
                    
                    {#if announcementsQuery.loading && !announcementsQuery.current}
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                        <div class="animate-pulse h-64 bg-gray-200 rounded"></div>
                    {:else if announcementsQuery.error}
                        <div class="col-span-full text-red-600 p-4 border border-red-200 rounded">
                            {announcementsQuery.error instanceof Error ? announcementsQuery.error.message : m.something_went_wrong()}
                        </div>
                    {:else if announcementsQuery.current}
                        {@const announcementsResult = announcementsQuery.current}
                        <div class="space-y-2">
                            <KioskMultiSelect
                                title={m.included_announcements()}
                                items={announcementsResult.data}
                                labelKey="title"
                                bind:selectedIds={includedAnnouncementIds}
                                onToggle={(item, selected) => {
                                    if (selected && (item.isPublic === false || item.visibility === 'internal')) {
                                        excludeNonPublic = false;
                                    }
                                }}
                            />
                            <input {...rf.fields.includedAnnouncementIds.as("text", JSON.stringify(includedAnnouncementIds))} class="hidden" />
                        </div>
                        <div class="space-y-2">
                            <KioskMultiSelect title={m.excluded_announcements()} items={announcementsResult.data} labelKey="title" bind:selectedIds={excludedAnnouncementIds} />
                            <input {...rf.fields.excludedAnnouncementIds.as("text", JSON.stringify(excludedAnnouncementIds))} class="hidden" />
                        </div>
                    {/if}
                </div>
            </div>
        </details>

        <div class="pt-4 flex items-center justify-between gap-3">
            <div>
                {#if canDelete}
                    <AsyncButton
                        type="button"
                        variant="destructive"
                        loading={deleting}
                        loadingLabel={m.deleting()}
                        onclick={handleDeleteClick}
                    >
                        <Trash2 size={16} class="mr-1.5" />
                        {m.delete()}
                    </AsyncButton>
                {/if}
            </div>
            <div class="flex justify-end gap-3 ml-auto">
                <Button href={getLastListUrl("kiosks", "/kiosks")} variant="outline" type="button"
                    >{m.cancel()}</Button
                >
                <AsyncButton type="submit" loading={rf.pending}>
                    {isUpdating ? m.save_changes() : m.create_kiosk()}
                </AsyncButton>
            </div>
        </div>
    </form>
</div>
