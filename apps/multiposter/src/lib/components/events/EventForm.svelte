<script lang="ts">
    import { LoadingSection, ErrorSection } from "@ac/ui";
    import * as m from "#lib/paraglide/messages.js";
    import {
        type Event,
        type Tag,
        createTagSchema,
        updateTagSchema,
        SUPPORTED_CURRENCIES,
        formatCurrency,
        getCurrencySymbol,
    } from "@ac/validations";

    import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
    import SyncCheckboxBlock from "#lib/components/sync/SyncCheckboxBlock.svelte";
    import EventSalesWorkflowSection from "#lib/components/events/EventSalesWorkflowSection.svelte";
    import { toast } from "svelte-sonner";
    import { Button } from "#lib/components/ui/button/index.js";
    import {
        EntityManager,
        TagManager,
        ContactManager,
        LocationForm,
        translateIssue,
        matchContactSearch,
        useFormValidationFeedback,
        markLocalEntityMutation,
    } from "@ac/ui";
    import { listEvents, listEventsLive } from "../../../routes/events/list.remote";
    import { readEvent, readEventLive } from "../../../routes/events/[id]/read.remote";
    import { listResourcesWithHierarchy } from "../../../routes/resources/list-with-hierarchy.remote";
    import type { ResourceWithHierarchy } from "../../../routes/resources/list-with-hierarchy.remote";
    import ResourceForm from "#lib/components/resources/ResourceForm.svelte";
    import { createResource } from "../../../routes/resources/new/create.remote";
    import { updateResource } from "../../../routes/resources/[id]/update.remote";
    import { readResource } from "../../../routes/resources/[id]/read.remote";
    import { deleteResource as deleteResourceRemote } from "../../../routes/resources/[id]/delete.remote";
    import { listResources } from "../../../routes/resources/list.remote";
    import {
        createResourceSchema,
        updateResourceSchema,
    } from "#lib/validations/resources.js";
    import { listLocations } from "../../../routes/locations/list.remote";
    import { type Location } from "@ac/validations";

    import ContactForm from "#lib/components/contacts/ContactForm.svelte";
    import { onMount, type Snippet, untrack } from "svelte";
    import { listContacts } from "../../../routes/contacts/list.remote";
    import { type Contact } from "@ac/validations";
    import { TagForm } from "@ac/ui";
    import { readTag } from "../../../routes/tags/[id]/read.remote";
    import {
        listTagCategories as listTagCategoriesRemote,
        createTagCategoryCommand,
        updateTagCategoryCommand,
        deleteTagCategoryAction,
    } from "../../../routes/tags/categories.remote";
    import {
        addAssociation,
        removeAssociation,
        fetchEntityContacts,
        updateAssociationStatus as updateAssociationStatusRemote,
        updateAssociationPartySize as updateAssociationPartySizeRemote,
        updateContactRoles,
    } from "../../../routes/contacts/associate.remote";
    import { createContact } from "../../../routes/contacts/new/create.remote";
    import { updateContact } from "../../../routes/contacts/[id]/update.remote";
    import { readContact } from "../../../routes/contacts/[id]/read.remote";
    import { deleteContact } from "../../../routes/contacts/[id]/delete.remote";
    import { createContactSchema, updateContactSchema } from "@ac/validations";
    import { createLocation } from "../../../routes/locations/new/create.remote";
    import { updateLocation } from "../../../routes/locations/[id]/update.remote";
    import { readLocation } from "../../../routes/locations/[id]/read.remote";
    import { deleteLocation } from "../../../routes/locations/[id]/delete.remote";
    import {
        createLocationSchema,
        updateLocationSchema,
    } from "@ac/validations";
    import {
        addLocationAssociation,
        removeLocationAssociation,
        fetchEntityLocations,
    } from "../../../routes/locations/associate.remote";
    import {
        addResourceAssociation,
        removeResourceAssociation,
        fetchEntityResources,
    } from "../../../routes/resources/associate.remote";
    import {
        getResourceFilterGroups,
        getLocationFilterGroups,
        getContactFilterGroups,
    } from "#lib/filters/index.js";
    import RichTextEditor from "#lib/components/cms/RichTextEditor.svelte";
    import ImageUploader from "#lib/components/cms/ImageUploader.svelte";
    import RecurrenceDialog from "#lib/components/events/RecurrenceDialog.svelte";
    import SeriesModeSelector from "#lib/components/events/SeriesModeSelector.svelte";
    import EventRoleManagerModal from "#lib/components/events/EventRoleManagerModal.svelte";
    import EventContactRoleSelector from "#lib/components/events/EventContactRoleSelector.svelte";
    import { listEventRoles } from "../../../routes/event-roles/list.remote.js";
    import type { EventRole } from "@ac/validations";
    import { formatRecurrenceText } from "#lib/utils/format-recurrence.js";
    import {
        isSeriesItem,
        isVirtualInstanceId,
        parseVirtualInstanceId,
    } from "#lib/utils/event-series.js";
    import {
        DEFAULT_SIGN_UP_CLOSURE_TIME,
        combineSignUpClosureDateTime,
        extractSignUpClosureParts,
        findDefaultKontaktContact,
        normalizeSignUpRecurrence,
        parseBoolFlag,
        parsePositiveCapacity,
        resolveDefaultSignUpCapacity,
    } from "#lib/utils/event-signup.js";
    import {
        applyManualTotalParticipants,
        computeInitialBaseline,
        extractContactParticipantState,
        normalizeParticipationStatus,
        normalizePartySize,
        sumContactsHeadcount,
    } from "#lib/utils/participants.js";
    import {
        RefreshCw,
        CalendarClock,
        Calendar,
        Clock,
        RotateCcw,
        User,
        Users,
        Plus,
        Minus,
        MapPin,
        Tag as TagIcon,
        Database,
        Loader2,
        ExternalLink,
        Utensils,
        Receipt,
        Calculator,
        Printer,
        Globe,
        X,
    } from "@lucide/svelte";
    import { listTags as listTagsRemote } from "../../../routes/tags/list.remote";
    import { createTag as createTagRemote } from "../../../routes/tags/new/create.remote";
    import { updateTag as updateTagRemote } from "../../../routes/tags/[id]/update.remote";
    import { deleteTag as deleteTagRemote } from "../../../routes/tags/[id]/delete.remote";
    import { listPrices } from "../../../routes/prices/list.remote";
    import {
        addPriceAssociation,
        removePriceAssociation,
        fetchEntityPrices,
    } from "../../../routes/prices/associate.remote";
    import { createPrice } from "../../../routes/prices/new/create.remote";
    import { updatePrice } from "../../../routes/prices/[id]/update.remote";
    import { readPrice } from "../../../routes/prices/[id]/read.remote";
    import { deletePrices } from "../../../routes/prices/[id]/delete.remote";
    import { createPriceSchema, updatePriceSchema } from "@ac/validations";
    import PriceForm from "#lib/components/prices/PriceForm.svelte";
    import PriceItemsSectionList from "#lib/components/prices/PriceItemsSectionList.svelte";
    import * as v from "valibot";
    import {
        FieldCollaboratorBadge,
        type CollaborationRoom,
    } from "#lib/client/collaboration/index.js";

    let {
        remoteFunction,
        validationSchema,
        isUpdating = false,
        initialData = null,
        collab = null,
    }: {
        remoteFunction: any;
        validationSchema: any;
        isUpdating?: boolean;
        initialData?: Event | null;
        collab?: CollaborationRoom | null;
    } = $props();

    const rf = $derived((remoteFunction as any).preflight(validationSchema));
    const type = "event";
    const locationsQuery = listLocations();
    const resourcesQuery = listResources();
    const availableLocations = $derived(locationsQuery.current?.data ?? []);
    const availableResources = $derived(resourcesQuery.current?.data ?? []);

    function getCollaboratorStyle(fieldName: string) {
        const peer = collab?.getFieldCollaborator(fieldName);
        if (!peer) return undefined;
        return `border-color: ${peer.color.border}; box-shadow: 0 0 0 2px ${peer.color.ring};`;
    }

    function getCollaboratorOutlineStyle(fieldName: string) {
        const peer = collab?.getFieldCollaborator(fieldName);
        if (!peer) return undefined;
        return `outline: 2px solid ${peer.color.border}; box-shadow: 0 0 0 3px ${peer.color.ring};`;
    }
    const BERLIN_DE_CATEGORIES = [
        "Ausstellung",
        "Berliner BÃ¼hnen",
        "Bildung",
        "Feste",
        "Freizeit",
        "Kinder",
        "Kino",
        "Klassik",
        "Konzerte",
        "Literatur",
        "Messen",
        "Party",
        "Rund ums Haus",
        "Sport",
        "Sonstiges",
    ];

    function parseDateTime(
        dt: string | null | undefined,
        timeZone?: string | null,
    ) {
        if (!dt) return { date: "", time: "" };
        try {
            const d = new Date(dt);
            if (isNaN(d.getTime())) return { date: "", time: "" };
            const tz = timeZone || browserTimezone;
            if (tz) {
                try {
                    const formatter = new Intl.DateTimeFormat("en-CA", {
                        timeZone: tz,
                        year: "numeric",
                        month: "2-digit",
                        day: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                    });
                    const parts = formatter.formatToParts(d);
                    const getPart = (type: string) =>
                        parts.find((p) => p.type === type)?.value || "";
                    const year = getPart("year");
                    const month = getPart("month");
                    const day = getPart("day");
                    let hours = getPart("hour");
                    if (hours === "24") hours = "00";
                    const minutes = getPart("minute");
                    if (year && month && day && hours && minutes) {
                        return {
                            date: `${year}-${month}-${day}`,
                            time: `${hours}:${minutes}`,
                        };
                    }
                } catch {
                    // Fallback to local
                }
            }
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, "0");
            const day = String(d.getDate()).padStart(2, "0");
            const hours = String(d.getHours()).padStart(2, "0");
            const minutes = String(d.getMinutes()).padStart(2, "0");
            return {
                date: `${year}-${month}-${day}`,
                time: `${hours}:${minutes}`,
            };
        } catch {
            return { date: "", time: "" };
        }
    }

    function getLocalNow() {
        const d = new Date();
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        const hours = String(d.getHours()).padStart(2, "0");
        const minutes = String(d.getMinutes()).padStart(2, "0");
        return { date: `${year}-${month}-${day}`, time: `${hours}:${minutes}` };
    }

    function getInitialEndDateTime(
        startParsed: any,
        endParsed: any,
        localNow: any,
    ) {
        if (endParsed.date)
            return { date: endParsed.date, time: endParsed.time || "" };

        const startDate = startParsed.date || localNow.date;
        const startTime = startParsed.time || localNow.time;
        const start = new Date(`${startDate}T${startTime}:00`);
        if (isNaN(start.getTime())) return { date: "", time: "" };

        const end = new Date(start.getTime() + 60 * 60000);
        const year = end.getFullYear();
        const month = String(end.getMonth() + 1).padStart(2, "0");
        const day = String(end.getDate()).padStart(2, "0");
        const hours = String(end.getHours()).padStart(2, "0");
        const minutes = String(end.getMinutes()).padStart(2, "0");

        return { date: `${year}-${month}-${day}`, time: `${hours}:${minutes}` };
    }

    const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const startParsed = $derived(
        parseDateTime(initialData?.startDateTime, initialData?.startTimeZone),
    );
    const endParsed = $derived(
        parseDateTime(
            initialData?.endDateTime,
            initialData?.endTimeZone || initialData?.startTimeZone,
        ),
    );
    const localNow = getLocalNow();
    const initialEnd = $derived(
        getInitialEndDateTime(startParsed, endParsed, localNow),
    );

    useFormValidationFeedback(() => rf, {
        message: () => m.please_fix_validation(),
    });

    let currentTagNames = $state<string[]>(
        untrack(() => (initialData?.tags || []).map((t: any) => t.name).filter(Boolean)),
    );

    let showRecurrenceDialog = $state(false);

    const tagCategoriesQuery = $derived(
        listTagCategoriesRemote({ limit: 100 }),
    );
    const availableTagCategories = $derived(
        tagCategoriesQuery.current?.data ?? [],
    );

    // Date/Time handling
    const timezones = Intl.supportedValuesOf
        ? Intl.supportedValuesOf("timeZone")
        : [];

    // svelte-ignore state_referenced_locally
    let showEndDate = $state(
        Boolean(
            startParsed.date &&
                endParsed.date &&
                startParsed.date !== endParsed.date,
        ),
    );

    // svelte-ignore state_referenced_locally
    let showStartTimeZone = $state(
        Boolean(
            initialData?.startTimeZone &&
                initialData.startTimeZone !== browserTimezone,
        ),
    );

    // svelte-ignore state_referenced_locally
    let showEndTimeZone = $state(
        Boolean(
            initialData?.endTimeZone &&
                initialData.endTimeZone !== browserTimezone &&
                initialData.endTimeZone !==
                    (initialData.startTimeZone || browserTimezone),
        ),
    );

    function enableEndDate() {
        showEndDate = true;
        const currentStartDate =
            rf.fields.startDate.value() || startParsed.date || localNow.date;
        if (!rf.fields.endDate.value()) {
            rf.fields.endDate.set(currentStartDate);
        }
    }

    function disableEndDate() {
        showEndDate = false;
        const currentStartDate =
            rf.fields.startDate.value() || startParsed.date || localNow.date;
        rf.fields.endDate.set(currentStartDate);
    }

    // svelte-ignore state_referenced_locally
    let showPrepTime = $state(
        Boolean(initialData?.prepMinutes && initialData.prepMinutes > 0),
    );

    // svelte-ignore state_referenced_locally
    let showTeardownTime = $state(
        Boolean(
            initialData?.teardownMinutes && initialData.teardownMinutes > 0,
        ),
    );

    function enablePrepTime() {
        showPrepTime = true;
        if (!rf.fields.prepMinutes.value()) {
            rf.fields.prepMinutes.set(15);
        }
    }

    function disablePrepTime() {
        showPrepTime = false;
        rf.fields.prepMinutes.set(0);
    }

    function enableTeardownTime() {
        showTeardownTime = true;
        if (!rf.fields.teardownMinutes.value()) {
            rf.fields.teardownMinutes.set(15);
        }
    }

    function disableTeardownTime() {
        showTeardownTime = false;
        rf.fields.teardownMinutes.set(0);
    }

    const effectivePrepStartTimeText = $derived.by(() => {
        if (!showPrepTime) return null;
        const prep = Number(rf.fields.prepMinutes?.value?.()) || 0;
        if (!prep || prep <= 0) return null;
        if (isAllDay) return null;
        const sTime = currentStartTimeVal;
        if (!sTime) return null;
        const [h, min] = sTime.split(":").map(Number);
        if (isNaN(h) || isNaN(min)) return null;
        const totalMinutes = h * 60 + min - prep;
        const effH = Math.floor((((totalMinutes % 1440) + 1440) % 1440) / 60);
        const effMin = ((totalMinutes % 60) + 60) % 60;
        return `${String(effH).padStart(2, "0")}:${String(effMin).padStart(2, "0")} Uhr (${m.prep_padding()})`;
    });

    const effectiveTeardownEndTimeText = $derived.by(() => {
        if (!showTeardownTime) return null;
        const teardown = Number(rf.fields.teardownMinutes?.value?.()) || 0;
        if (!teardown || teardown <= 0) return null;
        if (isAllDay) return null;
        const eTime = currentEndTimeVal;
        if (!eTime) return null;
        const [h, min] = eTime.split(":").map(Number);
        if (isNaN(h) || isNaN(min)) return null;
        const totalMinutes = h * 60 + min + teardown;
        const effH = Math.floor((((totalMinutes % 1440) + 1440) % 1440) / 60);
        const effMin = ((totalMinutes % 60) + 60) % 60;
        return `${String(effH).padStart(2, "0")}:${String(effMin).padStart(2, "0")} Uhr (${m.teardown_padding()})`;
    });

    function handleStartTimeZoneChange(e: globalThis.Event) {
        const val = (e.target as HTMLInputElement).value;
        if (
            !showEndTimeZone &&
            (!initialData?.endTimeZone ||
                initialData.endTimeZone === initialData.startTimeZone)
        ) {
            rf.fields.endTimeZone.set(val);
        }
    }

    function updateEndDateTime(e: globalThis.Event, isDate: boolean) {
        const target = e.target as HTMLInputElement;
        const newVal = target.value;
        const currentStartDate =
            rf.fields.startDate.value() || startParsed.date || localNow.date;
        const currentStartTime =
            rf.fields.startTime.value() || startParsed.time || localNow.time;

        const startDate = isDate ? newVal : currentStartDate;
        const startTime = !isDate ? newVal : currentStartTime;

        if (!startDate || !startTime) return;

        const start = new Date(`${startDate}T${startTime}:00`);
        if (isNaN(start.getTime())) return;

        const end = new Date(start.getTime() + 60 * 60000);

        const year = end.getFullYear();
        const month = String(end.getMonth() + 1).padStart(2, "0");
        const day = String(end.getDate()).padStart(2, "0");
        const hours = String(end.getHours()).padStart(2, "0");
        const minutes = String(end.getMinutes()).padStart(2, "0");

        if (!showEndDate) {
            rf.fields.endDate.set(startDate);
        } else if (isDate) {
            const currentEnd = rf.fields.endDate.value();
            if (currentEnd && currentEnd < startDate) {
                rf.fields.endDate.set(startDate);
            }
        }
        rf.fields.endTime.set(`${hours}:${minutes}`);
    }

    function getDefaultEndTime(rf: any) {
        const startDate = rf.fields.startDate.value();
        const startTime = rf.fields.startTime.value();
        if (!startDate || !startTime) return "";
        const start = new Date(`${startDate}T${startTime}:00`);
        const end = new Date(start.getTime() + 60 * 60000);
        return end.toTimeString().slice(0, 5);
    }

    function addReminder(rf: any) {
        const currentReminders = rf.fields.reminders.overrides.value() ?? [];
        rf.fields.reminders.overrides.set([
            ...currentReminders,
            { method: "popup", minutes: 10 },
        ]);
    }

    function removeReminder(rf: any, index: number) {
        const currentReminders = rf.fields.reminders.overrides.value() ?? [];
        rf.fields.reminders.overrides.set(
            currentReminders.filter((_: any, i: number) => i !== index),
        );
    }

    const seriesMasterMeta = $derived((initialData as any)?.seriesMaster ?? null);
    const eventRecurrenceRule = $derived.by(() => {
        const fieldVal = rf.fields.recurrence.value();
        return fieldVal !== undefined
            ? (normalizeSignUpRecurrence(fieldVal)?.[0] ?? "")
            : (normalizeSignUpRecurrence(initialData?.recurrence)?.[0] ?? "");
    });
    const recurrenceText = $derived(
        eventRecurrenceRule
            ? formatRecurrenceText(eventRecurrenceRule, {
                  includeEnd: true,
                  dtstart:
                      rf.fields.startDate.value() ||
                      startParsed.date ||
                      localNow.date,
              })
            : m.recurrence(),
    );

    const hasExplicitClearedRecurrence = $derived(
        rf.fields.recurrence.value() !== undefined &&
            eventRecurrenceRule === "" &&
            !initialData?.seriesId &&
            !initialData?.recurringEventId &&
            !isVirtualInstanceId(initialData?.id),
    );
    const isSeries = $derived(
        !hasExplicitClearedRecurrence &&
            Boolean(
                eventRecurrenceRule ||
                    initialData?.seriesId ||
                    isSeriesItem(initialData),
            ),
    );

    let isAllDay = $derived(
        rf.fields.isAllDay.value() !== undefined
            ? rf.fields.isAllDay.value() === true ||
                  rf.fields.isAllDay.value() === "true" ||
                  rf.fields.isAllDay.value() === "on"
            : (initialData?.isAllDay ?? false),
    );

    let useDefaultReminders = $derived(
        rf.fields.reminders.useDefault.value() !== undefined
            ? rf.fields.reminders.useDefault.value() === true ||
                  rf.fields.reminders.useDefault.value() === "true" ||
                  rf.fields.reminders.useDefault.value() === "on"
            : ((initialData?.reminders as any)?.useDefault ?? true),
    );
    let reminders = $derived(rf.fields.reminders.overrides.value() ?? []);

    import { checkEventAvailability } from "../../../routes/events/availability/check.remote";

    let isTicketPriceUnknown = $derived(
        rf.fields.ticketPriceUnknown.dirty()
            ? rf.fields.ticketPriceUnknown.value() === true ||
                  rf.fields.ticketPriceUnknown.value() === "true" ||
                  rf.fields.ticketPriceUnknown.value() === "on"
            : initialData?.id
              ? !!initialData.ticketPriceUnknown
              : true,
    );

    let eventCurrency = $derived(
        (rf.fields.currency?.value?.() as string) ||
            initialData?.currency ||
            "EUR",
    );

    type AvailabilityEntry = {
        available: boolean;
        reason?: string;
        eventId?: string;
        eventTitle?: string;
    };

    function hasAllocationCalendars(resItem: any): boolean {
        if (!resItem || !resItem.allocationCalendars) return false;
        let cals = resItem.allocationCalendars;
        if (typeof cals === "string") {
            try {
                cals = JSON.parse(cals);
            } catch {
                return false;
            }
        }
        return Array.isArray(cals) && cals.length > 0;
    }

    const currentStartDateVal = $derived(
        rf.fields.startDate.value() || startParsed.date || localNow.date,
    );
    const currentStartTimeVal = $derived(
        rf.fields.startTime.value() || startParsed.time || localNow.time,
    );
    const currentEndDateVal = $derived(
        rf.fields.endDate.value() || initialEnd.date || currentStartDateVal,
    );
    const currentEndTimeVal = $derived(
        rf.fields.endTime.value() || initialEnd.time || currentStartTimeVal,
    );

    const activeStartIso = $derived.by(() => {
        if (!currentStartDateVal) return "";
        const timeStr = isAllDay
            ? "00:00:00"
            : `${currentStartTimeVal || "00:00"}:00`;
        const d = new Date(`${currentStartDateVal}T${timeStr}`);
        return isNaN(d.getTime()) ? "" : d.toISOString();
    });

    const activeEndIso = $derived.by(() => {
        if (!currentEndDateVal) return "";
        const timeStr = isAllDay
            ? "23:59:59"
            : `${currentEndTimeVal || "23:59"}:00`;
        const d = new Date(`${currentEndDateVal}T${timeStr}`);
        return isNaN(d.getTime()) ? "" : d.toISOString();
    });

    const availabilityParams = $derived(
        activeStartIso && activeEndIso
            ? {
                  startDateTime: activeStartIso,
                  endDateTime: activeEndIso,
                  eventId: initialData?.id,
                  prepMinutes: showPrepTime
                      ? Number(rf.fields.prepMinutes?.value?.()) || 0
                      : 0,
                  teardownMinutes: showTeardownTime
                      ? Number(rf.fields.teardownMinutes?.value?.()) || 0
                      : 0,
              }
            : null,
    );

    const availabilityQuery = $derived(
        availabilityParams ? checkEventAvailability(availabilityParams) : null,
    );

    const resourceAvailability = $derived(
        (availabilityQuery?.current?.resourceAvailability ?? {}) as Record<
            string,
            AvailabilityEntry
        >,
    );
    const contactAvailability = $derived(
        (availabilityQuery?.current?.contactAvailability ?? {}) as Record<
            string,
            AvailabilityEntry
        >,
    );
    const availabilityLoading = $derived(Boolean(availabilityQuery?.loading));

    function refreshAvailability() {
        void availabilityQuery?.refresh();
    }

    // svelte-ignore state_referenced_locally
    const initialParticipantState = extractContactParticipantState(
        initialData?.contacts,
        initialData?.contactIds,
    );
    let currentContactIds = $state<string[]>(
        initialParticipantState.contactIds,
    );
    // svelte-ignore state_referenced_locally
    let currentContacts = $state<any[]>(initialData?.contacts || []);
    let contactPartySizes = $state<Record<string, number>>(
        initialParticipantState.partySizes,
    );
    let contactParticipationStatuses = $state<Record<string, string>>(
        initialParticipantState.participationStatuses,
    );

    let isRoleManagerOpen = $state(false);
    let contactRolesState = $state<Record<string, string[]>>(
        (() => {
            const map: Record<string, string[]> = {};
            if (initialData?.contacts) {
                for (const c of initialData.contacts as any[]) {
                    if (c.id && Array.isArray(c.roles)) {
                        map[c.id] = c.roles.map((r: any) => r.id || r);
                    }
                }
            }
            return map;
        })(),
    );

    const rolesQuery = listEventRoles();
    const availableRoles = $derived(rolesQuery.current?.data || []);

    async function loadEventRoles(): Promise<EventRole[]> {
        if (rolesQuery.current?.data && rolesQuery.current.data.length > 0) {
            return rolesQuery.current.data;
        }
        try {
            const res = await listEventRoles();
            return res.data || [];
        } catch (err) {
            console.error("Failed to load event roles:", err);
            return [];
        }
    }

    onMount(() => {
        void loadEventRoles();
    });

    function isEmployeeContact(contactItem: any): boolean {
        if (!contactItem) return false;
        const tags = contactItem.tags || [];
        return tags.some((t: any) => {
            const name = (
                t?.name ||
                t?.tag?.name ||
                (typeof t === "string" ? t : "")
            )
                .trim()
                .toLowerCase();
            return name === "employee" || name === "employees";
        });
    }

    function isPartnerContact(contactItem: any): boolean {
        if (!contactItem) return false;
        const tags = contactItem.tags || [];
        return tags.some((t: any) => {
            const name = (
                t?.name ||
                t?.tag?.name ||
                (typeof t === "string" ? t : "")
            )
                .trim()
                .toLowerCase();
            return name === "partner" || name === "partners";
        });
    }

    function findRole(
        roles: EventRole[],
        roleName: string,
    ): EventRole | undefined {
        const target = roleName.trim().toLowerCase();
        return roles.find(
            (r) => (r.name || "").trim().toLowerCase() === target,
        );
    }

    async function handleContactsChange(ids: string[], items?: any[]) {
        currentContactIds = ids;
        if (items !== undefined) {
            currentContacts = items;
        } else {
            currentContacts = currentContacts.filter((c: any) =>
                ids.includes(c?.id),
            );
        }
        rf.fields.contactIds.set(JSON.stringify(ids));

        const nextPartySizes: Record<string, number> = {};
        const nextStatuses: Record<string, string> = {};
        for (const id of ids) {
            const matchedItem = items?.find(
                (it: any) => (it?.contact?.id ?? it?.id) === id,
            );
            nextPartySizes[id] = normalizePartySize(
                matchedItem?.partySize ??
                    matchedItem?.contact?.partySize ??
                    contactPartySizes[id] ??
                    1,
            );
            nextStatuses[id] = normalizeParticipationStatus(
                matchedItem?.participationStatus ??
                    matchedItem?.contact?.participationStatus ??
                    contactParticipationStatuses[id],
            );
        }
        contactPartySizes = nextPartySizes;
        contactParticipationStatuses = nextStatuses;
        rf.fields.contactPartySizesJson.set(JSON.stringify(nextPartySizes));
        rf.fields.contactParticipationStatusesJson.set(
            JSON.stringify(nextStatuses),
        );
        syncParticipantsField(ids, nextPartySizes, nextStatuses, baseline);

        const roles = await loadEventRoles();
        const mainRole = findRole(roles, "Main Contact");
        const pmRole = findRole(roles, "Project Manager");
        const participantRole = findRole(roles, "Participant");

        const newRolesState: Record<string, string[]> = {};
        for (const id of ids) {
            if (contactRolesState[id]) {
                newRolesState[id] = contactRolesState[id];
            }
        }

        // Check if any currently assigned contact already has the Main Contact role
        let hasMainContact = Object.entries(newRolesState).some(
            ([id, roleIds]) => {
                return mainRole ? roleIds.includes(mainRole.id) : false;
            },
        );

        if (items && items.length > 0) {
            for (const contactItem of items) {
                if (!contactItem?.id || !ids.includes(contactItem.id)) continue;

                if (
                    !newRolesState[contactItem.id] ||
                    newRolesState[contactItem.id].length === 0
                ) {
                    let assignedRole: EventRole | undefined;

                    if (!hasMainContact) {
                        if (isEmployeeContact(contactItem)) {
                            assignedRole = mainRole;
                            hasMainContact = true;
                        } else {
                            assignedRole = participantRole;
                        }
                    } else {
                        if (
                            isEmployeeContact(contactItem) ||
                            isPartnerContact(contactItem)
                        ) {
                            assignedRole = pmRole;
                        } else {
                            assignedRole = participantRole;
                        }
                    }

                    if (assignedRole) {
                        newRolesState[contactItem.id] = [assignedRole.id];
                        if (initialData?.id) {
                            markLocalEntityMutation("event", [initialData.id]);
                            void updateContactRoles({
                                eventId: initialData.id,
                                contactId: contactItem.id,
                                roleIds: [assignedRole.id],
                            })
                                .updates(readEvent, readEventLive, listEvents, listEventsLive, fetchEntityContacts)
                                .catch((err) =>
                                    console.error(
                                        "Failed to update contact role:",
                                        err,
                                    ),
                                );
                        }
                    }
                } else {
                    if (
                        mainRole &&
                        newRolesState[contactItem.id].includes(mainRole.id)
                    ) {
                        hasMainContact = true;
                    }
                }
            }
        }

        contactRolesState = newRolesState;
        rf.fields.contactRolesJson.set(JSON.stringify(contactRolesState));
    }

    const initialSignUpMode = untrack(
        () => (initialData?.signUpMode as "off" | "recommended" | "required") || "off",
    );
    const signUpMode = $derived<"off" | "recommended" | "required">(
        (rf.fields.signUpMode.value() as
            | "off"
            | "recommended"
            | "required"
            | undefined) ?? initialSignUpMode,
    );
    const initialClosureParts = untrack(() =>
        extractSignUpClosureParts(
            initialData?.signUpClosureDate,
            browserTimezone,
        ),
    );
    let signUpClosureDatePart = $state<string>(initialClosureParts.date);
    let signUpClosureTime = $state<string>(
        initialClosureParts.date
            ? initialClosureParts.time || DEFAULT_SIGN_UP_CLOSURE_TIME
            : DEFAULT_SIGN_UP_CLOSURE_TIME,
    );
    let signUpClosureTimeZone = $state<string>(browserTimezone);
    let showClosureTimeZone = $state<boolean>(false);

    const combinedSignUpClosureIso = $derived(
        signUpClosureDatePart
            ? combineSignUpClosureDateTime(
                  signUpClosureDatePart,
                  signUpClosureTime || DEFAULT_SIGN_UP_CLOSURE_TIME,
                  signUpClosureTimeZone || browserTimezone,
              )
            : "",
    );

    function syncSignUpClosureField(
        dateVal = signUpClosureDatePart,
        timeVal = signUpClosureTime,
        tzVal = signUpClosureTimeZone,
    ) {
        const nextIso = dateVal
            ? combineSignUpClosureDateTime(
                  dateVal,
                  timeVal || DEFAULT_SIGN_UP_CLOSURE_TIME,
                  tzVal || browserTimezone,
              )
            : "";
        rf.fields.signUpClosureDate?.set(nextIso);
    }

    const seriesRecurrenceRule = $derived(
        eventRecurrenceRule ||
            normalizeSignUpRecurrence(seriesMasterMeta?.recurrence)?.[0] ||
            "",
    );
    const seriesMasterId = $derived(
        seriesMasterMeta?.id ||
            initialData?.recurringEventId ||
            parseVirtualInstanceId(initialData?.id)?.masterId ||
            "",
    );
    const initialCustomSignUpRecurrence = untrack(() => {
        const initSignUp =
            normalizeSignUpRecurrence(initialData?.signUpRecurrence)?.[0] ?? "";
        const initSeries =
            normalizeSignUpRecurrence(initialData?.recurrence)?.[0] ??
            normalizeSignUpRecurrence(
                (initialData as any)?.seriesMaster?.recurrence,
            )?.[0] ??
            "";
        return initSignUp && initSignUp !== initSeries ? initSignUp : "";
    });
    let showSignUpRecurrenceDialog = $state(false);
    const isSeriesMasterForm = $derived(
        isSeries &&
            !initialData?.recurringEventId &&
            !isVirtualInstanceId(initialData?.id),
    );
    const effectiveSignUpRecurrence = $derived.by(() => {
        if (!isSeriesMasterForm) return "";
        const fieldVal = rf.fields.signUpRecurrence.value();
        if (fieldVal !== undefined) {
            return (
                normalizeSignUpRecurrence(fieldVal)?.[0] ?? seriesRecurrenceRule
            );
        }
        return initialCustomSignUpRecurrence || seriesRecurrenceRule;
    });
    const signUpRecurrenceOverridden = $derived(
        Boolean(
            effectiveSignUpRecurrence &&
                effectiveSignUpRecurrence !== seriesRecurrenceRule,
        ),
    );
    const displaySignUpRecurrence = $derived(
        isSeriesMasterForm
            ? effectiveSignUpRecurrence
            : (normalizeSignUpRecurrence(seriesMasterMeta?.signUpRecurrence)?.[0] ??
                  seriesRecurrenceRule),
    );
    const signUpRecurrenceText = $derived(
        displaySignUpRecurrence
            ? formatRecurrenceText(displaySignUpRecurrence, {
                  includeEnd: true,
                  dtstart:
                      signUpClosureDatePart ||
                      rf.fields.startDate.value() ||
                      currentStartDateVal ||
                      undefined,
              })
            : m.sign_up_recurrence(),
    );
    // svelte-ignore state_referenced_locally
    let signUpContactOverridden = $state<boolean>(
        Boolean(initialData?.signUpContactOverridden),
    );
    // svelte-ignore state_referenced_locally
    let overriddenSignUpContactItem = $state<any | null>(
        initialData?.signUpContact ?? null,
    );
    // svelte-ignore state_referenced_locally
    let lockedSignUpContactKey = $state<string>(
        initialData?.signUpContactOverridden ? "manual-initial" : "auto",
    );

    const defaultKontaktContact = $derived(
        findDefaultKontaktContact(
            currentContacts,
            contactRolesState,
            availableRoles,
        ),
    );

    const rolesLoaded = $derived(rolesQuery.current !== undefined);

    const fallbackInitialSignUpContact = $derived(
        !initialData?.signUpContactOverridden &&
            initialData?.signUpContact &&
            initialData?.signUpContact?.id === initialData?.signUpContactId
            ? initialData.signUpContact
            : null,
    );

    const effectiveSignUpContact = $derived(
        signUpContactOverridden
            ? overriddenSignUpContactItem
            : rolesLoaded
              ? defaultKontaktContact
              : (defaultKontaktContact ?? fallbackInitialSignUpContact),
    );
    const effectiveSignUpContactId = $derived(
        effectiveSignUpContact?.id ?? null,
    );
    const signUpContactKey = $derived(
        signUpContactOverridden
            ? lockedSignUpContactKey
            : `auto-${effectiveSignUpContactId ?? "none"}-${effectiveSignUpContact?.updatedAt ?? ""}`,
    );

    function handleSignUpContactChange(ids: string[], items?: any[]) {
        const nextId = ids[0] ?? null;
        const nextItem =
            items?.[0] ??
            (nextId && overriddenSignUpContactItem?.id === nextId
                ? overriddenSignUpContactItem
                : null);
        overriddenSignUpContactItem = nextItem;
        if (!signUpContactOverridden) {
            lockedSignUpContactKey = `manual-${nextId ?? "none"}`;
            signUpContactOverridden = true;
        }
        rf.fields.signUpContactId?.set(nextId ?? "");
        rf.fields.signUpContactOverridden?.set("true");
    }

    function resetSignUpContactToDefault() {
        signUpContactOverridden = false;
        overriddenSignUpContactItem = null;
        rf.fields.signUpContactOverridden?.set("false");
        rf.fields.signUpContactId?.set(defaultKontaktContact?.id ?? "");
    }

    const resourcesHierarchyQuery = listResourcesWithHierarchy();
    const initialSignUpLimitEnabled = untrack(() =>
        parseBoolFlag(initialData?.signUpLimitEnabled),
    );
    let signUpLimitEnabled = $state<boolean>(initialSignUpLimitEnabled);
    const initialSignUpMaxOverridden = untrack(() =>
        parseBoolFlag(initialData?.signUpMaxParticipantsOverridden),
    );
    let signUpMaxOverridden = $state<boolean>(initialSignUpMaxOverridden);
    const initialSignUpMax = untrack(() =>
        parsePositiveCapacity(initialData?.signUpMaxParticipants),
    );
    let manualSignUpMax = $state<string>(
        initialSignUpMax !== null ? String(initialSignUpMax) : "",
    );

    let selectedResourceIdsState = $state<string[]>(
        untrack(() => initialData?.resourceIds || []),
    );
    let selectedLocationIdsState = $state<string[]>(
        untrack(() => initialData?.locationIds || []),
    );

    function parseSelectedIdList(fieldVal: unknown, fallbackIds: string[]): string[] {
        if (Array.isArray(fieldVal)) return fieldVal.map(String);
        if (typeof fieldVal === "string" && fieldVal.trim().length > 0) {
            try {
                const parsed = JSON.parse(fieldVal);
                if (Array.isArray(parsed)) return parsed.map(String);
            } catch {
                /* ignore */
            }
        }
        return fallbackIds;
    }

    const selectedResourceIdsForCap = $derived(
        parseSelectedIdList(rf.fields.resourceIds.value(), selectedResourceIdsState),
    );
    const selectedLocationIdsForCap = $derived(
        parseSelectedIdList(rf.fields.locationIds.value(), selectedLocationIdsState),
    );

    const selectedResourcesForCap = $derived.by(() => {
        const byId: Record<string, { type?: string | null; maxOccupancy?: number | null }> = {};
        for (const r of initialData?.resources ?? []) {
            if (r?.id) byId[r.id] = r;
        }
        for (const r of availableResources) {
            if (r?.id) byId[r.id] = r;
        }
        for (const r of resourcesHierarchyQuery.current ?? []) {
            if (r?.id) byId[r.id] = r;
        }
        return selectedResourceIdsForCap
            .map((id) => byId[id])
            .filter((r): r is { type?: string | null; maxOccupancy?: number | null } => Boolean(r));
    });

    const selectedLocationsForCap = $derived.by(() => {
        const byId: Record<string, { capacity?: string | number | null }> = {};
        for (const l of initialData?.locations ?? []) {
            if (l?.id) byId[l.id] = l;
        }
        for (const l of availableLocations) {
            if (l?.id) byId[l.id] = l;
        }
        return selectedLocationIdsForCap
            .map((id) => byId[id])
            .filter((l): l is { capacity?: string | number | null } => Boolean(l));
    });

    const defaultSignUpCapacityInfo = $derived(
        resolveDefaultSignUpCapacity(
            selectedResourcesForCap,
            selectedLocationsForCap,
        ),
    );
    const defaultSignUpCapacity = $derived(defaultSignUpCapacityInfo.capacity);
    const defaultSignUpCapacitySource = $derived(defaultSignUpCapacityInfo.source);
    const displayedMaxParticipants = $derived(
        signUpMaxOverridden
            ? manualSignUpMax
            : defaultSignUpCapacity !== null
              ? String(defaultSignUpCapacity)
              : manualSignUpMax,
    );

    const contactsHeadcount = $derived(
        sumContactsHeadcount(
            currentContactIds,
            contactPartySizes,
            contactParticipationStatuses,
        ),
    );

    // svelte-ignore state_referenced_locally
    let baseline = $state<number>(
        computeInitialBaseline(
            initialData?.participantsCount,
            initialData?.contacts,
            initialData?.contactIds,
        ),
    );

    let totalParticipants = $derived(baseline + contactsHeadcount);
    let currentPrices = $derived<any[]>(initialData?.prices || []);

    function syncParticipantsField(
        ids: string[] = currentContactIds,
        sizes: Record<string, number> = contactPartySizes,
        statuses: Record<string, string> = contactParticipationStatuses,
        currentBaseline: number = baseline,
    ) {
        const nextHeadcount = sumContactsHeadcount(ids, sizes, statuses);
        rf.fields.participantsCount.set(currentBaseline + nextHeadcount);
    }

    function updateBaseline(delta: number) {
        baseline = Math.max(0, baseline + delta);
        syncParticipantsField();
    }

    function handleParticipantsInput(e: globalThis.Event) {
        const target = e.target as HTMLInputElement;
        const val = parseInt(target.value, 10);
        if (!Number.isNaN(val)) {
            const next = applyManualTotalParticipants(val, contactsHeadcount);
            baseline = next.baseline;
            rf.fields.participantsCount.set(next.total);
        }
    }

    function handleParticipantsBlur(e: globalThis.Event) {
        const target = e.target as HTMLInputElement;
        const val = parseInt(target.value, 10);
        const next = applyManualTotalParticipants(
            Number.isNaN(val) ? totalParticipants : val,
            contactsHeadcount,
        );
        baseline = next.baseline;
        rf.fields.participantsCount.set(next.total);
        target.value = String(next.total);
    }

    function handlePartySizeChange(contactObj: any, rawVal: number) {
        const clamped = normalizePartySize(rawVal);
        const nextPartySizes = {
            ...contactPartySizes,
            [contactObj.id]: clamped,
        };
        contactPartySizes = nextPartySizes;
        contactObj.partySize = clamped;
        rf.fields.contactPartySizesJson.set(JSON.stringify(nextPartySizes));
        syncParticipantsField(
            currentContactIds,
            nextPartySizes,
            contactParticipationStatuses,
            baseline,
        );

        if (initialData?.id) {
            markLocalEntityMutation("event", [initialData.id]);
            updateAssociationPartySizeRemote({
                type: "event",
                entityId: initialData.id,
                contactId: contactObj.id,
                partySize: clamped,
            })
                .updates(readEvent, readEventLive, listEvents, listEventsLive, fetchEntityContacts)
                .catch((err: any) =>
                    toast.error(err.message || "Failed to update party size"),
                );
        }
    }

    function handleParticipationStatusChange(
        contactObj: any,
        rawStatus: string,
    ) {
        const nextStatus = normalizeParticipationStatus(rawStatus);
        const nextStatuses = {
            ...contactParticipationStatuses,
            [contactObj.id]: nextStatus,
        };
        contactParticipationStatuses = nextStatuses;
        contactObj.participationStatus = nextStatus;
        rf.fields.contactParticipationStatusesJson.set(
            JSON.stringify(nextStatuses),
        );
        syncParticipantsField(
            currentContactIds,
            contactPartySizes,
            nextStatuses,
            baseline,
        );

        if (initialData?.id) {
            markLocalEntityMutation("event", [initialData.id]);
            updateAssociationStatusRemote({
                type: "event",
                entityId: initialData.id,
                contactId: contactObj.id,
                status: nextStatus,
            } as any)
                .updates(readEvent, readEventLive, listEvents, listEventsLive, fetchEntityContacts)
                .catch((err: any) =>
                    toast.error(err.message || m.failed_to_update_status()),
                );
        }
    }

    function handlePriceItemRemoved(priceListId: string, itemId: string) {
        const found = currentPrices.find((p) => p.id === priceListId);
        if (found && found.items) {
            found.items = found.items.filter((it: any) => it.id !== itemId);
            let totalP = 0;
            let totalC = 0;
            for (const it of found.items) {
                totalP +=
                    (Number(it.unitPrice) || 0) *
                    (Number(it.portionAmount) || 1);
                totalC +=
                    (Number(it.costPrice) || 0) *
                    (Number(it.portionAmount) || 1);
            }
            found.totalPricePerPortion = Math.round(totalP * 100) / 100;
            found.totalCostPerPortion = Math.round(totalC * 100) / 100;
            currentPrices = [...currentPrices];
        }
    }

    function handlePriceItemUpdated(priceListId: string, updatedItem: any) {
        const found = currentPrices.find((p) => p.id === priceListId);
        if (found && found.items) {
            const idx = found.items.findIndex(
                (it: any) => it.id === updatedItem.id,
            );
            if (idx !== -1) {
                found.items[idx] = { ...found.items[idx], ...updatedItem };
                let totalP = 0;
                let totalC = 0;
                for (const it of found.items) {
                    totalP +=
                        (Number(it.unitPrice) || 0) *
                        (Number(it.portionAmount) || 1);
                    totalC +=
                        (Number(it.costPrice) || 0) *
                        (Number(it.portionAmount) || 1);
                }
                found.totalPricePerPortion = Math.round(totalP * 100) / 100;
                found.totalCostPerPortion = Math.round(totalC * 100) / 100;
                currentPrices = [...currentPrices];
            }
        }
    }
