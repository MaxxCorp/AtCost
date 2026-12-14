<script lang="ts">
    import { onMount, untrack } from "svelte";
    import { SvelteSet } from "svelte/reactivity";
    import { type Event, type Announcement, formatOpeningHours, type OpeningHoursData } from "@ac/validations";
    import {
        Printer,
        Sparkles,
        RotateCcw,
        MapPin,
        Calendar,
        Clock,
        Phone,
        Mail,
        User,
        ArrowLeft,
        Compass,
        CheckCircle2,
        AlertCircle,
        FileText,
        Info,
        FoldVertical,
        ZoomIn,
        ZoomOut,
        Maximize2,
        RefreshCw,
        QrCode,
        Ticket,
        Palette,
        Settings2
    } from "@lucide/svelte";
    import CiTopTriangle from "./ci/CiTopTriangle.svelte";
    import CiBottomTriangle from "./ci/CiBottomTriangle.svelte";
    import CiSettingsModal from "./ci/CiSettingsModal.svelte";
    import CardLayoutActionBar from "./CardLayoutActionBar.svelte";
    import {
        DEFAULT_PRESETS,
        DEFAULT_PRINT_OPTIONS,
        DEFAULT_ELEMENT_SETTINGS,
        getElementPrintClasses,
        getCardPrintClasses,
        getDocumentTypographyStyle,
        getItemTypographyStyle,
        type CardPrintConfig,
        type CiPreset,
        type CiPrintOptions,
        type CiSponsorItem,
        type KioskElementSettings
    } from "./ci/types.js";
    import { summarizeFlyerItems } from "../../../routes/kiosks/[id]/view/summarize.remote";
    import { getKioskSignUpText, isKioskEventSignUpClosed } from "#lib/utils/kiosk-signup.js";
    import { resolveEffectiveSignUpMaxParticipants, computeEventContactsHeadcount } from "#lib/utils/event-signup.js";
    import type { FlyerItemSummary, FlyerDensity } from "#lib/validations/flyer.js";
    import { resolve } from '$app/paths';
    import { formatRecurrenceText } from "#lib/utils/format-recurrence.js";
    import { formatTicketPrice, isEventFree } from "#lib/utils/format-ticket-price.js";

    import { getEventRooms } from "#lib/utils/format-rooms.js";
    import { isSeriesItem, isNonSeriesEvent, getSeriesRootId } from "#lib/utils/event-series.js";
    import { isMultiDayEvent, getEventDurationDays, getEventDateParts } from "#lib/utils/format-event-date.js";
    import * as m from "#lib/paraglide/messages.js";
    import { toast } from "svelte-sonner";
    import { browser } from '$app/env';

    interface LocationContact {
        name: string;
        email?: string;
        phone?: string;
        qrCodePath?: string;
        qrCodeDataUrl?: string;
        role?: string | null;
        roles?: string[] | null;
    }

    interface LocationInfo {
        id: string;
        name: string;
        street?: string | null;
        houseNumber?: string | null;
        addressSuffix?: string | null;
        zip?: string | null;
        city?: string | null;
        state?: string | null;
        country?: string | null;
        roomId?: string | null;
        capacity?: string | null;
        inclusivitySupport?: string | null;
        openingHours?: OpeningHoursData | string | null;
        what3words?: string | null;
        latitude?: number | null;
        longitude?: number | null;
        heroImage?: string | null;
        description?: string | null;
        contact?: LocationContact | null;
    }

    type EnrichedEvent = Event & { qrCodeDataUrl?: string };
    type EnrichedAnnouncement = Announcement & { qrCodeDataUrl?: string };

    let { items = [], kiosk }: { 
        items: (Event | Announcement)[],
        kiosk: { 
            id?: string;
            name?: string;
            description?: string;
            locations?: LocationInfo[];
            rangeMode?: string;
            startDate?: string | Date | null;
            endDate?: string | Date | null;
            loopDuration?: number;
        }
    } = $props();

    // View & Layout state
    let activeLocationId = $state<string>("all");
    let showFoldGuides = $state(true);
    let showQrCodes = $state(true);
    let showEventQrCodes = $state<boolean>(untrack(() => (kiosk as any)?.showEventQrCodes ?? false));
    let showDescriptions = $state(true);
    let showFooters = $state(false);
    let showEndTimes = $state(true);
    let compressSeries = $state(true);
    let density = $state<FlyerDensity>("standard");
    let zoomLevel = $state<number>(0.85); // Preview zoom scale
    let isSummarizing = $state(false);

    // --- State: Corporate Identity & Print Mode ---
    let ciPreset = $state<CiPreset>({ ...DEFAULT_PRESETS[0] });
    let customPresets = $state<CiPreset[]>([]);
    let printOptions = $state<CiPrintOptions>({ ...DEFAULT_PRINT_OPTIONS });
    let elementSettings = $state<KioskElementSettings>({ ...DEFAULT_ELEMENT_SETTINGS });
    let isCiSettingsOpen = $state<boolean>(false);
    let itemPercentages = $state<Record<string, number>>({});
    let selectedCardId = $state<string | null>(null);
    let cardSettings = $state<Record<string, CardPrintConfig>>({});
    let docFontFamily = $state<string>("default");
    let docFontScale = $state<number>(1);
    let selectedItem = $derived.by(() => {
        if (!selectedCardId) return null;
        const it = items.find(i => i.id === selectedCardId);
        if (!it) return null;
        const isEvt = "startDateTime" in it;
        const hasEndTime = Boolean(isEvt && (it as Event).endDateTime && !(it as Event).isAllDay);
        return {
            id: it.id,
            title: isEvt ? (it as Event).summary : (it as Announcement).title,
            description: isEvt ? (it as Event).description : (it as Announcement).content,
            hasSeriesDates: Boolean((it as any).isCompressedSeries && (it as any).seriesDates && (it as any).seriesDates.length >= 1),
            hasEndTime
        };
    });

    const storageKeyCi = $derived(`kiosk_flyer_ci_settings_${kiosk?.id || 'default'}`);

    function handleSaveCustomPreset(newPreset: CiPreset) {
        customPresets = [...customPresets.filter(p => p.id !== newPreset.id), newPreset];
        ciPreset = { ...newPreset };
        saveCiPrefs();
        toast.success(`Preset "${newPreset.name}" gespeichert`);
    }

    function handleDeleteCustomPreset(id: string) {
        customPresets = customPresets.filter(p => p.id !== id);
        if (ciPreset.id === id) {
            ciPreset = { ...DEFAULT_PRESETS[0] };
        }
        saveCiPrefs();
        toast.info("Preset gelöscht");
    }

    function saveCiPrefs() {
        if (!browser) return;
        try {
            const prefs = {
                ciPreset,
                customPresets,
                printOptions,
                elementSettings,
                itemPercentages,
                cardSettings,
                showFoldGuides,
                showQrCodes,
                showEventQrCodes,
                showDescriptions,
                showFooters,
                showEndTimes,
                compressSeries,
                density,
                docFontFamily,
                docFontScale
            };
            localStorage.setItem(storageKeyCi, JSON.stringify(prefs));
        } catch (e) {
            console.error("Failed to save flyer CI preferences", e);
        }
    }

    $effect(() => {
        const _ = [ciPreset, customPresets, printOptions, elementSettings, itemPercentages, cardSettings, showFoldGuides, showQrCodes, showEventQrCodes, showDescriptions, showFooters, showEndTimes, compressSeries, density, docFontFamily, docFontScale];
        saveCiPrefs();
    });

    // Summaries map: item.id -> FlyerItemSummary
    let aiSummaries = $state<Record<string, FlyerItemSummary>>({});
    let hasAiSummaries = $derived(Object.keys(aiSummaries).length > 0);

    // Locations list from kiosk, or fallback default location
    let flyerLocations = $derived.by<LocationInfo[]>(() => {
        if (kiosk.locations && kiosk.locations.length > 0) {
            return kiosk.locations;
        }
        return [{
            id: "default",
            name: kiosk.name || m.community_center(),
            street: null,
            houseNumber: null,
            addressSuffix: null,
            zip: null,
            city: null,
            state: null,
            country: null,
            roomId: null,
            capacity: null,
            inclusivitySupport: null,
            what3words: null,
            latitude: null,
            longitude: null,
            heroImage: null,
            description: kiosk.description || null,
            contact: null
        }];
    });

    // Determine displayed flyers based on activeLocationId
    let displayedLocations = $derived(
        activeLocationId === "all"
        ? flyerLocations
        : flyerLocations.filter((l) => l.id === activeLocationId));

    // Helper to get all location IDs associated with an item (events & announcements)
    function getItemLocationIds(item: Event | Announcement): SvelteSet<string> {
        const ids = new SvelteSet<string>();

        if ("locations" in item && Array.isArray((item as any).locations)) {
            for (const l of (item as any).locations) {
                if (typeof l === "string") ids.add(l);
                else if (l?.id) ids.add(l.id);
                else if (l?.locationId) ids.add(l.locationId);
                else if (l?.location?.id) ids.add(l.location.id);
            }
        }

        if ("locationIds" in item && Array.isArray((item as any).locationIds)) {
            for (const id of (item as any).locationIds) {
                if (id) ids.add(id);
            }
        }

        if ("resources" in item && Array.isArray((item as any).resources)) {
            for (const r of (item as any).resources) {
                if (r?.locationId) ids.add(r.locationId);
                else if (r?.resource?.locationId) ids.add(r.resource.locationId);
                else if (r?.location?.id) ids.add(r.location.id);
            }
        }

        return ids;
    }

    // Check if an item belongs to a location
    function itemBelongsToLocation(item: Event | Announcement, locId: string): boolean {
        if (locId === "default") return true;

        const itemLocIds = getItemLocationIds(item);

        // If the item has explicit locations assigned, it MUST belong to locId
        if (itemLocIds.size > 0) {
            return itemLocIds.has(locId);
        }

        // If the item has NO location specified (e.g. general news announcement):
        // Only include general announcements if kiosk has this single location
        const isAnnouncement = !("startDateTime" in item);
        return isAnnouncement && flyerLocations.length <= 1;
    }

    // Load cached summaries from localStorage on mount
    onMount(() => {
        if (!browser || !kiosk.id) return;
        try {
            const cached = localStorage.getItem(`flyer_ai_summaries_${kiosk.id}`);
            if (cached) {
                aiSummaries = JSON.parse(cached);
            }
            const cachedCi = localStorage.getItem(storageKeyCi);
            if (cachedCi) {
                const parsed = JSON.parse(cachedCi);
                if (parsed.ciPreset) {
                    const basePreset = parsed.ciPreset.id === 'suedspitze_brick' ? { ...DEFAULT_PRESETS[1] } : parsed.ciPreset;
                    ciPreset = basePreset.locationLogoUrl === '/logos/location-suedspitze.jpg'
                        ? { ...basePreset, locationLogoUrl: '/logos/location-suedspitze.png' }
                        : basePreset;
                }
                if (Array.isArray(parsed.customPresets)) customPresets = parsed.customPresets;
                if (parsed.printOptions) printOptions = { ...printOptions, ...parsed.printOptions };
                if (parsed.elementSettings) elementSettings = { ...DEFAULT_ELEMENT_SETTINGS, ...parsed.elementSettings };
                if (parsed.itemPercentages) itemPercentages = parsed.itemPercentages;
                if (parsed.cardSettings && typeof parsed.cardSettings === 'object') cardSettings = parsed.cardSettings;
                if (parsed.showFoldGuides !== undefined) showFoldGuides = parsed.showFoldGuides;
                if (parsed.showQrCodes !== undefined) showQrCodes = parsed.showQrCodes;
                if (parsed.showEventQrCodes !== undefined) showEventQrCodes = parsed.showEventQrCodes;
                if (parsed.showDescriptions !== undefined) showDescriptions = parsed.showDescriptions;
                if (parsed.showFooters !== undefined) showFooters = parsed.showFooters;
                if (parsed.showEndTimes !== undefined) showEndTimes = parsed.showEndTimes;
                if (parsed.compressSeries !== undefined) compressSeries = parsed.compressSeries;
                if (parsed.density) density = parsed.density;
                if (typeof parsed.docFontFamily === 'string') docFontFamily = parsed.docFontFamily;
                if (typeof parsed.docFontScale === 'number') docFontScale = parsed.docFontScale;
            }
        } catch (e) {
            console.error("Failed to load cached flyer summaries or CI settings", e);
        }
    });

    // Save summaries to localStorage when updated
    function saveSummariesToCache(summaries: Record<string, FlyerItemSummary>) {
        if (!browser || !kiosk.id) return;
        try {
            localStorage.setItem(`flyer_ai_summaries_${kiosk.id}`, JSON.stringify(summaries));
        } catch (e) {
            console.error("Failed to save flyer summaries", e);
        }
    }

    // Call AI summarizer remote function
    async function handleAiSummarize() {
        if (isSummarizing || !kiosk.id || items.length === 0) return;
        isSummarizing = true;
        try {
            const flyerInputItems = items.map((item) => {
                const isEvt = "startDateTime" in item;
                const title = isEvt ? (item as Event).summary : (item as Announcement).title;
                const desc = isEvt ? (item as Event).description : (item as Announcement).content;
                const locNames = "locations" in item && Array.isArray((item as any).locations)
                    ? (item as any).locations.map((l: any) => l.name || l.location?.name).filter(Boolean)
                    : [];
                const roomNames = isEvt ? getEventRooms(item as Event) : [];

                return {
                    id: item.id,
                    title: title || "Untitled",
                    description: desc || null,
                    startDateTime: isEvt ? (item as Event).startDateTime || null : null,
                    endDateTime: isEvt ? (item as Event).endDateTime || null : null,
                    type: isEvt ? "event" as const : "announcement" as const,
                    locationNames: locNames,
                    roomNames
                };
            });

            const result = await summarizeFlyerItems({
                kioskId: kiosk.id,
                targetDensity: density,
                items: flyerInputItems
            });

            if (result.success && result.summaries) {
                aiSummaries = { ...aiSummaries, ...result.summaries };
                saveSummariesToCache(aiSummaries);
                if (result.fallback) {
                    toast.info(m.ai_summary_applied());
                } else {
                    toast.success(m.ai_summary_applied());
                }
            } else if (result.error) {
                toast.error(result.error);
            }
        } catch (e: any) {
            console.error("Flyer summarization error", e);
            toast.error(e?.message || m.something_went_wrong());
        } finally {
            isSummarizing = false;
        }
    }

    function resetSummaries() {
        aiSummaries = {};
        if (browser && kiosk.id) {
            localStorage.removeItem(`flyer_ai_summaries_${kiosk.id}`);
        }
        toast.info(m.reset_original_text());
    }

    function triggerPrint() {
        if (browser) {
            window.print();
        }
    }

    function formatDay(dateStr?: string | null) {
        if (!dateStr) return "--";
        const d = new Date(dateStr);
        return isNaN(d.getTime()) ? "--" : d.toLocaleDateString(undefined, { day: "2-digit" });
    }

    function formatMonth(dateStr?: string | null) {
        if (!dateStr) return "---";
        const d = new Date(dateStr);
        return isNaN(d.getTime()) ? "---" : d.toLocaleDateString(undefined, { month: "short" }).toUpperCase();
    }

    function formatWeekday(dateStr?: string | null) {
        if (!dateStr) return "";
        const d = new Date(dateStr);
        return isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { weekday: "short" });
    }

    function formatTimeRange(startStr?: string | null, endStr?: string | null, isAllDay = false, showEndTime = true) {
        if (isAllDay) return m.all_day_label();
        if (!startStr) return "";
        const start = new Date(startStr);
        if (isNaN(start.getTime())) return "";
        const startFormatted = start.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

        if (!endStr || !showEndTime) return startFormatted;
        const end = new Date(endStr);
        if (isNaN(end.getTime())) return startFormatted;
        const endFormatted = end.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

        return `${startFormatted} – ${endFormatted}`;
    }

    function getDateRangeTitle(): string {
        if (kiosk.startDate && kiosk.endDate) {
            const s = new Date(kiosk.startDate);
            const e = new Date(kiosk.endDate);
            if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
                const sStr = s.toLocaleDateString(undefined, { day: "numeric", month: "short" });
                const eStr = e.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
                return `${sStr} – ${eStr}`;
            }
        }
        const now = new Date();
        return now.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    }

    function getItemTitle(item: Event | Announcement): string {
        if (aiSummaries[item.id]?.title) {
            return aiSummaries[item.id].title;
        }
        return "startDateTime" in item ? (item as Event).summary : (item as Announcement).title;
    }

    function getItemSummary(item: Event | Announcement): string {
        const raw = "startDateTime" in item ? (item as Event).description : (item as Announcement).content;
        if (itemPercentages[item.id] === 100) {
            return raw ? raw.trim() : "";
        }
        if (aiSummaries[item.id]?.summary) {
            return aiSummaries[item.id].summary;
        }
        return raw ? raw.trim() : "";
    }

    function getItemHighlight(item: Event | Announcement): string | undefined {
        return aiSummaries[item.id]?.highlight;
    }


    function handleInlineEdit(itemId: string, currentTitle: string, currentSummary: string, event: FocusEvent) {
        const el = event.target as HTMLElement;
        const newText = (el.innerHTML || el.innerText).trim();
        if (newText !== currentSummary) {
            aiSummaries[itemId] = {
                id: itemId,
                title: currentTitle,
                summary: newText
            };
            saveSummariesToCache(aiSummaries);
        }
    }

    type FlyerDisplayItem = (Event | Announcement) & {
        isCompressedSeries?: boolean;
        seriesDates?: string[];
        recurrenceText?: string;
        instanceCount?: number;
        qrCodePath?: string | null;
        qrCodeDataUrl?: string | null;
    };

    function compressSeriesEvents(eventList: Event[]): FlyerDisplayItem[] {
        if (!compressSeries) return eventList;

        const seriesGroups = new Map<string, Event[]>();
        const nonSeriesEvents: Event[] = [];

        for (const evt of eventList) {
            if (isSeriesItem(evt)) {
                const sKey = getSeriesRootId(evt) || evt.id;

                const group = seriesGroups.get(sKey) || [];
                group.push(evt);
                seriesGroups.set(sKey, group);
            } else {
                nonSeriesEvents.push(evt);
            }
        }

        const compressed: FlyerDisplayItem[] = [...nonSeriesEvents];

        for (const [sKey, group] of seriesGroups) {
            group.sort((a, b) => {
                const tA = a.startDateTime ? new Date(a.startDateTime).getTime() : 0;
                const tB = b.startDateTime ? new Date(b.startDateTime).getTime() : 0;
                return tA - tB;
            });

            const first = group[0];
            const dateSet = new Set<string>();
            const dates: string[] = [];
            for (const g of group) {
                if (g.startDateTime) {
                    const d = new Date(g.startDateTime);
                    if (!isNaN(d.getTime())) {
                        const iso = d.toISOString();
                        const dTime = d.getTime();
                        if (!dateSet.has(String(dTime))) {
                            dateSet.add(String(dTime));
                            dates.push(iso);
                        }
                    }
                }
            }

            let rruleStr: string | null = null;
            for (const g of group) {
                if (g.recurrence && Array.isArray(g.recurrence) && g.recurrence[0]) {
                    rruleStr = g.recurrence[0];
                    break;
                } else if (typeof (g as any).recurrence === 'string' && (g as any).recurrence.length > 0) {
                    rruleStr = (g as any).recurrence;
                    break;
                } else if ((g as any).seriesMaster?.recurrence?.[0]) {
                    rruleStr = (g as any).seriesMaster.recurrence[0];
                    break;
                }
            }

            const recText = formatRecurrenceText(rruleStr, { short: true, dtstart: first.startDateTime });

            if (dates.length >= 1) {
                compressed.push({
                    ...first,
                    id: dates.length > 1 ? sKey : (first.id || sKey),
                    isCompressedSeries: true,
                    seriesDates: dates,
                    recurrenceText: recText,
                    instanceCount: dates.length,
                    qrCodePath: `/api/events/${sKey}/qr.png`,
                    qrCodeDataUrl: undefined
                });
            } else {
                compressed.push({
                    ...first,
                    recurrenceText: recText
                });
            }
        }

        compressed.sort((a, b) => {
            const timeA = "startDateTime" in a && a.startDateTime ? new Date(a.startDateTime).getTime() : 0;
            const timeB = "startDateTime" in b && b.startDateTime ? new Date(b.startDateTime).getTime() : 0;
            return timeA - timeB;
        });

        return compressed;
    }

    interface DistributedFlyerPanels {
        flapItems: FlyerDisplayItem[];
        backAnnouncements: Announcement[];
        backEvents: FlyerDisplayItem[];
        inside1: FlyerDisplayItem[];
        inside2: FlyerDisplayItem[];
        inside3: FlyerDisplayItem[];
        total: number;
    }

    // Distribute items across the 5 available event/announcement panels:
    // Sheet 1: Flap (Left: Events), Back (Center: Announcements or Events)
    // Sheet 2: Inside 1 (Left), Inside 2 (Center), Inside 3 (Right)
    function distributeItemsForFlyer(locationItems: (Event | Announcement)[]): DistributedFlyerPanels {
        const announcements = locationItems.filter((i) => !("startDateTime" in i)) as Announcement[];
        const rawEvents = (locationItems.filter((i) => "startDateTime" in i) as Event[]).sort((a, b) => {
            const timeA = a.startDateTime ? new Date(a.startDateTime).getTime() : 0;
            const timeB = b.startDateTime ? new Date(b.startDateTime).getTime() : 0;
            return timeA - timeB;
        });

        const events = compressSeries ? compressSeriesEvents(rawEvents) : rawEvents;

        const flapItems: FlyerDisplayItem[] = [];
        const backAnnouncements: Announcement[] = [...announcements];
        const backEvents: FlyerDisplayItem[] = [];
        const inside1: FlyerDisplayItem[] = [];
        const inside2: FlyerDisplayItem[] = [];
        const inside3: FlyerDisplayItem[] = [];

        if (announcements.length > 0) {
            // Announcements take the back panel (Rückseite)
            // Events are distributed across the other 4 panels: Flap + 3 Inside panels
            const count = events.length;
            const perPanel = Math.ceil(count / 4);
            flapItems.push(...events.slice(0, perPanel));
            inside1.push(...events.slice(perPanel, perPanel * 2));
            inside2.push(...events.slice(perPanel * 2, perPanel * 3));
            inside3.push(...events.slice(perPanel * 3));
        } else {
            // No announcements: Back panel can also host events if there are many
            const count = events.length;
            if (count > 8) {
                const perPanel = Math.ceil(count / 5);
                flapItems.push(...events.slice(0, perPanel));
                backEvents.push(...events.slice(perPanel, perPanel * 2));
                inside1.push(...events.slice(perPanel * 2, perPanel * 3));
                inside2.push(...events.slice(perPanel * 3, perPanel * 4));
                inside3.push(...events.slice(perPanel * 4));
            } else {
                const perPanel = Math.ceil(count / 4);
                flapItems.push(...events.slice(0, perPanel));
                inside1.push(...events.slice(perPanel, perPanel * 2));
                inside2.push(...events.slice(perPanel * 2, perPanel * 3));
                inside3.push(...events.slice(perPanel * 3));
            }
        }

        return {
            flapItems,
            backAnnouncements,
            backEvents,
            inside1,
            inside2,
            inside3,
            total: events.length + announcements.length
        };
    }
