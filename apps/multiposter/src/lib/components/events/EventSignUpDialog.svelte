<script lang="ts">
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import AsyncButton from "#lib/components/ui/AsyncButton.svelte";
	import * as m from "#lib/paraglide/messages.js";
	import { getLocale } from "#lib/paraglide/runtime.js";
	import { toast } from "svelte-sonner";
	import {
		isSignUpClosed,
		isEventSignUpClosed,
		formatSignUpClosureDateDisplay,
		resolveEffectiveSignUpMaxParticipants,
		computeEventContactsHeadcount,
		isSignUpOccupancyReached,
		getSignUpRemainingSpots,
	} from "#lib/utils/event-signup.js";
	import { isOccurrenceUpcoming, type SeriesOccurrenceItem } from "#lib/utils/event-series.js";
	import {
		formatDateWeekday,
		formatDateDay,
		formatDateMonth,
		formatTime,
	} from "#lib/utils/kiosk-flat-helpers.js";
	import { markLocalEntityMutation } from "@ac/ui";
	import {
		submitEventSignUp,
		lookupEventReservation,
		cancelEventReservation,
	} from "../../../routes/events/[id]/signup.remote.js";
	import { readEvent, readEventLive } from "../../../routes/events/[id]/read.remote.js";
	import { listEvents, listEventsLive } from "../../../routes/events/list.remote.js";
	import {
		UserPlus,
		Search,
		Plus,
		Trash2,
		Users,
		Bell,
		Mail,
		Phone,
		CheckCircle2,
		AlertCircle,
		Calendar,
		User,
	} from "@lucide/svelte";

	interface Props {
		open: boolean;
		eventId: string;
		eventSummary: string;
		startDateTime?: string | null;
		signUpMode: "off" | "recommended" | "required" | string;
		signUpClosureDate?: string | null;
		resolvedSignUpContact?: { id?: string | null; name: string; email?: string; phone?: string } | null;
		locations?: Array<{ id?: string; name: string }>;
		occurrences?: SeriesOccurrenceItem[];
		signUpLimitEnabled?: boolean;
		signUpMaxParticipants?: number | null;
		signUpOccupancy?: number | null;
		contacts?: any[];
		initialTab?: "new" | "lookup";
		onSuccess?: (submittedEventId?: string) => void;
	}

	let {
		open = $bindable(false),
		eventId,
		eventSummary,
		startDateTime = null,
		signUpMode,
		signUpClosureDate = null,
		resolvedSignUpContact = null,
		locations = [],
		occurrences = [],
		signUpLimitEnabled = false,
		signUpMaxParticipants = null,
		signUpOccupancy = null,
		contacts = [],
		initialTab = "new",
		onSuccess,
	}: Props = $props();

	let selectedOccurrenceId = $state<string | null>(null);

	const activeEventId = $derived(selectedOccurrenceId ?? eventId);
	const activeOccurrence = $derived(
		(occurrences ?? []).find((o) => o.id === activeEventId) ?? null
	);
	const activeClosureDate = $derived(
		activeOccurrence ? (activeOccurrence.signUpClosureDate ?? null) : signUpClosureDate
	);
	const activeStartDateTime = $derived(
		activeOccurrence?.startDateTime ?? startDateTime ?? null
	);
	const activeLocations = $derived(
		Array.isArray(activeOccurrence?.locations) && activeOccurrence.locations.length > 0
			? activeOccurrence.locations
			: locations
	);

	const activeLimitEnabled = $derived(
		activeOccurrence
			? Boolean(activeOccurrence.signUpLimitEnabled ?? signUpLimitEnabled)
			: Boolean(signUpLimitEnabled)
	);
	const activeMaxParticipants = $derived(
		activeOccurrence
			? (activeOccurrence.signUpMaxParticipants ?? signUpMaxParticipants ?? null)
			: (signUpMaxParticipants ?? null)
	);
	const activeOccupancy = $derived(
		activeOccurrence
			? typeof activeOccurrence.signUpOccupancy === "number"
				? activeOccurrence.signUpOccupancy
				: computeEventContactsHeadcount({ contacts: activeOccurrence.contacts ?? [] })
			: typeof signUpOccupancy === "number"
				? signUpOccupancy
				: computeEventContactsHeadcount({ contacts })
	);
	const effectiveMax = $derived(
		resolveEffectiveSignUpMaxParticipants({
			signUpMode,
			signUpLimitEnabled: activeLimitEnabled,
			signUpMaxParticipants: activeMaxParticipants,
		})
	);
	const remainingSpots = $derived(getSignUpRemainingSpots(activeOccupancy, effectiveMax));
	const isCapacityFull = $derived(isSignUpOccupancyReached(activeOccupancy, effectiveMax));
	const isDateClosed = $derived(isSignUpClosed(signUpMode, activeClosureDate));
	const isClosed = $derived(isDateClosed || isCapacityFull);
	const formattedClosureDate = $derived(
		signUpMode === "required"
			? formatSignUpClosureDateDisplay(activeClosureDate, getLocale())
			: ""
	);

	let tabOverride = $state<"new" | "lookup" | null>(null);
	const activeTab = $derived<"new" | "lookup">(
		tabOverride ?? (initialTab === "lookup" ? "lookup" : "new")
	);
	let existingReservationPartySize = $state<number>(0);
	const maxAllowedPartySizeForUser = $derived.by(() => {
		if (effectiveMax === null) return 100;
		if (existingContactId) {
			return Math.max(1, (remainingSpots ?? 0) + existingReservationPartySize);
		}
		return Math.max(1, remainingSpots ?? 1);
	});
	let lookupEmail = $state("");
	let lookupPhone = $state("");
	let lookupLoading = $state(false);
	let lookupNotFound = $state(false);
	let existingContactId = $state<string | undefined>(undefined);
	let lookupVerifiedEmail = $state<string | undefined>(undefined);
	let lookupVerifiedPhone = $state<string | undefined>(undefined);

	let givenName = $state("");
	let familyName = $state("");
	let emails = $state<string[]>([""]);
	let phones = $state<string[]>([""]);
	let partySize = $state<number>(1);
	let notifyOnChanges = $state(false);
	let subscribeLocationNewsletter = $state(false);

	let submitting = $state(false);
	let cancelling = $state(false);
	let formError = $state<string | null>(null);

	const locationNames = $derived(
		(activeLocations ?? [])
			.map((l) => l?.name)
			.filter(Boolean)
			.join(", ")
	);

	const selectableOccurrences = $derived.by(() => {
		if (!occurrences || occurrences.length <= 1) return [];
		const nowMs = Date.now();
		const filtered = occurrences.filter(
			(o) => isOccurrenceUpcoming(o, nowMs) || o.id === eventId || o.id === activeEventId
		);
		return filtered.length > 1 ? filtered : [];
	});

	const hasVaryingTimes = $derived.by(() => {
		const locale = getLocale();
		const times = new Set(
			selectableOccurrences
				.filter((o) => !o.isAllDay && o.startDateTime)
				.map((o) => formatTime(o.startDateTime, locale))
				.filter(Boolean)
		);
		return times.size > 1;
	});

	const nextOpenOccurrence = $derived.by(() => {
		const nowDate = new Date();
		const nowMs = nowDate.getTime();
		return (
			selectableOccurrences.find(
				(o) =>
					o.id !== activeEventId &&
					isOccurrenceUpcoming(o, nowMs) &&
					o.status !== "cancelled" &&
					!isEventSignUpClosed(
						{
							...o,
							signUpMode,
							signUpLimitEnabled: o.signUpLimitEnabled ?? signUpLimitEnabled,
							signUpMaxParticipants: o.signUpMaxParticipants ?? signUpMaxParticipants,
						},
						nowDate
					)
			) ?? null
		);
	});

	function selectOccurrence(occId: string) {
		selectedOccurrenceId = occId === eventId ? null : occId;
		existingContactId = undefined;
		existingReservationPartySize = 0;
		lookupVerifiedEmail = undefined;
		lookupVerifiedPhone = undefined;
		lookupNotFound = false;
		formError = null;
	}

	function resetForm() {
		selectedOccurrenceId = null;
		tabOverride = null;
		existingReservationPartySize = 0;
		lookupEmail = "";
		lookupPhone = "";
		lookupNotFound = false;
		existingContactId = undefined;
		lookupVerifiedEmail = undefined;
		lookupVerifiedPhone = undefined;
		givenName = "";
		familyName = "";
		emails = [""];
		phones = [""];
		partySize = 1;
		notifyOnChanges = false;
		subscribeLocationNewsletter = false;
		formError = null;
	}

	function handleOpenChange(nextOpen: boolean) {
		open = nextOpen;
		if (!nextOpen) {
			resetForm();
		}
	}

	function addEmailField() {
		emails = [...emails, ""];
	}

	function removeEmailField(index: number) {
		if (emails.length <= 1) {
			emails = [""];
			return;
		}
		emails = emails.filter((_, i) => i !== index);
	}

	function addPhoneField() {
		phones = [...phones, ""];
	}

	function removePhoneField(index: number) {
		if (phones.length <= 1) {
			phones = [""];
			return;
		}
		phones = phones.filter((_, i) => i !== index);
	}

	function isValidEmail(val: string): boolean {
		return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
	}

	async function handleLookup() {
		formError = null;
		lookupNotFound = false;

		const cleanEmail = lookupEmail.trim();
		const cleanPhone = lookupPhone.trim();
		if (!cleanEmail && cleanPhone.replace(/\D/g, "").length < 6) {
			formError =
				"Please enter an email address or a phone number (at least 6 digits) to look up your reservation.";
			return;
		}
		if (cleanEmail && !isValidEmail(cleanEmail)) {
			formError = "Please enter a valid email address.";
			return;
		}

		lookupLoading = true;
		try {
			const res = await lookupEventReservation({
				eventId: activeEventId,
				email: cleanEmail || undefined,
				phone: cleanPhone || undefined,
			});

			if (!res.found) {
				lookupNotFound = true;
				return;
			}

			const r = res.reservation;
			existingContactId = r.contactId;
			lookupVerifiedEmail = cleanEmail || undefined;
			lookupVerifiedPhone = cleanPhone || undefined;
			givenName = r.givenName;
			familyName = r.familyName;
			emails = r.emails.length > 0 ? r.emails : [""];
			phones = r.phones.length > 0 ? r.phones : [""];
			partySize = Math.max(1, r.partySize || 1);
			existingReservationPartySize = Math.max(1, r.partySize || 1);
			notifyOnChanges = Boolean(r.notifyOnChanges);
			subscribeLocationNewsletter = Boolean(r.subscribeLocationNewsletter);
			toast.success(
				m.reservation_found?.() ||
					"Reservation found! You can update or cancel it below."
			);
		} catch (err: any) {
			formError = err?.message || "Failed to look up reservation.";
		} finally {
			lookupLoading = false;
		}
	}

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		formError = null;

		if (!givenName.trim() || !familyName.trim()) {
			formError = "First name and last name are required.";
			return;
		}

		const nonEmptyEmails = emails.map((x) => x.trim()).filter(Boolean);
		for (const em of nonEmptyEmails) {
			if (!isValidEmail(em)) {
				formError = `Invalid email address: ${em}`;
				return;
			}
		}

		if ((notifyOnChanges || subscribeLocationNewsletter) && nonEmptyEmails.length === 0) {
			formError =
				m.email_required_for_notifications?.() ||
				"Please provide at least one valid email address to receive event updates or location newsletters.";
			return;
		}

		if (!existingContactId && isClosed && effectiveMax !== null && isCapacityFull) {
			formError = m.sign_up_full_error({ max: String(effectiveMax) });
			return;
		}

		const requestedPartySize = Math.max(1, Math.trunc(Number(partySize) || 1));
		if (effectiveMax !== null && requestedPartySize > maxAllowedPartySizeForUser) {
			formError = m.sign_up_party_exceeds_capacity({
				remaining: String(maxAllowedPartySizeForUser),
				current: String(activeOccupancy),
				max: String(effectiveMax),
			});
			return;
		}

		const nonEmptyPhones = phones.map((x) => x.trim()).filter(Boolean);

		submitting = true;
		try {
			markLocalEntityMutation("event", activeEventId === eventId ? [eventId] : [activeEventId, eventId]);
			const res = await submitEventSignUp({
				eventId: activeEventId,
				givenName: givenName.trim(),
				familyName: familyName.trim(),
				emails: nonEmptyEmails,
				phones: nonEmptyPhones,
				partySize: Math.max(1, Math.trunc(Number(partySize) || 1)),
				notifyOnChanges,
				subscribeLocationNewsletter,
				existingContactId,
			}).updates(readEvent, readEventLive, listEvents, listEventsLive);

			toast.success(
				res.isUpdate
					? m.reservation_updated?.() || "Your reservation has been updated!"
					: m.reservation_saved?.() || "Your registration has been confirmed!"
			);
			onSuccess?.(activeEventId);
			handleOpenChange(false);
		} catch (err: any) {
			formError = err?.message || "Failed to submit registration.";
		} finally {
			submitting = false;
		}
	}

	async function handleCancelReservation() {
		if (!existingContactId) return;
		if (
			!confirm(
				m.cancel_reservation_confirm?.() ||
					"Are you sure you want to cancel your reservation?"
			)
		) {
			return;
		}

		cancelling = true;
		formError = null;
		try {
			markLocalEntityMutation("event", activeEventId === eventId ? [eventId] : [activeEventId, eventId]);
			await cancelEventReservation({
				eventId: activeEventId,
				contactId: existingContactId,
				email: lookupVerifiedEmail || emails.find((x) => x.trim()) || undefined,
				phone: lookupVerifiedPhone || phones.find((x) => x.trim()) || undefined,
			}).updates(readEvent, readEventLive, listEvents, listEventsLive);
			toast.success(
				m.reservation_cancelled?.() || "Your reservation has been cancelled."
			);
			onSuccess?.(activeEventId);
			handleOpenChange(false);
		} catch (err: any) {
			formError = err?.message || "Failed to cancel reservation.";
		} finally {
			cancelling = false;
		}
	}
