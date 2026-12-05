<script lang="ts">
    import { LoadingSection, ErrorSection, getLastListUrl, recordActiveItem, markLocalEntityMutation } from "@ac/ui";
    import * as m from "#lib/paraglide/messages.js";
    import { page } from "$app/state";
    import { readEvent, readEventLive } from "../read.remote";
    import { listEvents, listEventsLive } from "../../list.remote";
    import {
        realtimeEntitySync,
        isRealtimeCapabilityReady,
        preferLiveQuery,
        refreshRemoteResource,
    } from "#lib/client/realtime/client.svelte.js";
    import { authClient } from "#lib/auth.js";
    import { deleteEvents } from "../../delete.remote";
    import Breadcrumb from "#lib/components/ui/Breadcrumb.svelte";
    import { goto } from "$app/navigation";
    import { onMount } from "svelte";
    import { toast } from "svelte-sonner";
    import {
        Calendar,
        MapPin,
        Users,
        Tag as TagIcon,
        Ticket,

        Info,
        Download,
        Pencil,
        Phone,
        Mail,
        Share2,
        Trash2,
        RefreshCw,
        ChevronDown,
        ExternalLink,
        Copy,
        Check,
        Lock,
        Utensils,
        Receipt,
        Printer,
        UserPlus,
    } from "@lucide/svelte";
    import Button from "#lib/components/ui/button/button.svelte";
    import { formatRecurrenceText } from "#lib/utils/format-recurrence.js";
    import { formatTicketPrice, isEventFree } from "#lib/utils/format-ticket-price.js";

    import { getEventRooms } from "#lib/utils/format-rooms.js";
    import {
        getVisibleEventLocations,
        getAdditionalSeriesLocations,
        getEventLocationNames,
    } from "#lib/utils/event-locations.js";
    import { formatEventStatus, getStatusBadgeClass, getStatusDotClass } from "#lib/utils/format-event-status.js";
    import {
        isEventSignUpClosed,
        formatSignUpClosureDateDisplay,
        resolveEffectiveSignUpMaxParticipants,
        computeEventContactsHeadcount,
        getSignUpRemainingSpots,
        isSignUpOccupancyReached,
    } from "#lib/utils/event-signup.js";
    import {
        isSeriesMaster,
        getAllSeriesOccurrences,
        getSeriesRootId,
        resolveDefaultSeriesOccurrence,
    } from "#lib/utils/event-series.js";
    import { getLocale } from "#lib/paraglide/runtime.js";

    import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
    import * as Dialog from "#lib/components/ui/dialog/index.js";
    import PriceListView from "#lib/components/prices/PriceListView.svelte";
    import EventSalesWorkflowSection from "#lib/components/events/EventSalesWorkflowSection.svelte";
    import EventSignUpDialog from "#lib/components/events/EventSignUpDialog.svelte";
    import {
        formatDateDay,
        formatDateMonth,
        formatDateWeekday,
        formatFullDate,
    } from "#lib/utils/kiosk-flat-helpers.js";

    const eventId = $derived(page.params.id || "");
    const exactParam = $derived(page.url.searchParams.get("exact"));
    const isPinnedOccurrence = $derived(exactParam === "1" || exactParam === "true");
    const eventQuery = $derived(
        isRealtimeCapabilityReady()
            ? (preferLiveQuery() ? readEventLive(eventId) : readEvent(eventId))
            : null
    );

    const redirectTargetHref = $derived.by(() => {
        const ev = eventQuery?.current;
        if (!ev || isPinnedOccurrence || !isSeriesMaster(ev)) return null;
        const target = resolveDefaultSeriesOccurrence(ev);
        if (!target || !target.id || target.id === ev.id) return null;
        const qs = page.url.searchParams.toString();
        return `/events/${target.id}/view${qs ? `?${qs}` : ""}`;
    });

    let lastRedirectedHref: string | null = null;
    $effect(() => {
        if (redirectTargetHref && redirectTargetHref !== lastRedirectedHref) {
            lastRedirectedHref = redirectTargetHref;
            void goto(redirectTargetHref, { replace: true, reset: false });
        } else if (!redirectTargetHref) {
            lastRedirectedHref = null;
        }
    });

    function getOccurrenceViewHref(occId: string, rootId: string | null): string {
        return rootId && occId === rootId ? `/events/${occId}/view?exact=1` : `/events/${occId}/view`;
    }

    const session = authClient.useSession();
    // Check if the user is authorized to edit
    function checkCanEdit(event: any) {
        const user = $session.data?.user;
        // Allow any authenticated user to edit
        return !!user;
    }

    // Formatting helpers
    function formatDate(dateStr: string | null | undefined) {
        if (!dateStr) return "";
        return new Date(dateStr).toLocaleDateString(getLocale(), {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
        });
    }

    function formatTime(dateTimeStr: string | null | undefined) {
        if (!dateTimeStr) return "";
        return new Date(dateTimeStr).toLocaleTimeString(getLocale(), {
            hour: "2-digit",
            minute: "2-digit",
        });
    }

    let canShare = $state(false);
    let copiedLink = $state(false);
    let heroImageFailed = $state(false);
    let pricesDialogOpen = $state(false);
    let manualSignUpOpen = $state(false);
    let signUpInitialTab = $state<"new" | "lookup">("new");
    let dismissedAutoSignUpKey = $state<string | null>(null);

    const autoSignUpKey = $derived.by(() => {
        if (redirectTargetHref) return null;
        const ev = eventQuery?.current;
        const signupParam = page.url.searchParams.get("signup");
        if (
            ev &&
            (signupParam === "true" || signupParam === "1") &&
            (ev.signUpMode === "recommended" || ev.signUpMode === "required")
        ) {
            return `${ev.id}:${signupParam}`;
        }
        return null;
    });

    const signUpDialogOpen = $derived(
        manualSignUpOpen || (autoSignUpKey !== null && dismissedAutoSignUpKey !== autoSignUpKey),
    );

    function setSignUpDialogOpen(nextOpen: boolean, tab: "new" | "lookup" = "new") {
        if (nextOpen) {
            signUpInitialTab = tab;
        }
        manualSignUpOpen = nextOpen;
        if (!nextOpen && autoSignUpKey) {
            dismissedAutoSignUpKey = autoSignUpKey;
        }
    }

    onMount(() => {
        if (eventId) {
            recordActiveItem("events", eventId);
        }
        canShare = typeof navigator !== "undefined" && !!navigator.share;
    });

    async function handleShare(event: any) {
        try {
            await navigator.share({
                title: event.summary,
                text: event.description ? event.description.replace(/<[^>]*>/g, '').slice(0, 160) : `Event: ${event.summary}`,
                url: window.location.href,
            });
        } catch (err) {
            if (err instanceof Error && err.name !== "AbortError") {
                console.error("Error sharing:", err);
            }
        }
    }

    async function copyEventLink() {
        try {
            await navigator.clipboard.writeText(window.location.href);
            copiedLink = true;
            toast.success(m.link_copied_to_clipboard());
            setTimeout(() => {
                copiedLink = false;
            }, 2500);
        } catch (err) {
            console.error("Failed to copy link:", err);
            toast.error(m.failed_to_copy_link());
        }
    }

    // Check if event is part of a series
    function isSeriesEvent(event: any): boolean {
        return !!(
            event.seriesId ||
            event.recurringEventId ||
            (event.recurrence && event.recurrence.length > 0)
        );
    }

    let deletingSeriesId = $state<string | null>(null);

    async function handleDeleteSeries(event: any) {
        const confirmed = confirm(m.delete_series_confirm());

        if (!confirmed) return;

        deletingSeriesId = event.id;
        try {
            markLocalEntityMutation("event", [event.id, eventId]);
            await deleteEvents({ ids: [event.id], deleteSeries: true }).updates(listEvents, listEventsLive, readEvent, readEventLive);
            await goto(getLastListUrl("events", "/events"));
        } catch (err) {
            console.error("Delete series error:", err);
            alert(
                err instanceof Error
                    ? err.message
                    : "An error occurred while deleting the series",
            );
        } finally {
            deletingSeriesId = null;
        }
    }

    async function handleDeleteInstance(event: any) {
        const confirmed = confirm(m.delete_confirm({ item: m.instance() }));

        if (!confirmed) return;

        deletingSeriesId = event.id;
        try {
            markLocalEntityMutation("event", [event.id, eventId]);
            await deleteEvents({ ids: [event.id] }).updates(listEvents, listEventsLive, readEvent, readEventLive);
            await goto(getLastListUrl("events", "/events"));
        } catch (err) {
            console.error("Delete instance error:", err);
            alert(
                err instanceof Error
                    ? err.message
                    : "An error occurred while deleting",
            );
        } finally {
            deletingSeriesId = null;
        }
    }