</script>

<svelte:head>
    {@html `<style>
        @page {
            size: 297mm 210mm;
            margin: 0;
        }
        @media print {
            @page {
                size: 297mm 210mm;
                margin: 0;
            }
            html,
            body {
                margin: 0 !important;
                padding: 0 !important;
                width: 297mm !important;
                height: auto !important;
                min-height: 100% !important;
                background: #ffffff !important;
                color: #000000 !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
        }
    </style>`}
</svelte:head>

<div class="min-h-screen bg-slate-100 dark:bg-slate-900 py-6 pb-24 px-2 sm:px-4 lg:px-6 text-slate-800 dark:text-slate-100 print:bg-white print:p-0 print:pb-0 print:m-0 print:min-h-0 print:h-auto print:text-black">
    <!-- SCREEN ONLY: Floating Toolbar & Controls -->
    <header class="max-w-6xl mx-auto mb-6 print:hidden">
        <div class="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-4 flex flex-col gap-4">
            <!-- Row 1: Title, Back link, Location picker & Print CTA -->
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-3">
                    <a
                        href={resolve('kiosks')}
                        class="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition-colors inline-flex items-center gap-1.5 text-sm font-medium"
                        title={m.back_to_kiosks_btn()}
                    >
                        <ArrowLeft class="w-4 h-4" />
                        <span class="hidden sm:inline">{m.back_to_kiosks_btn()}</span>
                    </a>
                    <div class="h-6 w-px bg-slate-200 dark:bg-slate-700"></div>
                    <div class="flex items-center gap-2.5">
                        <div class="p-1.5 bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 rounded-lg">
                            <FoldVertical class="w-5 h-5" />
                        </div>
                        <div>
                            <h1 class="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
                                {m.folded_flyer_print_template()}
                            </h1>
                            <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                {m.flyer_specs_subtitle()}
                            </p>
                        </div>
                    </div>
                </div>

                <!-- Primary Print Action -->
                <div class="flex items-center gap-2">
                    <button
                        type="button"
                        onclick={triggerPrint}
                        class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm shadow-sm hover:shadow transition-all"
                    >
                        <Printer class="w-4 h-4" />
                        <span>{activeLocationId === 'all' && flyerLocations.length > 1 ? m.print_all_flyers() : m.print_flyer()}</span>
                    </button>
                </div>
            </div>

            <!-- Row 2: Location Switcher & AI Summarization Controls -->
            <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-700/60 text-xs">
                <!-- Location Selector (one flyer per location) -->
                {#if flyerLocations.length > 1}
                    <div class="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                        <button
                            type="button"
                            onclick={() => activeLocationId = "all"}
                            class="px-2.5 py-1 rounded-lg font-medium transition-colors {activeLocationId === 'all' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
                        >
                            {m.all_locations_flyers({ count: flyerLocations.length })}
                        </button>
                        {#each flyerLocations as loc (loc.id)}
                            <button
                                type="button"
                                onclick={() => activeLocationId = loc.id}
                                class="px-2.5 py-1 rounded-lg font-medium transition-colors truncate max-w-[140px] {activeLocationId === loc.id ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
                                title={loc.name}
                            >
                                {loc.name}
                            </button>
                        {/each}
                    </div>
                {/if}

                <!-- AI Summarization Controls -->
                <div class="flex flex-wrap items-center gap-2">
                    <!-- Density Selector -->
                    <div class="flex items-center bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                        <button
                            type="button"
                            onclick={() => density = "compact"}
                            class="px-2 py-1 rounded-lg font-medium transition-colors {density === 'compact' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500 dark:text-slate-400'}"
                        >
                            {m.ai_density_compact()}
                        </button>
                        <button
                            type="button"
                            onclick={() => density = "standard"}
                            class="px-2 py-1 rounded-lg font-medium transition-colors {density === 'standard' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500 dark:text-slate-400'}"
                        >
                            {m.ai_density_standard()}
                        </button>
                        <button
                            type="button"
                            onclick={() => density = "detailed"}
                            class="px-2 py-1 rounded-lg font-medium transition-colors {density === 'detailed' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-500 dark:text-slate-400'}"
                        >
                            {m.ai_density_detailed()}
                        </button>
                    </div>

                    <!-- AI Summarize Button -->
                    <button
                        type="button"
                        onclick={handleAiSummarize}
                        disabled={isSummarizing || items.length === 0}
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-xl shadow-xs transition-colors disabled:opacity-50"
                        title={m.ai_summarize_tooltip()}
                    >
                        <Sparkles class="w-3.5 h-3.5 {isSummarizing ? 'animate-spin' : ''}" />
                        <span>{isSummarizing ? m.summarizing_with_ai() : m.summarize_with_ai()}</span>
                    </button>

                    {#if hasAiSummaries}
                        <button
                            type="button"
                            onclick={resetSummaries}
                            class="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition-colors"
                            title={m.reset_original_text()}
                        >
                            <RotateCcw class="w-3.5 h-3.5" />
                            <span>{m.reset_original_text()}</span>
                        </button>
                    {/if}

                    <!-- Guides & Options -->
                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium">
                        <input type="checkbox" bind:checked={showFoldGuides} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <span>{m.fold_guides()}</span>
                    </label>

                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium">
                        <input type="checkbox" bind:checked={showQrCodes} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <span>{m.show_qr_codes()}</span>
                    </label>

                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium" title={m.show_event_qr_codes()}>
                        <input type="checkbox" bind:checked={showEventQrCodes} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <QrCode class="w-3.5 h-3.5 text-slate-500" />
                        <span>{m.event_qr_codes()}</span>
                    </label>

                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium" title={m.compress_series_tooltip()}>
                        <input type="checkbox" bind:checked={compressSeries} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <RefreshCw class="w-3.5 h-3.5 text-slate-500" />
                        <span>{m.compress_series()}</span>
                    </label>

                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium" title={m.component_end_times_desc?.() || "Endzeiten bei Terminen anzeigen"}>
                        <input type="checkbox" bind:checked={showEndTimes} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <Clock class="w-3.5 h-3.5 text-slate-500" />
                        <span>{m.component_end_times?.() || "Endzeiten"}</span>
                    </label>

                    <label class="inline-flex items-center gap-1.5 cursor-pointer bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 font-medium">
                        <input type="checkbox" bind:checked={showFooters} class="rounded text-blue-600 w-3.5 h-3.5" />
                        <span>{m.show_footers()}</span>
                    </label>

                    <!-- Print Mode Selector -->
                    <div class="relative inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                        <select
                            bind:value={printOptions.printMode}
                            class="text-xs font-semibold bg-transparent border-none py-1 pl-2 pr-6 text-slate-800 dark:text-slate-200 cursor-pointer focus:ring-0"
                            title="Druckmodus wählen"
                        >
                            <option value="all_color">🎨 Vollfarbe</option>
                            <option value="greyscale_content">🖨️ Inhalt Graustufen (CI Farbe)</option>
                            <option value="omit_ci">📄 Vordruck-Briefpapier (CI ausgespart)</option>
                            <option value="ci_only">🏛️ Nur CI drucken</option>
                            <option value="all_greyscale">⬛ Monochrom</option>
                        </select>
                    </div>

                    <!-- CI Preset Selector -->
                    <div class="relative inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                        <span class="w-3 h-3 rounded-full ml-1.5 shrink-0" style="background-color: {ciPreset.lineColor};"></span>
                        <select
                            value={ciPreset.id}
                            onchange={(e) => {
                                const targetId = (e.target as HTMLSelectElement).value;
                                const found = [...DEFAULT_PRESETS, ...customPresets].find(p => p.id === targetId);
                                if (found) ciPreset = { ...found };
                            }}
                            class="text-xs font-semibold bg-transparent border-none py-1 pl-1.5 pr-6 text-slate-800 dark:text-slate-200 cursor-pointer focus:ring-0"
                            title="Corporate Identity Preset wählen"
                        >
                            {#each [...DEFAULT_PRESETS, ...customPresets] as p (p.id)}
                                <option value={p.id}>{p.name}</option>
                            {/each}
                        </select>
                    </div>

                    <!-- CI & Layout Settings Button -->
                    <button
                        type="button"
                        onclick={() => (isCiSettingsOpen = true)}
                        class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border transition bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-300 hover:bg-red-100"
                        title="Corporate Identity Farben, Dreiecke, Logos & Druckeinstellungen anpassen"
                    >
                        <Palette class="w-3.5 h-3.5" />
                        <span>CI & Layout</span>
                    </button>

                    <!-- Preview Zoom controls -->
                    <div class="hidden md:flex items-center bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                        <button
                            type="button"
                            onclick={() => zoomLevel = Math.max(0.5, zoomLevel - 0.1)}
                            class="p-1 text-slate-500 hover:text-slate-900 rounded"
                            title={m.zoom_out()}
                        >
                            <ZoomOut class="w-3.5 h-3.5" />
                        </button>
                        <span class="px-1.5 text-[10px] font-mono text-slate-600 dark:text-slate-400">{Math.round(zoomLevel * 100)}%</span>
                        <button
                            type="button"
                            onclick={() => zoomLevel = Math.min(1.2, zoomLevel + 0.1)}
                            class="p-1 text-slate-500 hover:text-slate-900 rounded"
                            title={m.zoom_in()}
                        >
                            <ZoomIn class="w-3.5 h-3.5" />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    </header>

    <!-- FLYER PRINT CANVAS CONTAINER -->
    <main class="max-w-6xl mx-auto flex flex-col items-center gap-10 print:m-0 print:p-0 print:gap-0 print:max-w-none print:w-auto {printOptions.printMode === 'all_greyscale' ? 'monochrome-mode' : ''} {printOptions.printMode === 'omit_ci' ? 'print-omit-ci' : ''} {printOptions.printMode === 'greyscale_content' ? 'print-greyscale-content' : ''} {printOptions.printMode === 'ci_only' ? 'print-ci-only' : ''} {printOptions.hideFoldGuidesInPrint ? 'print-hide-fold-guides' : ''} {printOptions.hideQrInPrint ? 'print-hide-qr' : ''}">
        {#each displayedLocations as loc, locIdx (loc.id)}
            {@const locItems = items.filter((it) => itemBelongsToLocation(it, loc.id))}

            {@const {
                flapItems,
                backAnnouncements,
                backEvents,
                inside1,
                inside2,
                inside3,
                total: totalItems
            } = distributeItemsForFlyer(locItems)}

            <div
                class="flyer-document-pair w-full flex flex-col items-center gap-8 print:gap-0 print:m-0"
            >
                <!-- Location Divider Label (Screen Only) -->
                {#if displayedLocations.length > 1}
                    <div class="print:hidden w-full max-w-[297mm] flex items-center justify-between px-2 pt-2 border-t border-slate-300 dark:border-slate-700">
                        <div class="flex items-center gap-2">
                            <span class="bg-blue-600 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                                {m.flyer_number({ number: locIdx + 1 })}
                            </span>
                            <h2 class="text-base font-bold text-slate-900 dark:text-slate-100">{loc.name}</h2>
                        </div>
                        <span class="text-xs text-slate-500 dark:text-slate-400 font-medium">
                            {m.entry_count({ count: totalItems })}
                        </span>
                    </div>
                {/if}

                <!-- SHEET 1: OUTSIDE (Flap / Back Cover / Front Cover) -->
                <div class="flyer-wrapper w-full flex justify-center overflow-x-auto print:overflow-visible">
                    <div
                        class="kiosk-typography-scope {docFontFamily && docFontFamily !== 'default' ? 'kiosk-has-custom-font' : ''} flyer-sheet side-outside bg-white text-black shadow-xl print:shadow-none relative"
                        style="--zoom: {zoomLevel}; transform-origin: top center; {getDocumentTypographyStyle(docFontFamily, docFontScale)}"
                    >
                        <!-- Fold marks / guides on screen and print if enabled -->
                        {#if showFoldGuides && elementSettings.foldGuides.enabled}
                            <div class="fold-line fold-line-1 {getElementPrintClasses(elementSettings.foldGuides, printOptions.previewGreyscaleOnScreen)}">
                                <span class="fold-indicator">{m.fold_here()}</span>
                            </div>
                            <div class="fold-line fold-line-2 {getElementPrintClasses(elementSettings.foldGuides, printOptions.previewGreyscaleOnScreen)}">
                                <span class="fold-indicator">{m.fold_here()}</span>
                            </div>
                        {/if}

                        <div class="sheet-grid">
                            <!-- PANEL 5: INSIDE FLAP (Left on Outside Sheet) - USED FOR EVENTS -->
                            <section class="panel panel-flap border-r border-slate-200 print:border-slate-300">
                                <div class="panel-inner p-3.5 flex flex-col h-full {showFooters ? 'justify-between' : 'justify-start gap-2'} overflow-hidden">
                                    <div class="space-y-2 overflow-hidden">
                                        <!-- Top Accent Header -->
                                        <div class="border-b-2 border-slate-900 pb-1.5 flex items-center justify-between">
                                            <div class="flex items-center gap-1.5">
                                                <Calendar class="w-3.5 h-3.5 text-blue-600" />
                                                <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                    {m.events_overview()}
                                                </h3>
                                            </div>
                                            <span class="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                                {m.flyer_inside_flap()}
                                            </span>
                                        </div>

                                        <!-- Optional Location description note if space permits -->
                                        {#if loc.description && flapItems.length <= 3}
                                            <div class="rich-description text-[10px] text-slate-700 leading-snug bg-slate-50 p-1.5 rounded border border-slate-100 line-clamp-2">
                                                {@html loc.description}
                                            </div>
                                        {/if}

                                        <!-- Events on Inside Flap -->
                                        <div class="space-y-1.5 overflow-hidden">
                                            {#each flapItems as item (item.id)}
                                                {@render itemCard(item)}
                                            {/each}
                                            {#if flapItems.length === 0}
                                                <p class="text-xs text-slate-400 italic pt-4 text-center">
                                                    {m.no_events_for_location()}
                                                </p>
                                            {/if}
                                        </div>
                                    </div>

                                    {#if showFooters}
                                        <!-- Bottom note & page hint -->
                                        <div class="pt-2 border-t border-slate-200 text-[9px] text-slate-500 flex items-center justify-between shrink-0">
                                            <span>{getDateRangeTitle()}</span>
                                            <span class="font-mono text-slate-400">{m.flyer_inside_flap()}</span>
                                        </div>
                                    {/if}
                                </div>
                            </section>

                            <!-- PANEL 6: BACK COVER (Center on Outside Sheet) - ANNOUNCEMENTS OR EVENTS -->
                            <section class="panel panel-back border-r border-slate-200 print:border-slate-300">
                                <div class="panel-inner p-3.5 flex flex-col h-full {showFooters ? 'justify-between' : 'justify-start gap-2'} overflow-hidden">
                                    <div class="space-y-2 overflow-hidden">
                                        <!-- Header -->
                                        <div class="border-b-2 border-slate-900 pb-1.5 flex items-center justify-between">
                                            <div class="flex items-center gap-1.5">
                                                {#if backAnnouncements.length > 0}
                                                    <Sparkles class="w-3.5 h-3.5 text-amber-500" />
                                                    <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                        {m.feature_announcements_title()}
                                                    </h3>
                                                {:else}
                                                    <Calendar class="w-3.5 h-3.5 text-blue-600" />
                                                    <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                        {m.events_overview()}
                                                    </h3>
                                                {/if}
                                            </div>
                                            <span class="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                                {m.flyer_back_cover()}
                                            </span>
                                        </div>

                                        <!-- Announcements on Back Cover -->
                                        {#if backAnnouncements.length > 0}
                                            <div class="space-y-1.5 overflow-hidden">
                                                {#each backAnnouncements as ann (ann.id)}
                                                    {@render itemCard(ann)}
                                                {/each}
                                            </div>
                                        {/if}

                                        <!-- Additional Events on Back Cover -->
                                        {#if backEvents.length > 0}
                                            <div class="space-y-1.5 overflow-hidden">
                                                {#if backAnnouncements.length > 0}
                                                    <div class="text-[9px] font-bold text-slate-700 uppercase tracking-wider pt-1 border-t border-slate-200">
                                                        {m.more_events()}
                                                    </div>
                                                {/if}
                                                {#each backEvents as item (item.id)}
                                                    {@render itemCard(item)}
                                                {/each}
                                            </div>
                                        {/if}

                                        <!-- Fallback community welcome block if empty -->
                                        {#if backAnnouncements.length === 0 && backEvents.length === 0}
                                            <div class="p-2.5 rounded-lg border border-blue-100 bg-blue-50/40 text-xs text-slate-700 space-y-1.5">
                                                <div class="font-bold text-blue-900 flex items-center gap-1">
                                                    <Info class="w-3.5 h-3.5 text-blue-600" />
                                                    <span>{m.flyer_welcome_title()}</span>
                                                </div>
                                                <p class="leading-relaxed text-[11px]">
                                                    {m.welcome_description()}
                                                </p>
                                            </div>
                                        {/if}
                                    </div>

                                    {#if showFooters}
                                        <!-- Bottom Back Cover note -->
                                        <div class="pt-2 border-t border-slate-200 text-[9px] text-slate-500 flex items-center justify-between shrink-0">
                                            <span>{kiosk.name || 'AtCost'}</span>
                                            <span class="font-mono text-slate-400">{m.flyer_back_cover()}</span>
                                        </div>
                                    {/if}
                                </div>
                            </section>

                            <!-- PANEL 1: FRONT COVER (Right on Outside Sheet) - STANDORT & KONTAKT MIT CI -->
                            <section class="panel panel-front relative bg-white text-slate-900 overflow-hidden flex flex-col justify-between {printOptions.printMode === 'omit_ci' ? 'print-omit-ci' : ''}">
                                <!-- Top Corporate Identity Triangle (SVG) -->
                                <div class="ci-area shrink-0 {getElementPrintClasses(elementSettings.ciTop, printOptions.previewGreyscaleOnScreen)} {printOptions.printMode === 'omit_ci' ? 'print:invisible' : ''}">
                                    <CiTopTriangle
                                        preset={ciPreset}
                                        printMode={printOptions.printMode}
                                        locationName={loc.name}
                                        customLocationLogo={ciPreset.locationLogoUrl || loc.heroImage}
                                        customOrgLogo={ciPreset.orgLogoUrl}
                                        widthMm={99}
                                        heightMm={34}
                                        variant="flyer"
                                    />
                                </div>

                                <!-- Front Cover Body: Location Name, Address, Room, Opening Hours, Contact & Calendar QR -->
                                <div
                                    class="ci-content-body p-3 flex-1 flex flex-col justify-between relative z-10 space-y-2 overflow-hidden {printOptions.previewGreyscaleOnScreen ? 'card-greyscale' : ''} {printOptions.printMode === 'ci_only' ? 'print:invisible' : ''} {printOptions.printMode === 'greyscale_content' ? 'print:card-greyscale' : ''}"
                                >
                                    <div class="space-y-2 overflow-hidden">
                                        <div class="space-y-1.5 {getElementPrintClasses(elementSettings.header, printOptions.previewGreyscaleOnScreen)}">
                                            <!-- Date Range Badge -->
                                            <div
                                                class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold border"
                                                style="border-color: {ciPreset.lineColor}; color: {ciPreset.textColor}; background-color: {ciPreset.bgColor};"
                                            >
                                                <Calendar class="w-3 h-3" />
                                                <span>{getDateRangeTitle()}</span>
                                            </div>

                                            <!-- Location Name (Headline) -->
                                            <h2 class="text-base font-black tracking-tight text-slate-900 leading-tight">
                                                {loc.name}
                                            </h2>

                                            <!-- Subtitle -->
                                            <p class="text-[10.5px] text-slate-600 font-medium leading-tight">
                                                {kiosk.name || m.program_and_schedule()}
                                            </p>
                                        </div>

                                        <!-- Address & Venue Info -->
                                        <div class="space-y-1 text-[10.5px] text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-200 {getElementPrintClasses(elementSettings.locationDetails, printOptions.previewGreyscaleOnScreen)}">
                                            {#if loc.street || loc.houseNumber}
                                                <div class="flex items-start gap-1.5">
                                                    <MapPin class="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                                                    <span>{loc.street || ''} {loc.houseNumber || ''}{loc.addressSuffix ? ` ${loc.addressSuffix}` : ''}</span>
                                                </div>
                                            {/if}
                                            {#if loc.zip || loc.city}
                                                <div class="pl-4 text-[10px] text-slate-500">
                                                    {loc.zip || ''} {loc.city || ''}
                                                </div>
                                            {/if}
                                            {#if loc.roomId}
                                                <div class="text-[9.5px] font-medium text-slate-700 bg-slate-200/80 px-1.5 py-0.5 rounded inline-block mt-0.5">
                                                    {m.room_label({ room: loc.roomId })}
                                                </div>
                                            {/if}
                                            {#if loc.openingHours}
                                                <div class="flex items-start gap-1.5 pt-1 border-t border-slate-200 {getElementPrintClasses(elementSettings.openingHours, printOptions.previewGreyscaleOnScreen)}">
                                                    <Clock class="w-3 h-3 text-amber-500 shrink-0 mt-0.5" />
                                                    <div class="text-[10px] text-slate-600">
                                                        <span class="font-bold text-slate-800 block text-[9.5px] uppercase">{m.opening_hours?.() ?? "Öffnungszeiten"}:</span>
                                                        <span class="whitespace-pre-line leading-tight">{formatOpeningHours(loc.openingHours)}</span>
                                                    </div>
                                                </div>
                                            {/if}
                                            {#if loc.inclusivitySupport}
                                                <div class="text-[9.5px] text-emerald-700 flex items-center gap-1 pt-0.5">
                                                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                                    <span>{loc.inclusivitySupport}</span>
                                                </div>
                                            {/if}
                                        </div>

                                        <!-- Contact Person Card -->
                                        {#if loc.contact}
                                            <div class="p-2 rounded-lg border border-slate-200 bg-slate-50 text-[10px] text-slate-700 space-y-1">
                                                <div class="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                    <User class="w-3 h-3 text-slate-400" />
                                                    <span>{loc.contact.name}</span>
                                                    {#if loc.contact.roles && loc.contact.roles.length > 0}
                                                        <span class="text-[8px] font-bold text-slate-700 bg-slate-200 px-1 py-0.2 rounded border border-slate-300">
                                                            {loc.contact.roles[0]}
                                                        </span>
                                                    {:else if loc.contact.role}
                                                        <span class="text-[8px] font-bold text-slate-700 bg-slate-200 px-1 py-0.2 rounded border border-slate-300">
                                                            {loc.contact.role}
                                                        </span>
                                                    {/if}
                                                </div>
                                                {#if loc.contact.phone}
                                                    <div class="flex items-center gap-1 text-slate-600">
                                                        <Phone class="w-2.5 h-2.5 text-slate-400" />
                                                        <a href="tel:{loc.contact.phone}" class="hover:underline">{loc.contact.phone}</a>
                                                    </div>
                                                {/if}
                                                {#if loc.contact.email}
                                                    <div class="flex items-center gap-1 text-slate-600">
                                                        <Mail class="w-2.5 h-2.5 text-slate-400" />
                                                        <a href="mailto:{loc.contact.email}" class="hover:underline truncate">{loc.contact.email}</a>
                                                    </div>
                                                {/if}
                                            </div>
                                        {/if}

                                        <!-- Accessibility Support Notice -->
                                        {#if loc.inclusivitySupport}
                                            <div class="text-[9px] text-slate-600 flex items-start gap-1 bg-slate-100 p-1.5 rounded border border-slate-200">
                                                <CheckCircle2 class="w-3 h-3 text-emerald-600 shrink-0 mt-0.5" />
                                                <span class="line-clamp-2">{loc.inclusivitySupport}</span>
                                            </div>
                                        {/if}
                                    </div>

                                    <!-- Bottom Front QR Code & Call to Action -->
                                    <div class="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0 {getElementPrintClasses(elementSettings.qrCodes, printOptions.previewGreyscaleOnScreen)}">
                                        <div>
                                            <div class="text-[10px] font-bold text-slate-900 tracking-wide uppercase">
                                                {m.event_calendar()}
                                            </div>
                                            <div class="text-[8px] text-slate-500 leading-tight">
                                                {m.scan_flyer_schedule_qr()}
                                            </div>
                                        </div>

                                        <!-- Online Calendar / Kiosk QR code -->
                                        {#if showQrCodes && elementSettings.qrCodes.enabled}
                                            <div class="bg-white p-1 rounded-md shrink-0 shadow-2xs border border-slate-200">
                                                {#if loc.contact?.qrCodeDataUrl}
                                                    <img src={loc.contact.qrCodeDataUrl} alt="Calendar QR" class="w-10 h-10 object-contain image-pixelated" />
                                                {:else if (locItems[0] as any)?.qrCodeDataUrl}
                                                    <img src={(locItems[0] as any).qrCodeDataUrl} alt="Calendar QR" class="w-10 h-10 object-contain image-pixelated" />
                                                {:else}
                                                    <div class="w-10 h-10 bg-slate-100 flex items-center justify-center text-slate-800 font-mono text-[8px] font-bold">
                                                        QR
                                                    </div>
                                                {/if}
                                            </div>
                                        {/if}
                                    </div>
                                </div>

                                <!-- Bottom Corporate Identity Triangle (SVG) -->
                                <div class="ci-area shrink-0 {getElementPrintClasses(elementSettings.ciBottom, printOptions.previewGreyscaleOnScreen)} {printOptions.printMode === 'omit_ci' ? 'print:invisible' : ''}">
                                    <CiBottomTriangle
                                        preset={ciPreset}
                                        printMode={printOptions.printMode}
                                        locationName={loc.name}
                                        street={loc.street}
                                        houseNumber={loc.houseNumber}
                                        zip={loc.zip}
                                        city={loc.city}
                                        phone={loc.contact?.phone}
                                        inclusivityText={loc.inclusivitySupport}
                                        sponsors={ciPreset.sponsors || []}
                                        partnerLogoUrl={ciPreset.partnerLogoUrl}
                                        heightMm={32}
                                        variant="flyer"
                                    />
                                </div>
                            </section>
                        </div>
                    </div>
                </div>

                <!-- SHEET 2: INSIDE SPREAD (3 Continuous Panels: Left, Center, Right) -->
                <div class="flyer-wrapper w-full flex justify-center overflow-x-auto print:overflow-visible">
                    <div
                        class="kiosk-typography-scope {docFontFamily && docFontFamily !== 'default' ? 'kiosk-has-custom-font' : ''} flyer-sheet side-inside bg-white text-black shadow-xl print:shadow-none relative"
                        style="--zoom: {zoomLevel}; transform-origin: top center; {getDocumentTypographyStyle(docFontFamily, docFontScale)}"
                    >
                        <!-- Fold marks / guides on screen and print if enabled -->
                        {#if showFoldGuides && elementSettings.foldGuides.enabled}
                            <div class="fold-line fold-line-1 {getElementPrintClasses(elementSettings.foldGuides, printOptions.previewGreyscaleOnScreen)}">
                                <span class="fold-indicator">{m.fold_here()}</span>
                            </div>
                            <div class="fold-line fold-line-2 {getElementPrintClasses(elementSettings.foldGuides, printOptions.previewGreyscaleOnScreen)}">
                                <span class="fold-indicator">{m.fold_here()}</span>
                            </div>
                        {/if}

                        <div class="sheet-grid">
                            <!-- INSIDE PANEL 2 (Left) -->
                            <section class="panel panel-inside-1 border-r border-slate-200 print:border-slate-300">
                                <div class="panel-inner p-3.5 flex flex-col h-full {showFooters ? 'justify-between' : 'justify-start gap-2'} overflow-hidden">
                                    <div class="space-y-2 overflow-hidden">
                                        <!-- Column Banner -->
                                        <div class="flex items-center justify-between border-b-2 border-slate-900 pb-1.5">
                                            <div class="flex items-center gap-1.5">
                                                <Calendar class="w-3.5 h-3.5 text-blue-600" />
                                                <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                    {m.events_overview()}
                                                </h3>
                                            </div>
                                            <span class="text-[10px] font-bold text-slate-500 truncate max-w-[120px]">
                                                {loc.name}
                                            </span>
                                        </div>

                                        <!-- Items List -->
                                        <div class="space-y-1.5 overflow-hidden">
                                            {#each inside1 as item (item.id)}
                                                {@render itemCard(item)}
                                            {/each}
                                            {#if inside1.length === 0}
                                                <p class="text-xs text-slate-400 italic pt-4 text-center">
                                                    {m.no_events_for_location()}
                                                </p>
                                            {/if}
                                        </div>
                                    </div>
                                    {#if showFooters}
                                        <div class="text-[9px] font-mono text-slate-400 text-right pt-2 border-t border-slate-100 shrink-0">
                                            {m.flyer_panel_1()}
                                        </div>
                                    {/if}
                                </div>
                            </section>

                            <!-- INSIDE PANEL 3 (Center) -->
                            <section class="panel panel-inside-2 border-r border-slate-200 print:border-slate-300">
                                <div class="panel-inner p-3.5 flex flex-col h-full {showFooters ? 'justify-between' : 'justify-start gap-2'} overflow-hidden">
                                    <div class="space-y-2 overflow-hidden">
                                        <!-- Column Banner -->
                                        <div class="flex items-center justify-between border-b-2 border-slate-900 pb-1.5">
                                            <div class="flex items-center gap-1.5">
                                                <Calendar class="w-3.5 h-3.5 text-blue-600" />
                                                <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                    {m.events_overview()}
                                                </h3>
                                            </div>
                                            <span class="text-[10px] font-bold text-slate-500">
                                                {getDateRangeTitle()}
                                            </span>
                                        </div>

                                        <!-- Items List -->
                                        <div class="space-y-1.5 overflow-hidden">
                                            {#each inside2 as item (item.id)}
                                                {@render itemCard(item)}
                                            {/each}
                                        </div>
                                    </div>
                                    {#if showFooters}
                                        <div class="text-[9px] font-mono text-slate-400 text-right pt-2 border-t border-slate-100 shrink-0">
                                            {m.flyer_panel_2()}
                                        </div>
                                    {/if}
                                </div>
                            </section>

                            <!-- INSIDE PANEL 4 (Right) -->
                            <section class="panel panel-inside-3">
                                <div class="panel-inner p-3.5 flex flex-col h-full {showFooters ? 'justify-between' : 'justify-start gap-2'} overflow-hidden">
                                    <div class="space-y-2 overflow-hidden">
                                        <!-- Column Banner -->
                                        <div class="flex items-center justify-between border-b-2 border-slate-900 pb-1.5">
                                            <div class="flex items-center gap-1.5">
                                                <Calendar class="w-3.5 h-3.5 text-blue-600" />
                                                <h3 class="text-xs font-black uppercase tracking-wider text-slate-900">
                                                    {m.events_overview()}
                                                </h3>
                                            </div>
                                            <span class="text-[10px] font-bold text-slate-500">
                                                {m.entry_count({ count: totalItems })}
                                            </span>
                                        </div>

                                        <!-- Items List -->
                                        <div class="space-y-1.5 overflow-hidden">
                                            {#each inside3 as item (item.id)}
                                                {@render itemCard(item)}
                                            {/each}
                                        </div>
                                    </div>
                                    {#if showFooters}
                                        <div class="text-[9px] font-mono text-slate-400 text-right pt-2 border-t border-slate-100 shrink-0">
                                            {m.flyer_panel_3()}
                                        </div>
                                    {/if}
                                </div>
                            </section>
                        </div>
                    </div>
                </div>
            </div>
        {/each}
    </main>

    <CiSettingsModal
        bind:open={isCiSettingsOpen}
        bind:preset={ciPreset}
        bind:printOptions={printOptions}
        bind:elementSettings={elementSettings}
        bind:customPresets={customPresets}
        isFlyer={true}
        onSavePreset={handleSaveCustomPreset}
        onDeletePreset={handleDeleteCustomPreset}
    />

    <CardLayoutActionBar
        {selectedItem}
        kioskId={kiosk?.id || 'default'}
        scopeLabel="Flyer"
        {docFontFamily}
        {docFontScale}
        onDocFontFamilyChange={(fontFamily) => {
            docFontFamily = fontFamily;
            saveCiPrefs();
        }}
        onDocFontScaleChange={(fontScale) => {
            docFontScale = fontScale;
            saveCiPrefs();
        }}
        itemFontFamily={selectedItem ? (cardSettings[selectedItem.id]?.fontFamily ?? "") : ""}
        itemFontScale={selectedItem ? (cardSettings[selectedItem.id]?.fontScale ?? 1) : 1}
        onItemFontFamilyChange={(fontFamily) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                fontFamily: fontFamily || undefined
            };
            saveCiPrefs();
        }}
        onItemFontScaleChange={(fontScale) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                fontScale
            };
            saveCiPrefs();
        }}
        currentPercentage={selectedItem ? itemPercentages[selectedItem.id] : undefined}
        currentBehavior={selectedItem ? (cardSettings[selectedItem.id]?.printBehavior ?? elementSettings.events.printBehavior) : 'print'}
        currentColor={selectedItem ? (cardSettings[selectedItem.id]?.printColor ?? elementSettings.events.printColor) : 'color'}
        hideSeriesDates={selectedItem ? Boolean(cardSettings[selectedItem.id]?.hideSeriesDates) : false}
        hideEndTime={selectedItem ? (cardSettings[selectedItem.id]?.hideEndTime ?? !showEndTimes) : false}
        onPercentageChange={(percentage, text) => {
            if (!selectedItem) return;
            itemPercentages[selectedItem.id] = percentage;
            aiSummaries = {
                ...aiSummaries,
                [selectedItem.id]: {
                    id: selectedItem.id,
                    title: selectedItem.title,
                    summary: text
                }
            };
            saveSummariesToCache(aiSummaries);
            saveCiPrefs();
        }}
        onBehaviorChange={(behavior) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                printBehavior: behavior
            };
            saveCiPrefs();
        }}
        onColorChange={(color) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                printColor: color
            };
            saveCiPrefs();
        }}
        onToggleSeriesDates={(hide) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                hideSeriesDates: hide
            };
            saveCiPrefs();
        }}
        onToggleEndTime={(hide) => {
            if (!selectedItem) return;
            cardSettings[selectedItem.id] = {
                ...cardSettings[selectedItem.id],
                hideEndTime: hide
            };
            saveCiPrefs();
        }}
        onClose={() => {
            selectedCardId = null;
        }}
    />
</div>

<!-- SNIPPET: ITEM CARD ON PANELS -->
{#snippet itemCard(item: FlyerDisplayItem)}
    {@const isEvent = "startDateTime" in item}
    {@const isSpecialNonSeries = isNonSeriesEvent(item)}
    {@const title = getItemTitle(item)}
    {@const summary = getItemSummary(item)}
    {@const rawDesc = isEvent ? (item as Event).description : (item as Announcement).content}
    {@const highlight = getItemHighlight(item)}
    {@const rooms = isEvent ? getEventRooms(item as Event) : []}

    {@const eventQr = isEvent
        ? (item as any).qrCodeDataUrl || (item as any).qrCodePath || `/api/events/${item.id}/qr.png`
        : null}

    {@const displayPrice = isEvent
        ? formatTicketPrice((item as Event).ticketPrice, (item as Event).ticketPriceUnknown, { currency: (item as any).currency || 'EUR' })
        : null}

    <div
        role="button"
        class="kiosk-item-typography {cardSettings[item.id]?.fontFamily ? 'kiosk-has-custom-font' : ''} event-item-card p-2 rounded-lg transition-colors cursor-pointer space-y-1 print:break-inside-avoid {selectedCardId === item.id ? 'bg-amber-100/90 dark:bg-amber-950/40 ring-2 ring-amber-400 dark:ring-amber-500 shadow-md print:bg-white print:ring-0 print:shadow-none' : (isSpecialNonSeries
            ? 'border-amber-400/90 bg-linear-to-r from-amber-50/70 via-amber-50/20 to-white shadow-xs border-l-4 border-l-amber-500 ring-1 ring-amber-400/30'
            : 'border border-slate-200/90 bg-white hover:border-slate-300')} {getCardPrintClasses(cardSettings[item.id], elementSettings.events, printOptions.previewGreyscaleOnScreen)}"
        style={getItemTypographyStyle(cardSettings[item.id]?.fontFamily, cardSettings[item.id]?.fontScale)}
        onclick={() => { selectedCardId = selectedCardId === item.id ? null : item.id; }}
        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectedCardId = selectedCardId === item.id ? null : item.id; } }}
        tabindex="0"
    >
        <!-- Date Badge & Meta Row -->
        {#if isEvent && item.isCompressedSeries && item.seriesDates && item.seriesDates.length >= 1}
            <!-- Compressed Series View: Recurrence pattern + multiple date tags -->
            <div class="space-y-1">
                <div class="flex items-center justify-between gap-1.5 flex-wrap">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <!-- Recurrence pattern badge -->
                        <span class="text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1.5 py-0.5 rounded inline-flex items-center gap-1">
                            <RefreshCw class="w-2.5 h-2.5 text-indigo-500" />
                            <span>{item.recurrenceText || m.series_badge()}</span>
                        </span>
                        <!-- Shared Time -->
                        <div class="text-[9.5px] text-slate-600 font-medium flex items-center gap-0.5">
                            <Clock class="w-2.5 h-2.5 text-slate-400" />
                            <span>{formatTimeRange((item as Event).startDateTime, (item as Event).endDateTime, (item as Event).isAllDay, cardSettings[item.id]?.hideEndTime !== undefined ? !cardSettings[item.id]!.hideEndTime : showEndTimes)}</span>
                        </div>
                        <!-- Price Badge -->
                        {#if displayPrice}
                            <span class="text-[8.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 px-1.5 py-0.5 rounded inline-flex items-center shrink-0">
                                <span>{displayPrice}</span>
                            </span>
                        {/if}
                    </div>

                    <!-- Room Badge -->
                    {#if rooms.length > 0}
                        <span class="text-[8.5px] font-medium bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded truncate max-w-[80px]">
                            {rooms[0]}
                        </span>
                    {/if}
                </div>

                <!-- Multiple dates list -->
                {#if !cardSettings[item.id]?.hideSeriesDates}
                    <div class="flex items-center gap-1 flex-wrap pt-0.5">
                        {#each item.seriesDates as dateStr}
                            <span class="bg-slate-900 text-white px-1.5 py-0.5 rounded text-[8.5px] font-bold tracking-tight">
                                {formatDay(dateStr)} {formatMonth(dateStr)}
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>
        {:else}
            <!-- Standard single item row -->
            <div class="flex items-center justify-between gap-1.5">
                {#if isEvent}
                    {@const isSeries = isSeriesItem(item)}
                    {@const multiDay = isMultiDayEvent(item as Event)}
                    {@const durationDays = multiDay ? getEventDurationDays(item as Event) : 1}
                    {@const dateParts = getEventDateParts(item as Event)}
                    {@const c = (item as Event).resolvedContact}
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <!-- Date badge -->
                        {#if multiDay}
                            <div class="bg-indigo-950 text-white px-1.5 py-0.5 rounded text-[9.5px] font-bold tracking-tight inline-flex items-center gap-1">
                                <span>{dateParts.startDay}{dateParts.startMonth !== dateParts.endMonth ? ` ${dateParts.startMonth}` : ''}–{dateParts.endDay} {dateParts.endMonth}</span>
                            </div>
                            <span class="text-[8.5px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/80 px-1.5 py-0.5 rounded inline-flex items-center gap-0.5 shrink-0">
                                <Calendar class="w-2.5 h-2.5 text-indigo-600" />
                                <span>{m.days_count({ count: durationDays })}</span>
                            </span>
                        {:else}
                            <div class="{isSpecialNonSeries ? 'bg-amber-600 text-white shadow-2xs font-black' : 'bg-slate-900 text-white'} px-1.5 py-0.5 rounded text-[9.5px] font-bold tracking-tight">
                                {formatDay((item as Event).startDateTime)} {formatMonth((item as Event).startDateTime)}
                            </div>
                        {/if}
                        <!-- Time -->
                        <div class="text-[9.5px] text-slate-600 font-medium flex items-center gap-0.5">
                            <Clock class="w-2.5 h-2.5 text-slate-400" />
                            <span>{formatTimeRange((item as Event).startDateTime, (item as Event).endDateTime, (item as Event).isAllDay, cardSettings[item.id]?.hideEndTime !== undefined ? !cardSettings[item.id]!.hideEndTime : showEndTimes)}</span>
                        </div>
                        <!-- Series entry badge -->
                        {#if isSeries}
                            {@const itemRecurrenceRule = (Array.isArray((item as any).recurrence) ? (item as any).recurrence[0] : typeof (item as any).recurrence === 'string' ? (item as any).recurrence : null) || (item as any).seriesMaster?.recurrence?.[0] || null}
                            <span class="text-[8.5px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70 px-1 py-0.2 rounded inline-flex items-center gap-0.5">
                                <RefreshCw class="w-2.5 h-2.5 text-indigo-500" />
                                <span>{item.recurrenceText || (itemRecurrenceRule ? formatRecurrenceText(itemRecurrenceRule, { short: true, dtstart: (item as Event).startDateTime }) : m.series_badge())}</span>
                            </span>
                        {/if}
                        <!-- Price Badge -->
                        {#if displayPrice}
                            <span class="text-[8.5px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/80 px-1.5 py-0.5 rounded inline-flex items-center shrink-0">
                                <span>{displayPrice}</span>
                            </span>
                        {/if}
                        {#if c}
                            <span class="text-[8.5px] font-medium bg-slate-50 text-slate-700 border border-slate-200/80 px-1.5 py-0.5 rounded inline-flex items-center gap-1 shrink-0">
                                <User class="w-2.5 h-2.5 text-slate-500" />
                                <span>{c.name}</span>
                                {#if c.roles && c.roles.length > 0}
                                    <span class="text-[7.5px] font-bold text-blue-700 bg-blue-100 px-1 rounded">
                                        {c.roles[0]}
                                    </span>
                                {:else if c.role}
                                    <span class="text-[7.5px] font-bold text-blue-700 bg-blue-100 px-1 rounded">
                                        {c.role}
                                    </span>
                                {/if}
                            </span>
                        {/if}
                    </div>
                {:else}
                    <div class="bg-amber-500 text-white px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-tight">
                        {m.news_badge()}
                    </div>
                {/if}

                <!-- Room Badge -->
                {#if rooms.length > 0}
                    <span class="text-[8.5px] font-medium bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded truncate max-w-[80px]">
                        {rooms[0]}
                    </span>
                {/if}
            </div>
        {/if}

        <!-- Content Row: Title & Summary on Left, Optional Event QR on Right -->
        <div class="flex items-start justify-between gap-1.5">
            <div class="flex-1 min-w-0 space-y-0.5">
                <!-- Title -->
                <h4 class="text-[11.5px] font-bold text-slate-900 leading-tight">
                    {title}
                </h4>

                <!-- Summary (Editable inline) -->
                {#if showDescriptions && (rawDesc || summary)}
                    {@const compactSignUp = getKioskSignUpText(item as any, { showQrCode: Boolean(showEventQrCodes && eventQr && elementSettings.qrCodes.enabled) })}
                    {@const signUpClosed = isKioskEventSignUpClosed(item as any)}
                    {@const signUpMax = resolveEffectiveSignUpMaxParticipants(item as any)}
                    {@const signUpOcc = computeEventContactsHeadcount(item as any)}
                    <div class="text-[10px] text-slate-600 leading-snug {itemPercentages[item.id] === undefined ? (density === 'compact' ? 'line-clamp-3' : density === 'standard' ? 'line-clamp-5' : 'line-clamp-10') : ''}">
                        {#if compactSignUp}
                            <span class="mr-1 {signUpClosed ? 'font-bold text-red-700' : 'font-semibold text-amber-800'}">{compactSignUp}.</span>
                        {/if}
                        {#if signUpMax !== null && !signUpClosed}
                            <span class="font-semibold text-emerald-700 mr-1">({m.sign_up_capacity_status({ current: String(signUpOcc), max: String(signUpMax) })})</span>
                        {/if}
                        <span
                            class="rich-description [&>p:first-child]:inline [&>p]:mb-0 [&>p+p]:mt-0.5 outline-hidden focus:bg-amber-50 focus:p-1 rounded cursor-text"
                            contenteditable="true"
                            onblur={(e) => handleInlineEdit(item.id, title, summary, e)}
                            title={m.edit_summary_tooltip()}
                        >
                            {@html (itemPercentages[item.id] === 100 ? (rawDesc || '') : summary)}
                        </span>
                    </div>
                {/if}

                <!-- Tags & Hidden-Description Compact SignUp -->
                {#if (item.tags && item.tags.length > 0) || (!(showDescriptions && (rawDesc || summary)) && (getKioskSignUpText(item as any, { showQrCode: Boolean(showEventQrCodes && eventQr && elementSettings.qrCodes.enabled) }) || resolveEffectiveSignUpMaxParticipants(item as any) !== null))}
                    <div class="flex items-center gap-1 flex-wrap pt-0.5">
                        {#if !(showDescriptions && (rawDesc || summary))}
                            {@const compactSignUp = getKioskSignUpText(item as any, { showQrCode: Boolean(showEventQrCodes && eventQr && elementSettings.qrCodes.enabled) })}
                            {@const signUpClosed = isKioskEventSignUpClosed(item as any)}
                            {@const signUpMax = resolveEffectiveSignUpMaxParticipants(item as any)}
                            {@const signUpOcc = computeEventContactsHeadcount(item as any)}
                            {#if compactSignUp}
                                <span class="px-1 py-0.5 rounded border text-[8px] {signUpClosed ? 'bg-red-50 text-red-700 border-red-200 font-bold' : 'bg-amber-50 text-amber-800 border-amber-200 font-semibold'}">
                                    {compactSignUp}
                                </span>
                            {/if}
                            {#if signUpMax !== null && !signUpClosed}
                                <span class="px-1 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[8px] font-semibold">
                                    {m.sign_up_capacity_status({ current: String(signUpOcc), max: String(signUpMax) })}
                                </span>
                            {/if}
                        {/if}
                        {#each (item.tags ?? []).slice(0, 3) as tag}
                            <span class="text-[8px] font-medium bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                                #{typeof tag === 'string' ? tag : tag.name}
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>

            {#if showEventQrCodes && eventQr && elementSettings.qrCodes.enabled}
                <div class="shrink-0 flex flex-col items-center pt-0.5 {getElementPrintClasses(elementSettings.qrCodes, printOptions.previewGreyscaleOnScreen)}">
                    <div class="p-0.5 bg-white border border-slate-200/90 rounded shadow-2xs">
                        <img
                            src={eventQr}
                            alt="Event QR"
                            class="w-14 h-14 print:w-12 print:h-12 object-contain image-pixelated"
                            loading="lazy"
                        />
                    </div>
                    <span class="text-[7.5px] text-slate-400 font-medium tracking-tight mt-0.5 print:hidden">{m.scan_info()}</span>
                </div>
            {/if}
        </div>
    </div>
{/snippet}

<style>
    /* Exact physical A4 Landscape dimensions */
    .flyer-sheet {
        width: 297mm;
        height: 210mm;
        max-width: 297mm;
        max-height: 210mm;
        box-sizing: border-box;
        overflow: hidden;
        border-radius: 4px;
        transform: scale(var(--zoom, 1));
        margin-bottom: calc((1 - var(--zoom, 1)) * -100mm);
    }

    /* 3 equal tri-fold columns: 99mm each */
    .sheet-grid {
        display: grid;
        grid-template-columns: 99mm 99mm 99mm;
        height: 210mm;
        max-height: 210mm;
        width: 297mm;
        box-sizing: border-box;
        overflow: hidden;
    }

    .panel {
        width: 99mm;
        height: 210mm;
        max-height: 210mm;
        box-sizing: border-box;
        overflow: hidden;
    }

    .image-pixelated {
        image-rendering: -webkit-optimize-contrast;
        image-rendering: crisp-edges;
        image-rendering: pixelated;
    }

    .panel-inner {
        height: 210mm;
        max-height: 210mm;
        box-sizing: border-box;
        overflow: hidden;
    }

    .rich-description :global(p) {
        margin-top: 0;
        margin-bottom: 0.15rem;
        display: inline;
    }

    .rich-description :global(p + p) {
        display: block;
        margin-top: 0.15rem;
    }

    .rich-description :global(ul),
    .rich-description :global(ol) {
        margin: 0.15rem 0 0.15rem 1rem;
        padding: 0;
    }

    .rich-description :global(li) {
        margin-bottom: 0.1rem;
    }

    .rich-description :global(strong),
    .rich-description :global(b) {
        font-weight: 700;
    }

    .rich-description :global(em),
    .rich-description :global(i) {
        font-style: italic;
    }

    .rich-description :global(u) {
        text-decoration: underline;
    }

    /* Subtle fold lines at 99mm and 198mm marks */
    .fold-line {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 1px;
        border-left: 1px dashed rgba(148, 163, 184, 0.6);
        pointer-events: none;
        z-index: 30;
    }

    .fold-line-1 {
        left: 99mm;
    }

    .fold-line-2 {
        left: 198mm;
    }

    .fold-indicator {
        position: absolute;
        top: 4px;
        left: 4px;
        font-size: 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: rgba(148, 163, 184, 0.8);
        text-transform: uppercase;
        letter-spacing: 0.05em;
    }

    /* PRINT STYLES - ZERO OVERFLOW GUARANTEED */
    @media print {
        .flyer-document-pair {
            margin: 0 !important;
            padding: 0 !important;
            gap: 0 !important;
        }

        .flyer-wrapper {
            margin: 0 !important;
            padding: 0 !important;
            overflow: hidden !important;
            width: 297mm !important;
            height: 209.5mm !important;
            max-height: 209.5mm !important;
            box-sizing: border-box !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }

        .flyer-sheet {
            width: 297mm !important;
            height: 209.5mm !important;
            max-width: 297mm !important;
            max-height: 209.5mm !important;
            margin: 0 !important;
            padding: 0 !important;
            transform: none !important;
            overflow: hidden !important;
            page-break-after: always !important;
            break-after: page !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            box-sizing: border-box !important;
            border: none !important;
            border-radius: 0 !important;
            box-shadow: none !important;
        }

        /* Prevent blank trailing page after the last sheet of the document */
        .flyer-document-pair:last-child .flyer-wrapper:last-child .flyer-sheet {
            page-break-after: auto !important;
            break-after: auto !important;
        }

        .sheet-grid {
            width: 297mm !important;
            height: 209.5mm !important;
            max-height: 209.5mm !important;
            grid-template-columns: 99mm 99mm 99mm !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
        }

        .panel {
            width: 99mm !important;
            height: 209.5mm !important;
            max-height: 209.5mm !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }

        .panel-inner {
            height: 209.5mm !important;
            max-height: 209.5mm !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
        }


        .fold-line {
            border-left: 1px dashed #cbd5e1 !important;
        }

        .fold-indicator {
            display: none !important;
        }

        .event-item-card {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }

        /* CI Print Modes & Per-Element Print Rules */
        :global(.print\:invisible) {
            visibility: hidden !important;
        }
        :global(.print\:hidden) {
            display: none !important;
        }
        :global(.print\:card-greyscale) img,
        :global(.card-greyscale) img,
        :global(img.print\:card-greyscale),
        :global(img.card-greyscale) {
            filter: grayscale(100%) !important;
            -webkit-filter: grayscale(100%) !important;
            -webkit-transform: translateZ(0);
            transform: translateZ(0);
            image-rendering: -webkit-optimize-contrast;
        }
        :global(.print\:card-greyscale) {
            filter: none !important;
            -webkit-filter: none !important;
        }

        .print-omit-ci .ci-area,
        .print-omit-ci :global(.ci-top-triangle-container),
        .print-omit-ci :global(.ci-bottom-triangle-container) {
            visibility: hidden !important;
        }

        .print-ci-only .ci-content-body,
        .print-ci-only .side-inside,
        .print-ci-only .panel-flap,
        .print-ci-only .panel-back {
            visibility: hidden !important;
        }

        .print-greyscale-content .side-inside,
        .print-greyscale-content .panel-flap,
        .print-greyscale-content .panel-back,
        .print-greyscale-content .ci-content-body {
            filter: none !important;
            -webkit-filter: none !important;
        }

        .print-hide-fold-guides .fold-line {
            display: none !important;
        }

        .print-hide-qr :global(img[alt*="QR"]),
        .print-hide-qr :global(.image-pixelated) {
            display: none !important;
        }
    }
</style>
