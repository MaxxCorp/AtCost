<script lang="ts">
    import { list } from "../../../routes/synchronizations/list.remote";
    import { listTags } from "../../../routes/tags/list.remote";
    import RefreshCw from "#lib/components/icons/refresh-cw.svelte";
    import * as m from "#lib/paraglide/messages.js";
    import { translateIssue } from "@ac/ui";
    import { SvelteSet } from "svelte/reactivity";
    import { toast } from "svelte-sonner";

    const ANNOUNCEMENT_PROVIDERS = new Set(["email", "instagram", "hilfsangebote-de"]);
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    let {
        syncFieldConfig,
        initialSelectedIds = [],
        isSeries = false,
        entityType = "event",
        activeTags = [],
    }: {
        syncFieldConfig: any; // Remote Function field object
        initialSelectedIds?: string[];
        isSeries?: boolean;
        entityType?: "event" | "announcement";
        activeTags?: string[];
    } = $props();

    // svelte-ignore state_referenced_locally
    let manualSelectedIds = $state<string[]>(initialSelectedIds?.length ? [...initialSelectedIds] : []);
    const userTouchedIds = new SvelteSet<string>();

    const query = list();
    const configs = $derived(query.current?.data ?? []);

    const tagsQuery = listTags({ limit: 1000 });
    const allTags = $derived(tagsQuery.current?.data ?? []);

    const tagNameById = $derived.by(() => {
        const map: Record<string, string> = {};
        for (const t of allTags as Array<{ id: string; name: string }>) {
            if (t?.id && t?.name) map[t.id] = t.name;
        }
        return map;
    });

    function parseArraySetting(val: unknown): string[] {
        if (!val) return [];
        if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
        if (typeof val === "string" && val.trim()) {
            try {
                const parsed = JSON.parse(val);
                if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
            } catch {
                // fallback
            }
            return [val.trim()];
        }
        return [];
    }

    function resolveTagNames(tagIdsOrNames: unknown): string[] {
        const raw = parseArraySetting(tagIdsOrNames);
        const names: string[] = [];
        for (const item of raw) {
            const mapped = tagNameById[item];
            if (mapped) {
                names.push(mapped);
            } else if (!UUID_REGEX.test(item)) {
                names.push(item);
            }
        }
        return names;
    }

    function isConfigApplicableToEntity(config: any): boolean {
        if (!config?.enabled) return false;
        if (entityType === "announcement") {
            return ANNOUNCEMENT_PROVIDERS.has(config.providerType);
        }
        return config.providerType !== "microsoft-contacts" && config.providerType !== "microsoft-resources";
    }

    const visibleConfigs = $derived(configs.filter((c: any) => isConfigApplicableToEntity(c)));

    function isSeriesExcludedByConfig(config: any): boolean {
        const s = config?.settings;
        return Boolean(
            s?.excludeSeries === true ||
            s?.excludeSeries === "true" ||
            s?.syncSeriesMode === "exclude" ||
            s?.includeSeriesEvents === false ||
            s?.includeSeriesEvents === "false"
        );
    }

    function isSeriesBlockedForConfig(config: any): boolean {
        return entityType === "event" && (config?.providerType === "berlin-de-main-calendar" || isSeriesExcludedByConfig(config));
    }

    function isSingleEventBlockedForConfig(config: any): boolean {
        if (entityType !== "event" || isSeries) return false;
        const s = config?.settings;
        return Boolean(
            s?.includeSingleEvents === false ||
            s?.includeSingleEvents === "false" ||
            s?.syncSeriesMode === "series_only"
        );
    }

    function isAnnouncementBlockedForConfig(config: any): boolean {
        if (entityType !== "announcement") return false;
        const s = config?.settings;
        return s?.includeAnnouncements === false || s?.includeAnnouncements === "false";
    }

    function getActiveTagMatchTokens(): SvelteSet<string> {
        const tokens = new SvelteSet<string>();
        for (const t of activeTags) {
            const lower = t.trim().toLowerCase();
            if (!lower) continue;
            tokens.add(lower);
            for (const tagRow of allTags as Array<{ id: string; name: string }>) {
                if (tagRow?.name?.trim().toLowerCase() === lower && tagRow.id) {
                    tokens.add(tagRow.id.toLowerCase());
                }
            }
        }
        return tokens;
    }

    function configMatchesActiveTags(config: any): { matches: boolean; missingNames: string[] } {
        const s = config?.settings || {};
        const included = parseArraySetting(s.includedTags);
        const excluded = parseArraySetting(s.excludedTags);
        const activeTokens = getActiveTagMatchTokens();

        if (excluded.length > 0) {
            for (const ex of excluded) {
                const exLower = ex.toLowerCase();
                const exName = tagNameById[ex]?.toLowerCase();
                if (activeTokens.has(exLower) || (exName && activeTokens.has(exName))) {
                    return { matches: false, missingNames: [] };
                }
            }
        }

        if (included.length > 0) {
            const hasIncluded = included.some((inc) => {
                const incLower = inc.toLowerCase();
                const incName = tagNameById[inc]?.toLowerCase();
                return activeTokens.has(incLower) || (incName ? activeTokens.has(incName) : false);
            });
            if (!hasIncluded) {
                return { matches: false, missingNames: resolveTagNames(included) };
            }
        }

        return { matches: true, missingNames: [] };
    }

    function isConfigEligibleForCurrentItem(config: any): boolean {
        if (!isConfigApplicableToEntity(config)) return false;
        if (isSeries && isSeriesBlockedForConfig(config)) return false;
        if (!isSeries && isSingleEventBlockedForConfig(config)) return false;
        if (isAnnouncementBlockedForConfig(config)) return false;
        return configMatchesActiveTags(config).matches;
    }

    const selectedIds = $derived.by(() => {
        if (initialSelectedIds && initialSelectedIds.length > 0) {
            return manualSelectedIds;
        }
        let next = [...manualSelectedIds];
        for (const cfg of visibleConfigs) {
            const cfgSettings = cfg.settings as Record<string, any> | undefined;
            const isDefaultTarget =
                cfgSettings?.isDefault === true ||
                cfgSettings?.isDefault === "true" ||
                cfgSettings?.isDefault === 1;
            if (!isDefaultTarget || userTouchedIds.has(cfg.id)) continue;

            const eligible = isConfigEligibleForCurrentItem(cfg);
            const has = next.includes(cfg.id);
            if (eligible && !has) {
                next.push(cfg.id);
            } else if (!eligible && has) {
                next = next.filter((id) => id !== cfg.id);
            }
        }
        return next;
    });

    function handleSeriesToggleFeedback() {
        const blockedConfigs = visibleConfigs.filter((c: any) => isSeriesBlockedForConfig(c));
        const removedConfigs = blockedConfigs.filter((c: any) => manualSelectedIds.includes(c.id));
        if (removedConfigs.length > 0) {
            const blockedIds = blockedConfigs.map((c: any) => c.id);
            manualSelectedIds = manualSelectedIds.filter((id) => !blockedIds.includes(id));
            const allBerlinMain = removedConfigs.every((c: any) => c.providerType === "berlin-de-main-calendar");
            toast.error(allBerlinMain ? m.berlin_de_main_series_sync_not_allowed() : m.sync_target_excludes_series());
        }
    }

    let prevIsSeries = false;
    $effect(() => {
        if (isSeries && !prevIsSeries && visibleConfigs.length > 0) {
            handleSeriesToggleFeedback();
        }
        prevIsSeries = isSeries;
    });

    function toggleConfig(config: any) {
        userTouchedIds.add(config.id);
        if (selectedIds.includes(config.id)) {
            manualSelectedIds = selectedIds.filter((x) => x !== config.id);
        } else {
            if (isSeries && isSeriesBlockedForConfig(config)) {
                toast.error(
                    config.providerType === "berlin-de-main-calendar"
                        ? m.berlin_de_main_series_sync_not_allowed()
                        : m.sync_target_excludes_series()
                );
                return;
            }
            if (!isSeries && isSingleEventBlockedForConfig(config)) {
                toast.error(m.sync_target_series_only());
                return;
            }
            if (isAnnouncementBlockedForConfig(config)) {
                toast.error(m.sync_target_excludes_announcements());
                return;
            }
            manualSelectedIds = Array.from(new Set([...selectedIds, config.id]));
        }
    }

    function getProviderLabel(providerType: string) {
        if (providerType === "google-calendar") return m.google_calendar ? m.google_calendar() : "Google Calendar";
        if (providerType === "microsoft-calendar") return m.microsoft_calendar ? m.microsoft_calendar() : "Microsoft Calendar";
        if (providerType === "microsoft-contacts") return "Microsoft Contacts";
        if (providerType === "microsoft-resources") return "Microsoft Resources & Rooms";
        if (providerType === "berlin-de-main-calendar") return m.berlin_de_main_calendar ? m.berlin_de_main_calendar() : "Berlin.de (Main)";
        if (providerType === "berlin-de-mh-calendar") return m.berlin_de_mh_calendar ? m.berlin_de_mh_calendar() : "Berlin.de (MH)";
        if (providerType === "kultur-ring") return m.kultur_ring ? m.kultur_ring() : "Kultur Ring";
        if (providerType === "hilfsangebote-de") return m.hilfsangebote_de ? m.hilfsangebote_de() : "Hilfsangebote.de";
        if (providerType === "wp-the-events-calendar") return m.wp_the_events_calendar ? m.wp_the_events_calendar() : "WP Events Calendar";
        if (providerType === "wp-ac-calendar") return m.wp_ac_calendar ? m.wp_ac_calendar() : "WP AC Calendar";
        if (providerType === "email") return m.email_brevo ? m.email_brevo() : "Email (Brevo)";
        if (providerType === "instagram") return "Instagram";
        if (providerType === "nebenan-de") return "Nebenan.de";
        if (providerType === "eventbrite") return "Eventbrite";
        if (providerType === "meetup") return "Meetup";
        if (providerType === "seniorennetz-berlin") return "Seniorennetz Berlin";
        if (providerType === "bewegungsatlas-berlin") return "Bewegungsatlas Berlin";
        return providerType;
    }

    function getTargetSubtitle(config: any): string {
        const settings = config.settings || {};
        if (config.providerType?.startsWith("microsoft-")) {
            const mailbox = settings.mailboxEmail || (settings.calendarId && settings.calendarId.includes("@") ? settings.calendarId : undefined);
            if (mailbox) return `${getProviderLabel(config.providerType)} • ${mailbox}`;
            return `${getProviderLabel(config.providerType)} • Personal (me)`;
        }
        if (settings.calendarId && settings.calendarId !== "primary") {
            return `${getProviderLabel(config.providerType)} • ${settings.calendarId}`;
        }
        return getProviderLabel(config.providerType);
    }

    // Prepare JSON for hidden input
    let hiddenValue = $derived(JSON.stringify(selectedIds));