</script>

<div
    class="container mx-auto px-4 py-4 md:py-6"
    {@attach realtimeEntitySync("event", () => eventId, () => refreshRemoteResource(eventQuery), { skipWhenLiveQuerySupported: true })}
>
    <div class="max-w-7xl mx-auto">
        {#if !eventQuery || (eventQuery.loading && !eventQuery.current) || redirectTargetHref}
            <LoadingSection message={m.loading_event_data()} />
        {:else if eventQuery.current}
            {@const event = eventQuery.current}
            {#key event.id}
                {@const hasDescription = !!(event.description && event.description.trim().length > 0)}
                {@const recurrenceRule = (Array.isArray(event.recurrence) ? event.recurrence[0] : typeof event.recurrence === "string" ? event.recurrence : null) || (event as any).seriesMaster?.recurrence?.[0] || null}
                {@const seriesRootId = getSeriesRootId(event)}
                {@const allOccurrences = isSeriesEvent(event) ? getAllSeriesOccurrences(event) : []}
                {@const hasContact = !!(event.resolvedContact && event.resolvedContact.isPublic !== false)}
                {@const canViewInternal = checkCanEdit(event)}
                {@const displayLocations = getVisibleEventLocations(event, { allowInternal: canViewInternal })}
                {@const additionalSeriesLocations = getAdditionalSeriesLocations(event, displayLocations, { allowInternal: canViewInternal })}
                {@const hasStaffNotes = !!(canViewInternal && event.internalNotes && event.internalNotes.trim().length > 0)}
                {@const displayTicketPrice = formatTicketPrice(event.ticketPrice, event.ticketPriceUnknown, { currency: event.currency || 'EUR' })}
                {@const otherContacts = ((event as any).contacts || []).filter((c: any) => {
                    const cObj = c.contact || c;
                    if (!cObj || cObj.isPublic !== true || cObj.obfuscationStatus === 'obfuscated') return false;
                    const cId = cObj.id || c.id;
                    if (event.resolvedContact?.id && cId && cId === event.resolvedContact.id) return false;
                    const cName = (cObj.displayName || `${cObj.givenName || ''} ${cObj.familyName || ''}`.trim() || cObj.company || cObj.name || '').trim().toLowerCase();
                    if (event.resolvedContact?.name && cName && cName === event.resolvedContact.name.trim().toLowerCase()) return false;
                    return true;
                })}

                <Breadcrumb feature="events" current={event.summary} />

                <div
                    class="bg-white shadow-xl rounded-2xl p-5 md:p-8 mt-4 border border-gray-100 space-y-6"
                >
                    <!-- Hero Image (if available) -->
                    {#if event.heroImage && !heroImageFailed}
                        <div class="relative w-full rounded-xl overflow-hidden bg-gray-900 border border-gray-100 shadow-xs max-h-[380px] sm:max-h-[420px]">
                            <img
                                src={event.heroImage}
                                alt={event.summary}
                                class="w-full h-56 sm:h-72 md:h-96 object-cover"
                                onerror={() => { heroImageFailed = true; }}
                            />
                        </div>
                    {/if}

                    <!-- Header with Title, Badges, and Event QR -->
                    <div
                        class="flex flex-col md:flex-row justify-between items-start gap-4 pb-2"
                    >
                        <div class="flex-1 space-y-2">
                            <div class="flex items-center gap-3 flex-wrap">
                                <h1 class="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 tracking-tight">
                                    {event.summary}
                                </h1>
                                {#if isEventFree(event.ticketPrice, event.ticketPriceUnknown)}
                                    <span
                                        class="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-full border border-emerald-200 flex items-center gap-1"
                                    >
                                        <Ticket size={12} />
                                        {m.ticket_price_free?.() || 'Free'}
                                    </span>
                                {/if}
                                {#if event.status}
                                    <span
                                        class="px-2.5 py-0.5 text-xs font-semibold rounded-full capitalize inline-flex items-center gap-1.5 {getStatusBadgeClass(
                                            event.status,
                                        )}"
                                    >
                                        <span
                                            class="w-1.5 h-1.5 rounded-full {getStatusDotClass(
                                                event.status,
                                            )}"
                                        ></span>
                                        {formatEventStatus(event.status)}
                                    </span>
                                {/if}
                                {#if event.tags && event.tags.length > 0}
                                    {#each event.tags.filter((t: any) => (t.tag ? t.tag.visibility === 'external' : t.visibility === 'external')) as tag (tag.id || tag.name)}
                                        <span
                                            class="px-2.5 py-0.5 bg-indigo-50 text-indigo-700 text-xs font-medium rounded-full border border-indigo-100 flex items-center gap-1"
                                            style={tag.color ? `background-color: ${tag.color}15; color: ${tag.color}; border-color: ${tag.color}40;` : undefined}
                                        >
                                            <TagIcon size={12} />
                                            {tag.name}
                                        </span>
                                    {/each}
                                {/if}

                            </div>
                        </div>

                        {#if event.qrCodePath}
                            <div
                                class="bg-white p-2.5 border border-gray-200 rounded-xl shadow-xs flex-shrink-0 flex flex-col items-center self-center md:self-start"
                            >
                                <img
                                    src={event.qrCodePath}
                                    alt={m.scan_to_view_event()}
                                    class="w-28 h-28 sm:w-32 sm:h-32 object-contain"
                                />
                                <p
                                    class="text-[10px] text-center text-gray-400 mt-1 uppercase tracking-wider font-bold"
                                >
                                    {m.scan_to_share()}
                                </p>
                            </div>
                        {/if}
                    </div>

                    {#if event.signUpMode === 'recommended' || event.signUpMode === 'required'}
                        {@const signUpClosed = isEventSignUpClosed(event)}
                        {@const effectiveMax = resolveEffectiveSignUpMaxParticipants(event)}
                        {@const signUpOcc = computeEventContactsHeadcount(event)}
                        {@const signUpFull = isSignUpOccupancyReached(signUpOcc, effectiveMax)}
                        {@const remainingSpots = getSignUpRemainingSpots(signUpOcc, effectiveMax)}
                        {@const formattedClosure = event.signUpMode === 'required'
                            ? formatSignUpClosureDateDisplay(event.signUpClosureDate, getLocale())
                            : ''}
                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border {signUpClosed ? 'bg-red-50/70 border-red-200' : event.signUpMode === 'required' ? 'bg-amber-50/70 border-amber-200' : 'bg-blue-50/70 border-blue-200'}">
                            <div class="space-y-1.5 min-w-0">
                                <div class="flex items-center gap-2.5 flex-wrap">
                                    <span class="px-2.5 py-0.5 text-xs font-semibold rounded-full border inline-flex items-center gap-1 {signUpClosed ? 'bg-red-100 text-red-800 border-red-300' : event.signUpMode === 'required' ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-blue-100 text-blue-800 border-blue-300'}">
                                        <UserPlus size={12} />
                                        {event.signUpMode === 'required'
                                            ? (m.sign_up_required_badge?.() || 'Registration Required')
                                            : (m.sign_up_recommended_badge?.() || 'Registration Recommended')}
                                    </span>
                                    {#if effectiveMax !== null}
                                        <span class="px-2.5 py-0.5 text-xs font-semibold rounded-full border inline-flex items-center gap-1 {signUpFull ? 'bg-red-100 text-red-800 border-red-300' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}">
                                            <Users size={12} />
                                            {signUpFull
                                                ? m.sign_up_full_closed({ current: String(signUpOcc), max: String(effectiveMax) })
                                                : m.sign_up_spots_remaining({ remaining: String(remainingSpots ?? 0), current: String(signUpOcc), max: String(effectiveMax) })}
                                        </span>
                                    {/if}
                                    {#if formattedClosure}
                                        <span class="px-2.5 py-0.5 text-xs font-medium rounded-full border inline-flex items-center gap-1 {signUpClosed ? 'bg-red-100 text-red-800 border-red-300' : 'bg-white text-amber-900 border-amber-200'}">
                                            <Calendar size={12} />
                                            {signUpClosed
                                                ? m.sign_up_closed_on({ date: formattedClosure })
                                                : m.sign_up_closes_on({ date: formattedClosure })}
                                        </span>
                                    {/if}
                                    {#if signUpClosed && !formattedClosure && !signUpFull}
                                        <span class="text-sm text-gray-700">
                                            {m.sign_up_closed_notice()}
                                        </span>
                                    {/if}
                                </div>
                            </div>
                            {#if signUpClosed}
                                <Button
                                    type="button"
                                    variant="outline"
                                    onclick={() => setSignUpDialogOpen(true, "lookup")}
                                    class="inline-flex items-center gap-2 shrink-0 border-red-300 text-red-800 hover:bg-red-100/60"
                                >
                                    <UserPlus size={16} />
                                    <span>{m.sign_up_tab_lookup()}</span>
                                </Button>
                            {:else}
                                <Button
                                    type="button"
                                    onclick={() => setSignUpDialogOpen(true, "new")}
                                    class="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white shadow-sm shrink-0"
                                >
                                    <UserPlus size={16} />
                                    <span>{m.reservations?.() || 'Reservations'}</span>
                                </Button>
                            {/if}
                        </div>
                    {/if}

                    <!-- Content Grid (Responsive & Adapting to available data) -->
                    <div class="grid grid-cols-1 {hasContact && hasDescription ? 'md:grid-cols-2 lg:grid-cols-3' : hasContact || hasDescription ? 'md:grid-cols-2' : 'grid-cols-1 max-w-2xl'} gap-6 md:gap-8 items-start">
                        
                        <!-- Contact Column (if available) -->
                        {#if hasContact && event.resolvedContact}
                            <div class="space-y-4">
                                <section>
                                    <h3
                                        class="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-2"
                                    >
                                        <Users size={15} /> {m.contact()}
                                    </h3>
                                    <div
                                        class="bg-gray-50 p-4 sm:p-5 rounded-xl relative border border-gray-100 space-y-3"
                                    >
                                        <div class="flex items-center gap-2 flex-wrap">
                                            <p class="font-bold text-gray-900 text-base">
                                                {event.resolvedContact.name}
                                            </p>
                                            {#if event.resolvedContact.roles && event.resolvedContact.roles.length > 0}
                                                <div class="flex items-center gap-1 flex-wrap">
                                                    {#each event.resolvedContact.roles as roleName (roleName)}
                                                        <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
                                                            {roleName}
                                                        </span>
                                                    {/each}
                                                </div>
                                            {:else if event.resolvedContact.role}
                                                <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
                                                    {event.resolvedContact.role}
                                                </span>
                                            {/if}
                                        </div>
                                        
                                        <div class="flex flex-col sm:flex-row gap-3 sm:gap-4 items-start">
                                            {#if event.resolvedContact.qrCodeDataUrl || event.resolvedContact.qrCodePath}
                                                <div
                                                    class="bg-white p-1.5 rounded-lg border border-gray-200 shadow-xs flex-shrink-0"
                                                >
                                                    <img
                                                        src={event.resolvedContact.qrCodeDataUrl || event.resolvedContact.qrCodePath}
                                                        alt={m.contact_qr()}
                                                        class="w-28 h-28 object-contain"
                                                    />
                                                </div>
                                            {/if}
                                            <div
                                                class="flex flex-col gap-1.5 text-sm min-w-0 flex-1"
                                            >
                                                {#if event.resolvedContact.phone}
                                                    <a
                                                        href="tel:{event.resolvedContact.phone}"
                                                        class="flex items-center gap-2 text-blue-600 hover:underline break-all text-pretty"
                                                    >
                                                        <Phone size={14} class="flex-shrink-0" />
                                                        <span>{event.resolvedContact.phone}</span>
                                                    </a>
                                                {/if}
                                                {#if event.resolvedContact.email}
                                                    <a
                                                        href="mailto:{event.resolvedContact.email}"
                                                        class="flex items-center gap-2 text-blue-600 hover:underline break-all text-pretty"
                                                    >
                                                        <Mail size={14} class="flex-shrink-0" />
                                                        <span>{event.resolvedContact.email}</span>
                                                    </a>
                                                {/if}
                                            </div>
                                        </div>

                                        <div class="pt-1">
                                            <a
                                                href={`data:text/vcard;charset=utf-8,${encodeURIComponent(`BEGIN:VCARD\nVERSION:3.0\nFN:${event.resolvedContact.name}\nEMAIL:${event.resolvedContact.email || ''}\nTEL:${event.resolvedContact.phone || ''}\nEND:VCARD`)}`}
                                                download={`${event.resolvedContact.name.replace(/[^a-z0-9]/gi, "_")}.vcf`}
                                                class="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 hover:text-gray-900 border border-gray-200 px-2.5 py-1.5 rounded-lg bg-white hover:bg-gray-50 transition-colors shadow-2xs"
                                            >
                                                <Download size={13} /> {m.save_contact()} (.vcf)
                                            </a>
                                        </div>

                                        {#if otherContacts.length > 0}
                                            <div class="mt-3 pt-3 border-t border-gray-200/70 space-y-1.5">
                                                <h4 class="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                                                    {m.feature_contacts_title?.() ?? "Contacts"}
                                                </h4>
                                                <div class="space-y-1">
                                                    {#each otherContacts as otherContact, idx (otherContact.contact?.id || otherContact.id || idx)}
                                                        {@const cObj = otherContact.contact || otherContact}
                                                        <div class="flex items-center justify-between text-xs text-gray-700">
                                                            <span class="font-medium">{cObj.displayName || `${cObj.givenName || ''} ${cObj.familyName || ''}`.trim() || cObj.company || cObj.name}</span>
                                                            {#if cObj.roles && cObj.roles.length > 0}
                                                                <div class="flex items-center gap-1">
                                                                    {#each cObj.roles as role (role.id || role.name || role)}
                                                                        <span class="px-1.5 py-0.2 rounded text-[10px] bg-gray-100 text-gray-600 font-medium">
                                                                            {role.name || role}
                                                                        </span>
                                                                    {/each}
                                                                </div>
                                                            {/if}
                                                        </div>
                                                    {/each}
                                                </div>
                                            </div>
                                        {/if}
                                    </div>
                                </section>
                            </div>
                        {/if}

                        <!-- Description Column (if available) -->
                        {#if hasDescription}
                            <div class="space-y-4">
                                <section>
                                    <h3
                                        class="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-2"
                                    >
                                        <Info size={15} /> {m.about_this_event()}
                                    </h3>
                                    <div
                                        class="prose max-w-none text-gray-700 leading-relaxed whitespace-pre-wrap bg-gray-50 p-4 sm:p-5 rounded-xl border border-gray-100"
                                    >
                                        {@html event.description}
                                    </div>
                                </section>
                            </div>
                        {/if}

                        <!-- Event Details Column -->
                        <div class="space-y-4">
                            <section>
                                <h3
                                    class="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-2"
                                >
                                    <Calendar size={15} /> {m.key_details()}
                                </h3>
                                <ul class="space-y-3.5 bg-gray-50 p-4 sm:p-5 rounded-xl border border-gray-100 text-sm">
                                    <!-- Date & Time -->
                                    <li
                                        class="flex items-start gap-3 text-gray-700"
                                    >
                                        <Calendar
                                            size={18}
                                            class="text-blue-500 flex-shrink-0 mt-0.5"
                                        />
                                        <div>
                                            <span class="font-medium text-gray-900 block">
                                                {event.isAllDay &&
                                                event.startDateTime
                                                    ? formatDate(
                                                          event.startDateTime,
                                                      )
                                                    : event.startDateTime && event.endDateTime
                                                      ? m.event_date_from_time({
                                                            date: formatDate(event.startDateTime),
                                                            time: formatTime(event.startDateTime),
                                                        })
                                                      : event.startDateTime
                                                        ? m.event_date_at_time({
                                                              date: formatDate(event.startDateTime),
                                                              time: formatTime(event.startDateTime),
                                                          })
                                                        : ""}
                                            </span>
                                            {#if event.endDateTime && event.startDateTime && new Date(event.startDateTime).toDateString() !== new Date(event.endDateTime).toDateString()}
                                                <span
                                                    class="text-xs text-gray-500 block mt-0.5"
                                                >
                                                    {m.to()} {event.isAllDay
                                                        ? formatDate(
                                                              event.endDateTime,
                                                          )
                                                        : m.event_date_at_time({
                                                              date: formatDate(event.endDateTime),
                                                              time: formatTime(event.endDateTime),
                                                          })}
                                                </span>
                                            {:else if event.endDateTime && !event.isAllDay}
                                                <span
                                                    class="text-xs text-gray-500 block mt-0.5"
                                                >
                                                    {m.until()} {formatTime(
                                                        event.endDateTime,
                                                    )}
                                                </span>
                                            {/if}


                                            {#if recurrenceRule || isSeriesEvent(event)}
                                                <div class="mt-3 pt-3 border-t border-gray-200/70 space-y-2.5">
                                                    <div class="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-900 bg-indigo-100/90 px-2.5 py-1 rounded-md border border-indigo-200/80">
                                                        <RefreshCw size={13} class="text-indigo-600 flex-shrink-0" />
                                                        <span>{recurrenceRule ? formatRecurrenceText(recurrenceRule, { dtstart: event.startDateTime }) : m.series_badge()}</span>
                                                    </div>

                                                    {#if allOccurrences.length > 0}
                                                        <div class="space-y-1.5">
                                                            <div class="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                                                                <Calendar size={12} class="text-indigo-500" />
                                                                <span>{m.all_instances_count?.({ count: allOccurrences.length }) ?? `${allOccurrences.length} ${m.instances()}`}</span>
                                                            </div>
                                                            <div class="flex flex-wrap items-center gap-1.5 max-h-52 overflow-y-auto pr-1 py-0.5">
                                                                {#each allOccurrences as inst (inst.id || inst.startDateTime)}
                                                                    {@const isCurrent = inst.id === event.id || (Boolean(event.recurringEventId) && !!inst.startDateTime && !!event.startDateTime && new Date(inst.startDateTime).getTime() === new Date(event.startDateTime).getTime())}
                                                                    {@const instLocationNames = getEventLocationNames(inst, { allowInternal: canViewInternal })}
                                                                    <a
                                                                        href={getOccurrenceViewHref(inst.id, seriesRootId)}
                                                                        {@attach (node) => { if (isCurrent) node.scrollIntoView({ block: "nearest" }); }}
                                                                        title={`${formatFullDate(inst.startDateTime)}${inst.status === 'cancelled' ? ` – ${m.cancelled()}` : inst.status === 'tentative' ? ` – ${m.tentative()}` : ''}${instLocationNames.length > 0 ? ` • ${instLocationNames.join(', ')}` : ''}`}
                                                                        class="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold tracking-tight transition-all shadow-2xs {inst.status === 'cancelled'
                                                                            ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                                                            : inst.status === 'tentative'
                                                                              ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                                                                              : isCurrent
                                                                                ? 'bg-indigo-600 text-white ring-2 ring-indigo-600/30'
                                                                                : 'bg-slate-800 text-white hover:bg-slate-700'}"
                                                                    >
                                                                        <span class="{inst.status === 'cancelled' ? 'line-through opacity-75' : isCurrent ? 'text-indigo-100 font-medium' : 'text-slate-300 font-medium'}">
                                                                            {formatDateWeekday(inst.startDateTime)}
                                                                        </span>
                                                                        <span class="{inst.status === 'cancelled' ? 'line-through opacity-75' : ''}">
                                                                            {formatDateDay(inst.startDateTime)} {formatDateMonth(inst.startDateTime)}
                                                                        </span>
                                                                        {#if inst.status === 'cancelled'}
                                                                            <span class="bg-red-600 text-white text-[9px] font-black px-1 py-0.2 rounded uppercase ml-0.5">{m.cancelled()}</span>
                                                                        {:else if inst.status === 'tentative'}
                                                                            <span class="bg-amber-500 text-white text-[9px] font-black px-1 py-0.2 rounded uppercase ml-0.5">{m.tentative()}</span>
                                                                        {/if}
                                                                    </a>
                                                                {/each}
                                                            </div>
                                                        </div>
                                                    {/if}
                                                </div>
                                            {/if}
                                        </div>
                                    </li>

                                    <!-- Locations -->
                                    {#if displayLocations.length > 0}
                                        {#each displayLocations as loc (loc.id || loc.name)}
                                            <li
                                                class="flex items-start gap-3 text-gray-700"
                                            >
                                                <MapPin
                                                    size={18}
                                                    class="text-red-500 flex-shrink-0 mt-0.5"
                                                />
                                                <div class="min-w-0 flex-1">
                                                    <div class="flex items-center gap-1.5 flex-wrap">
                                                        <a
                                                            href="https://www.google.com/maps/search/?api=1&query={encodeURIComponent(
                                                                `${loc.name} ${loc.street || ''} ${loc.houseNumber || ''} ${loc.zip || ''} ${loc.city || ''}`,
                                                            )}"
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            class="hover:underline text-blue-600 font-medium inline-flex items-center gap-1"
                                                        >
                                                            <span>{loc.name}</span>
                                                            <ExternalLink size={12} class="opacity-60" />
                                                        </a>
                                                        {#if canViewInternal && loc.isPublic === false}
                                                            <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                                                <Lock size={10} />
                                                                {m.private_label()}
                                                            </span>
                                                        {/if}
                                                    </div>
                                                    {#if loc.street || loc.city}
                                                        <div
                                                            class="text-xs text-gray-500 mt-0.5"
                                                        >
                                                            {loc.street || ''}
                                                            {loc.houseNumber || ''}{#if loc.street && loc.city}, {/if}{loc.zip || ''}
                                                            {loc.city || ''}
                                                        </div>
                                                    {/if}
                                                </div>
                                            </li>
                                        {/each}
                                    {/if}

                                    {#if additionalSeriesLocations.length > 0}
                                        <li class="pt-2.5 border-t border-gray-200/70 space-y-2.5">
                                            <div class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                                                {m.other_series_locations()}
                                            </div>
                                            <ul class="space-y-2">
                                                {#each additionalSeriesLocations as group (group.location.id || group.location.name)}
                                                    {@const loc = group.location}
                                                    <li class="flex items-start gap-2.5 text-gray-700">
                                                        <MapPin
                                                            size={16}
                                                            class="text-slate-400 flex-shrink-0 mt-0.5"
                                                        />
                                                        <div class="min-w-0 flex-1 space-y-1">
                                                            <div class="flex items-center gap-1.5 flex-wrap">
                                                                <a
                                                                    href="https://www.google.com/maps/search/?api=1&query={encodeURIComponent(
                                                                        `${loc.name} ${loc.street || ''} ${loc.houseNumber || ''} ${loc.zip || ''} ${loc.city || ''}`,
                                                                    )}"
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    class="hover:underline text-blue-600 font-medium inline-flex items-center gap-1 text-xs sm:text-sm"
                                                                >
                                                                    <span>{loc.name}</span>
                                                                    <ExternalLink size={11} class="opacity-60" />
                                                                </a>
                                                                {#if canViewInternal && loc.isPublic === false}
                                                                    <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                                                        <Lock size={10} />
                                                                        {m.private_label()}
                                                                    </span>
                                                                {/if}
                                                            </div>
                                                            {#if loc.street || loc.city}
                                                                <div class="text-xs text-gray-500">
                                                                    {loc.street || ''}
                                                                    {loc.houseNumber || ''}{#if loc.street && loc.city}, {/if}{loc.zip || ''}
                                                                    {loc.city || ''}
                                                                </div>
                                                            {/if}
                                                            {#if group.occurrences.length > 0}
                                                                <div class="flex flex-wrap items-center gap-1 pt-0.5">
                                                                    {#each group.occurrences as occ (occ.id)}
                                                                        {#if occ.startDateTime}
                                                                            <a
                                                                                href={getOccurrenceViewHref(occ.id, seriesRootId)}
                                                                                title={formatFullDate(occ.startDateTime)}
                                                                                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold border border-slate-200 transition-colors"
                                                                            >
                                                                                <span>{formatDateWeekday(occ.startDateTime)}</span>
                                                                                <span>{formatDateDay(occ.startDateTime)} {formatDateMonth(occ.startDateTime)}</span>
                                                                            </a>
                                                                        {/if}
                                                                    {/each}
                                                                </div>
                                                            {/if}
                                                        </div>
                                                    </li>
                                                {/each}
                                            </ul>
                                        </li>
                                    {/if}

                                    <!-- Room Badges -->
                                    {#if getEventRooms(event).length > 0}
                                        <li class="flex items-center gap-1.5 pl-7 flex-wrap">
                                            {#each getEventRooms(event) as roomName (roomName)}
                                                <span
                                                    class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200"
                                                >
                                                    <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
                                                    {roomName}
                                                </span>
                                            {/each}
                                        </li>
                                    {/if}

                                    <!-- Category -->
                                    {#if event.categoryBerlinDotDe}
                                        <li
                                            class="flex items-center gap-3 text-gray-700"
                                        >
                                            <TagIcon
                                                size={18}
                                                class="text-purple-500 flex-shrink-0"
                                            />
                                            <span class="font-medium"
                                                >{event.categoryBerlinDotDe}</span
                                            >
                                        </li>
                                    {/if}

                                    <!-- Ticket Price -->
                                    {#if displayTicketPrice}
                                        <li
                                            class="flex items-center gap-3 text-gray-700"
                                        >
                                            <Ticket

                                                size={18}
                                                class="text-green-600 flex-shrink-0"
                                            />
                                            <span class="font-medium">{displayTicketPrice}</span>
                                        </li>
                                    {/if}
                                </ul>
                            </section>

                            <!-- Staff Internal Notes (if present & user authorized) -->
                            {#if hasStaffNotes}
                                <section>
                                    <h3
                                        class="text-xs font-bold text-amber-600 uppercase tracking-wider mb-2 flex items-center gap-1.5"
                                    >
                                        <Lock size={13} /> {m.internal_notes()} <span class="text-gray-400 font-normal">({m.staff_only()})</span>
                                    </h3>
                                    <div class="prose prose-sm prose-amber max-w-none bg-amber-50/70 p-3.5 rounded-xl border border-amber-200 text-amber-900 leading-relaxed">
                                        {@html event.internalNotes}
                                    </div>
                                </section>
                            {/if}
                        </div>

                    </div>

                    <!-- Actions Toolbar (Unified, No Duplication) -->
                    {#if checkCanEdit(event) && event.prices && event.prices.length > 0}
                        <EventSalesWorkflowSection
                            eventId={event.id}
                            eventSummary={event.summary}
                            participantsCount={Math.max(1, Number(event.participantsCount) || 1)}
                            eventCurrency={event.currency || "EUR"}
                            hasPrices={true}
                        />
                    {/if}
                    <div class="flex flex-wrap items-center justify-between gap-3 pt-5 md:pt-6 border-t border-gray-100 mt-6">
                        <div class="flex flex-wrap items-center gap-3">
                            {#if event.signUpMode === 'recommended' || event.signUpMode === 'required'}
                                {@const toolbarSignUpClosed = isEventSignUpClosed(event)}
                                {#if toolbarSignUpClosed}
                                    <Button
                                        type="button"
                                        variant="outline"
                                        class="flex items-center gap-2 border-red-300 text-red-800 hover:bg-red-50"
                                        onclick={() => setSignUpDialogOpen(true, "lookup")}
                                    >
                                        <UserPlus size={16} />
                                        {m.sign_up_tab_lookup()}
                                    </Button>
                                {:else}
                                    <Button
                                        type="button"
                                        variant="default"
                                        class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white"
                                        onclick={() => setSignUpDialogOpen(true, "new")}
                                    >
                                        <UserPlus size={16} />
                                        {m.reservations?.() || 'Reservations'}
                                    </Button>
                                {/if}
                            {/if}

                            {#if event.iCalPath}
                                <Button
                                    href={event.iCalPath}
                                    download={`${event.summary.replace(/[^a-z0-9]/gi, "_").toLowerCase()}.ics`}
                                    class="flex items-center gap-2"
                                    variant="outline"
                                >
                                    <Download size={16} /> {m.add_to_calendar()}
                                </Button>
                            {/if}

                            {#if canShare}
                                <Button
                                    variant="outline"
                                    class="flex items-center gap-2"
                                    onclick={() => handleShare(event)}
                                >
                                    <Share2 size={16} /> {m.share()}
                                </Button>
                            {/if}

                            {#if event.prices && event.prices.length > 0}
                                <Button
                                    variant="outline"
                                    class="flex items-center gap-2 text-violet-700 border-violet-200 hover:bg-violet-50"
                                    onclick={() => (pricesDialogOpen = true)}
                                >
                                    <Receipt size={16} class="text-violet-600" />
                                    {m.prices?.() || 'Prices'}
                                </Button>
                            {/if}

                            <Button
                                variant="outline"
                                class="flex items-center gap-2"
                                onclick={copyEventLink}
                            >
                                {#if copiedLink}
                                    <Check size={16} class="text-emerald-600" />
                                {:else}
                                    <Copy size={16} />
                                {/if}
                                {copiedLink ? m.link_copied() : m.copy_link()}
                            </Button>
                        </div>

                        {#if checkCanEdit(event)}
                            <div class="flex items-center gap-3">
                                {#if isSeriesEvent(event)}
                                    <!-- Edit dropdown for series events -->
                                    <DropdownMenu.Root>
                                        <DropdownMenu.Trigger>
                                            <Button
                                                variant="default"
                                                class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700"
                                            >
                                                <Pencil size={16} /> {m.edit()}
                                                <ChevronDown size={15} />
                                            </Button>
                                        </DropdownMenu.Trigger>
                                        <DropdownMenu.Content align="end">
                                            <DropdownMenu.Item
                                                onclick={() =>
                                                    goto(`/events/${event.id}`)}
                                            >
                                                <Pencil size={15} class="mr-2" /> {m.edit_instance()}
                                            </DropdownMenu.Item>
                                            <DropdownMenu.Item
                                                onclick={() =>
                                                    goto(
                                                        `/events/${event.id}?editSeries=true`,
                                                    )}
                                            >
                                                <RefreshCw size={15} class="mr-2" />
                                                {m.edit_series()}
                                            </DropdownMenu.Item>
                                        </DropdownMenu.Content>
                                    </DropdownMenu.Root>

                                    <!-- Delete dropdown for series events -->
                                    <DropdownMenu.Root>
                                        <DropdownMenu.Trigger>
                                            <Button
                                                variant="outline"
                                                class="flex items-center gap-2 text-red-600 border-red-200 hover:bg-red-50"
                                                disabled={deletingSeriesId ===
                                                    event.id}
                                            >
                                                {#if deletingSeriesId === event.id}
                                                    <RefreshCw
                                                        size={16}
                                                        class="animate-spin"
                                                    /> {m.deleting()}
                                                {:else}
                                                    <Trash2 size={16} /> {m.delete()}
                                                    <ChevronDown size={15} />
                                                {/if}
                                            </Button>
                                        </DropdownMenu.Trigger>
                                        <DropdownMenu.Content align="end">
                                            <DropdownMenu.Item
                                                onclick={() =>
                                                    handleDeleteInstance(event)}
                                            >
                                                <Trash2 size={15} class="mr-2" /> {m.delete_instance()}
                                            </DropdownMenu.Item>
                                            <DropdownMenu.Item
                                                class="text-red-600"
                                                onclick={() =>
                                                    handleDeleteSeries(event)}
                                            >
                                                <Trash2 size={15} class="mr-2" /> {m.delete_series()}
                                            </DropdownMenu.Item>
                                        </DropdownMenu.Content>
                                    </DropdownMenu.Root>
                                {:else}
                                    <!-- Simple buttons for non-series events -->
                                    <Button
                                        variant="default"
                                        class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700"
                                        onclick={() => goto(`/events/${event.id}`)}
                                    >
                                        <Pencil size={16} /> {m.edit_event()}
                                    </Button>
                                {/if}
                            </div>
                        {/if}
                    </div>
                </div>

                <!-- Prices & Price List Dialog -->
                <EventSignUpDialog
                    bind:open={() => signUpDialogOpen, setSignUpDialogOpen}
                    eventId={event.id}
                    eventSummary={event.summary}
                    startDateTime={event.startDateTime ?? null}
                    signUpMode={event.signUpMode || "off"}
                    signUpClosureDate={event.signUpClosureDate ?? null}
                    signUpLimitEnabled={Boolean(event.signUpLimitEnabled)}
                    signUpMaxParticipants={event.signUpMaxParticipants ?? null}
                    signUpOccupancy={event.signUpOccupancy ?? null}
                    contacts={event.contacts ?? []}
                    initialTab={signUpInitialTab}
                    resolvedSignUpContact={event.resolvedSignUpContact ?? null}
                    locations={displayLocations}
                    occurrences={allOccurrences}
                    onSuccess={(submittedEventId?: string) => {
                        if (submittedEventId && submittedEventId !== event.id) {
                            void goto(getOccurrenceViewHref(submittedEventId, seriesRootId), { replace: true, reset: false });
                            return;
                        }
                        if (!preferLiveQuery()) void refreshRemoteResource(eventQuery);
                    }}
                />
                {#if event.prices && event.prices.length > 0}
                    <Dialog.Root bind:open={pricesDialogOpen}>
                        <Dialog.Content class="max-w-3xl max-h-[90vh] overflow-y-auto">
                            <Dialog.Header>
                                <Dialog.Title class="text-xl font-bold text-gray-900">
                                    {m.price_list()}
                                </Dialog.Title>
                                <Dialog.Description class="text-sm text-gray-500">
                                    {event.summary}
                                </Dialog.Description>
                            </Dialog.Header>

                            <div class="py-2">
                                <PriceListView prices={event.prices} />
                            </div>

                            <Dialog.Footer class="print:hidden">
                                {#if checkCanEdit(event)}
                                    <Button
                                        variant="outline"
                                        href={`/events/${event.id}/price-menu`}
                                        class="flex items-center gap-2"
                                    >
                                        <Printer size={16} />
                                        {m.price_menu_open()}
                                    </Button>
                                {/if}
                                <Button variant="outline" onclick={() => (pricesDialogOpen = false)}>
                                    {m.close()}
                                </Button>
                            </Dialog.Footer>
                        </Dialog.Content>
                    </Dialog.Root>
                {/if}
                {/key}
            {:else if eventQuery.current === null}
                <ErrorSection
                    headline={m.event_not_found()}
                    message={m.event_not_found_message()}
                    href={getLastListUrl("events", "/events")}
                    button={m.back_to_events()}
                />
            {:else if eventQuery.error}
                <ErrorSection
                    headline={m.error()}
                    message={eventQuery.error?.message || m.failed_to_load_event()}
                    href={getLastListUrl("events", "/events")}
                    button={m.back_to_events()}
                />
            {/if}
    </div>
</div>