</script>

<Dialog.Root bind:open={() => open, handleOpenChange}>
	<Dialog.Content class="sm:max-w-xl max-h-[90vh] overflow-y-auto">
		<Dialog.Header>
			<Dialog.Title class="flex items-center gap-2 text-xl">
				<UserPlus class="w-5 h-5 text-blue-600" />
				<span>{m.sign_up_modal_title?.() || "Event Registration"}</span>
			</Dialog.Title>
			<Dialog.Description class="text-sm text-gray-600">
				<span class="font-medium text-gray-900">{eventSummary}</span>
				{#if selectableOccurrences.length === 0 && activeStartDateTime}
					<span class="ml-1.5 text-gray-500">
						· {formatDateWeekday(activeStartDateTime, getLocale())} {formatDateDay(activeStartDateTime, getLocale())} {formatDateMonth(activeStartDateTime, getLocale())}
					</span>
				{/if}
				{#if signUpMode === "required"}
					<span class="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
						{m.sign_ups_required?.() || "Required"}
					</span>
				{:else if signUpMode === "recommended"}
					<span class="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800">
						{m.sign_ups_recommended?.() || "Recommended"}
					</span>
				{/if}
			</Dialog.Description>
		</Dialog.Header>

		<div class="space-y-4 mt-2">
			{#snippet signUpContactFallback()}
				{#if signUpMode === "required" && resolvedSignUpContact}
					<div class="text-xs bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1.5">
						<p class="text-gray-600 font-medium">{m.sign_up_non_self_service_contact()}</p>
						<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-gray-900">
							<span class="inline-flex items-center gap-1.5 font-semibold">
								<User class="w-3.5 h-3.5 text-blue-600" />
								{resolvedSignUpContact.name}
							</span>
							{#if resolvedSignUpContact.phone}
								<a href="tel:{resolvedSignUpContact.phone}" class="inline-flex items-center gap-1 text-blue-600 hover:underline">
									<Phone class="w-3.5 h-3.5" />
									{resolvedSignUpContact.phone}
								</a>
							{/if}
							{#if resolvedSignUpContact.email}
								<a href="mailto:{resolvedSignUpContact.email}" class="inline-flex items-center gap-1 text-blue-600 hover:underline">
									<Mail class="w-3.5 h-3.5" />
									{resolvedSignUpContact.email}
								</a>
							{/if}
						</div>
					</div>
				{/if}
			{/snippet}

			{#if selectableOccurrences.length > 1}
				<div class="flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto p-0.5">
					<Calendar class="w-4 h-4 text-blue-600 shrink-0 mr-0.5" />
					{#each selectableOccurrences as occ (occ.id)}
						{@const isSelected = occ.id === activeEventId}
						{@const isCancelled = occ.status === "cancelled"}
						{@const occClosed = isEventSignUpClosed({
							...occ,
							signUpMode,
							signUpLimitEnabled: occ.signUpLimitEnabled ?? signUpLimitEnabled,
							signUpMaxParticipants: occ.signUpMaxParticipants ?? signUpMaxParticipants,
						})}
						<button
							type="button"
							disabled={isCancelled}
							onclick={() => selectOccurrence(occ.id)}
							{@attach (node) => {
								if (isSelected) node.scrollIntoView({ block: "nearest" });
							}}
							class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all {isCancelled
								? 'bg-red-50/60 text-red-300 border-red-100 line-through cursor-not-allowed'
								: isSelected
									? occClosed
										? 'bg-slate-700 text-white border-slate-700 shadow-2xs'
										: 'bg-blue-600 text-white border-blue-600 shadow-2xs ring-2 ring-blue-600/20'
									: occClosed
										? 'bg-gray-100 text-gray-400 border-gray-200 hover:bg-gray-200/70 cursor-pointer'
										: 'bg-white text-gray-800 border-gray-200 hover:border-blue-400 hover:bg-blue-50/60 cursor-pointer'}"
						>
							<span class={isSelected ? "opacity-85 font-medium" : "text-gray-500 font-medium"}>
								{formatDateWeekday(occ.startDateTime, getLocale())}
							</span>
							<span>
								{formatDateDay(occ.startDateTime, getLocale())} {formatDateMonth(occ.startDateTime, getLocale())}
							</span>
							{#if hasVaryingTimes && !occ.isAllDay && occ.startDateTime}
								<span class={isSelected ? "opacity-85" : "text-gray-400"}>
									· {formatTime(occ.startDateTime, getLocale())}
								</span>
							{/if}
						</button>
					{/each}
				</div>
			{/if}

			{#if signUpMode === "required" && formattedClosureDate}
				<div class="flex items-center gap-2 text-xs rounded-lg p-2.5 border {isDateClosed ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-800'}">
					<Calendar class="w-4 h-4 shrink-0" />
					<span class="font-medium">
						{isDateClosed
							? m.sign_up_closed_on({ date: formattedClosureDate })
							: m.sign_up_closes_on({ date: formattedClosureDate })}
					</span>
				</div>
			{/if}

			{#if effectiveMax !== null}
				<div class="flex items-center gap-2 text-xs rounded-lg p-2.5 border {isCapacityFull ? 'bg-red-50 border-red-200 text-red-800' : 'bg-blue-50 border-blue-200 text-blue-800'}">
					<Users class="w-4 h-4 shrink-0" />
					<span class="font-medium">
						{isCapacityFull
							? m.sign_up_full_closed({ current: String(activeOccupancy), max: String(effectiveMax) })
							: m.sign_up_spots_remaining({ remaining: String(remainingSpots ?? 0), current: String(activeOccupancy), max: String(effectiveMax) })}
					</span>
				</div>
			{/if}

			<!-- Mode Switcher -->
			<div class="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-lg">
				<button
					type="button"
					onclick={() => {
						if (existingContactId) {
							resetForm();
							tabOverride = "new";
						} else {
							tabOverride = "new";
							lookupNotFound = false;
							formError = null;
						}
					}}
					class="px-3 py-1.5 rounded-md text-xs font-semibold transition-colors {activeTab === 'new'
						? 'bg-white text-gray-900 shadow-2xs'
						: 'text-gray-600 hover:text-gray-900'}"
				>
					{m.sign_up_tab_new?.() || "New Registration"}
				</button>
				<button
					type="button"
					onclick={() => {
						tabOverride = "lookup";
						lookupNotFound = false;
						formError = null;
					}}
					class="px-3 py-1.5 rounded-md text-xs font-semibold transition-colors {activeTab === 'lookup'
						? 'bg-white text-gray-900 shadow-2xs'
						: 'text-gray-600 hover:text-gray-900'}"
				>
					{m.sign_up_tab_lookup?.() || "Update / Cancel Reservation"}
				</button>
			</div>

			{#if activeTab === "lookup" && !existingContactId}
				<div class="space-y-4 p-4 border border-gray-200 rounded-xl bg-gray-50/60">
					<p class="text-xs text-gray-600">
						{m.sign_up_lookup_intro?.() ||
							"Already signed up? Enter the email address or phone number you used when registering to view, update, or cancel your reservation."}
					</p>

					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="lookup-email" class="block text-xs font-medium text-gray-700 mb-1">
								{m.email_address?.() || "Email Address"}
							</label>
							<input
								id="lookup-email"
								type="email"
								bind:value={lookupEmail}
								placeholder="name@example.com"
								class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
							/>
						</div>
						<div>
							<label for="lookup-phone" class="block text-xs font-medium text-gray-700 mb-1">
								{m.phone_number?.() || "Phone Number"}
							</label>
							<input
								id="lookup-phone"
								type="tel"
								bind:value={lookupPhone}
								placeholder="+49 176 5405659"
								class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
							/>
						</div>
					</div>

					{#if lookupNotFound}
						<div class="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
							<AlertCircle class="w-4 h-4 shrink-0" />
							<span>
								{m.reservation_not_found?.() ||
									"No matching reservation was found for this event."}
							</span>
						</div>
					{/if}

					{#if formError}
						<div class="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
							<AlertCircle class="w-4 h-4 shrink-0" />
							<span>{formError}</span>
						</div>
					{/if}

					<div class="flex justify-end">
						<AsyncButton
							type="button"
							onclick={handleLookup}
							loading={lookupLoading}
							class="gap-1.5"
						>
							<Search class="w-4 h-4" />
							<span>{m.find_reservation?.() || "Find Reservation"}</span>
						</AsyncButton>
					</div>
				</div>
			{:else if isClosed && !existingContactId}
				<div class="space-y-3">
					<div class="flex items-start gap-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl p-4">
						<AlertCircle class="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
						<div class="space-y-1">
							{#if isCapacityFull && effectiveMax !== null}
								<p class="font-semibold">
									{m.sign_up_full_closed({ current: String(activeOccupancy), max: String(effectiveMax) })}
								</p>
							{:else}
								<p class="font-semibold">{m.sign_up_closed_notice()}</p>
							{/if}
							{#if isDateClosed && formattedClosureDate}
								<p class="text-xs text-red-700">{m.sign_up_closed_on({ date: formattedClosureDate })}</p>
							{/if}
						</div>
					</div>
					{#if nextOpenOccurrence}
						<Button
							type="button"
							variant="outline"
							size="sm"
							onclick={() => selectOccurrence(nextOpenOccurrence.id)}
							class="gap-1.5 border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
						>
							<Calendar class="w-3.5 h-3.5" />
							<span>
								{m.next?.() || "Next"}: {formatDateWeekday(nextOpenOccurrence.startDateTime, getLocale())} {formatDateDay(nextOpenOccurrence.startDateTime, getLocale())} {formatDateMonth(nextOpenOccurrence.startDateTime, getLocale())}
							</span>
						</Button>
					{/if}
					{@render signUpContactFallback()}
				</div>
			{:else}
				{#if existingContactId}
					<div class="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
						<CheckCircle2 class="w-4 h-4 shrink-0 text-emerald-600" />
						<span>
							{m.reservation_found?.() ||
								"Reservation found! You can update your details below or cancel your reservation."}
						</span>
					</div>
				{/if}

				<form onsubmit={handleSubmit} class="space-y-4">
					<!-- Name -->
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<div>
							<label for="signup-given-name" class="block text-xs font-medium text-gray-700 mb-1">
								{m.given_name?.() || "First Name"} *
							</label>
							<input
								id="signup-given-name"
								type="text"
								required
								bind:value={givenName}
								class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
							/>
						</div>
						<div>
							<label for="signup-family-name" class="block text-xs font-medium text-gray-700 mb-1">
								{m.family_name?.() || "Last Name"} *
							</label>
							<input
								id="signup-family-name"
								type="text"
								required
								bind:value={familyName}
								class="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
							/>
						</div>
					</div>

					<!-- Party Size -->
					<div class="p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-1.5">
						<div class="flex items-center justify-between gap-2">
							<label for="signup-party-size" class="text-xs font-semibold text-gray-800 flex items-center gap-1.5">
								<Users class="w-4 h-4 text-blue-600" />
								<span>{m.party_size_label?.() || "Total people in your party (including you)"}</span>
							</label>
							<span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
								{m.party_of_count?.({ count: String(Math.max(1, partySize || 1)) }) ||
									`Party of ${Math.max(1, partySize || 1)}`}
							</span>
						</div>
						<div class="flex items-center gap-3">
							<input
								id="signup-party-size"
								type="number"
								min="1"
								max={maxAllowedPartySizeForUser}
								bind:value={partySize}
								class="w-24 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-center bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
							/>
							<p class="text-xs text-gray-500">
								{m.party_size_help?.() ||
									"Coming with additional people? Increase this number (e.g. 5 for a party of five: you + 4 guests)."}
							</p>
						</div>
					</div>

					<!-- Emails -->
					<div class="space-y-2">
						<div class="flex items-center justify-between">
							<span class="text-xs font-medium text-gray-700 flex items-center gap-1.5">
								<Mail class="w-3.5 h-3.5 text-gray-500" />
								<span>{m.email_addresses?.() || "Email Addresses"}</span>
							</span>
							<button
								type="button"
								onclick={addEmailField}
								class="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800"
							>
								<Plus class="w-3.5 h-3.5" />
								<span>{m.add_email?.() || "Add Email"}</span>
							</button>
						</div>
						{#each emails as _, i (i)}
							<div class="flex items-center gap-2">
								<input
									type="email"
									bind:value={emails[i]}
									placeholder={m.email_address?.() || "name@example.com"}
									class="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
								/>
								{#if emails.length > 1 || emails[i]}
									<button
										type="button"
										onclick={() => removeEmailField(i)}
										class="p-2 text-gray-400 hover:text-red-600 rounded-lg"
										aria-label="Remove email"
									>
										<Trash2 class="w-4 h-4" />
									</button>
								{/if}
							</div>
						{/each}
					</div>

					<!-- Phones -->
					<div class="space-y-2">
						<div class="flex items-center justify-between">
							<span class="text-xs font-medium text-gray-700 flex items-center gap-1.5">
								<Phone class="w-3.5 h-3.5 text-gray-500" />
								<span>{m.phone_numbers?.() || "Phone Numbers"}</span>
							</span>
							<button
								type="button"
								onclick={addPhoneField}
								class="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800"
							>
								<Plus class="w-3.5 h-3.5" />
								<span>{m.add_phone?.() || "Add Phone"}</span>
							</button>
						</div>
						{#each phones as _, i (i)}
							<div class="flex items-center gap-2">
								<input
									type="tel"
									bind:value={phones[i]}
									placeholder={m.phone_number?.() || "+49 176 5405659"}
									class="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
								/>
								{#if phones.length > 1 || phones[i]}
									<button
										type="button"
										onclick={() => removePhoneField(i)}
										class="p-2 text-gray-400 hover:text-red-600 rounded-lg"
										aria-label="Remove phone"
									>
										<Trash2 class="w-4 h-4" />
									</button>
								{/if}
							</div>
						{/each}
					</div>

					<!-- Notification Options -->
					<div class="p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-2.5">
						<div class="flex items-center gap-1.5 text-xs font-semibold text-gray-800">
							<Bell class="w-3.5 h-3.5 text-blue-600" />
							<span>Notifications (requires a valid email)</span>
						</div>
						<label class="flex items-start gap-2.5 text-xs text-gray-700 cursor-pointer">
							<input
								type="checkbox"
								bind:checked={notifyOnChanges}
								class="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
							/>
							<span>
								{m.notify_event_changes?.() ||
									"Notify me of changes to events I am signed up for"}
							</span>
						</label>
						<label class="flex items-start gap-2.5 text-xs text-gray-700 cursor-pointer">
							<input
								type="checkbox"
								bind:checked={subscribeLocationNewsletter}
								class="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
							/>
							<span>
								{locationNames
									? m.subscribe_location_newsletter_named?.({ locations: locationNames }) ||
									  `Subscribe to the newsletter for ${locationNames}`
									: m.subscribe_location_newsletter?.() ||
									  "Subscribe to the location's newsletter"}
							</span>
						</label>
					</div>

					{@render signUpContactFallback()}

					{#if formError}
						<div class="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
							<AlertCircle class="w-4 h-4 shrink-0" />
							<span>{formError}</span>
						</div>
					{/if}

					<div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
						{#if existingContactId}
							<AsyncButton
								type="button"
								variant="destructive"
								onclick={handleCancelReservation}
								loading={cancelling}
							>
								{m.cancel_reservation?.() || "Cancel Reservation"}
							</AsyncButton>
						{:else}
							<div></div>
						{/if}

						<div class="flex items-center gap-2">
							<Button
								type="button"
								variant="secondary"
								onclick={() => handleOpenChange(false)}
							>
								{m.cancel?.() || "Cancel"}
							</Button>
							<AsyncButton type="submit" loading={submitting}>
								{existingContactId
									? m.update_reservation?.() || "Update Reservation"
									: m.register_for_event?.() || "Sign Up for Event"}
							</AsyncButton>
						</div>
					</div>
				</form>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