</script>

<div class="bg-white shadow rounded-lg p-6 space-y-4">
    <div class="flex gap-2 items-center mb-4 border-b pb-2">
        <RefreshCw class="w-5 h-5 text-gray-600" />
        <h2 class="text-xl font-semibold">{m.synchronization()}</h2>
    </div>

    <p class="text-sm text-gray-600 mb-4">
        {m.sync_description()}
    </p>

    {#if query.loading && !query.current}
        <p class="text-sm text-gray-500">{m.loading_item({ item: m.feature_synchronizations_title() })}</p>
    {:else if visibleConfigs.length === 0}
        <p class="text-sm text-gray-500 italic">{m.no_syncs_configured()}</p>
    {:else}
        <div class="space-y-2 border rounded-md p-4 bg-gray-50 max-h-72 overflow-y-auto">
            {#each visibleConfigs as config (config.id)}
                {@const cfgSettings = config.settings as Record<string, any> | undefined}
                {@const isDefaultTarget = cfgSettings?.isDefault === true || cfgSettings?.isDefault === 'true' || cfgSettings?.isDefault === 1}
                {@const isBlockedSeries = isSeries && isSeriesBlockedForConfig(config)}
                {@const isBlockedSingle = !isSeries && isSingleEventBlockedForConfig(config)}
                {@const isBlockedAnn = isAnnouncementBlockedForConfig(config)}
                {@const isBlockedType = isBlockedSeries || isBlockedSingle || isBlockedAnn}
                {@const onlySeries = cfgSettings?.includeSingleEvents === false || cfgSettings?.includeSingleEvents === 'false' || cfgSettings?.syncSeriesMode === 'series_only'}
                {@const noSeries = isSeriesExcludedByConfig(config)}
                {@const includedTagLabels = resolveTagNames(cfgSettings?.includedTags)}
                {@const tagEval = configMatchesActiveTags(config)}
                {@const hasAnyFilter = onlySeries || noSeries || includedTagLabels.length > 0}
                <label class="flex items-center gap-3 py-2 px-2 hover:bg-white border border-transparent hover:border-gray-200 rounded transition-colors cursor-pointer {isBlockedType ? 'opacity-60' : ''}">
                    <input
                        type="checkbox"
                        class="w-4 h-4 text-blue-600 rounded focus:ring-blue-500 focus:ring-2"
                        checked={selectedIds.includes(config.id)}
                        onchange={() => toggleConfig(config)}
                    />
                    <div class="flex flex-col min-w-0 flex-1 gap-0.5">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-sm font-medium text-gray-900 truncate">
                                {config.name || getProviderLabel(config.providerType)}
                            </span>
                            {#if isDefaultTarget}
                                <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-800">
                                    {m.default_badge ? m.default_badge() : "Default"}
                                </span>
                            {/if}
                            {#if onlySeries}
                                <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-100 text-indigo-800">
                                    {m.sync_badge_only_series()}
                                </span>
                            {:else if noSeries}
                                <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800">
                                    {m.sync_badge_no_series()}
                                </span>
                            {/if}
                            {#each includedTagLabels as tagName (tagName)}
                                <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-100 text-teal-800">
                                    {m.sync_badge_tag({ name: tagName })}
                                </span>
                            {/each}
                            {#if hasAnyFilter}
                                {#if !isBlockedType && tagEval.matches}
                                    <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800">
                                        {m.sync_filter_match_ok()}
                                    </span>
                                {:else if !tagEval.matches && tagEval.missingNames.length > 0}
                                    <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                                        {m.sync_filter_match_missing({ requirements: tagEval.missingNames.join(', ') })}
                                    </span>
                                {/if}
                            {/if}
                        </div>
                        <span class="text-xs text-gray-500 font-mono truncate">
                            {getTargetSubtitle(config)}
                        </span>
                    </div>
                </label>
            {/each}
        </div>
    {/if}

    <input {...syncFieldConfig.as("text", hiddenValue)} class="hidden" />
    {#each syncFieldConfig.issues() ?? [] as issue (issue.message)}
        <p class="mt-1 text-sm text-red-600">{translateIssue(issue.message, m)}</p>
    {/each}
</div>
