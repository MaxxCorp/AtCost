<script lang="ts">
    import { type Event, type Announcement, formatOpeningHours, type OpeningHoursData } from "@ac/validations";

    import { onDestroy } from "svelte";
    import { fly } from "svelte/transition";
    import { RefreshCw, Ticket, Calendar, User } from "@lucide/svelte";
    import { formatRecurrenceText } from "#lib/utils/format-recurrence.js";
    import { formatTicketPrice, isEventFree } from "#lib/utils/format-ticket-price.js";

    import { getEventRooms } from "#lib/utils/format-rooms.js";
    import { isNonSeriesEvent } from "#lib/utils/event-series.js";
    import { isMultiDayEvent, getEventDurationDays, getEventDateParts } from "#lib/utils/format-event-date.js";
    import { getKioskSignUpText, isKioskEventSignUpClosed } from "#lib/utils/kiosk-signup.js";
    import { resolveEffectiveSignUpMaxParticipants, computeEventContactsHeadcount } from "#lib/utils/event-signup.js";
    import * as m from "#lib/paraglide/messages.js";

    interface LocationInfo {
        id: string;
        name: string;
        street: string | null;
        houseNumber: string | null;
        zip: string | null;
        city: string | null;
        country: string | null;
        openingHours?: OpeningHoursData | string | null;
        inclusivitySupport?: string | null;
        contact: {
            name: string;
            email?: string;
            phone?: string;
            qrCodePath?: string;
            qrCodeDataUrl?: string;
            role?: string | null;
            roles?: string[] | null;
        } | null;
    }

    let { items, kiosk }: { 
        items: (Event | Announcement)[], 
        kiosk: {
            name?: string;
            loopDuration?: number;
            locations: LocationInfo[];
        }
    } = $props();

    // Filter only events
    let events = $derived(items.filter(item => "startDateTime" in item) as Event[]);

    // Flatten into pages grouped by kiosk locations
    let pages = $derived.by(() => {
        const result: { location: LocationInfo, items: Event[] }[] = [];
        const ITEMS_PER_PAGE = 5; // Reduced as requested to ensure it fits vertically

        if (!kiosk?.locations || kiosk.locations.length === 0) {
            for (let i = 0; i < events.length; i += ITEMS_PER_PAGE) {
                result.push({
                    location: { name: kiosk?.name || "All Events" } as any,
                    items: events.slice(i, i + ITEMS_PER_PAGE)
                });
            }
            return result;
        }

        for (const loc of kiosk.locations) {
            // Find events that belong to this location ID
            const locEvents = events.filter(e => 
                e.locationIds?.includes(loc.id) || 
                e.locations?.some((l: any) => l.locationId === loc.id || l.location?.id === loc.id || l.id === loc.id)
            );
            if (locEvents.length === 0) continue;

            for (let i = 0; i < locEvents.length; i += ITEMS_PER_PAGE) {
                result.push({
                    location: loc,
                    items: locEvents.slice(i, i + ITEMS_PER_PAGE)
                });
            }
        }
        return result;
    });

    let currentPage = $state(0);
    let totalPages = $derived(pages.length);
    let currentPageData = $derived(pages[currentPage]);

    let timer: ReturnType<typeof setInterval>;

    function startTimer() {
        clearInterval(timer);
        if (totalPages <= 1) return;
        timer = setInterval(() => {
            currentPage = (currentPage + 1) % totalPages;
        }, (kiosk.loopDuration || 5) * 1000);
    }

    $effect(() => {
        startTimer();
    });

    onDestroy(() => {
        clearInterval(timer);
    });

    function formatDate(dateStr: string | null) {
        if (!dateStr) return "---";
        return new Date(dateStr).toLocaleDateString([], { day: '2-digit', month: '2-digit' });
    }

    function formatTime(dateStr: string | null) {
        if (!dateStr) return "---";
        return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
</script>

<div class="w-full h-full flex flex-col bg-gray-950 text-white p-8 md:p-12 overflow-hidden select-none">
    {#if currentPageData}
        <!-- Rich Location Header -->
        <div class="mb-8 flex justify-between items-start border-b-2 border-blue-500/30 pb-6 shrink-0">
            <div class="space-y-3">
                <div class="flex items-center gap-4">
                    <div class="h-12 w-2 bg-blue-500 rounded-full shadow-[0_0_15px_rgba(59,130,246,0.5)]"></div>
                    <h1 class="text-5xl md:text-6xl font-black tracking-tight uppercase whitespace-nowrap overflow-hidden text-ellipsis max-w-[60vw]">
                        {currentPageData.location.name}
                    </h1>
                </div>
                
                <div class="flex gap-8 text-xl text-gray-400 font-medium pl-6">
                    {#if currentPageData.location.contact?.qrCodePath || currentPageData.location.contact?.qrCodeDataUrl}
                        <div class="bg-white p-1 rounded-lg shadow-lg shrink-0 mt-0.5 self-start">
                            <img src={currentPageData.location.contact.qrCodeDataUrl || currentPageData.location.contact.qrCodePath} alt="Location QR" class="w-20 h-20" />
                        </div>
                    {/if}

                    {#if currentPageData.location.street}
                        <div class="leading-snug">
                            {currentPageData.location.street} {currentPageData.location.houseNumber || ''}<br/>
                            {currentPageData.location.zip || ''} {currentPageData.location.city || ''}
                        </div>
                    {/if}
                    
                    {#if currentPageData.location.openingHours}
                        <div class="border-l border-gray-800 pl-8 space-y-1">
                            <span class="text-amber-400 uppercase text-xs font-bold tracking-widest block mb-1">{m.opening_hours?.() ?? "Öffnungszeiten"}</span>
                            <div class="text-gray-300 text-lg font-medium whitespace-pre-line leading-snug">
                                {formatOpeningHours(currentPageData.location.openingHours)}
                            </div>
                            {#if currentPageData.location.inclusivitySupport}
                                <div class="text-emerald-400 text-sm font-semibold flex items-center gap-1.5 mt-1">
                                    <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                                    <span>{currentPageData.location.inclusivitySupport}</span>
                                </div>
                            {/if}
                        </div>
                    {/if}

                    {#if currentPageData.location.contact}
                        <div class="border-l border-gray-800 pl-8 space-y-1">
                            <span class="text-blue-400 uppercase text-xs font-bold tracking-widest block mb-1">{m.contact()}</span>
                            <div class="flex items-start gap-4">
                                <div class="space-y-0.5">
                                    <div class="text-white text-2xl font-bold leading-tight flex items-center gap-2 flex-wrap">
                                        <span>{currentPageData.location.contact.name}</span>
                                        {#if currentPageData.location.contact.roles && currentPageData.location.contact.roles.length > 0}
                                            <span class="px-2 py-0.5 bg-blue-500/20 text-blue-300 border border-blue-500/30 rounded-md text-xs font-bold uppercase tracking-wider">
                                                {currentPageData.location.contact.roles[0]}
                                            </span>
                                        {:else if currentPageData.location.contact.role}
                                            <span class="px-2 py-0.5 bg-blue-500/20 text-blue-300 border border-blue-500/30 rounded-md text-xs font-bold uppercase tracking-wider">
                                                {currentPageData.location.contact.role}
                                            </span>
                                        {/if}
                                    </div>
                                    <div class="flex flex-wrap gap-x-6 text-gray-500 text-lg font-medium">
                                        {#if currentPageData.location.contact.email}
                                            <div class="flex items-center gap-1.5">
                                                <span class="text-blue-500/50 text-base">@</span>
                                                {currentPageData.location.contact.email}
                                            </div>
                                        {/if}
                                        {#if currentPageData.location.contact.phone}
                                            <div class="flex items-center gap-1.5">
                                                <span class="text-blue-500/50 text-base">#</span>
                                                {currentPageData.location.contact.phone}
                                            </div>
                                        {/if}
                                    </div>
                                </div>
                            </div>
                        </div>
                    {/if}
                </div>
            </div>

            <div class="flex items-center gap-6 shrink-0">
                <div class="text-right">
                    <div class="text-3xl font-black text-blue-500/50">{m.page_uppercase()}</div>
                    <div class="text-6xl font-black">{currentPage + 1} <span class="text-gray-800">/</span> {totalPages}</div>
                </div>
            </div>
        </div>

        <!-- Enhanced Table -->
        <div class="flex-1 overflow-hidden">
            <table class="w-full text-left border-collapse table-fixed">
                <thead>
                    <tr class="text-gray-500 text-lg uppercase tracking-[0.2em] font-black border-b border-gray-800/50">
                        <th class="py-3 px-6 w-[12%]">{m.date()}</th>
                        <th class="py-3 px-6 w-[10%]">{m.time()}</th>
                        <th class="py-3 px-6 w-[45%]">{m.event_detail()}</th>
                        <th class="py-3 px-6 w-[20%]">{m.tags()}</th>
                        <th class="py-3 px-6 w-[13%] text-right">{m.qr()}</th>
                    </tr>
                </thead>
                <tbody>
                    {#key currentPage}
                        {#each currentPageData.items as item, i}
                            {@const eventRooms = getEventRooms(item)}
                            {@const itemRecurrenceRule = (Array.isArray((item as any).recurrence) ? (item as any).recurrence[0] : typeof (item as any).recurrence === 'string' ? (item as any).recurrence : null) || (item as any).seriesMaster?.recurrence?.[0] || null}
                            {@const displayPrice = formatTicketPrice((item as any).ticketPrice, (item as any).ticketPriceUnknown, { currency: (item as any).currency || 'EUR' })}
                            {@const isSpecialNonSeries = isNonSeriesEvent(item)}
                            {@const multiDay = isMultiDayEvent(item)}
                            {@const durationDays = multiDay ? getEventDurationDays(item) : 1}
                            {@const dateParts = getEventDateParts(item)}
                            <tr 
                                class="border-b border-gray-900/30 hover:bg-blue-500/5 transition-all duration-300 h-[12vh] min-h-[100px] {isSpecialNonSeries ? 'bg-amber-500/10 border-l-4 border-l-amber-400' : ''}"
                                in:fly={{ x: 20, duration: 600, delay: i * 80 }}
                            >
                                <td class="py-4 px-6 align-middle">
                                    {#if multiDay}
                                        <div class="text-2xl lg:text-3xl font-black whitespace-nowrap text-indigo-400">
                                            {dateParts.startDay}.–{dateParts.endDay}.
                                        </div>
                                        <div class="text-xs font-bold uppercase tracking-wider text-indigo-300">
                                            {dateParts.startMonth}{dateParts.startMonth !== dateParts.endMonth ? ` / ${dateParts.endMonth}` : ''} • {m.days_count({ count: durationDays })}
                                        </div>
                                    {:else}
                                        <div class="text-3xl font-black whitespace-nowrap {isSpecialNonSeries ? 'text-amber-400' : ''}">{formatDate(item.startDateTime)}</div>
                                    {/if}
                                </td>
                                <td class="py-4 px-6 align-middle">
                                    {#if multiDay}
                                        {#if (item as any).isAllDay}
                                            <div class="text-xl font-bold text-indigo-300 whitespace-nowrap uppercase tracking-wider">{m.all_day_label()}</div>
                                        {:else}
                                            <div class="text-xl font-bold text-gray-300 whitespace-nowrap">{formatTime(item.startDateTime)}</div>
                                            {#if item.endDateTime}
                                                <div class="text-xs font-semibold text-gray-400 whitespace-nowrap">→ {formatTime(item.endDateTime)}</div>
                                            {/if}
                                        {/if}
                                    {:else}
                                        <div class="text-2xl font-bold text-gray-400 whitespace-nowrap">{formatTime(item.startDateTime)}</div>
                                    {/if}
                                </td>
                                <td class="py-4 px-6 align-middle">
                                    <div class="space-y-1.5 overflow-hidden">
                                        <div class="text-3xl font-black leading-tight line-clamp-2 flex flex-wrap items-center gap-3">
                                            {#if multiDay}
                                                <span class="inline-flex items-center gap-1.5 bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 text-xs font-black px-2.5 py-1 rounded-full uppercase tracking-wider shrink-0 self-center">
                                                    <Calendar class="w-3.5 h-3.5" />
                                                    {m.multi_day_badge()} ({m.days_count({ count: durationDays })})
                                                </span>
                                            {/if}
                                            {#if (item as any).status === 'cancelled'}
                                                <span class="inline-block bg-red-600/80 text-white text-sm font-black px-3 py-1 rounded-full uppercase tracking-widest self-center shrink-0">{m.cancelled()}</span>
                                            {/if}
                                            <span class={(item as any).status === 'cancelled' ? 'line-through opacity-50 text-gray-500' : isSpecialNonSeries ? 'text-amber-100' : ''}>{item.summary || m.untitled_event().toUpperCase()}</span>
                                        </div>
                                        {#if eventRooms.length > 0}
                                            <div class="flex flex-wrap items-center gap-1.5">
                                                {#each eventRooms as roomName (roomName)}
                                                    <div class="inline-flex items-center gap-1.5 px-2 py-0.5 bg-gray-800 rounded-md text-blue-300 text-base font-bold">
                                                        <div class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></div>
                                                        {roomName}
                                                    </div>
                                                {/each}
                                            </div>
                                        {/if}
                                        {#if displayPrice && !isEventFree((item as any).ticketPrice, (item as any).ticketPriceUnknown)}
                                            <div class="inline-flex items-center gap-1.5 px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/20 rounded-md text-emerald-400 text-sm font-semibold">
                                                <Ticket class="w-3.5 h-3.5 text-emerald-400" />
                                                <span>{displayPrice}</span>
                                            </div>
                                        {/if}
                                        {#if itemRecurrenceRule}
                                            <div class="inline-flex items-center gap-1.5 px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 rounded-md text-blue-300 text-sm font-semibold">
                                                <RefreshCw class="w-3.5 h-3.5" />
                                                <span>{formatRecurrenceText(itemRecurrenceRule, { short: true })}</span>
                                            </div>
                                        {/if}
                                        {#if (item as any).resolvedContact}
                                            {@const c = (item as any).resolvedContact}
                                            <div class="inline-flex items-center gap-1.5 px-2 py-0.5 bg-gray-800/80 border border-gray-700/60 rounded-md text-gray-300 text-xs font-medium">
                                                <User class="w-3.5 h-3.5 text-blue-400" />
                                                <span>{c.name}</span>
                                                {#if c.roles && c.roles.length > 0}
                                                    <span class="px-1.5 py-0.2 bg-blue-500/20 text-blue-300 border border-blue-500/30 rounded text-[11px] font-bold">
                                                        {c.roles[0]}
                                                    </span>
                                                {:else if c.role}
                                                    <span class="px-1.5 py-0.2 bg-blue-500/20 text-blue-300 border border-blue-500/30 rounded text-[11px] font-bold">
                                                        {c.role}
                                                    </span>
                                                {/if}
                                            </div>
                                        {/if}
                                    </div>
                                </td>
                                <td class="py-4 px-6 align-middle">
                                    <div class="flex flex-wrap gap-1.5 max-h-[8vh] overflow-hidden">
                                        {#if (item as any).signUpMode === 'required' || (item as any).signUpMode === 'recommended'}
                                            {@const compactSignUp = getKioskSignUpText(item as any, { showQrCode: Boolean((item as any).qrCodeDataUrl || (item as any).qrCodePath) })}
                                            {@const signUpClosed = isKioskEventSignUpClosed(item as any)}
                                            {@const signUpMax = resolveEffectiveSignUpMaxParticipants(item as any)}
                                            {@const signUpOcc = computeEventContactsHeadcount(item as any)}
                                            {#if compactSignUp}
                                                <span class="px-2.5 py-0.5 rounded-full text-xs inline-flex items-center gap-1 border {signUpClosed ? 'bg-red-500/20 border-red-400/50 text-red-300 font-bold' : 'bg-amber-500/15 border-amber-400/30 text-amber-300 font-semibold'}">
                                                    {compactSignUp}
                                                </span>
                                            {/if}
                                            {#if signUpMax !== null && !signUpClosed}
                                                <span class="px-2.5 py-0.5 bg-emerald-500/15 border border-emerald-400/30 rounded-full text-emerald-300 text-xs font-semibold inline-flex items-center gap-1">
                                                    {m.sign_up_capacity_status({ current: String(signUpOcc), max: String(signUpMax) })}
                                                </span>
                                            {/if}
                                        {/if}
                                        {#if isEventFree((item as any).ticketPrice, (item as any).ticketPriceUnknown)}
                                            <span class="px-2.5 py-0.5 bg-emerald-500/10 border border-emerald-500/20 rounded-full text-emerald-400 text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1">
                                                <Ticket class="w-3 h-3" />
                                                {m.ticket_price_free?.() || 'Free'}
                                            </span>
                                        {/if}
                                        {#each (item.tags || []).slice(0, 3) as tag}
                                            <span class="px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 rounded-full text-blue-400 text-xs font-bold uppercase tracking-wider">
                                                {tag.name || tag}
                                            </span>
                                        {/each}
                                    </div>
                                </td>
                                <td class="py-3 px-6 align-middle text-right shrink-0">
                                    {#if (item as any).qrCodeDataUrl || (item as any).qrCodePath}
                                        <div class="inline-block bg-white p-1 rounded-lg shadow-lg transform hover:scale-105 transition-transform shadow-blue-500/10">
                                            <img src={(item as any).qrCodeDataUrl || (item as any).qrCodePath} alt="QR" class="w-20 h-20 md:w-24 md:h-24" />
                                        </div>
                                    {/if}
                                </td>
                            </tr>
                        {/each}
                    {/key}
                </tbody>
            </table>
        </div>
    {:else}
        <div class="h-full flex flex-col items-center justify-center text-gray-700 space-y-8">
            <div class="w-48 h-48 rounded-full border-8 border-gray-900 border-t-blue-500/20 animate-spin flex items-center justify-center">
                <div class="text-6xl text-gray-800">!</div>
            </div>
            <p class="text-5xl font-black italic uppercase tracking-tighter">{m.no_scheduled_events()}</p>
        </div>
    {/if}

    {#if totalPages > 1}
        <div class="mt-4 pt-6 flex justify-center items-center gap-3 shrink-0">
            {#each pages as page, i}
                <div 
                    class="h-2 rounded-full transition-all duration-700 {i === currentPage ? 'w-16 bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.8)]' : 'w-2 bg-gray-800'}"
                ></div>
            {/each}
        </div>
    {/if}
</div>