</script>

<svelte:window
    onfocus={() => {
        if (availabilityQuery && !availabilityQuery.loading) {
            void availabilityQuery.refresh();
        }
    }}
/>

<datalist id="timezones">
    {#each timezones as tz}
        <option value={tz}></option>
    {/each}
</datalist>

{#if initialData?.id}
    <input {...rf.fields.id.as("text", initialData.id)} class="hidden" />
{/if}

<input
    {...rf.fields.tags.as(
        "text",
        (initialData?.tags ?? []).map((t) => t.name).join(", "),
    )}
    class="hidden"
/>

<div class="bg-white shadow rounded-lg p-6 space-y-4">
    <h2 class="text-xl font-semibold mb-4 border-b pb-2">
        {m.basic_information()}
    </h2>

    <div>
        <div class="flex items-center justify-between mb-1">
            <label
                for="summary"
                class="block text-sm font-medium text-gray-700"
            >
                {m.title()} <span class="text-red-500">*</span>
            </label>
            <FieldCollaboratorBadge
                collaborator={collab?.getFieldCollaborator("summary")}
            />
        </div>
        <input
            {...rf.fields.summary.as("text", initialData?.summary ?? "")}
            required
            class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 {(
                rf.fields.summary.issues() ?? []
            ).length > 0
                ? 'border-red-500'
                : 'border-gray-300'}"
            style={getCollaboratorStyle("summary")}
            placeholder={m.title()}
            onfocus={() => collab?.setFocus("summary")}
            onblur={() => {
                collab?.setFocus(null);
                void rf.validate().catch(() => {});
            }}
        />
        {#each rf.fields.summary.issues() ?? [] as issue}
            <p class="mt-1 text-sm text-red-600">
                {translateIssue(issue.message, m)}
            </p>
        {/each}
    </div>

    <div>
        <label
            for="status"
            class="block text-sm font-medium text-gray-700 mb-1"
        >
            {m.status()}
        </label>
        <select
            {...rf.fields.status.as("text", initialData?.status ?? "confirmed")}
            class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
        >
            <option value="confirmed">{m.confirmed()}</option>
            <option value="tentative">{m.tentative()}</option>
            <option value="cancelled">{m.cancelled()}</option>
        </select>
    </div>

    <div class="border-t pt-4 space-y-4">
        <h2 class="text-xl font-semibold mb-4 border-b pb-2">
            {m.date_and_time()}
        </h2>
        <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-2">
                <input
                    {...rf.fields.isAllDay.as(
                        "checkbox",
                        initialData?.isAllDay ?? false,
                    )}
                    id="isAllDay"
                    class="w-4 h-4 text-blue-600 rounded border-gray-300"
                />
                <label
                    for="isAllDay"
                    class="text-sm font-medium text-gray-700 cursor-pointer"
                >
                    {m.all_day_event()}
                </label>
            </div>

            {#if !showEndDate}
                <button
                    type="button"
                    class="text-xs text-blue-600 hover:text-blue-800 font-medium inline-flex items-center gap-1 hover:underline"
                    onclick={enableEndDate}
                >
                    <Plus size={14} />
                    <span>{m.add_end_date()}</span>
                </button>
            {/if}

            {#if !showPrepTime}
                <button
                    type="button"
                    class="text-xs text-blue-600 hover:text-blue-800 font-medium inline-flex items-center gap-1 hover:underline"
                    onclick={enablePrepTime}
                >
                    <Plus size={14} />
                    <span>{m.add_prep_time()}</span>
                </button>
            {/if}

            {#if !showTeardownTime}
                <button
                    type="button"
                    class="text-xs text-blue-600 hover:text-blue-800 font-medium inline-flex items-center gap-1 hover:underline"
                    onclick={enableTeardownTime}
                >
                    <Plus size={14} />
                    <span>{m.add_teardown_time()}</span>
                </button>
            {/if}
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-6">
            <!-- Start Date -->
            <div
                class={isAllDay && !showEndDate
                    ? "sm:col-span-12"
                    : "sm:col-span-6"}
            >
                <div class="flex items-center justify-between mb-1">
                    <label
                        for="startDate"
                        class="block text-sm font-medium text-gray-700"
                    >
                        {m.start_date()}
                        <span class="text-red-500">*</span>
                    </label>
                    <div class="flex items-center gap-1.5">
                        <FieldCollaboratorBadge
                            collaborator={collab?.getFieldCollaborator(
                                "startDate",
                            )}
                        />
                        {#if isAllDay}
                            <button
                                type="button"
                                class="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors {showStartTimeZone ||
                                (rf.fields.startTimeZone.value() &&
                                    rf.fields.startTimeZone.value() !==
                                        browserTimezone)
                                    ? 'text-blue-600 bg-blue-50'
                                    : ''}"
                                title="{m.timezone()}: {rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                                onclick={() =>
                                    (showStartTimeZone = !showStartTimeZone)}
                                aria-label="{m.timezone()}: {rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                            >
                                <Globe size={16} />
                            </button>
                        {/if}
                    </div>
                </div>
                <input
                    {...rf.fields.startDate.as(
                        "date",
                        startParsed.date || localNow.date,
                    )}
                    required
                    onfocus={() => collab?.setFocus("startDate")}
                    onblur={() => collab?.setFocus(null)}
                    oninput={(e) => updateEndDateTime(e, true)}
                    style={getCollaboratorStyle("startDate")}
                    class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                />
            </div>

            {#if !isAllDay}
                <!-- Start Time -->
                <div class={showEndDate ? "sm:col-span-6" : "sm:col-span-3"}>
                    <div class="flex items-center justify-between mb-1">
                        <label
                            for="startTime"
                            class="block text-sm font-medium text-gray-700"
                        >
                            {m.start_time()}
                            <span class="text-red-500">*</span>
                        </label>
                        <div class="flex items-center gap-1.5">
                            <FieldCollaboratorBadge
                                collaborator={collab?.getFieldCollaborator(
                                    "startTime",
                                )}
                            />
                            <button
                                type="button"
                                class="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors {showStartTimeZone ||
                                (rf.fields.startTimeZone.value() &&
                                    rf.fields.startTimeZone.value() !==
                                        browserTimezone)
                                    ? 'text-blue-600 bg-blue-50'
                                    : ''}"
                                title="{m.timezone()}: {rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                                onclick={() =>
                                    (showStartTimeZone = !showStartTimeZone)}
                                aria-label="{m.timezone()}: {rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                            >
                                <Globe size={16} />
                            </button>
                        </div>
                    </div>
                    <input
                        {...rf.fields.startTime.as(
                            "time",
                            startParsed.time || localNow.time,
                        )}
                        required
                        onfocus={() => collab?.setFocus("startTime")}
                        onblur={() => collab?.setFocus(null)}
                        oninput={(e) => updateEndDateTime(e, false)}
                        style={getCollaboratorStyle("startTime")}
                        class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                    />
                </div>
            {/if}

            <!-- End Date -->
            <div class={showEndDate ? "sm:col-span-6" : "hidden"}>
                <div class="flex items-center justify-between mb-1">
                    <label
                        for="endDate"
                        class="block text-sm font-medium text-gray-700"
                    >
                        {m.end_date()}
                        <span class="text-red-500">*</span>
                    </label>
                    <div class="flex items-center gap-2">
                        <FieldCollaboratorBadge
                            collaborator={collab?.getFieldCollaborator(
                                "endDate",
                            )}
                        />
                        {#if isAllDay}
                            <button
                                type="button"
                                class="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors {showEndTimeZone ||
                                (rf.fields.endTimeZone.value() &&
                                    rf.fields.endTimeZone.value() !==
                                        (rf.fields.startTimeZone.value() ||
                                            browserTimezone))
                                    ? 'text-blue-600 bg-blue-50'
                                    : ''}"
                                title="{m.end_time()} {m.timezone()}: {rf.fields.endTimeZone.value() ||
                                    rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                                onclick={() =>
                                    (showEndTimeZone = !showEndTimeZone)}
                                aria-label="{m.end_time()} {m.timezone()}: {rf.fields.endTimeZone.value() ||
                                    rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                            >
                                <Globe size={16} />
                            </button>
                        {/if}
                        <button
                            type="button"
                            class="text-xs text-gray-500 hover:text-red-600 inline-flex items-center gap-1 transition-colors"
                            onclick={disableEndDate}
                            title={m.same_day()}
                        >
                            <X size={13} />
                            <span>{m.same_day()}</span>
                        </button>
                    </div>
                </div>
                <input
                    {...rf.fields.endDate.as("date", initialEnd.date)}
                    placeholder={rf.fields.startDate.value()}
                    required={showEndDate}
                    onfocus={() => collab?.setFocus("endDate")}
                    onblur={() => collab?.setFocus(null)}
                    style={getCollaboratorStyle("endDate")}
                    class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                />
            </div>

            {#if !isAllDay}
                <!-- End Time -->
                <div class={showEndDate ? "sm:col-span-6" : "sm:col-span-3"}>
                    <div class="flex items-center justify-between mb-1">
                        <label
                            for="endTime"
                            class="block text-sm font-medium text-gray-700"
                        >
                            {m.end_time()}
                            <span class="text-red-500">*</span>
                        </label>
                        <div class="flex items-center gap-1.5">
                            <FieldCollaboratorBadge
                                collaborator={collab?.getFieldCollaborator(
                                    "endTime",
                                )}
                            />
                            <button
                                type="button"
                                class="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors {showEndTimeZone ||
                                (rf.fields.endTimeZone.value() &&
                                    rf.fields.endTimeZone.value() !==
                                        (rf.fields.startTimeZone.value() ||
                                            browserTimezone))
                                    ? 'text-blue-600 bg-blue-50'
                                    : ''}"
                                title="{m.end_time()} {m.timezone()}: {rf.fields.endTimeZone.value() ||
                                    rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                                onclick={() =>
                                    (showEndTimeZone = !showEndTimeZone)}
                                aria-label="{m.end_time()} {m.timezone()}: {rf.fields.endTimeZone.value() ||
                                    rf.fields.startTimeZone.value() ||
                                    browserTimezone}"
                            >
                                <Globe size={16} />
                            </button>
                        </div>
                    </div>
                    <input
                        {...rf.fields.endTime.as("time", initialEnd.time)}
                        placeholder={getDefaultEndTime(rf)}
                        required
                        onfocus={() => collab?.setFocus("endTime")}
                        onblur={() => collab?.setFocus(null)}
                        style={getCollaboratorStyle("endTime")}
                        class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                    />
                </div>
            {/if}
        </div>

        <!-- Timezones (hidden by default unless globe clicked) -->
        <div
            class={showStartTimeZone || showEndTimeZone
                ? "grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6"
                : "hidden"}
        >
            <div class={showStartTimeZone ? "" : "hidden"}>
                <div class="flex items-center justify-between mb-1">
                    <label
                        for="startTimeZone"
                        class="block text-sm font-medium text-gray-700"
                    >
                        {m.timezone()}
                    </label>
                    <button
                        type="button"
                        class="text-gray-400 hover:text-gray-600 p-0.5 rounded"
                        title={m.close?.() ?? "Close"}
                        onclick={() => (showStartTimeZone = false)}
                    >
                        <X size={13} />
                    </button>
                </div>
                <input
                    {...rf.fields.startTimeZone.as(
                        "text",
                        initialData?.startTimeZone || browserTimezone,
                    )}
                    list="timezones"
                    placeholder={browserTimezone}
                    oninput={handleStartTimeZoneChange}
                    class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                />
            </div>

            <div
                class="{showEndTimeZone ? '' : 'hidden'} {showEndTimeZone &&
                !showStartTimeZone
                    ? 'sm:col-start-2'
                    : ''}"
            >
                <div class="flex items-center justify-between mb-1">
                    <label
                        for="endTimeZone"
                        class="block text-sm font-medium text-gray-700"
                    >
                        {m.end_time()}
                        {m.timezone()}
                    </label>
                    <button
                        type="button"
                        class="text-gray-400 hover:text-gray-600 p-0.5 rounded"
                        title={m.close?.() ?? "Close"}
                        onclick={() => (showEndTimeZone = false)}
                    >
                        <X size={13} />
                    </button>
                </div>
                <input
                    {...rf.fields.endTimeZone.as(
                        "text",
                        initialData?.endTimeZone ||
                            initialData?.startTimeZone ||
                            browserTimezone,
                    )}
                    list="timezones"
                    placeholder={rf.fields.startTimeZone.value()}
                    class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
                />
            </div>
        </div>

        <!-- Prep and Teardown Times (Aufbau- und Abbauzeit) -->
        {#if showPrepTime || showTeardownTime}
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                {#if showPrepTime}
                    <div
                        class="p-3 bg-amber-50/60 dark:bg-amber-950/20 rounded-lg border border-amber-200/80 dark:border-amber-900/40 space-y-2"
                    >
                        <div class="flex items-center justify-between">
                            <label
                                for="prepMinutes"
                                class="block text-xs font-semibold text-amber-900 dark:text-amber-200"
                            >
                                {m.prep_time()} ({m.prep_padding()})
                            </label>
                            <button
                                type="button"
                                class="text-xs text-gray-400 hover:text-red-600 inline-flex items-center gap-1 transition-colors"
                                onclick={disablePrepTime}
                                title={m.close?.() ?? "Close"}
                            >
                                <X size={13} />
                                <span>{m.close?.() ?? "Close"}</span>
                            </button>
                        </div>
                        <div class="flex items-center gap-2">
                            <input
                                {...rf.fields.prepMinutes.as(
                                    "number",
                                    initialData?.prepMinutes ?? 0,
                                )}
                                id="prepMinutes"
                                type="number"
                                min="0"
                                step="5"
                                placeholder="0"
                                class="w-24 px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 border rounded-md border-amber-300 dark:border-amber-700 focus:ring-2 focus:ring-amber-500"
                            />
                            <span class="text-xs text-gray-500 font-medium"
                                >Min.</span
                            >
                            <div class="flex items-center gap-1 ml-auto">
                                {#each [15, 30, 60] as min}
                                    <button
                                        type="button"
                                        class="text-[11px] px-2 py-0.5 rounded bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-gray-700 dark:text-gray-300 transition-colors font-medium"
                                        onclick={() =>
                                            rf.fields.prepMinutes.set(min)}
                                    >
                                        +{min}m
                                    </button>
                                {/each}
                            </div>
                        </div>
                        {#if effectivePrepStartTimeText}
                            <p
                                class="text-[11px] text-amber-800 dark:text-amber-300 font-medium"
                            >
                                {m.room_booking_window()}: {effectivePrepStartTimeText}
                            </p>
                        {/if}
                    </div>
                {/if}

                {#if showTeardownTime}
                    <div
                        class="p-3 bg-amber-50/60 dark:bg-amber-950/20 rounded-lg border border-amber-200/80 dark:border-amber-900/40 space-y-2 {!showPrepTime
                            ? 'sm:col-start-2'
                            : ''}"
                    >
                        <div class="flex items-center justify-between">
                            <label
                                for="teardownMinutes"
                                class="block text-xs font-semibold text-amber-900 dark:text-amber-200"
                            >
                                {m.teardown_time()} ({m.teardown_padding()})
                            </label>
                            <button
                                type="button"
                                class="text-xs text-gray-400 hover:text-red-600 inline-flex items-center gap-1 transition-colors"
                                onclick={disableTeardownTime}
                                title={m.close?.() ?? "Close"}
                            >
                                <X size={13} />
                                <span>{m.close?.() ?? "Close"}</span>
                            </button>
                        </div>
                        <div class="flex items-center gap-2">
                            <input
                                {...rf.fields.teardownMinutes.as(
                                    "number",
                                    initialData?.teardownMinutes ?? 0,
                                )}
                                id="teardownMinutes"
                                type="number"
                                min="0"
                                step="5"
                                placeholder="0"
                                class="w-24 px-2.5 py-1.5 text-sm bg-white dark:bg-gray-800 border rounded-md border-amber-300 dark:border-amber-700 focus:ring-2 focus:ring-amber-500"
                            />
                            <span class="text-xs text-gray-500 font-medium"
                                >Min.</span
                            >
                            <div class="flex items-center gap-1 ml-auto">
                                {#each [15, 30, 60] as min}
                                    <button
                                        type="button"
                                        class="text-[11px] px-2 py-0.5 rounded bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-gray-700 dark:text-gray-300 transition-colors font-medium"
                                        onclick={() =>
                                            rf.fields.teardownMinutes.set(min)}
                                    >
                                        +{min}m
                                    </button>
                                {/each}
                            </div>
                        </div>
                        {#if effectiveTeardownEndTimeText}
                            <p
                                class="text-[11px] text-amber-800 dark:text-amber-300 font-medium"
                            >
                                {m.room_booking_window()}: {effectiveTeardownEndTimeText}
                            </p>
                        {/if}
                    </div>
                {/if}
            </div>
        {/if}

        {#if !showPrepTime}
            <input {...rf.fields.prepMinutes.as("hidden", 0)} />
        {/if}
        {#if !showTeardownTime}
            <input {...rf.fields.teardownMinutes.as("hidden", 0)} />
        {/if}

        <!-- Recurrence Button -->
        <div
            class="pt-4 border-t flex flex-wrap items-center justify-between gap-4"
        >
            <button
                type="button"
                class="flex items-center gap-2 text-sm text-gray-700 hover:text-gray-900"
                onclick={() => (showRecurrenceDialog = true)}
            >
                <RefreshCw size={16} />
                <span class="text-left">{recurrenceText}</span>
            </button>

            {#if initialData}
                <SeriesModeSelector event={initialData} variant="inline" />
            {/if}
        </div>
    </div>

    {#if showRecurrenceDialog}
        <RecurrenceDialog
            bind:open={showRecurrenceDialog}
            value={eventRecurrenceRule || null}
            startDate={rf.fields.startDate.value() || currentStartDateVal}
            onchange={(val: string | null) => {
                rf.fields.recurrence.set(val ?? "");
            }}
        />
    {/if}
    {#if eventRecurrenceRule || initialData?.recurrence}
        <input {...rf.fields.recurrence.as("hidden", eventRecurrenceRule)} />
    {/if}

    <div>
        <ImageUploader
            value={rf.fields.heroImage.value() ?? initialData?.heroImage ?? ""}
            onchange={(val: string) => rf.fields.heroImage.set(val)}
            label={m.hero_image()}
        />
        {#if (rf.fields.heroImage.value() ?? initialData?.heroImage) !== undefined && (rf.fields.heroImage.value() ?? initialData?.heroImage) !== null}
            <input
                {...rf.fields.heroImage.as(
                    "text",
                    initialData?.heroImage ?? "",
                )}
                class="hidden"
            />
        {/if}
    </div>

    <div>
        <div class="flex items-center justify-between mb-1">
            <label
                for="description"
                class="block text-sm font-medium text-gray-700"
                >{m.description()}</label
            >
            <FieldCollaboratorBadge
                collaborator={collab?.getFieldCollaborator("description")}
            />
        </div>
        <div
            class="prose max-w-none rounded-md transition-shadow"
            style={getCollaboratorOutlineStyle("description")}
            onfocusin={() => collab?.setFocus("description")}
            onfocusout={() => collab?.setFocus(null)}
        >
            <RichTextEditor
                value={rf.fields.description.value() ??
                    initialData?.description ??
                    ""}
                onchange={(v: string) => rf.fields.description.set(v)}
            />
            {#if (rf.fields.description.value() ?? initialData?.description) !== undefined && (rf.fields.description.value() ?? initialData?.description) !== null}
                <input
                    {...rf.fields.description.as(
                        "text",
                        initialData?.description ?? "",
                    )}
                    class="hidden"
                />
            {/if}
        </div>
    </div>

    <div>
        <label
            for="internalNotes"
            class="block text-sm font-medium text-gray-700 mb-1"
            >{m.internal_notes()}</label
        >
        <div class="prose max-w-none">
            <RichTextEditor
                value={rf.fields.internalNotes.value() ??
                    initialData?.internalNotes ??
                    ""}
                onchange={(v: string) => rf.fields.internalNotes.set(v)}
            />
            {#if (rf.fields.internalNotes.value() ?? initialData?.internalNotes) !== undefined && (rf.fields.internalNotes.value() ?? initialData?.internalNotes) !== null}
                <input
                    {...rf.fields.internalNotes.as(
                        "text",
                        initialData?.internalNotes ?? "",
                    )}
                    class="hidden"
                />
            {/if}
        </div>
    </div>

    <div>
        <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
            <TagIcon size={18} class="text-blue-600" />
            {m.tags()}
        </h3>
        {#key initialData?.id || "new"}
            <TagManager
                title={m.tags()}
                icon={TagIcon}
                mode="embedded"
                preferenceKey="em_filters_event_tags"
                initialItems={initialData?.tags || []}
                listItemsRemote={listTagsRemote}
                onchange={(ids: any, items: any[]) => {
                    const names = items.map((i: any) => i.name).filter(Boolean);
                    currentTagNames = names;
                    rf.fields.tags.set(names.join(", "));
                }}
                createRemote={createTagRemote}
                createSchema={createTagSchema}
                updateRemote={updateTagRemote}
                updateSchema={updateTagSchema}
                readItemRemote={readTag}
                deleteItemRemote={deleteTagRemote}
                categories={availableTagCategories}
                categoriesRemote={listTagCategoriesRemote}
                createCategoryRemote={createTagCategoryCommand}
                updateCategoryRemote={updateTagCategoryCommand}
                deleteCategoryRemote={deleteTagCategoryAction}
                onCategoryCreated={() => {
                    void tagCategoriesQuery.refresh();
                }}
                onCategoryUpdated={() => {
                    void tagCategoriesQuery.refresh();
                }}
                onCategoryDeleted={() => {
                    void tagCategoriesQuery.refresh();
                }}
                {m}
            />
        {/key}
    </div>

    <div>
        <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
            <Database size={18} class="text-blue-600" />
            {m.feature_resources_title()} ({m.optional()})
        </h3>
        {#key initialData?.id || "new"}
            <EntityManager
                {m}
                title={m.feature_resources_title()}
                icon={Database}
                mode="embedded"
                type="event"
                entityId={initialData?.id}
                initialItems={initialData?.resources || []}
                filters={getResourceFilterGroups(m)}
                listItemsRemote={listResourcesWithHierarchy as any}
                fetchAssociationsRemote={fetchEntityResources as any}
                selectorGroupBy={(r: any) =>
                    r.locationNames?.length
                        ? r.locationNames
                        : r.locationName || m.no_location?.() || "No Location"}
                selectorSortField="maxOccupancy"
                selectorSortOrder="desc"
                hierarchical={true}
                groupIcon={MapPin}
                relatedQueries={[readEvent, readEventLive, listEvents, listEventsLive]}
                addAssociationRemote={async (p: any) => {
                    const res = await addResourceAssociation({
                        ...p,
                        resourceId: p.itemId,
                    } as any).updates(readEvent, readEventLive, listEvents, listEventsLive, fetchEntityResources);
                    if (res?.success)
                        toast.success(m.resource_synced_success());
                    else toast.error(m.resource_sync_failed());
                    return res;
                }}
                removeAssociationRemote={async (p: any) => {
                    const res = await removeResourceAssociation({
                        ...p,
                        resourceId: p.itemId,
                    } as any).updates(readEvent, readEventLive, listEvents, listEventsLive, fetchEntityResources);
                    if (res?.success)
                        toast.success(m.resource_unlinked_sync_cleaned());
                    else toast.error(m.resource_sync_failed());
                    return res;
                }}
                onchange={(ids: string[]) => {
                    selectedResourceIdsState = ids;
                    rf.fields.resourceIds.set(JSON.stringify(ids));
                }}
                createRemote={createResource}
                createSchema={createResourceSchema}
                updateRemote={updateResource}
                updateSchema={updateResourceSchema}
                readItemRemote={readResource}
                deleteItemRemote={deleteResourceRemote}
                searchPredicate={(r: any, q: string) =>
                    r.name.toLowerCase().includes(q.toLowerCase())}
                loadingLabel={m.loading_item({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                noItemsLabel={m.no_items_associated_label({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                noItemsFoundLabel={m.no_items_found({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                searchPlaceholder={m.search_placeholder({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                linkItemLabel={m.link_item_label({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                associatedItemLabel={m.associated_item_label({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                quickCreateLabel={m.quick_create()}
                closeSearchLabel={m.close_search()}
                editLabel={m.edit()}
                deleteLabel={m.delete()}
                unlinkLabel={m.unlink()}
                deleteForeverLabel={m.delete_forever({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                confirmUnlinkLabel={m.confirm_unlink_label({
                    item: m.feature_resources_title().toLowerCase(),
                })}
                selectAllLabel={m.select_all()}
                deselectAllLabel={m.deselect_all()}
            >
                {#snippet renderItemLabel(resItem: any)}
                    {@const hasSyncs = hasAllocationCalendars(resItem)}
                    <span
                        style="padding-left: {(resItem.level || 0) * 16}px"
                        class="inline-flex items-center gap-2 flex-wrap"
                    >
                        {#if (resItem.level || 0) > 0}
                            <span
                                class="text-gray-400 select-none text-xs shrink-0"
                                aria-hidden="true">↳</span
                            >
                        {/if}
                        <span
                            class="inline-block w-[3.5ch] text-right font-mono text-xs text-gray-500 tabular-nums shrink-0"
                            title={resItem.maxOccupancy != null
                                ? `${m.max_occupancy()}: ${resItem.maxOccupancy}`
                                : ""}
                        >
                            {resItem.maxOccupancy != null
                                ? resItem.maxOccupancy
                                : ""}
                        </span>
                        <span>{resItem.name}</span>
                        <span class="text-xs text-gray-500 font-normal">
                            ({resItem.type === "room"
                                ? m.room_type_suffix()
                                : m.equipment_type_suffix()})
                        </span>
                        {#if hasSyncs}
                            {@const avail = resourceAvailability[resItem.id]}
                            {#if availabilityLoading && !avail}
                                <span
                                    class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium border border-blue-100"
                                >
                                    <Loader2
                                        size={12}
                                        class="animate-spin text-blue-600"
                                    />
                                    {m.checking_availability()}
                                </span>
                            {:else if avail && !avail.available}
                                {#if avail.eventId}
                                    <a
                                        href={`/events/${avail.eventId}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-red-100 text-red-800 font-medium hover:bg-red-200 hover:text-red-900 transition-colors underline-offset-2 hover:underline"
                                        title={avail.reason ||
                                            (avail.eventTitle
                                                ? `${m.busy_conflict()}: ${avail.eventTitle}`
                                                : m.conflict_details())}
                                        onclick={(e) => e.stopPropagation()}
                                    >
                                        <span>🔴</span>
                                        <span class="max-w-[200px] truncate">
                                            {avail.eventTitle ||
                                                m.busy_conflict()}
                                        </span>
                                        <ExternalLink
                                            size={12}
                                            class="shrink-0 opacity-70"
                                        />
                                    </a>
                                {:else}
                                    <span
                                        class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-red-100 text-red-800 font-medium"
                                        title={avail.reason ||
                                            (avail.eventTitle
                                                ? `${m.busy_conflict()}: ${avail.eventTitle}`
                                                : m.conflict_details())}
                                    >
                                        <span>🔴</span>
                                        <span class="max-w-[200px] truncate">
                                            {avail.eventTitle ||
                                                m.busy_conflict()}
                                        </span>
                                    </span>
                                {/if}
                            {:else}
                                <span
                                    class="inline-flex items-center text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium"
                                    title={m.available()}
                                >
                                    🟢 {m.available()}
                                </span>
                            {/if}
                        {/if}
                    </span>
                {/snippet}
                {#snippet renderForm({
                    remoteFunction: rfForm,
                    schema,
                    id,
                    initialData: formData,
                    onSuccess,
                    onCancel,
                    onDelete,
                    isDeleting,
                }: any)}
                    {#if (locationsQuery.loading && !locationsQuery.current) || (resourcesQuery.loading && !resourcesQuery.current)}
                        <div class="p-4 flex justify-center">
                            <LoadingSection />
                        </div>
                    {:else if locationsQuery.error || resourcesQuery.error}
                        <div
                            class="p-4 border border-dashed rounded-lg text-sm text-red-500 text-center"
                        >
                            {locationsQuery.error?.message ||
                                resourcesQuery.error?.message ||
                                m.something_went_wrong()}
                        </div>
                    {:else}
                        <div class="p-4">
                            <ResourceForm
                                remoteFunction={rfForm}
                                validationSchema={schema}
                                isUpdating={!!id}
                                initialData={formData}
                                {onSuccess}
                                {onCancel}
                                {onDelete}
                                {isDeleting}
                                locations={availableLocations}
                                allResources={availableResources}
                            />
                        </div>
                    {/if}
                {/snippet}
            </EntityManager>
        {/key}
        <input
            {...rf.fields.resourceIds.as(
                "text",
                JSON.stringify(initialData?.resourceIds || []),
            )}
            class="hidden"
        />
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
            <label
                for="categoryBerlinDotDe"
                class="block text-sm font-medium text-gray-700 mb-1"
            >
                {m.berlin_de_category()}
            </label>
            <select
                {...rf.fields.categoryBerlinDotDe.as(
                    "text",
                    initialData?.categoryBerlinDotDe ?? "",
                )}
                class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300"
            >
                <option value="">{m.select_category()}</option>
                {#each BERLIN_DE_CATEGORIES as cat}
                    <option value={cat}>{cat}</option>
                {/each}
            </select>
        </div>
        <div>
            <label
                for="ticketPrice"
                class="block text-sm font-medium text-gray-700 mb-1"
            >
                {m.ticket_price()} <span class="text-red-500">*</span>
            </label>
            <div class="flex items-center gap-3 min-h-[42px]">
                {#if !isTicketPriceUnknown}
                    <div class="relative flex-1 flex items-center">
                        <input
                            {...rf.fields.ticketPrice.as(
                                "text",
                                initialData?.ticketPrice?.toString() ?? "",
                            )}
                            class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 {(
                                rf.fields.ticketPrice.issues() ?? []
                            ).length > 0
                                ? 'border-red-500'
                                : 'border-gray-300'}"
                            placeholder="e.g. 15.50"
                            onblur={() => {
                                void rf.validate().catch(() => {});
                            }}
                        />
                    </div>
                    <div class="w-28 shrink-0">
                        <select
                            {...rf.fields.currency.as(
                                "text",
                                initialData?.currency || "EUR",
                            )}
                            class="w-full px-2 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300 text-sm font-mono"
                        >
                            {#each SUPPORTED_CURRENCIES as c}
                                <option value={c.code}
                                    >{c.symbol} {c.code}</option
                                >
                            {/each}
                        </select>
                    </div>
                {:else}
                    <input {...rf.fields.ticketPrice.as("hidden", "0")} />
                    <input
                        {...rf.fields.currency.as(
                            "hidden",
                            initialData?.currency || "EUR",
                        )}
                    />
                {/if}
                <div class="flex items-center gap-2 whitespace-nowrap">
                    <input
                        {...rf.fields.ticketPriceUnknown.as(
                            "checkbox",
                            initialData?.id
                                ? !!initialData.ticketPriceUnknown
                                : true,
                        )}
                        id="ticketPriceUnknown"
                        class="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                    />
                    <label
                        for="ticketPriceUnknown"
                        class="text-sm text-gray-700 cursor-pointer"
                        >{m.ticket_price_unknown()}</label
                    >
                </div>
            </div>
            {#each rf.fields.ticketPrice.issues() ?? [] as issue}
                <p class="mt-1 text-sm text-red-600">
                    {translateIssue(issue.message, m)}
                </p>
            {/each}
        </div>
    </div>

    <div>
        <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
            <MapPin size={18} class="text-blue-600" />
            {m.feature_locations_title()}
        </h3>
        {#key initialData?.id || "new"}
            <EntityManager
                {m}
                title={m.feature_locations_title()}
                icon={MapPin}
                mode="embedded"
                {type}
                entityId={initialData?.id}
                initialItems={initialData?.locations || []}
                filters={getLocationFilterGroups(m)}
                listItemsRemote={listLocations as any}
                fetchAssociationsRemote={fetchEntityLocations as any}
                relatedQueries={[readEvent, readEventLive, listEvents, listEventsLive]}
                addAssociationRemote={(p: any) =>
                    addLocationAssociation({
                        ...p,
                        locationId: p.itemId,
                    } as any)}
                removeAssociationRemote={(p: any) =>
                    removeLocationAssociation({
                        ...p,
                        locationId: p.itemId,
                    } as any)}
                onchange={(ids: string[]) => {
                    selectedLocationIdsState = ids;
                    rf.fields.locationIds.set(JSON.stringify(ids));
                }}
                createRemote={createLocation}
                createSchema={createLocationSchema}
                updateRemote={updateLocation}
                updateSchema={updateLocationSchema}
                readItemRemote={readLocation}
                deleteItemRemote={deleteLocation}
                searchPredicate={(l: Location, q: string) => {
                    return (
                        l.name.toLowerCase().includes(q.toLowerCase()) ||
                        (l.roomId?.toLowerCase().includes(q.toLowerCase()) ??
                            false)
                    );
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
                    {location.name}
                    {location.roomId ? `(${location.roomId})` : ""}
                {/snippet}

                {#snippet renderForm({
                    remoteFunction: rf,
                    schema,
                    id,
                    initialData: formData = null,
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
                        {onSuccess}
                        {onCancel}
                        {onDelete}
                        {isDeleting}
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
                            errorSomethingWentWrong: m.something_went_wrong(),
                            enterLocationName: m.enter_location_name(),
                            streetName: m.street_placeholder(),
                            houseNumberPlaceholder:
                                m.house_number_placeholder(),
                            addressSuffixPlaceholder:
                                m.address_suffix_placeholder(),
                            zipCodePlaceholder: m.zip_code_placeholder(),
                            cityNamePlaceholder: m.city_placeholder(),
                            statePlaceholder: m.state_placeholder(),
                            countryPlaceholder: m.country_placeholder(),
                            enterRoomId: m.room_id_placeholder(),
                            latitudePlaceholder: m.latitude_placeholder(),
                            longitudePlaceholder: m.longitude_placeholder(),
                            what3wordsPlaceholder: m.what3words_placeholder(),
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
                JSON.stringify(initialData?.locationIds ?? []),
            )}
            class="hidden"
        />
    </div>
</div>

<div class="bg-white shadow rounded-lg p-6 space-y-4">
    <h2 class="text-xl font-semibold mb-4 border-b pb-2">
        {m.guest_options()}
    </h2>

    <div class="space-y-3">
        <label class="flex items-center gap-2">
            <input
                {...rf.fields.guestsCanInviteOthers.as(
                    "checkbox",
                    initialData?.guestsCanInviteOthers ?? false,
                )}
                class="w-4 h-4 text-blue-600"
            />
            <span class="text-sm text-gray-700">{m.guests_invite()}</span>
        </label>
        <label class="flex items-center gap-2">
            <input
                {...rf.fields.guestsCanModify.as(
                    "checkbox",
                    initialData?.guestsCanModify ?? false,
                )}
                class="w-4 h-4 text-blue-600"
            />
            <span class="text-sm text-gray-700">{m.guests_modify()}</span>
        </label>
        <label class="flex items-center gap-2">
            <input
                {...rf.fields.guestsCanSeeOtherGuests.as(
                    "checkbox",
                    initialData?.guestsCanSeeOtherGuests ?? false,
                )}
                class="w-4 h-4 text-blue-600"
            />
            <span class="text-sm text-gray-700">{m.guests_see_others()}</span>
        </label>
        <label class="flex items-center gap-2">
            <input
                {...rf.fields.isPublic.as(
                    "checkbox",
                    initialData?.isPublic ?? true,
                )}
                class="w-4 h-4 text-blue-600"
            />
            <span class="text-sm text-gray-700">{m.public_event()}</span>
        </label>
    </div>

    <div class="mt-6">
        <h3 class="text-sm font-medium text-gray-700 mb-2">
            {m.reminders()}
        </h3>
        <label class="flex items-center gap-2 mb-4">
            <input
                {...rf.fields.reminders.useDefault.as(
                    "checkbox",
                    (initialData?.reminders as any)?.useDefault ?? true,
                )}
                class="w-4 h-4 text-blue-600"
            />
            <span class="text-sm text-gray-700"
                >{m.use_default_reminders()}</span
            >
        </label>

        {#if !useDefaultReminders}
            <div class="space-y-3">
                {#each reminders as _, i}
                    <div class="flex gap-2 items-center">
                        <div class="flex-1">
                            <select
                                {...rf.fields.reminders.overrides[i].method.as(
                                    "text",
                                )}
                                class="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500"
                            >
                                <option value="popup">{m.notification()}</option
                                >
                                <option value="email">{m.email()}</option>
                            </select>
                        </div>
                        <div class="flex-1">
                            <input
                                {...rf.fields.reminders.overrides[i].minutes.as(
                                    "number",
                                )}
                                class="w-full px-4 py-2 border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500"
                                min="0"
                            />
                        </div>
                        <button
                            type="button"
                            class="p-2 text-red-600 hover:bg-red-50 rounded-md"
                            onclick={() => removeReminder(rf, i)}
                        >
                            &times;
                        </button>
                    </div>
                {/each}
                <button
                    type="button"
                    class="text-sm text-blue-600 hover:text-blue-800"
                    onclick={() => addReminder(rf)}
                >
                    + {m.add_item({ item: m.reminder_label() })}
                </button>
            </div>
        {/if}
    </div>

    {#if rf.fields.contactPartySizesJson}
        <input
            {...rf.fields.contactPartySizesJson.as(
                "hidden",
                JSON.stringify(contactPartySizes),
            )}
        />
    {/if}
    {#if rf.fields.contactParticipationStatusesJson}
        <input
            {...rf.fields.contactParticipationStatusesJson.as(
                "hidden",
                JSON.stringify(contactParticipationStatuses),
            )}
        />
    {/if}

    {#snippet sharedContactRenderForm({
        remoteFunction: rfContact,
        schema,
        initialData: formData = {},
        onSuccess,
        onCancel,
        onDelete,
        isDeleting,
        id,
    }: any)}
        <ContactForm
            remoteFunction={rfContact}
            {schema}
            initialData={formData}
            {onSuccess}
            {onCancel}
            {onDelete}
            {isDeleting}
            contactId={id}
        >
            {#snippet children({ onLocationsChange }: any)}
                <div class="mt-8 border-t pt-8">
                    <h3
                        class="text-lg font-semibold mb-2 flex items-center gap-2"
                    >
                        <MapPin size={18} class="text-blue-600" />
                        {m.feature_locations_title()}
                    </h3>
                    {#key id || "new"}
                        <EntityManager
                            {m}
                            title={m.feature_locations_title()}
                            icon={MapPin}
                            mode="embedded"
                            type="contact"
                            entityId={id}
                            initialItems={(
                                (formData as any)?.locationAssociations || []
                            )
                                .map((la: any) => la.location)
                                .filter(Boolean)}
                            filters={getLocationFilterGroups(m)}
                            onchange={onLocationsChange}
                            listItemsRemote={listLocations as any}
                            fetchAssociationsRemote={fetchEntityLocations as any}
                            addAssociationRemote={async (p: any) =>
                                addLocationAssociation({
                                    ...p,
                                    locationId: p.itemId,
                                } as any)}
                            removeAssociationRemote={async (p: any) =>
                                removeLocationAssociation({
                                    ...p,
                                    locationId: p.itemId,
                                } as any)}
                            createRemote={createLocation}
                            createSchema={createLocationSchema}
                            updateRemote={updateLocation}
                            updateSchema={updateLocationSchema}
                            readItemRemote={readLocation}
                            deleteItemRemote={deleteLocation}
                            searchPredicate={(l: any, q: string) => {
                                return (
                                    l.name
                                        .toLowerCase()
                                        .includes(q.toLowerCase()) ||
                                    (l.roomId
                                        ?.toLowerCase()
                                        .includes(q.toLowerCase()) ??
                                        false)
                                );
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
                            bulkDeleteLabel={m.delete_selected({
                                count: 0,
                            })}
                            selectAllLabel={m.select_all()}
                            deselectAllLabel={m.deselect_all()}
                            confirmUnlinkLabel={m.confirm_unlink_label({
                                item: m.location(),
                            })}
                        >
                            {#snippet renderItemLabel(location: any)}
                                {location.name}
                                {location.roomId ? `(${location.roomId})` : ""}
                            {/snippet}
                            {#snippet renderForm({
                                remoteFunction: rfLocation,
                                schema: locSchema,
                                id: locId,
                                initialData: locFormData = null,
                                onSuccess: locSuccess,
                                onCancel: locCancel,
                                onDelete: locDelete,
                                isDeleting: locDeleting,
                            }: any)}
                                <LocationForm
                                    remoteFunction={rfLocation}
                                    validationSchema={locSchema}
                                    isUpdating={!!locId}
                                    initialData={locFormData}
                                    onSuccess={locSuccess}
                                    onCancel={locCancel}
                                    onDelete={locDelete}
                                    isDeleting={locDeleting}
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
                                        inclusivitySupport:
                                            m.inclusivity_support(),
                                        isPublic: m.public(),
                                        heroImage: m.hero_image(),
                                        saveChanges: m.save_changes(),
                                        createLocation: m.create_location(),
                                        cancel: m.cancel(),
                                        saving: m.loading(),
                                        creating: m.creating(),
                                        successfullySaved:
                                            m.successfully_saved(),
                                        errorSomethingWentWrong:
                                            m.something_went_wrong(),
                                        enterLocationName:
                                            m.enter_location_name(),
                                        streetName: m.street_placeholder(),
                                        houseNumberPlaceholder:
                                            m.house_number_placeholder(),
                                        addressSuffixPlaceholder:
                                            m.address_suffix_placeholder(),
                                        zipCodePlaceholder:
                                            m.zip_code_placeholder(),
                                        cityNamePlaceholder:
                                            m.city_placeholder(),
                                        statePlaceholder: m.state_placeholder(),
                                        countryPlaceholder:
                                            m.country_placeholder(),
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
                </div>
            {/snippet}
        </ContactForm>
    {/snippet}

    <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
        <User size={18} class="text-blue-600" />
        {m.feature_contacts_title()}
    </h3>
    {#key initialData?.id || "new"}
        <ContactManager
            {m}
            title={m.feature_contacts_title()}
            icon={User}
            mode="embedded"
            type="event"
            entityId={initialData?.id}
            initialItems={initialData?.contacts || []}
            filters={getContactFilterGroups(m)}
            onchange={(ids: string[], items?: any[]) => {
                void handleContactsChange(ids, items);
            }}
            listItemsRemote={listContacts as any}
            fetchAssociationsRemote={fetchEntityContacts as any}
            relatedQueries={[readEvent, readEventLive, listEvents, listEventsLive]}
            addAssociationRemote={(p: any) =>
                addAssociation({ ...p, contactId: p.itemId } as any)}
            removeAssociationRemote={(p: any) =>
                removeAssociation({ ...p, contactId: p.itemId } as any)}
            createRemote={createContact}
            createSchema={createContactSchema}
            updateRemote={updateContact}
            updateSchema={updateContactSchema}
            readItemRemote={readContact}
            deleteItemRemote={deleteContact}
            searchPredicate={matchContactSearch}
            renderForm={sharedContactRenderForm}
        >
            {#snippet renderItemLabel(contactItem: any)}
                {@const contactName =
                    contactItem.displayName ||
                    `${contactItem.givenName || ""} ${contactItem.familyName || ""}`.trim() ||
                    contactItem.company ||
                    m.unnamed_contact()}
                {@const contactTags = contactItem.tags || []}
                {@const isEmployee = contactTags.some((ct: any) => {
                    const tagName = (
                        ct.name ||
                        ct.tag?.name ||
                        ""
                    ).toLowerCase();
                    return tagName === "employee" || tagName === "employees";
                })}
                <span class="inline-flex items-center gap-2 flex-wrap">
                    <span>{contactName}</span>
                    {#if isEmployee}
                        {@const avail = contactAvailability[contactItem.id]}
                        {#if availabilityLoading && !avail}
                            <span
                                class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium border border-blue-100"
                            >
                                <Loader2
                                    size={12}
                                    class="animate-spin text-blue-600"
                                />
                                {m.checking_availability()}
                            </span>
                        {:else if avail && !avail.available}
                            {#if avail.eventId}
                                <a
                                    href={`/events/${avail.eventId}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-red-100 text-red-800 font-medium hover:bg-red-200 hover:text-red-900 transition-colors underline-offset-2 hover:underline"
                                    title={avail.reason ||
                                        (avail.eventTitle
                                            ? `${m.busy_conflict()}: ${avail.eventTitle}`
                                            : m.conflict_details())}
                                    onclick={(e) => e.stopPropagation()}
                                >
                                    <span>🔴</span>
                                    <span class="max-w-[200px] truncate">
                                        {avail.eventTitle || m.busy_conflict()}
                                    </span>
                                    <ExternalLink
                                        size={12}
                                        class="shrink-0 opacity-70"
                                    />
                                </a>
                            {:else}
                                <span
                                    class="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-red-100 text-red-800 font-medium"
                                    title={avail.reason ||
                                        (avail.eventTitle
                                            ? `${m.busy_conflict()}: ${avail.eventTitle}`
                                            : m.conflict_details())}
                                >
                                    <span>🔴</span>
                                    <span class="max-w-[200px] truncate">
                                        {avail.eventTitle || m.busy_conflict()}
                                    </span>
                                </span>
                            {/if}
                        {:else}
                            <span
                                class="inline-flex items-center text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium"
                                title={m.available()}
                            >
                                🟢 {m.available()}
                            </span>
                        {/if}
                    {/if}
                </span>
            {/snippet}

            {#snippet rolesSnippet(contact: any)}
                <EventContactRoleSelector
                    {contact}
                    eventId={initialData?.id}
                    selectedRoleIds={contactRolesState[contact.id] ?? []}
                    onchange={(newRoleIds: string[]) => {
                        contactRolesState[contact.id] = newRoleIds;
                        rf.fields.contactRolesJson.set(
                            JSON.stringify(contactRolesState),
                        );
                    }}
                    onopenManager={() => (isRoleManagerOpen = true)}
                />
            {/snippet}

            {#snippet participationSnippet(contact: any)}
                <div class="flex items-center gap-2 flex-wrap">
                    <select
                        value={contactParticipationStatuses[contact.id] ??
                            contact.participationStatus ??
                            "needsAction"}
                        onchange={(e) =>
                            handleParticipationStatusChange(
                                contact,
                                e.currentTarget.value,
                            )}
                        class="text-xs bg-transparent border-0 focus:ring-0 cursor-pointer text-gray-500 hover:text-blue-600 font-medium"
                    >
                        <option value="needsAction">{m.needs_action()}</option>
                        <option value="accepted">{m.accepted()}</option>
                        <option value="declined">{m.declined()}</option>
                        <option value="tentative">{m.tentative()}</option>
                    </select>
                    <label
                        class="inline-flex items-center gap-1 text-xs text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 border border-gray-200"
                        title={m.party_size?.() || "Party Size"}
                    >
                        <Users size={11} class="text-gray-400" />
                        <input
                            type="number"
                            min="1"
                            value={contactPartySizes[contact.id] ??
                                contact.partySize ??
                                1}
                            onchange={(e) =>
                                handlePartySizeChange(
                                    contact,
                                    parseInt(e.currentTarget.value, 10),
                                )}
                            onclick={(e) => e.stopPropagation()}
                            class="w-10 text-xs text-center bg-transparent border-0 p-0 focus:ring-0 font-semibold text-gray-700"
                            aria-label={m.party_size?.() || "Party Size"}
                        />
                    </label>
                </div>
            {/snippet}

            {#snippet footerSnippet()}
                <div
                    class="pt-2 mt-2 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                    <div class="flex items-center gap-2 min-w-0">
                        <Users size={15} class="text-blue-600 shrink-0" />
                        <label
                            for="participants-count-input"
                            class="font-semibold text-gray-900 shrink-0"
                        >
                            {m.participants_count()}
                        </label>
                        <span class="text-xs text-gray-500 truncate">
                            ({m.participants_party_help?.({
                                contacts: String(currentContactIds.length),
                                headcount: String(contactsHeadcount),
                                baseline: String(baseline),
                            }) ||
                                m.participants_baseline_help({
                                    contacts: String(currentContactIds.length),
                                    baseline: String(baseline),
                                })})
                        </span>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onclick={() => updateBaseline(-1)}
                            disabled={baseline <= 0}
                            aria-label={m.decrease_participants()}
                            class="h-8 w-8"
                        >
                            <Minus size={14} />
                        </Button>

                        <input
                            id="participants-count-input"
                            {...rf.fields.participantsCount.as(
                                "number",
                                totalParticipants,
                            )}
                            type="number"
                            min={contactsHeadcount}
                            oninput={handleParticipantsInput}
                            onblur={handleParticipantsBlur}
                            class="w-16 h-8 text-center font-bold text-sm border border-gray-300 rounded-md bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                        />

                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            onclick={() => updateBaseline(1)}
                            aria-label={m.increase_participants()}
                            class="h-8 w-8"
                        >
                            <Plus size={14} />
                        </Button>
                    </div>
                </div>
            {/snippet}
        </ContactManager>
    {/key}
    <input
        {...rf.fields.contactIds.as("text", JSON.stringify(currentContactIds))}
        class="hidden"
    />
    <input
        {...rf.fields.contactRolesJson.as(
            "text",
            JSON.stringify(contactRolesState),
        )}
        class="hidden"
    />

    <EventRoleManagerModal
        bind:open={isRoleManagerOpen}
        onclose={async () => {
            try {
                await rolesQuery.refresh();
            } catch (e) {
                console.error(e);
            }
        }}
    />

    <!-- Sign Ups Control (below Contacts Manager) -->
    <div
        class="mt-6 mb-6 p-4 bg-gray-50 rounded-xl border border-gray-200 space-y-4"
    >
        <div>
            <span class="text-base font-semibold text-gray-900 block">
                {m.sign_ups?.() || "Sign Ups"}
            </span>
            <p class="text-xs text-gray-500 mt-1">
                {m.sign_ups_help?.() ||
                    "Choose whether external visitors can register for this event online."}
            </p>
        </div>
        <div
            class="flex flex-wrap gap-3"
            role="radiogroup"
            aria-label={m.sign_ups?.() || "Sign Ups"}
        >
            {#each [{ value: "off", label: m.sign_ups_off?.() || "Off" }, { value: "recommended", label: m.sign_ups_recommended?.() || "Recommended" }, { value: "required", label: m.sign_ups_required?.() || "Required" }] as option (option.value)}
                <label
                    class="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-sm font-medium cursor-pointer transition-colors {signUpMode ===
                    option.value
                        ? 'bg-blue-50 border-blue-500 text-blue-800 shadow-2xs'
                        : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}"
                >
                    <input
                        {...rf.fields.signUpMode.as(
                            "radio",
                            option.value,
                            initialSignUpMode === option.value,
                        )}
                        class="h-4 w-4 text-blue-600 border-gray-300 focus:ring-blue-500"
                    />
                    <span>{option.label}</span>
                </label>
            {/each}
        </div>

        {#if signUpMode === "recommended" || signUpMode === "required"}
            <div class="pt-3 border-t border-gray-200 space-y-3">
                <label class="inline-flex items-center gap-2.5 text-sm font-medium text-gray-800 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={signUpLimitEnabled}
                        onchange={(e) => {
                            const checked = e.currentTarget.checked;
                            signUpLimitEnabled = checked;
                            if (!checked) {
                                signUpMaxOverridden = false;
                                rf.fields.signUpLimitEnabled?.set("false");
                                rf.fields.signUpMaxParticipantsOverridden?.set("false");
                                rf.fields.signUpMaxParticipants?.set("");
                            } else {
                                if (!signUpMaxOverridden && defaultSignUpCapacity !== null) {
                                    manualSignUpMax = String(defaultSignUpCapacity);
                                }
                                rf.fields.signUpLimitEnabled?.set("true");
                                rf.fields.signUpMaxParticipantsOverridden?.set(String(signUpMaxOverridden));
                                rf.fields.signUpMaxParticipants?.set(displayedMaxParticipants);
                            }
                            void rf.validate().catch(() => {});
                        }}
                        class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>{m.sign_up_limit_enabled_label()}</span>
                </label>

                {#if signUpLimitEnabled}
                    <div class="pl-6 space-y-2">
                        <div class="flex flex-wrap items-center gap-3">
                            <div class="w-40">
                                <label
                                    for="sign-up-max-participants"
                                    class="block text-xs font-medium text-gray-700 mb-1"
                                >
                                    {m.sign_up_max_participants_label()}
                                </label>
                                <input
                                    id="sign-up-max-participants"
                                    type="number"
                                    min="1"
                                    step="1"
                                    required={signUpLimitEnabled}
                                    value={displayedMaxParticipants}
                                    oninput={(e) => {
                                        const val = e.currentTarget.value;
                                        manualSignUpMax = val;
                                        signUpMaxOverridden = true;
                                        rf.fields.signUpMaxParticipants?.set(val);
                                        rf.fields.signUpMaxParticipantsOverridden?.set("true");
                                        void rf.validate().catch(() => {});
                                    }}
                                    onblur={() => {
                                        void rf.validate().catch(() => {});
                                    }}
                                    class="w-full px-3 py-1.5 border rounded-md text-sm bg-white focus:ring-2 focus:ring-blue-500 {(
                                        rf.fields.signUpMaxParticipants.issues() ?? []
                                    ).length > 0
                                        ? 'border-red-500'
                                        : 'border-gray-300'}"
                                />
                            </div>
                            <div class="flex flex-wrap items-center gap-2 pt-4 text-xs">
                                {#if signUpMaxOverridden && defaultSignUpCapacity !== null}
                                    <span class="px-2 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                        {m.sign_up_max_participants_overridden_hint({ count: String(defaultSignUpCapacity) })}
                                    </span>
                                    <button
                                        type="button"
                                        onclick={() => {
                                            signUpMaxOverridden = false;
                                            manualSignUpMax = String(defaultSignUpCapacity);
                                            rf.fields.signUpMaxParticipantsOverridden?.set("false");
                                            rf.fields.signUpMaxParticipants?.set(String(defaultSignUpCapacity));
                                            void rf.validate().catch(() => {});
                                        }}
                                        class="px-2 py-1 rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 font-medium"
                                    >
                                        {m.sign_up_max_participants_reset()}
                                    </button>
                                {:else if defaultSignUpCapacitySource === "rooms" && defaultSignUpCapacity !== null}
                                    <span class="px-2 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200">
                                        {m.sign_up_max_participants_default_rooms_hint({ count: String(defaultSignUpCapacity) })}
                                    </span>
                                {:else if defaultSignUpCapacitySource === "locations" && defaultSignUpCapacity !== null}
                                    <span class="px-2 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200">
                                        {m.sign_up_max_participants_default_locations_hint({ count: String(defaultSignUpCapacity) })}
                                    </span>
                                {:else}
                                    <span class="text-gray-500">
                                        {m.sign_up_max_participants_no_default_hint()}
                                    </span>
                                {/if}
                            </div>
                        </div>
                        {#each rf.fields.signUpMaxParticipants.issues() ?? [] as issue, issueIdx (`${issue.message}_${issueIdx}`)}
                            <p class="text-sm text-red-600">
                                {translateIssue(issue.message, m)}
                            </p>
                        {/each}
                    </div>
                {/if}
            </div>
        {/if}

        {#if signUpMode === "required"}
            <div class="pt-3 border-t border-gray-200 space-y-4">
                <!-- Optional Sign-up Closure Date, Time & Timezone -->
                <div class="space-y-2">
                    <div
                        class="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                    >
                        <div class="sm:col-span-5">
                            <label
                                for="sign-up-closure-date"
                                class="text-sm font-medium text-gray-800 flex items-center gap-1.5 mb-1"
                            >
                                <Calendar size={15} class="text-blue-600" />
                                <span>{m.sign_up_closure_date()}</span>
                            </label>
                            <input
                                id="sign-up-closure-date"
                                type="date"
                                value={signUpClosureDatePart}
                                oninput={(e) => {
                                    signUpClosureDatePart =
                                        e.currentTarget.value;
                                    if (!signUpClosureTime) {
                                        signUpClosureTime =
                                            DEFAULT_SIGN_UP_CLOSURE_TIME;
                                    }
                                    syncSignUpClosureField(
                                        signUpClosureDatePart,
                                        signUpClosureTime,
                                        signUpClosureTimeZone,
                                    );
                                }}
                                class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300 bg-white text-sm"
                            />
                        </div>

                        <div class="sm:col-span-4">
                            <div class="flex items-center justify-between mb-1">
                                <label
                                    for="sign-up-closure-time"
                                    class="text-sm font-medium text-gray-800 flex items-center gap-1.5"
                                >
                                    <Clock size={15} class="text-blue-600" />
                                    <span>{m.sign_up_closure_time()}</span>
                                </label>
                                <button
                                    type="button"
                                    class="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors {showClosureTimeZone ||
                                    (signUpClosureTimeZone &&
                                        signUpClosureTimeZone !==
                                            browserTimezone)
                                        ? 'text-blue-600 bg-blue-50'
                                        : ''}"
                                    title="{m.timezone()}: {signUpClosureTimeZone ||
                                        browserTimezone}"
                                    onclick={() =>
                                        (showClosureTimeZone =
                                            !showClosureTimeZone)}
                                    aria-label="{m.timezone()}: {signUpClosureTimeZone ||
                                        browserTimezone}"
                                >
                                    <Globe size={16} />
                                </button>
                            </div>
                            <input
                                id="sign-up-closure-time"
                                type="time"
                                value={signUpClosureTime}
                                placeholder={DEFAULT_SIGN_UP_CLOSURE_TIME}
                                oninput={(e) => {
                                    signUpClosureTime =
                                        e.currentTarget.value ||
                                        DEFAULT_SIGN_UP_CLOSURE_TIME;
                                    syncSignUpClosureField(
                                        signUpClosureDatePart,
                                        signUpClosureTime,
                                        signUpClosureTimeZone,
                                    );
                                }}
                                class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300 bg-white text-sm"
                            />
                        </div>

                        {#if signUpClosureDatePart}
                            <div class="sm:col-span-3 flex items-end">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onclick={() => {
                                        signUpClosureDatePart = "";
                                        signUpClosureTime =
                                            DEFAULT_SIGN_UP_CLOSURE_TIME;
                                        signUpClosureTimeZone = browserTimezone;
                                        showClosureTimeZone = false;
                                        rf.fields.signUpClosureDate?.set("");
                                    }}
                                    class="inline-flex items-center gap-1 text-xs h-9"
                                >
                                    <X size={13} />
                                    <span>{m.sign_up_closure_date_clear()}</span
                                    >
                                </Button>
                            </div>
                        {/if}
                    </div>

                    {#if showClosureTimeZone}
                        <div class="sm:w-1/2 pt-1">
                            <div class="flex items-center justify-between mb-1">
                                <label
                                    for="sign-up-closure-timezone"
                                    class="block text-sm font-medium text-gray-700"
                                >
                                    {m.timezone()}
                                </label>
                                <button
                                    type="button"
                                    class="text-gray-400 hover:text-gray-600 p-0.5 rounded"
                                    title={m.close?.() ?? "Close"}
                                    onclick={() =>
                                        (showClosureTimeZone = false)}
                                >
                                    <X size={13} />
                                </button>
                            </div>
                            <input
                                id="sign-up-closure-timezone"
                                type="text"
                                list="timezones"
                                value={signUpClosureTimeZone}
                                placeholder={browserTimezone}
                                oninput={(e) => {
                                    signUpClosureTimeZone =
                                        e.currentTarget.value;
                                    syncSignUpClosureField(
                                        signUpClosureDatePart,
                                        signUpClosureTime,
                                        signUpClosureTimeZone,
                                    );
                                }}
                                class="w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 border-gray-300 bg-white text-sm"
                            />
                        </div>
                    {/if}

                    <p class="text-xs text-gray-500">
                        {m.sign_up_closure_date_help()}
                    </p>

                    {#if isSeriesMasterForm}
                        <div class="pt-1 space-y-1.5">
                            <div class="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    class="inline-flex items-center gap-2 text-sm px-3 py-1.5 rounded-md border transition-colors bg-white border-gray-300 text-gray-700 hover:bg-gray-50 hover:text-gray-900 cursor-pointer"
                                    onclick={() => {
                                        showSignUpRecurrenceDialog = true;
                                    }}
                                >
                                    <RefreshCw
                                        size={15}
                                        class={effectiveSignUpRecurrence
                                            ? "text-blue-600"
                                            : ""}
                                    />
                                    <span class="text-left"
                                        >{signUpRecurrenceText}</span
                                    >
                                </button>
                                {#if signUpRecurrenceOverridden}
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-800"
                                    >
                                        {m.sign_up_recurrence_overridden_badge()}
                                    </span>
                                    <button
                                        type="button"
                                        class="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 underline"
                                        onclick={() => {
                                            rf.fields.signUpRecurrence?.set("");
                                        }}
                                    >
                                        <RotateCcw size={12} />
                                        {m.sign_up_recurrence_reset_default()}
                                    </button>
                                {:else if effectiveSignUpRecurrence}
                                    <span
                                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-50 text-blue-700"
                                    >
                                        {m.sign_up_recurrence_default_badge()}
                                    </span>
                                {/if}
                            </div>
                            {#if !signUpClosureDatePart}
                                <p class="text-xs text-gray-500">
                                    {m.sign_up_recurrence_optional_date_hint()}
                                </p>
                            {/if}
                        </div>

                        {#if showSignUpRecurrenceDialog}
                            <RecurrenceDialog
                                bind:open={showSignUpRecurrenceDialog}
                                value={effectiveSignUpRecurrence || null}
                                startDate={signUpClosureDatePart ||
                                    rf.fields.startDate.value() ||
                                    currentStartDateVal}
                                title={m.sign_up_recurrence_title()}
                                description={m.sign_up_recurrence_description()}
                                onchange={(val: string | null) => {
                                    const next = (val ?? "").trim();
                                    rf.fields.signUpRecurrence?.set(
                                        next && next !== seriesRecurrenceRule
                                            ? next
                                            : "",
                                    );
                                }}
                            />
                        {/if}
                    {:else if isSeries}
                        <div
                            class="pt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600"
                        >
                            <span
                                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-gray-200 bg-gray-50 text-gray-700"
                            >
                                <RefreshCw size={13} class="text-blue-600" />
                                <span>{signUpRecurrenceText}</span>
                            </span>
                            <span>{m.sign_up_recurrence_instance_hint()}</span>
                            {#if seriesMasterId}
                                <a
                                    href="/events/{seriesMasterId}"
                                    class="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 font-medium underline"
                                >
                                    {m.edit_series()}
                                </a>
                            {/if}
                        </div>
                    {/if}
                </div>

                <!-- Sign-up Contact (defaults to "Kontakt" role, overridable via shared ContactManager) -->
                <div class="space-y-2 pt-3 border-t border-gray-200/70">
                    <div
                        class="flex items-center justify-between gap-2 flex-wrap"
                    >
                        <div class="flex items-center gap-2 flex-wrap">
                            <span
                                class="text-sm font-medium text-gray-800 flex items-center gap-1.5"
                            >
                                <User size={15} class="text-blue-600" />
                                <span>{m.sign_up_contact()}</span>
                            </span>
                            {#if signUpContactOverridden}
                                <span
                                    class="px-2 py-0.5 text-[11px] font-medium rounded-full bg-amber-100 text-amber-800 border border-amber-200"
                                >
                                    {m.sign_up_contact_overridden_badge()}
                                </span>
                            {:else}
                                <span
                                    class="px-2 py-0.5 text-[11px] font-medium rounded-full bg-blue-100 text-blue-800 border border-blue-200"
                                >
                                    {m.sign_up_contact_default_badge()}
                                </span>
                            {/if}
                        </div>
                        {#if signUpContactOverridden}
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onclick={resetSignUpContactToDefault}
                                class="inline-flex items-center gap-1.5 text-xs"
                            >
                                <RotateCcw size={13} />
                                <span>{m.sign_up_contact_reset_default()}</span>
                            </Button>
                        {/if}
                    </div>
                    <p class="text-xs text-gray-500">
                        {m.sign_up_contact_help()}
                    </p>

                    {#key signUpContactKey}
                        <ContactManager
                            {m}
                            title={m.sign_up_contact()}
                            icon={User}
                            mode="embedded"
                            singleSelect={true}
                            initialItems={effectiveSignUpContact
                                ? [effectiveSignUpContact]
                                : []}
                            filters={getContactFilterGroups(m)}
                            onchange={(ids: string[], items?: any[]) => {
                                handleSignUpContactChange(ids, items);
                            }}
                            listItemsRemote={listContacts as any}
                            createRemote={createContact}
                            createSchema={createContactSchema}
                            updateRemote={updateContact}
                            updateSchema={updateContactSchema}
                            readItemRemote={readContact}
                            deleteItemRemote={deleteContact}
                            searchPredicate={matchContactSearch}
                            renderForm={sharedContactRenderForm}
                            noItemsLabel={m.sign_up_contact_none()}
                        />
                    {/key}
                </div>
            </div>
        {/if}

        {#if (signUpMode === "required" && combinedSignUpClosureIso) || initialData?.signUpClosureDate}
            <input
                {...rf.fields.signUpClosureDate.as(
                    "hidden",
                    signUpMode === "required" ? combinedSignUpClosureIso : "",
                )}
            />
        {/if}
        {#if (signUpMode === "required" && isSeriesMasterForm && effectiveSignUpRecurrence) || initialData?.signUpRecurrence}
            <input
                {...rf.fields.signUpRecurrence.as(
                    "hidden",
                    signUpMode === "required" && isSeriesMasterForm
                        ? effectiveSignUpRecurrence
                        : "",
                )}
            />
        {/if}
        {#if (signUpMode === "required" && effectiveSignUpContactId) || initialData?.signUpContactId}
            <input
                {...rf.fields.signUpContactId.as(
                    "hidden",
                    signUpMode === "required"
                        ? (effectiveSignUpContactId ?? "")
                        : "",
                )}
            />
        {/if}
        {#if (signUpMode === "required" && signUpContactOverridden) || initialData?.signUpContactOverridden}
            <input
                {...rf.fields.signUpContactOverridden.as(
                    "hidden",
                    signUpMode === "required"
                        ? String(signUpContactOverridden)
                        : "false",
                )}
            />
        {/if}
        {#if signUpMode === "recommended" || signUpMode === "required"}
            <input
                {...rf.fields.signUpLimitEnabled.as(
                    "hidden",
                    String(signUpLimitEnabled),
                )}
            />
            {#if signUpLimitEnabled}
                <input
                    {...rf.fields.signUpMaxParticipants.as(
                        "hidden",
                        displayedMaxParticipants,
                    )}
                />
                <input
                    {...rf.fields.signUpMaxParticipantsOverridden.as(
                        "hidden",
                        String(signUpMaxOverridden),
                    )}
                />
            {:else if initialData?.signUpMaxParticipants || initialData?.signUpMaxParticipantsOverridden}
                <input {...rf.fields.signUpMaxParticipants.as("hidden", "")} />
                <input
                    {...rf.fields.signUpMaxParticipantsOverridden.as(
                        "hidden",
                        "false",
                    )}
                />
            {/if}
        {:else if initialData?.signUpLimitEnabled || initialData?.signUpMaxParticipants || initialData?.signUpMaxParticipantsOverridden}
            <input {...rf.fields.signUpLimitEnabled.as("hidden", "false")} />
            <input {...rf.fields.signUpMaxParticipants.as("hidden", "")} />
            <input
                {...rf.fields.signUpMaxParticipantsOverridden.as(
                    "hidden",
                    "false",
                )}
            />
        {/if}
    </div>

    <div class="pt-4 border-t border-gray-100">
        <h3 class="text-lg font-semibold mb-2 flex items-center gap-2">
            <Receipt size={18} class="text-blue-600" />
            {m.feature_prices_title?.() || "Prices"} ({m.optional?.() ||
                "optional"})
        </h3>
        {#key initialData?.id || "new"}
            <EntityManager
                {m}
                title={m.feature_prices_title?.() || "Prices"}
                icon={Receipt}
                mode="embedded"
                type="event"
                entityId={initialData?.id}
                initialItems={initialData?.prices || []}
                sortField="name"
                selectorSortField="name"
                listItemsRemote={listPrices as any}
                fetchAssociationsRemote={fetchEntityPrices as any}
                relatedQueries={[readEvent, readEventLive, listEvents, listEventsLive]}
                addAssociationRemote={(p: any) =>
                    addPriceAssociation({ ...p, priceId: p.itemId } as any)}
                removeAssociationRemote={(p: any) =>
                    removePriceAssociation({ ...p, priceId: p.itemId } as any)}
                onchange={(ids: string[], items: any[]) => {
                    currentPrices = items;
                    rf.fields.priceIds.set(JSON.stringify(ids));
                }}
                createRemote={createPrice}
                createSchema={createPriceSchema}
                updateRemote={updatePrice}
                updateSchema={updatePriceSchema}
                readItemRemote={readPrice}
                deleteItemRemote={deletePrices}
                searchPredicate={(priceItem: any, q: string) => {
                    const qLower = q.toLowerCase();
                    return (
                        priceItem.name?.toLowerCase().includes(qLower) ||
                        priceItem.description?.toLowerCase().includes(qLower)
                    );
                }}
                loadingLabel={m.loading_item?.({
                    item: m.prices?.() || "Prices",
                }) || "Loading prices..."}
                noItemsLabel={m.no_items_associated_label?.({
                    item: m.prices?.() || "Prices",
                }) || "No prices associated"}
                noItemsFoundLabel={m.no_items_found?.({
                    item: m.prices?.() || "Prices",
                }) || "No prices found"}
                searchPlaceholder={m.search_placeholder?.({
                    item: m.prices?.() || "Prices",
                }) || "Search prices..."}
                linkItemLabel={m.link_item_label?.({
                    item: m.price_list?.() || "Price List",
                }) || "Link Price List"}
                associatedItemLabel={m.associated_item_label?.({
                    item: m.prices?.() || "Prices",
                }) || "Associated Prices"}
                quickCreateLabel={m.quick_create?.() || "Quick Create"}
                closeSearchLabel={m.close_search?.() || "Close"}
                editLabel={m.edit?.() || "Edit"}
                deleteLabel={m.delete?.() || "Delete"}
                unlinkLabel={m.unlink?.() || "Unlink"}
                deleteForeverLabel={m.delete_forever?.({
                    item: m.price_list?.() || "Price List",
                }) || "Delete Price List"}
                confirmUnlinkLabel={m.confirm_unlink_label?.({
                    item: m.price_list?.() || "Price List",
                }) || "Unlink Price List"}
                selectAllLabel={m.select_all?.() || "Select All"}
                deselectAllLabel={m.deselect_all?.() || "Deselect All"}
                selectedText={m.selected?.() || "selected"}
                deletingLabel={m.deleting?.() || "Deleting..."}
            >
                {#snippet toolbarActions(manager?: {
                    items: any[];
                    count: number;
                })}
                    {@const count = manager
                        ? manager.count
                        : currentPrices.length}
                    {#if initialData?.id && count > 0}
                        <Button
                            variant="ghost"
                            size="sm"
                            href={`/events/${initialData.id}/price-menu`}
                            target="_blank"
                            rel="noopener"
                            class="h-9 rounded-xl px-3 text-violet-700 hover:bg-violet-50"
                        >
                            <Printer size={16} class="mr-1.5" />
                            <span class="text-sm font-semibold"
                                >{m.price_menu_open()}</span
                            >
                        </Button>
                    {/if}
                {/snippet}

                {#snippet renderItemLabel(item: any)}
                    <div class="flex items-center gap-2">
                        <span class="font-semibold text-gray-900"
                            >{item.name}</span
                        >
                        {#if item.isTemplate}
                            <span
                                class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-50 text-purple-700 border border-purple-200"
                            >
                                {m.template?.() || "Template"}
                            </span>
                        {:else}
                            <span
                                class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200"
                            >
                                {m.event_badge?.() || "Event"}
                            </span>
                        {/if}
                    </div>
                {/snippet}

                {#snippet renderItemBadge(item: any)}
                    <span class="text-xs text-gray-500">
                        {item.items?.length || 0}
                        {(item.items?.length || 0) === 1 ? (m.item_singular?.() || "item") : (m.items_plural?.() || "items")}
                    </span>
                {/snippet}

                {#snippet renderItemDetail(item: any)}
                    <div
                        class="flex items-center gap-1.5 text-xs text-gray-600 font-mono"
                    >
                        <span
                            >{formatCurrency(
                                Number(item.totalPricePerPortion) || 0,
                                item.currency || eventCurrency,
                            )} / {m.portion?.() || "portion"}</span
                        >
                    </div>
                {/snippet}

                {#snippet participationSnippet(item: any)}
                    <div
                        class="flex items-center gap-2 bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded-lg border border-emerald-200 text-xs font-medium shrink-0"
                    >
                        <Calculator size={13} class="text-emerald-600" />
                        <span>
                            {formatCurrency(
                                (Number(item.totalPricePerPortion) || 0) *
                                    (totalParticipants || 1),
                                item.currency || eventCurrency,
                            )}
                            <span
                                class="text-emerald-600 text-[11px] font-normal"
                                >({totalParticipants}
                                {m.participants?.() || "participants"})</span
                            >
                        </span>
                    </div>
                {/snippet}

                {#snippet renderSubItems(priceList: any)}
                    <PriceItemsSectionList
                        {priceList}
                        participantsCount={totalParticipants}
                        onItemUpdated={handlePriceItemUpdated}
                        onItemRemoved={handlePriceItemRemoved}
                    />
                {/snippet}

                {#snippet renderForm({
                    remoteFunction: rfPrice,
                    schema: priceSchema,
                    id: priceId,
                    initialData: priceFormData = null,
                    onSuccess: priceSuccess,
                    onCancel: priceCancel,
                    onDelete: priceDelete,
                    isDeleting: priceDeleting,
                }: any)}
                    <PriceForm
                        remoteFunction={rfPrice}
                        validationSchema={priceSchema}
                        isUpdating={!!priceId}
                        initialData={priceFormData}
                        participantsCount={totalParticipants}
                        onSuccess={priceSuccess}
                        onCancel={priceCancel}
                        onDelete={priceDelete}
                        isDeleting={priceDeleting}
                    />
                {/snippet}
            </EntityManager>
        {/key}

        <input
            {...rf.fields.priceIds.as(
                "text",
                JSON.stringify(initialData?.priceIds || []),
            )}
            class="hidden"
        />

        {#if currentPrices.length > 0}
            {@const cateringTotal = currentPrices.reduce(
                (sum, item) =>
                    sum +
                    (Number(item.totalPricePerPortion) || 0) *
                        (totalParticipants || 1),
                0,
            )}
            {@const cateringCost = currentPrices.reduce(
                (sum, item) =>
                    sum +
                    (Number(item.totalCostPerPortion) || 0) *
                        (totalParticipants || 1),
                0,
            )}
            {@const cateringProfit = cateringTotal - cateringCost}
            <div
                class="mt-3 p-3.5 bg-gradient-to-r from-emerald-50/80 to-teal-50/80 border border-emerald-200/80 rounded-xl flex flex-wrap items-center justify-between gap-3 text-sm"
            >
                <div class="flex items-center gap-2">
                    <Receipt size={18} class="text-emerald-600" />
                    <span class="font-semibold text-gray-800"
                        >{m.catering_calculation?.() ||
                            "Total Price Calculation"}:</span
                    >
                    <span class="text-xs text-gray-600"
                        >({currentPrices.length}
                        {currentPrices.length === 1
                            ? m.price_list?.() || "price list"
                            : m.prices?.() || "prices"} × {totalParticipants}
                        {m.participants?.() || "participants"})</span
                    >
                </div>
                <div class="flex items-center gap-3 text-right">
                    {#if cateringCost > 0}
                        <div class="text-xs text-gray-600">
                            {m.cost?.() || "Cost"}: <span class="font-mono text-gray-800"
                                >{formatCurrency(
                                    cateringCost,
                                    eventCurrency,
                                )}</span
                            >
                            • {m.profit?.() || "Profit"}:
                            <span
                                class="font-mono font-semibold text-emerald-700"
                                >+{formatCurrency(
                                    cateringProfit,
                                    eventCurrency,
                                )}</span
                            >
                        </div>
                    {/if}
                    <div class="font-bold text-base text-emerald-900 font-mono">
                        {formatCurrency(cateringTotal, eventCurrency)}
                    </div>
                </div>
            </div>
        {/if}

        <EventSalesWorkflowSection
            eventId={initialData?.id}
            eventSummary={initialData?.summary || ""}
            participantsCount={totalParticipants}
            {eventCurrency}
            hasPrices={currentPrices.length > 0}
        />
    </div>

    <SyncCheckboxBlock
        syncFieldConfig={rf.fields.syncIds}
        initialSelectedIds={initialData?.syncIds || []}
        {isSeries}
        entityType="event"
        activeTags={currentTagNames}
    />
</div>
