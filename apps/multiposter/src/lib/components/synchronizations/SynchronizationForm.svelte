<script lang="ts">
	import { untrack, onMount } from "svelte";
	import {
		Calendar,
		ArrowLeft,
		ArrowRight,
		ArrowLeftRight,
		Mail,
		Users,
		MapPin,
		Search,
		Camera,
		ShieldCheck,
		CheckCircle2,
		AlertCircle,
		RefreshCw,
		Building2,
		Settings2,
		Server,
		Check,
		Filter,
		Folder,
		X,
		SlidersHorizontal,
		Clock,
		Globe,
		Lock,
		Plus,
		ChevronDown,
		Sparkles,
		Eye,
		Info,
		Tag as TagIcon,
		Megaphone,
	} from "@lucide/svelte";
	import { toast } from "svelte-sonner";
	import * as m from "#lib/paraglide/messages.js";
	import { translateIssue, EntityManager, matchContactSearch, useFormValidationFeedback } from "@ac/ui";
	import TemplateSelector from "./TemplateSelector.svelte";
	import ContactForm from "../contacts/ContactForm.svelte";
	import KioskMultiSelect from "../kiosks/KioskMultiSelect.svelte";
	import { listLocations } from "../../../routes/locations/list.remote";
	import { listEvents } from "../../../routes/events/list.remote";
	import { listAnnouncements } from "../../../routes/announcements/list.remote";
	import { listTags } from "../../../routes/tags/list.remote";
	import { listEventRoles } from "../../../routes/event-roles/list.remote";
	import {
		formatForInput,
		getNextWeekRange,
		getThisWeekRange,
		getNextMonthRange,
		getThisMonthRange,
		formatDateRangeDisplay,
	} from "#lib/utils/kiosk-dates.js";
	import { listContacts } from "../../../routes/contacts/list.remote";
	import { createContact } from "../../../routes/contacts/new/create.remote";
	import { updateContact } from "../../../routes/contacts/[id]/update.remote";
	import { deleteContact } from "../../../routes/contacts/[id]/delete.remote";
	import { readContact } from "../../../routes/contacts/[id]/read.remote";
	import { createContactSchema, updateContactSchema } from "@ac/validations";
	import { getContactFilterGroups } from "#lib/filters/index.js";
	import {
		getDerivedEventContacts,
		type DerivedRecipientContact,
		isEmployeeContact,
		matchesEventSelectionRules,
		matchesAnnouncementSelectionRules,
	} from "#lib/filters/synchronizations.js";
	import {
		testMicrosoftTarget,
		testWpAcCalendarTarget,
		testHilfsangeboteTarget,
	} from "../../../routes/synchronizations/test-target.remote";
	import {
		listMicrosoftMailboxes,
		listMicrosoftCalendars,
		listMicrosoftContactFolders
	} from "../../../routes/synchronizations/microsoft-targets.remote";

	interface Props {
		remoteFunction: any;
		isUpdating?: boolean;
		initialData?: any;
	}
	let { remoteFunction, isUpdating = false, initialData }: Props = $props();

	const providers = [
		{
			id: "google-calendar" as const,
			name: "Google Calendar",
			description: "Sync with your Google Calendar",
			icon: Calendar,
			available: true,
		},
		{
			id: "microsoft-calendar" as const,
			name: "Microsoft Calendar",
			description: "Sync events with Outlook / Microsoft 365 calendar",
			icon: Calendar,
			available: true,
		},
		{
			id: "microsoft-contacts" as const,
			name: "Microsoft Contacts",
			description: "Sync contacts and staff with Outlook Contacts",
			icon: Users,
			available: true,
		},
		{
			id: "microsoft-resources" as const,
			name: "Microsoft Resources",
			description: "Discover & book meeting rooms and resources in Microsoft 365",
			icon: MapPin,
			available: true,
		},
		{
			id: "berlin-de-main-calendar" as const,
			name: "Berlin.de (Main Calendar)",
			description: "Push events to main Berlin.de event calendar",
			icon: Calendar,
			available: true,
		},
		{
			id: "berlin-de-mh-calendar" as const,
			name: "Berlin.de (Marzahn-Hellersdorf)",
			description: "Push events to Berlin.de MH district calendar",
			icon: Calendar,
			available: true,
		},
		{
			id: "kultur-ring" as const,
			name: "Kultur Ring",
			description: "Push events to Kultur Ring (db.kulturring.berlin)",
			icon: Calendar,
			available: true,
		},
		{
			id: "hilfsangebote-de" as const,
			name: "Hilfsangebote.de",
			description: "Publish offers & services (events, series & announcements) to hilfsangebote.de",
			icon: Globe,
			available: true,
		},
		{
			id: "wp-the-events-calendar" as const,
			name: "WP The Events Calendar",
			description:
				"Push events to WordPress site with The Events Calendar plugin",
			icon: Calendar,
			available: true,
		},
		{
			id: "wp-ac-calendar" as const,
			name: "WP AC Calendar",
			description:
				"Sync events with WordPress AC Calendar plugin (ac-calendar)",
			icon: Calendar,
			available: true,
		},
		{
			id: "eventbrite" as const,
			name: "Eventbrite",
			description: "Sync with Eventbrite events",
			icon: Calendar,
			available: true,
		},
		{
			id: "meetup" as const,
			name: "Meetup",
			description: "Sync with Meetup.com groups",
			icon: Users,
			available: true,
		},
		{
			id: "seniorennetz-berlin" as const,
			name: "Seniorennetz Berlin",
			description: "Sync with Seniorennetz Berlin events",
			icon: Users,
			available: true,
		},
		{
			id: "bewegungsatlas-berlin" as const,
			name: "Bewegungsatlas Berlin",
			description: "Sync with Bewegungsatlas Berlin activities",
			icon: MapPin,
			available: true,
		},
		{
			id: "email" as const,
			name: "E-Mail (Brevo)",
			description: "Send email campaigns via Brevo with Svelte templates & contacts",
			icon: Mail,
			available: true,
		},
		{
			id: "nebenan-de" as const,
			name: "Nebenan.de",
			description: "Push events to Nebenan.de organisation profile",
			icon: Users,
			available: true,
		},
		{
			id: "instagram" as const,
			name: "Instagram",
			description: "Push events to Instagram feed & stories with Svelte templates",
			icon: Camera,
			available: true,
		},
	];

	const directions = [
		{
			value: "pull" as const,
			label: "Pull Only",
			description: "Import events from external calendar to this app",
			icon: ArrowLeft,
		},
		{
			value: "push" as const,
			label: "Push Only",
			description: "Export events from this app to external calendar",
			icon: ArrowRight,
		},
		{
			value: "bidirectional" as const,
			label: "Bidirectional",
			description: "Keep both calendars in sync",
			icon: ArrowLeftRight,
		},
	];

	let selectedProvider = $state<string | null>(untrack(() => initialData?.providerType || null));
	let searchTerm = $state("");
	let filteredProviders = $derived(
		providers.filter((p) =>
			p.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
			p.description.toLowerCase().includes(searchTerm.toLowerCase())
		)
	);

	let providerId = $state(untrack(() => initialData?.name || ""));
	let direction = $state<"pull" | "push" | "bidirectional">(untrack(() => initialData?.direction || "bidirectional"));
	let calendarId = $state(untrack(() => initialData?.settings?.calendarId || "primary"));
	let syncIntervalMinutes = $state(untrack(() => initialData?.settings?.syncIntervalMinutes || 60));
	let isDefault = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.isDefault;
			return val === true || val === "true" || val === 1;
		})
	);
	let company = $state(untrack(() => initialData?.settings?.company || ""));
	let wpBaseUrl = $state(untrack(() => initialData?.settings?.baseUrl || ""));
	let wpUsername = $state(untrack(() => initialData?.settings?.username || ""));
	let wpAppPassword = $state(untrack(() => initialData?.settings?.applicationPassword || ""));
	let acCalBaseUrl = $state(untrack(() => initialData?.settings?.baseUrl || ""));
	let acCalAuthMethod = $state<"api-key" | "basic">(
		untrack(() => {
			const hasBasic = Boolean(initialData?.credentials?.username || initialData?.settings?.username);
			const hasApiKey = Boolean(initialData?.credentials?.apiKey || initialData?.settings?.apiKey);
			return hasBasic && !hasApiKey ? "basic" : "api-key";
		})
	);
	let acCalApiKey = $state(untrack(() => initialData?.credentials?.apiKey || initialData?.settings?.apiKey || ""));
	let acCalUsername = $state(untrack(() => initialData?.credentials?.username || initialData?.settings?.username || ""));
	let acCalAppPassword = $state(untrack(() => initialData?.credentials?.applicationPassword || initialData?.settings?.applicationPassword || ""));
	let acCalDefaultCategory = $state(untrack(() => initialData?.settings?.defaultCategory || ""));
	let acCalHighlightTag = $state(untrack(() => initialData?.settings?.highlightTag || ""));
	let acCalHighlightBadge = $state(untrack(() => initialData?.settings?.highlightBadge || ""));
	let acCalTesting = $state(false);
	let acCalTestResult = $state<{ success: boolean; message: string } | null>(null);

	async function runAcCalConnectionTest() {
		acCalTesting = true;
		acCalTestResult = null;
		try {
			acCalTestResult = await testWpAcCalendarTarget({
				baseUrl: acCalBaseUrl,
				apiKey: acCalAuthMethod === "api-key" ? acCalApiKey : undefined,
				username: acCalAuthMethod === "basic" ? acCalUsername : undefined,
				applicationPassword: acCalAuthMethod === "basic" ? acCalAppPassword : undefined,
				direction,
			});
		} catch (err: any) {
			acCalTestResult = {
				success: false,
				message: err?.message || "Connection test failed",
			};
		} finally {
			acCalTesting = false;
		}
	}
	let mhUsername = $state(untrack(() => initialData?.credentials?.username || ""));
	let mhPassword = $state(untrack(() => initialData?.credentials?.password || ""));
	let krUsername = $state(untrack(() => initialData?.credentials?.username || ""));
	let krPassword = $state(untrack(() => initialData?.credentials?.password || ""));
	let krEinrichtungId = $state(untrack(() => initialData?.settings?.einrichtungId || ""));

	const HA_CATEGORIES = ["Beratung", "Bewegung", "Bildung", "Freizeit", "Links", "Tipps"] as const;
	const HA_LANGUAGES = ["Deutsch", "Englisch", "Persisch", "Polnisch", "Russisch", "Ukrainisch", "Vietnamesisch"] as const;
	const HA_ACCESSIBILITY = ["Bewegungsstörung", "Blindheit/Sehbehinderung", "Gehörlosigkeit/Schwerhörigkeit"] as const;

	function parseStringListInitial(raw: unknown, fallback: string[] = []): string[] {
		if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
		if (typeof raw === "string" && raw.trim()) {
			try {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
			} catch {
				// fallback
			}
			return [raw.trim()];
		}
		return fallback;
	}

	let haBaseUrl = $state(untrack(() => initialData?.settings?.baseUrl || "https://www.hilfsangebote.de/ha_admin"));
	let haUsername = $state(untrack(() => initialData?.credentials?.username || ""));
	let haPassword = $state(untrack(() => initialData?.credentials?.password || ""));
	let haAnbieterId = $state(untrack(() => initialData?.settings?.anbieterId || ""));
	let haAnbieterName = $state(untrack(() => initialData?.settings?.anbieterName || ""));
	let haOfferValidityMonths = $state<number>(
		untrack(() => {
			const val = Number(initialData?.settings?.offerValidityMonths);
			return Number.isFinite(val) && val > 0 ? val : 12;
		})
	);
	let haDefaultRemark = $state(untrack(() => initialData?.settings?.defaultRemark || ""));
	let haDefaultContactName = $state(untrack(() => initialData?.settings?.defaultContactName || ""));
	let haDefaultContactPhone = $state(untrack(() => initialData?.settings?.defaultContactPhone || ""));
	let haDefaultContactEmail = $state(untrack(() => initialData?.settings?.defaultContactEmail || ""));
	let haCategories = $state<string[]>(untrack(() => parseStringListInitial(initialData?.settings?.hilfsangeboteCategories, [])));
	let haLanguages = $state<string[]>(untrack(() => parseStringListInitial(initialData?.settings?.hilfsangeboteLanguages, ["Deutsch"])));
	let haAccessibility = $state<string[]>(untrack(() => parseStringListInitial(initialData?.settings?.hilfsangeboteAccessibility, [])));
	let haAnbieterOptions = $state<Array<{ id: string; name: string }>>([]);
	let haTesting = $state(false);
	let haTestResult = $state<{ success: boolean; message: string } | null>(null);

	function toggleHaListValue(list: string[], value: string): string[] {
		return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
	}

	async function runHaConnectionTest() {
		haTesting = true;
		haTestResult = null;
		try {
			const res = await testHilfsangeboteTarget({
				baseUrl: haBaseUrl,
				username: haUsername,
				password: haPassword,
			});
			haTestResult = { success: res.success, message: res.message };
			if (res.anbieterOptions && res.anbieterOptions.length > 0) {
				haAnbieterOptions = res.anbieterOptions;
			}
		} catch (err: any) {
			haTestResult = {
				success: false,
				message: err?.message || "Connection test failed",
			};
		} finally {
			haTesting = false;
		}
	}
	let nebenanEmail = $state(untrack(() => initialData?.credentials?.email || ""));
	let nebenanPassword = $state(untrack(() => initialData?.credentials?.password || ""));
	let nebenanProfileId = $state(untrack(() => initialData?.settings?.profileId || ""));
	let instagramAccountId = $state(untrack(() => initialData?.settings?.instagramAccountId || ""));
	let instagramAccessToken = $state(untrack(() => initialData?.settings?.accessToken || initialData?.credentials?.accessToken || ""));
	let instagramTemplate = $state(untrack(() => initialData?.settings?.selectedTemplate || "standard"));
	let instagramHashtags = $state(untrack(() => initialData?.settings?.defaultHashtags || "#events #community"));

	let emailTemplate = $state(untrack(() => initialData?.settings?.selectedTemplate || "standard"));
	let recipientEmail = $state(untrack(() => initialData?.settings?.recipientEmail || ""));
	let includeEventContacts = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includeEventContacts;
			return val === true || val === "true" || val === "1";
		})
	);
	let brevoApiKey = $state(untrack(() => initialData?.settings?.apiKey || initialData?.credentials?.apiKey || ""));

	let recipientContactIds = $state<string[]>(
		untrack(() => {
			const raw = initialData?.settings?.recipientContactIds;
			if (Array.isArray(raw)) return raw;
			if (typeof raw === "string" && raw.trim()) {
				try {
					const parsed = JSON.parse(raw);
					return Array.isArray(parsed) ? parsed : [raw];
				} catch {
					return [raw];
				}
			}
			return [];
		})
	);
	let excludedRecipientContactIds = $state<string[]>(
		untrack(() => {
			const raw = initialData?.settings?.excludedRecipientContactIds;
			if (Array.isArray(raw)) return raw;
			if (typeof raw === "string" && raw.trim()) {
				try {
					const parsed = JSON.parse(raw);
					return Array.isArray(parsed) ? parsed : [raw];
				} catch {
					return [raw];
				}
			}
			return [];
		})
	);

	// Microsoft Synchronization settings
	let msAuthMode = $state<"auto" | "app" | "user">(untrack(() => initialData?.settings?.authMode || "auto"));

	let msMailboxType = $state<"user" | "shared" | "room" | "group">(
		untrack(() => {
			const calId = initialData?.settings?.calendarId;
			const isEmail = typeof calId === "string" && calId.includes("@");
			if (initialData?.settings?.mailboxType) return initialData.settings.mailboxType;
			if (initialData?.settings?.mailboxEmail || isEmail) return "shared";
			return "user";
		})
	);
	let msMailboxEmail = $state<string>(
		untrack(() => {
			const calId = initialData?.settings?.calendarId;
			const isEmail = typeof calId === "string" && calId.includes("@");
			if (initialData?.settings?.mailboxEmail) return initialData.settings.mailboxEmail;
			if (isEmail) return calId;
			return "";
		})
	);
	let msCalendarId = $state<string>(
		untrack(() => {
			const calId = initialData?.settings?.calendarId;
			const isEmail = typeof calId === "string" && calId.includes("@");
			if (isEmail) return "primary";
			return initialData?.settings?.calendarId || "primary";
		})
	);
	let msFolderId = $state<string>(untrack(() => initialData?.settings?.folderId || ""));
	let msResourceFilter = $state<"all" | "room" | "equipment">(untrack(() => initialData?.settings?.resourceFilter || "room"));
	let msIncludeRoomBookings = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includeRoomBookings ?? initialData?.settings?.autoBookOnCalendar;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	const initialParticipantToggle = untrack(() => {
		const incContacts = initialData?.settings?.includeContacts;
		const syncParts = initialData?.settings?.syncParticipants;
		const incEvtContacts = initialData?.settings?.includeEventContacts;
		if (incContacts === false || incContacts === "false" || incContacts === 0) return false;
		if (syncParts === false || syncParts === "false" || syncParts === 0) return false;
		if (incEvtContacts === false || incEvtContacts === "false" || incEvtContacts === 0) return false;
		const firstDefined = syncParts ?? incContacts ?? incEvtContacts;
		return firstDefined === undefined ? true : (firstDefined === true || firstDefined === "true" || firstDefined === 1);
	});
	let msIncludeContacts = $state<boolean>(initialParticipantToggle);
	let msCalendarVisibility = $state<"unchanged" | "freeBusyRead" | "limitedRead" | "read">(
		untrack(() => {
			const val = initialData?.settings?.calendarVisibility;
			if (val === "read" || val === "limitedRead" || val === "freeBusyRead" || val === "unchanged") {
				return val;
			}
			const calId = initialData?.settings?.calendarId;
			const isEmail = typeof calId === "string" && calId.includes("@");
			const mbType = initialData?.settings?.mailboxType || (initialData?.settings?.mailboxEmail || isEmail ? "shared" : "user");
			return mbType === "shared" || mbType === "room" || mbType === "group" ? "read" : "unchanged";
		})
	);
	let msCalendarVisibilityTouched = $state<boolean>(untrack(() => Boolean(initialData?.settings?.calendarVisibility)));

	let msMailboxSearch = $state("");
	let debouncedSearch = $state("");
	let msMailboxFilterType = $state<"all" | "shared" | "room" | "user">("all");
	let msManualMailboxInput = $state(false);
	let msCustomCalendar = $state(false);
	let msCustomFolder = $state(false);

	// Event Selection & Filtering States (modeled after Kiosk selection UI)
	let excludeSeries = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.excludeSeries;
			return val === true || val === "true" || val === 1 || initialData?.settings?.syncSeriesMode === "exclude";
		})
	);
	let syncSeriesMode = $state<"all" | "exclude" | "master_only" | "series_only">(
		untrack(() => {
			const mode = initialData?.settings?.syncSeriesMode;
			if (mode === "all" || mode === "exclude" || mode === "master_only" || mode === "series_only") return mode;
			if (initialData?.settings?.excludeSeries === true || initialData?.settings?.excludeSeries === "true") return "exclude";
			if (initialData?.settings?.includeSingleEvents === false || initialData?.settings?.includeSingleEvents === "false") return "series_only";
			return "all";
		})
	);
	let includeSingleEvents = $state<boolean>(
		untrack(() => {
			if (initialData?.settings?.syncSeriesMode === "series_only") return false;
			const val = initialData?.settings?.includeSingleEvents;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let includeSeriesEvents = $state<boolean>(
		untrack(() => {
			if (
				initialData?.settings?.excludeSeries === true ||
				initialData?.settings?.excludeSeries === "true" ||
				initialData?.settings?.syncSeriesMode === "exclude"
			) {
				return false;
			}
			const val = initialData?.settings?.includeSeriesEvents;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let includeAnnouncements = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includeAnnouncements;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let excludeNonPublic = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.excludeNonPublic;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let excludeTentative = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.excludeTentative;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let excludeCancelled = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.excludeCancelled;
			return val === undefined ? true : (val === true || val === "true" || val === 1);
		})
	);
	let excludePastEvents = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.excludePastEvents;
			return val === undefined ? false : (val === true || val === "true" || val === 1);
		})
	);

	let rangeMode = $state<string>(
		untrack(() => initialData?.settings?.rangeMode || "all")
	);
	let lookAheadDays = $state<number>(
		untrack(() => {
			const val = initialData?.settings?.lookAheadDays;
			return val !== undefined && val !== null && val !== "" ? Number(val) : 30;
		})
	);
	let lookPastDays = $state<number>(
		untrack(() => {
			const val = initialData?.settings?.lookPastDays;
			return val !== undefined && val !== null && val !== "" ? Number(val) : 0;
		})
	);
	let startDate = $state<string>(
		untrack(() => initialData?.settings?.startDate || "")
	);
	let endDate = $state<string>(
		untrack(() => initialData?.settings?.endDate || "")
	);

	let includedTags = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.includedTags;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let excludedTags = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.excludedTags;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let includedLocationIds = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.includedLocationIds;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let excludedLocationIds = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.excludedLocationIds;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let includedEventIds = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.includedEventIds;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let excludedEventIds = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.excludedEventIds;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);

	// Participant & Contact Sync Settings
	let syncParticipants = $state<boolean>(initialParticipantToggle);
	let includePublicContacts = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includePublicContacts;
			if (val !== undefined) return val === true || val === "true" || val === 1;
			if (initialData?.settings?.onlyEmployeeContacts === false) return true;
			return false; // Default: public contacts off
		})
	);
	let allowNonPublicContacts = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includeNonPublicContacts;
			if (val === true || val === "true" || val === 1) return true;
			const empVal = initialData?.settings?.includeEmployeeContacts ?? initialData?.settings?.onlyEmployeeContacts;
			if (empVal === false || empVal === "false") {
				return false;
			}
			return true; // Default: allow non-public internal staff
		})
	);
	let nonPublicScope = $state<"staff" | "all">(
		untrack(() => {
			const val = initialData?.settings?.includeNonPublicContacts;
			if (val === true || val === "true" || val === 1) return "all";
			return "staff"; // Default: internal staff only
		})
	);
	let includeNotifyOnChangesContacts = $state<boolean>(
		untrack(() => {
			const val = initialData?.settings?.includeNotifyOnChangesContacts;
			if (val !== undefined) return val === true || val === "true" || val === 1;
			return true; // Default: active for guests/contacts who requested event updates
		})
	);

	let showPrivacyFineTuning = $state<boolean>(false);

	const includeEmployeeContacts = $derived<boolean>(allowNonPublicContacts);
	const includeNonPublicContacts = $derived<boolean>(allowNonPublicContacts && nonPublicScope === "all");
	const onlyEmployeeContactsDerived = $derived<boolean>(
		includeEmployeeContacts && !includePublicContacts && !includeNonPublicContacts
	);

	const activePrivacyPreset = $derived.by<"staff" | "staff_public" | "public_only" | "all" | "none" | "custom">(() => {
		if (!allowNonPublicContacts && !includePublicContacts && !includeNotifyOnChangesContacts) return "none";
		if (!allowNonPublicContacts && !includePublicContacts && includeNotifyOnChangesContacts) return "custom";
		if (allowNonPublicContacts && nonPublicScope === "staff" && !includePublicContacts) return "staff";
		if (allowNonPublicContacts && nonPublicScope === "staff" && includePublicContacts) return "staff_public";
		if (!allowNonPublicContacts && includePublicContacts) return "public_only";
		if (allowNonPublicContacts && nonPublicScope === "all" && includePublicContacts) return "all";
		return "custom";
	});

	function applyPrivacyPreset(preset: "staff" | "staff_public" | "public_only" | "all") {
		if (preset === "staff") {
			includePublicContacts = false;
			allowNonPublicContacts = true;
			nonPublicScope = "staff";
		} else if (preset === "staff_public") {
			includePublicContacts = true;
			allowNonPublicContacts = true;
			nonPublicScope = "staff";
		} else if (preset === "public_only") {
			includePublicContacts = true;
			allowNonPublicContacts = false;
			nonPublicScope = "staff";
		} else if (preset === "all") {
			includePublicContacts = true;
			allowNonPublicContacts = true;
			nonPublicScope = "all";
		}
	}

	const privacyScopeLabel = $derived.by<string>(() => {
		if (!syncParticipants) return "Sync Disabled";
		if (activePrivacyPreset === "staff") return "Internal Staff Only";
		if (activePrivacyPreset === "staff_public") return "Staff & Public Contacts";
		if (activePrivacyPreset === "public_only") return "Public Contacts Only";
		if (activePrivacyPreset === "all") return "All Participants (Inc. Private)";
		if (activePrivacyPreset === "none") return "No Contacts Allowed";
		return "Custom Privacy Scope";
	});

	const roleFilterLabel = $derived.by<string>(() => {
		if (participantRoleFilterMode === "all") return "All Roles";
		if (participantRoleFilterMode === "include") {
			return includedContactRoles.length > 0
				? `Include (${includedContactRoles.length} roles)`
				: "Include (None selected)";
		}
		return excludedContactRoles.length > 0
			? `Exclude (${excludedContactRoles.length} roles)`
			: "Exclude (None excluded)";
	});

	const tagFilterLabel = $derived.by<string>(() => {
		if (participantTagFilterMode === "all") return "All Tags";
		if (participantTagFilterMode === "include") {
			return includedContactTags.length > 0
				? `Include (${includedContactTags.length} tags)`
				: "Include (None selected)";
		}
		return excludedContactTags.length > 0
			? `Exclude (${excludedContactTags.length} tags)`
			: "Exclude (None excluded)";
	});

	const previewDerivedContacts = $derived.by<DerivedRecipientContact[]>(() => {
		if (!syncParticipants || !events || events.length === 0) return [];
		try {
			return getDerivedEventContacts(events, currentSyncSettings);
		} catch {
			return [];
		}
	});

	const participantStats = $derived.by(() => ({
		totalMatching: previewDerivedContacts.length,
		eventsCount: events?.length ?? 0
	}));

	const matchingContentStats = $derived.by(() => {
		let seriesCount = 0;
		let singleCount = 0;
		for (const evt of events as any[]) {
			if (!matchesEventSelectionRules(evt, currentSyncSettings)) continue;
			const isSeries = Boolean(
				evt.seriesId ||
				evt.recurringEventId ||
				(Array.isArray(evt.recurrence) && evt.recurrence.length > 0) ||
				(typeof evt.recurrence === "string" && evt.recurrence.trim().length > 0)
			);
			if (isSeries) seriesCount++;
			else singleCount++;
		}

		let announcementCount = 0;
		if (supportsAnnouncements) {
			for (const ann of announcements as any[]) {
				if (matchesAnnouncementSelectionRules(ann, currentSyncSettings)) {
					announcementCount++;
				}
			}
		}

		return {
			seriesCount,
			singleCount,
			announcementCount,
			totalCount: seriesCount + singleCount + announcementCount
		};
	});
	let participantRoleFilterMode = $state<"all" | "include" | "exclude">(
		untrack(() => {
			const mode = initialData?.settings?.participantRoleFilterMode;
			if (mode === "all" || mode === "include" || mode === "exclude") return mode;
			if (initialData?.settings?.includedContactRoles?.length) return "include";
			if (initialData?.settings?.excludedContactRoles?.length) return "exclude";
			return "all";
		})
	);
	let includedContactRoles = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.includedContactRoles;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let excludedContactRoles = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.excludedContactRoles;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let participantTagFilterMode = $state<"all" | "include" | "exclude">(
		untrack(() => {
			const mode = initialData?.settings?.participantTagFilterMode;
			if (mode === "all" || mode === "include" || mode === "exclude") return mode;
			if (initialData?.settings?.includedContactTags?.length) return "include";
			if (initialData?.settings?.excludedContactTags?.length) return "exclude";
			return "all";
		})
	);
	let includedContactTags = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.includedContactTags;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let excludedContactTags = $state<string[]>(
		untrack(() => {
			const val = initialData?.settings?.excludedContactTags;
			if (Array.isArray(val)) return val;
			if (typeof val === "string" && val.trim()) {
				try { const p = JSON.parse(val); return Array.isArray(p) ? p : [val]; } catch { return [val]; }
			}
			return [];
		})
	);
	let participantScopeLogic = $state<"AND" | "OR">(
		untrack(() => {
			const logic = initialData?.settings?.participantScopeLogic;
			return logic === "OR" ? "OR" : "AND";
		})
	);
	let participantFilterLogic = $state<"AND" | "OR">(
		untrack(() => {
			const logic = initialData?.settings?.participantFilterLogic;
			return logic === "OR" ? "OR" : "AND";
		})
	);

	const isEventProvider = $derived(
		selectedProvider !== "microsoft-contacts" &&
		selectedProvider !== "microsoft-resources"
	);
	const isParticipantProvider = $derived(
		isEventProvider || selectedProvider === "microsoft-contacts"
	);

	const eventRolesQuery = listEventRoles({ limit: 1000 });
	const eventRoles = $derived(eventRolesQuery.current?.data ?? []);

	const tagsQuery = listTags({ limit: 1000 });
	const tags = $derived(tagsQuery.current?.data ?? []);

	const locationsQuery = listLocations({ limit: 1000 });
	const locations = $derived(locationsQuery.current?.data ?? []);

	const eventsQuery = listEvents({ limit: 1000 });
	const events = $derived(eventsQuery.current?.data ?? []);

	const announcementsQuery = listAnnouncements({ limit: 1000 });
	const announcements = $derived(announcementsQuery.current?.data ?? []);

	const supportsAnnouncements = $derived(
		selectedProvider === "hilfsangebote-de" ||
		selectedProvider === "email" ||
		selectedProvider === "instagram"
	);

	const supportsNativeRecurrence = $derived(
		selectedProvider === "google-calendar" ||
		selectedProvider === "microsoft-calendar" ||
		selectedProvider === "wp-ac-calendar" ||
		selectedProvider === "berlin-de-mh-calendar" ||
		selectedProvider === "hilfsangebote-de"
	);

	const tagNameById = $derived.by(() => {
		const map: Record<string, string> = {};
		for (const t of tags as Array<{ id: string; name: string }>) {
			if (t?.id && t?.name) map[t.id] = t.name;
		}
		return map;
	});

	const angebotTag = $derived(
		(tags as Array<{ id: string; name: string }>).find(
			(t) => t?.name?.trim().toLowerCase() === "angebot"
		)
	);

	function getAngebotTagToken(): string {
		return angebotTag?.id || "Angebot";
	}

	function isAngebotToken(token: string): boolean {
		const lower = token.trim().toLowerCase();
		if (lower === "angebot") return true;
		if (angebotTag?.id && lower === angebotTag.id.toLowerCase()) return true;
		const mapped = tagNameById[token];
		return Boolean(mapped && mapped.trim().toLowerCase() === "angebot");
	}

	const isAngebotTagIncluded = $derived(includedTags.some((t) => isAngebotToken(t)));

	function toggleAngebotIncludedTag() {
		if (isAngebotTagIncluded) {
			includedTags = includedTags.filter((t) => !isAngebotToken(t));
		} else {
			includedTags = [...includedTags, getAngebotTagToken()];
		}
	}

	function resolveDisplayTagLabel(token: string): string {
		return tagNameById[token] || token;
	}

	function applyContentPreset(preset: "angebot_series" | "angebot_all" | "series_all" | "all_public") {
		if (preset === "angebot_series") {
			includeSeriesEvents = true;
			includeSingleEvents = false;
			includeAnnouncements = false;
			excludeSeries = false;
			syncSeriesMode = "series_only";
			includedTags = [getAngebotTagToken()];
			excludedTags = [];
		} else if (preset === "angebot_all") {
			includeSeriesEvents = true;
			includeSingleEvents = true;
			includeAnnouncements = true;
			excludeSeries = false;
			syncSeriesMode = "all";
			includedTags = [getAngebotTagToken()];
			excludedTags = [];
		} else if (preset === "series_all") {
			includeSeriesEvents = true;
			includeSingleEvents = false;
			includeAnnouncements = false;
			excludeSeries = false;
			syncSeriesMode = "series_only";
			includedTags = [];
		} else {
			includeSeriesEvents = true;
			includeSingleEvents = true;
			includeAnnouncements = true;
			excludeSeries = false;
			syncSeriesMode = "all";
			includedTags = [];
		}
	}

	const activeContentPreset = $derived.by<"angebot_series" | "angebot_all" | "series_all" | "all_public" | "custom">(() => {
		const onlyAngebotIncluded = includedTags.length === 1 && isAngebotTagIncluded && excludedTags.length === 0;
		const noTags = includedTags.length === 0 && excludedTags.length === 0;
		if (includeSeriesEvents && !includeSingleEvents && (!supportsAnnouncements || !includeAnnouncements) && onlyAngebotIncluded) {
			return "angebot_series";
		}
		if (includeSeriesEvents && includeSingleEvents && (!supportsAnnouncements || includeAnnouncements) && onlyAngebotIncluded) {
			return "angebot_all";
		}
		if (includeSeriesEvents && !includeSingleEvents && (!supportsAnnouncements || !includeAnnouncements) && noTags) {
			return "series_all";
		}
		if (includeSeriesEvents && includeSingleEvents && (!supportsAnnouncements || includeAnnouncements) && noTags) {
			return "all_public";
		}
		return "custom";
	});

	const isCalendarMode = $derived(
		rangeMode === "next_week" ||
		rangeMode === "this_week" ||
		rangeMode === "next_month" ||
		rangeMode === "this_month"
	);
	const isRollingDaysMode = $derived(rangeMode === "rolling");
	const isFixedMode = $derived(rangeMode === "fixed");

	const calendarPreview = $derived.by(() => {
		const now = new Date();
		if (rangeMode === "next_week") return getNextWeekRange(now);
		if (rangeMode === "this_week") return getThisWeekRange(now);
		if (rangeMode === "next_month") return getNextMonthRange(now);
		if (rangeMode === "this_month") return getThisMonthRange(now);
		return null;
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
	}

	let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
	function handleMailboxSearchInput(e: Event & { currentTarget: HTMLInputElement }) {
		const val = e.currentTarget.value;
		msMailboxSearch = val;
		if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
		searchDebounceTimer = setTimeout(() => {
			debouncedSearch = val;
		}, 250);
	}

	const isMicrosoft = $derived(
		selectedProvider === "microsoft-calendar" ||
		selectedProvider === "microsoft-contacts" ||
		selectedProvider === "microsoft-resources"
	);

	const mailboxesQuery = $derived(
		isMicrosoft && msMailboxType === "shared" && !msManualMailboxInput
			? listMicrosoftMailboxes({
				search: debouncedSearch.trim() || undefined,
				authMode: msAuthMode
			})
			: undefined
	);
	const tenantMailboxes = $derived(mailboxesQuery?.current ?? []);

	const filteredTenantMailboxes = $derived(
		msMailboxFilterType === "all"
			? tenantMailboxes
			: tenantMailboxes.filter((mb) => mb.type === msMailboxFilterType)
	);

	const mailboxCounts = $derived({
		all: tenantMailboxes.length,
		shared: tenantMailboxes.filter((m) => m.type === "shared").length,
		room: tenantMailboxes.filter((m) => m.type === "room").length,
		user: tenantMailboxes.filter((m) => m.type === "user").length
	});

	const selectedMailboxObj = $derived(
		tenantMailboxes.find((mb) => mb.email.toLowerCase() === msMailboxEmail.toLowerCase())
	);

	const calendarsQuery = $derived(
		selectedProvider === "microsoft-calendar"
			? listMicrosoftCalendars({
				mailboxEmail: msMailboxType === "shared" && msMailboxEmail ? msMailboxEmail : undefined,
				currentCalendarId: msCalendarId || undefined,
				authMode: msAuthMode
			})
			: undefined
	);
	const availableCalendars = $derived(calendarsQuery?.current ?? []);

	const selectedCalendarObj = $derived(
		availableCalendars.find((c) => c.id === msCalendarId || (msCalendarId === "primary" && c.isDefault))
	);

	const foldersQuery = $derived(
		selectedProvider === "microsoft-contacts"
			? listMicrosoftContactFolders({
				mailboxEmail: msMailboxType === "shared" && msMailboxEmail ? msMailboxEmail : undefined,
				currentFolderId: msFolderId || undefined,
				authMode: msAuthMode
			})
			: undefined
	);
	const availableFolders = $derived(foldersQuery?.current ?? []);

	const selectedFolderObj = $derived(
		availableFolders.find((f) => f.id === msFolderId)
	);

	let msTestingState = $state<{
		testing: boolean;
		result?: any;
		error?: string;
	}>({ testing: false });

	async function handleTestMicrosoftTarget() {
		try {
			msTestingState = { testing: true, result: undefined, error: undefined };
			const type = selectedProvider === "microsoft-contacts"
				? "contacts"
				: selectedProvider === "microsoft-resources"
					? "resources"
					: "calendar";

			const res = await testMicrosoftTarget({
				type,
				authMode: msAuthMode,
				mailboxEmail: msMailboxType === "shared" ? msMailboxEmail : undefined,
				calendarId: msCalendarId,
				folderId: msFolderId
			});

			msTestingState = {
				testing: false,
				result: res,
				error: res.success ? undefined : (res.error || res.message)
			};

			if (res.success) {
				toast.success(res.message);
			} else {
				toast.error(res.error || res.message);
			}
		} catch (err: any) {
			const msg = err?.message || "Failed to test Microsoft target";
			msTestingState = {
				testing: false,
				error: msg
			};
			toast.error(msg);
		}
	}

	let additionalContactsList = $state<any[]>([]);

	onMount(() => {
		if (recipientContactIds.length > 0) {
			listContacts({ limit: 100 }).then((res) => {
				const all = res?.data || [];
				additionalContactsList = all
					.filter((c: any) => recipientContactIds.includes(c.id))
					.map((c: any) => ({
						...c,
						isEventDerived: false,
						isEmployee: isEmployeeContact(c)
					}));
			}).catch(() => {});
		}
	});

	const currentSyncSettings = $derived({
		// Event filters
		excludeSeries,
		syncSeriesMode,
		includeSingleEvents,
		includeSeriesEvents,
		includeAnnouncements,
		excludeNonPublic,
		excludeTentative,
		excludeCancelled,
		excludePastEvents,
		rangeMode,
		lookAheadDays,
		lookPastDays,
		startDate,
		endDate,
		includedLocationIds,
		excludedLocationIds,
		includedTags,
		excludedTags,
		includedEventIds,
		excludedEventIds,

		// Participant filters
		syncParticipants,
		includeContacts: selectedProvider === "microsoft-calendar" ? msIncludeContacts : undefined,
		includeEventContacts: syncParticipants,
		excludedRecipientContactIds,
		includeEmployeeContacts,
		includePublicContacts,
		includeNonPublicContacts,
		includeNotifyOnChangesContacts,
		onlyEmployeeContacts: onlyEmployeeContactsDerived,
		participantRoleFilterMode,
		includedContactRoles: participantRoleFilterMode === 'include' ? includedContactRoles : [],
		excludedContactRoles: participantRoleFilterMode === 'exclude' ? excludedContactRoles : [],
		participantTagFilterMode,
		includedContactTags: participantTagFilterMode === 'include' ? includedContactTags : [],
		excludedContactTags: participantTagFilterMode === 'exclude' ? excludedContactTags : [],
		participantScopeLogic,
		participantFilterLogic,
	});

	const eventDerivedContacts = $derived.by<DerivedRecipientContact[]>(() => {
		if (selectedProvider !== "email") return [];
		return getDerivedEventContacts(events, currentSyncSettings);
	});

	const combinedRecipientContacts = $derived.by<any[]>(() => {
		if (selectedProvider !== "email") return [];
		const excludedSet = new Set(excludedRecipientContactIds);
		const filteredEventContacts = eventDerivedContacts.filter((c) => !excludedSet.has(c.id));
		const eventContactIds = new Set(filteredEventContacts.map((c) => c.id));

		const extraContacts: any[] = [];
		for (const id of recipientContactIds) {
			if (!eventContactIds.has(id)) {
				const existing = additionalContactsList.find((c: any) => c.id === id);
				if (existing) {
					extraContacts.push({
						...existing,
						isEventDerived: false,
						isEmployee: isEmployeeContact(existing),
					});
				} else {
					extraContacts.push({
						id,
						displayName: "Loading contact...",
						isEventDerived: false,
						isEmployee: false,
					});
				}
			}
		}

		return [...filteredEventContacts, ...extraContacts];
	});

	function handleRecipientsChange(ids: string[], items: any[]) {
		const currentIds = new Set(ids);
		const eventContactIds = new Set(eventDerivedContacts.map((c) => c.id));

		// Additional contacts are those in `ids` that are NOT derived from events
		recipientContactIds = ids.filter((id) => !eventContactIds.has(id));

		// Excluded contacts are event-derived contacts that are NOT in `ids`
		excludedRecipientContactIds = eventDerivedContacts
			.map((c) => c.id)
			.filter((id) => !currentIds.has(id));

		// Update additionalContactsList cache with any newly linked full objects
		for (const item of items) {
			if (item?.id && !eventContactIds.has(item.id)) {
				if (!additionalContactsList.some((c: any) => c.id === item.id)) {
					additionalContactsList.push({
						...item,
						isEventDerived: false,
						isEmployee: isEmployeeContact(item)
					});
				}
			}
		}
	}

	const instagramTemplates = [
		{
			id: "standard",
			name: "Standard Event Post",
			description: "Feature-rich post template with emojis, date/time, location, and hashtags."
		},
		{
			id: "minimal",
			name: "Minimal & Punchy",
			description: "Concise summary ideal for fast scrolling on Instagram feed."
		},
		{
			id: "story-banner",
			name: "Story Banner Layout",
			description: "Vibrant highlight design layout suitable for Instagram Stories and highlights."
		}
	];

	const emailTemplates = [
		{
			id: "standard",
			name: "Standard Event Notification",
			description: "Rich HTML notification with full event details, date/time, location, and contact info."
		},
		{
			id: "minimal",
			name: "Minimal & Direct",
			description: "Clean layout focused on event title, date, location, and concise summary."
		},
		{
			id: "newsletter",
			name: "Newsletter Highlight",
			description: "Modern card-based layout ideal for community announcements and bulletins."
		}
	];

	// Set default direction based on provider if we are creating
	$effect(() => {
		if (
			!isUpdating && (
			selectedProvider === "berlin-de-main-calendar" ||
			selectedProvider === "berlin-de-mh-calendar" ||
			selectedProvider === "kultur-ring" ||
			selectedProvider === "hilfsangebote-de" ||
			selectedProvider === "wp-the-events-calendar" ||
			selectedProvider === "wp-ac-calendar" ||
			selectedProvider === "eventbrite" ||
			selectedProvider === "meetup" ||
			selectedProvider === "seniorennetz-berlin" ||
			selectedProvider === "bewegungsatlas-berlin" ||
			selectedProvider === "email" ||
			selectedProvider === "nebenan-de" ||
			selectedProvider === "instagram")
		) {
			direction = "push";
		}
	});

	const fields = $derived(remoteFunction.fields as any);

	useFormValidationFeedback(() => remoteFunction, {
		message: () => m.please_fix_validation(),
	});
</script>

<!-- Hidden Inputs required for form submission -->
{#if isUpdating && initialData?.id}
	<input {...fields.id.as("hidden", initialData.id)} />
{/if}
{#if selectedProvider}
	<input
		{...fields.providerType.as("hidden", selectedProvider)}
	/>
{/if}

<!-- Provider Selection -->
{#if !isUpdating}
<div class="bg-white shadow rounded-lg p-6 space-y-4">
	<div class="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
		<h2 class="text-xl font-semibold">Select Calendar Provider</h2>
		<div class="relative w-full md:w-64">
			<Search class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
			<input
				type="text"
				bind:value={searchTerm}
				placeholder="Filter providers..."
				class="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
			/>
		</div>
	</div>

	<div class="grid gap-3 grid-cols-2 lg:grid-cols-3">
		{#each filteredProviders as provider (provider.id)}
			{@const Icon = provider.icon}
			<button
				type="button"
				disabled={!provider.available}
				class="text-left p-3 rounded-lg border-2 transition-all flex items-center gap-3 {selectedProvider === provider.id
					? 'border-blue-600 bg-blue-50'
					: provider.available
						? 'border-gray-200 hover:border-gray-300'
						: 'border-gray-100 bg-gray-50 opacity-50 cursor-not-allowed'}"
				onclick={() => {
					if (!provider.available) return;
					selectedProvider = provider.id;
					if (!isUpdating && provider.id === "hilfsangebote-de") {
						direction = "push";
						isDefault = true;
						applyContentPreset("angebot_series");
					}
				}}
			>
				<div class="rounded-lg p-1.5 shrink-0 {selectedProvider === provider.id ? 'bg-blue-200' : 'bg-gray-100'}">
					<Icon class="h-5 w-5 {selectedProvider === provider.id ? 'text-blue-600' : 'text-gray-600'}" />
				</div>
				<div class="flex-1 min-w-0">
					<h3 class="font-semibold text-sm truncate" title={provider.name}>
						{provider.name}
					</h3>
					{#if !provider.available}
						<p class="text-[10px] text-orange-600 font-medium uppercase tracking-wider">
							Coming soon
						</p>
					{/if}
				</div>
			</button>
		{/each}
		{#if filteredProviders.length === 0}
			<div class="col-span-full py-8 text-center text-gray-500 text-sm italic">
				No providers found matching "{searchTerm}"
			</div>
		{/if}
	</div>
</div>
{/if}

{#if selectedProvider}
<!-- Configuration -->
<div class="bg-white shadow rounded-lg p-6 space-y-4">
	<h2 class="text-xl font-semibold mb-4">Configuration</h2>
	<div class="space-y-4">
		<div>
			<label for="name" class="block text-sm font-medium text-gray-700 mb-1">
				Sync Name
			</label>
			<input
				{...fields.name.as("text", providerId)}
				placeholder="e.g., my-work-calendar"
				class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 {(fields.name.issues() ?? []).length > 0 ? 'border-red-500' : ''}"
			/>
			{#each fields.name.issues() ?? [] as issue (issue.message)}
				<p class="text-xs text-red-600 mt-1">
					{translateIssue(issue.message, m)}
				</p>
			{/each}
			<p class="text-xs text-gray-500 mt-1">
				A unique identifier for this sync configuration
			</p>
		</div>

		{#if selectedProvider === "google-calendar"}
			<div>
				<label for="calendarId" class="block text-sm font-medium text-gray-700 mb-1">
					Calendar ID
				</label>
				<input
					{...fields.settings.calendarId.as("text")}
					id="calendarId"
					bind:value={calendarId}
					placeholder="primary"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Use "primary" for your main calendar or specify a calendar ID
				</p>
			</div>
		{/if}

		{#if selectedProvider === "microsoft-calendar" || selectedProvider === "microsoft-contacts" || selectedProvider === "microsoft-resources"}
			<div class="border border-blue-200 bg-blue-50/40 rounded-xl p-5 space-y-5">
				<div class="flex items-center gap-2 border-b border-blue-200 pb-3">
					<Server class="h-5 w-5 text-blue-600" />
					<h3 class="font-semibold text-gray-900 text-base">
						{selectedProvider === "microsoft-calendar"
							? (m.microsoft_calendar_settings ? m.microsoft_calendar_settings() : "Microsoft Calendar Configuration")
							: selectedProvider === "microsoft-contacts"
								? (m.microsoft_contacts_settings ? m.microsoft_contacts_settings() : "Microsoft Contacts Configuration")
								: (m.microsoft_resources_settings ? m.microsoft_resources_settings() : "Microsoft Resources & Rooms Configuration")}
					</h3>
				</div>

				<!-- Target Mailbox Selection (Personal vs Shared / Detached) -->
				<div class="space-y-3">
					<span class="block text-sm font-medium text-gray-700">
						{m.ms_mailbox_type ? m.ms_mailbox_type() : "Target Mailbox"}
					</span>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label
							class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors {msMailboxType === 'user' ? 'border-blue-600 bg-white ring-2 ring-blue-500/20' : 'border-gray-200 bg-white hover:border-gray-300'}"
						>
							<input
								type="radio"
								value="user"
								checked={msMailboxType === "user"}
								onchange={() => {
									msMailboxType = "user";
									if (!msCalendarVisibilityTouched) {
										msCalendarVisibility = "unchanged";
									}
								}}
								class="mt-1 text-blue-600 focus:ring-blue-500"
							/>
							<div>
								<div class="font-medium text-sm text-gray-900">
									{m.ms_mailbox_user ? m.ms_mailbox_user() : "Personal Mailbox"}
								</div>
								<div class="text-xs text-gray-500">
									Connects to your signed-in Microsoft 365 account
								</div>
							</div>
						</label>

						<label
							class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors {msMailboxType === 'shared' ? 'border-blue-600 bg-white ring-2 ring-blue-500/20' : 'border-gray-200 bg-white hover:border-gray-300'}"
						>
							<input
								type="radio"
								value="shared"
								checked={msMailboxType === "shared"}
								onchange={() => {
									msMailboxType = "shared";
									if (!msCalendarVisibilityTouched) {
										msCalendarVisibility = "read";
									}
								}}
								class="mt-1 text-blue-600 focus:ring-blue-500"
							/>
							<div>
								<div class="font-medium text-sm text-gray-900">
									{m.ms_mailbox_shared ? m.ms_mailbox_shared() : "Shared / Detached Mailbox"}
								</div>
								<div class="text-xs text-gray-500">
									Dedicated or room mailbox (e.g. veranstaltung.bhs@...)
								</div>
							</div>
						</label>
					</div>
				</div>

				{#if msMailboxType === "shared"}
					<div class="space-y-3">
						<div class="flex items-center justify-between">
							<span class="block text-sm font-medium text-gray-700">
								{m.ms_mailbox_email ? m.ms_mailbox_email() : "Mailbox Email Address"}
								<span class="text-red-500">*</span>
							</span>
							<button
								type="button"
								onclick={() => (msManualMailboxInput = !msManualMailboxInput)}
								class="text-xs text-blue-600 hover:text-blue-800 font-medium underline inline-flex items-center gap-1"
							>
								{msManualMailboxInput
									? (m.ms_browse_tenant ? m.ms_browse_tenant() : "Browse Tenant Directory")
									: (m.ms_manual_entry ? m.ms_manual_entry() : "Manual Entry")}
							</button>
						</div>

						{#if msManualMailboxInput}
							<div>
								<label for="msMailboxEmail" class="sr-only">
									{m.ms_mailbox_email ? m.ms_mailbox_email() : "Mailbox Email Address"}
								</label>
								<input
									id="msMailboxEmail"
									type="email"
									bind:value={msMailboxEmail}
									placeholder={m.ms_mailbox_email_placeholder ? m.ms_mailbox_email_placeholder() : "e.g. veranstaltung.bhs@ballev.onmicrosoft.com"}
									class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
									required
								/>
								<p class="text-xs text-gray-500 mt-1">
									{m.ms_mailbox_email_hint ? m.ms_mailbox_email_hint() : "Enter the full email address of the detached or shared Microsoft 365 mailbox."}
								</p>
							</div>
						{:else}
							<!-- Selected Mailbox Banner (if selected) -->
							{#if msMailboxEmail}
								<div class="p-3 bg-blue-50/80 border border-blue-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div class="flex items-center gap-3 min-w-0">
										<div class="p-2 bg-blue-100 text-blue-700 rounded-lg shrink-0">
											{#if selectedMailboxObj?.type === "room"}
												<MapPin class="h-4 w-4" />
											{:else if selectedMailboxObj?.type === "user"}
												<Users class="h-4 w-4" />
											{:else}
												<Building2 class="h-4 w-4" />
											{/if}
										</div>
										<div class="min-w-0">
											<div class="font-medium text-sm text-blue-950 break-words">
												{selectedMailboxObj?.displayName || msMailboxEmail}
											</div>
											<div class="text-xs text-blue-700 font-mono break-all">
												{msMailboxEmail}
											</div>
										</div>
									</div>
									<button
										type="button"
										onclick={() => (msMailboxEmail = "")}
										class="self-start sm:self-center shrink-0 text-xs px-2.5 py-1 bg-white border border-blue-300 text-blue-700 hover:bg-blue-50 rounded-md font-medium shadow-sm"
									>
										Change
									</button>
								</div>
							{/if}

							<!-- Tenant Directory Browser -->
							<div class="border border-gray-200 rounded-lg bg-white overflow-hidden shadow-sm">
								<!-- Search bar and Filters -->
								<div class="p-2.5 border-b border-gray-200 bg-gray-50/60 space-y-2">
									<div class="flex items-center gap-2">
										<div class="relative flex-1">
											<Search class="h-4 w-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
											<label for="msMailboxSearchInput" class="sr-only">
												{m.ms_search_mailboxes ? m.ms_search_mailboxes() : "Search tenant mailboxes..."}
											</label>
											<input
												id="msMailboxSearchInput"
												type="text"
												value={msMailboxSearch}
												oninput={handleMailboxSearchInput}
												placeholder={m.ms_search_mailboxes ? m.ms_search_mailboxes() : "Search tenant mailboxes by name or email..."}
												class="w-full pl-8 pr-8 py-1.5 bg-white border border-gray-300 rounded-md text-xs focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
											/>
											{#if msMailboxSearch}
												<button
													type="button"
													onclick={() => { msMailboxSearch = ""; debouncedSearch = ""; }}
													class="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
												>
													<X class="h-3.5 w-3.5" />
												</button>
											{/if}
										</div>
										<button
											type="button"
											title={m.ms_refresh_tenant ? m.ms_refresh_tenant() : "Refresh from Microsoft 365"}
											disabled={mailboxesQuery?.loading}
											onclick={() => void mailboxesQuery?.refresh()}
											class="p-1.5 border border-gray-300 rounded-md bg-white hover:bg-gray-100 text-gray-600 disabled:opacity-50"
										>
											<RefreshCw class="h-3.5 w-3.5 {mailboxesQuery?.loading ? 'animate-spin text-blue-600' : ''}" />
										</button>
									</div>

									<!-- Filter pills -->
									<div class="flex items-center gap-1.5 text-xs">
										<span class="text-gray-500 text-[11px] font-medium mr-1 flex items-center gap-1">
											<Filter class="h-3 w-3" />
										</span>
										<button
											type="button"
											onclick={() => (msMailboxFilterType = "all")}
											class="px-2 py-0.5 rounded text-[11px] font-medium transition-colors {msMailboxFilterType === 'all' ? 'bg-blue-600 text-white' : 'bg-gray-200/80 text-gray-700 hover:bg-gray-300/80'}"
										>
											{m.ms_filter_all ? m.ms_filter_all() : "All"}{#if mailboxCounts.all > 0} ({mailboxCounts.all}){/if}
										</button>
										<button
											type="button"
											onclick={() => (msMailboxFilterType = "shared")}
											class="px-2 py-0.5 rounded text-[11px] font-medium transition-colors {msMailboxFilterType === 'shared' ? 'bg-blue-600 text-white' : 'bg-gray-200/80 text-gray-700 hover:bg-gray-300/80'}"
										>
											{m.ms_filter_shared ? m.ms_filter_shared() : "Shared"}{#if mailboxCounts.all > 0} ({mailboxCounts.shared}){/if}
										</button>
										<button
											type="button"
											onclick={() => (msMailboxFilterType = "room")}
											class="px-2 py-0.5 rounded text-[11px] font-medium transition-colors {msMailboxFilterType === 'room' ? 'bg-blue-600 text-white' : 'bg-gray-200/80 text-gray-700 hover:bg-gray-300/80'}"
										>
											{m.ms_filter_rooms ? m.ms_filter_rooms() : "Rooms"}{#if mailboxCounts.all > 0} ({mailboxCounts.room}){/if}
										</button>
										<button
											type="button"
											onclick={() => (msMailboxFilterType = "user")}
											class="px-2 py-0.5 rounded text-[11px] font-medium transition-colors {msMailboxFilterType === 'user' ? 'bg-blue-600 text-white' : 'bg-gray-200/80 text-gray-700 hover:bg-gray-300/80'}"
										>
											{m.ms_filter_users ? m.ms_filter_users() : "Users"}{#if mailboxCounts.all > 0} ({mailboxCounts.user}){/if}
										</button>
									</div>
								</div>

								<!-- Mailbox List -->
								<div class="max-h-56 overflow-y-auto divide-y divide-gray-100 p-1">
									{#if mailboxesQuery?.loading && !mailboxesQuery.current}
										<div class="py-6 text-center text-xs text-gray-500 space-y-2">
											<RefreshCw class="h-4 w-4 animate-spin text-blue-600 mx-auto" />
											<div>Querying Microsoft 365 tenant directory...</div>
										</div>
									{:else if mailboxesQuery?.error}
										<div class="p-3 text-xs text-amber-800 bg-amber-50 rounded space-y-1.5 m-1">
											<div class="font-medium flex items-center gap-1.5">
												<AlertCircle class="h-4 w-4 text-amber-600 shrink-0" />
												<span>Tenant directory query unavailable</span>
											</div>
											<p class="text-[11px] text-amber-700">
												Could not list mailboxes automatically. You can switch to manual entry to specify the address directly.
											</p>
											<button
												type="button"
												onclick={() => (msManualMailboxInput = true)}
												class="text-[11px] underline font-semibold text-amber-900"
											>
												Use Manual Entry
											</button>
										</div>
									{:else if filteredTenantMailboxes.length === 0}
										<div class="py-6 text-center text-xs text-gray-500">
											No mailboxes found matching filter in tenant directory.
										</div>
									{:else}
										{#each filteredTenantMailboxes as mb (mb.id || mb.email)}
											{@const isSelected = msMailboxEmail.toLowerCase() === mb.email.toLowerCase()}
											<button
												type="button"
												onclick={() => {
													msMailboxEmail = mb.email;
													msCalendarId = "primary";
													void calendarsQuery?.refresh();
												}}
												class="w-full text-left p-2 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors {isSelected ? 'bg-blue-50 border border-blue-300 ring-1 ring-blue-400/30' : 'hover:bg-gray-50'}"
											>
												<div class="flex items-start sm:items-center gap-2.5 min-w-0">
													<div class="p-1.5 rounded shrink-0 mt-0.5 sm:mt-0 {isSelected ? 'bg-blue-200 text-blue-800' : 'bg-gray-100 text-gray-500'}">
														{#if mb.type === 'room'}
															<MapPin class="h-3.5 w-3.5" />
														{:else if mb.type === 'user'}
															<Users class="h-3.5 w-3.5" />
														{:else}
															<Building2 class="h-3.5 w-3.5" />
														{/if}
													</div>
													<div class="min-w-0">
														<div class="text-xs font-medium {isSelected ? 'text-blue-900' : 'text-gray-900'} break-words">
															{mb.displayName}
														</div>
														<div class="text-[11px] font-mono {isSelected ? 'text-blue-700' : 'text-gray-500'} break-all">
															{mb.email}
														</div>
													</div>
												</div>
												<div class="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
													<span class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded {mb.type === 'room' ? 'bg-emerald-100 text-emerald-800' : mb.type === 'shared' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700'}">
														{mb.type}
													</span>
													{#if isSelected}
														<Check class="h-4 w-4 text-blue-600" />
													{/if}
												</div>
											</button>
										{/each}
									{/if}
								</div>
							</div>
						{/if}
					</div>
				{/if}

				<!-- Calendar Specific Settings -->
				{#if selectedProvider === "microsoft-calendar"}
					<div>
						{#if !msCustomCalendar && availableCalendars.length > 0}
							<div class="flex items-center justify-between mb-1">
								<label for="msCalendarSelect" class="block text-sm font-medium text-gray-700">
									{m.ms_calendar_id ? m.ms_calendar_id() : "Calendar ID"}
								</label>
								<div class="flex items-center gap-2">
									<button
										type="button"
										title={m.ms_refresh_tenant ? m.ms_refresh_tenant() : "Refresh from Microsoft 365"}
										disabled={calendarsQuery?.loading}
										onclick={() => void calendarsQuery?.refresh()}
										class="p-1 text-gray-400 hover:text-gray-600 disabled:opacity-50"
									>
										<RefreshCw class="h-3.5 w-3.5 {calendarsQuery?.loading ? 'animate-spin text-blue-600' : ''}" />
									</button>
									<button
										type="button"
										onclick={() => (msCustomCalendar = true)}
										class="text-xs text-blue-600 hover:text-blue-800 underline"
									>
										Custom ID
									</button>
								</div>
							</div>
							<select
								id="msCalendarSelect"
								bind:value={msCalendarId}
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-medium"
							>
								{#if !availableCalendars.some((c) => c.isDefault)}
									<option value="primary">Default Calendar (primary)</option>
								{/if}
								{#each availableCalendars as cal (cal.id)}
									{@const isDefaultStr = cal.isDefault ? " (Primary / Default)" : ""}
									{@const groupStr = cal.groupName && cal.groupName !== "Calendars" ? ` [${cal.groupName}]` : ""}
									{@const ownerStr = cal.owner?.name && cal.owner?.name !== cal.name ? ` (${cal.owner.name})` : ""}
									<option value={cal.id}>
										{cal.name}{isDefaultStr}{groupStr}{ownerStr}
									</option>
								{/each}
								{#if msCalendarId && msCalendarId !== "primary" && !availableCalendars.some((c) => c.id === msCalendarId)}
									<option value={msCalendarId}>
										Custom / Unlisted Calendar ({msCalendarId.length > 20 ? msCalendarId.slice(0, 8) + "..." + msCalendarId.slice(-6) : msCalendarId})
									</option>
								{/if}
							</select>
							{#if selectedCalendarObj}
								<div class="mt-2 p-2.5 bg-blue-50/70 border border-blue-200/80 rounded-lg text-xs space-y-1">
									<div class="flex items-center justify-between gap-2">
										<div class="font-semibold text-blue-950 flex items-center gap-1.5">
											<Calendar class="h-3.5 w-3.5 text-blue-600 shrink-0" />
											<span>{selectedCalendarObj.name}</span>
											{#if selectedCalendarObj.isDefault}
												<span class="text-[10px] bg-blue-200/80 text-blue-800 font-medium px-1.5 py-0.5 rounded">Primary</span>
											{/if}
										</div>
										{#if selectedCalendarObj.groupName}
											<span class="text-[11px] text-blue-800 bg-white border border-blue-200 px-1.5 py-0.5 rounded font-medium">
												{selectedCalendarObj.groupName}
											</span>
										{/if}
									</div>
									<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-blue-800/90 pt-0.5">
										{#if selectedCalendarObj.owner?.name || selectedCalendarObj.owner?.address}
											<div>
												<span class="text-blue-600 font-medium">Owner:</span>
												{selectedCalendarObj.owner.name || selectedCalendarObj.owner.address}
											</div>
										{/if}
										<div>
											<span class="text-blue-600 font-medium">Access:</span>
											{selectedCalendarObj.canEdit ? "Read / Write" : "Read-Only"}
										</div>
									</div>
								</div>
							{:else if msCalendarId && msCalendarId !== "primary"}
								<div class="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
									<div class="font-medium flex items-center justify-between gap-1.5 flex-wrap">
										<div class="flex items-center gap-1.5">
											<AlertCircle class="h-3.5 w-3.5 text-amber-600 shrink-0" />
											<span>Saved Custom Calendar Target</span>
										</div>
										{#if msCalendarId.includes('@')}
											<button
												type="button"
												onclick={() => {
													msMailboxType = "shared";
													msMailboxEmail = msCalendarId;
													msCalendarId = "primary";
													void calendarsQuery?.refresh();
												}}
												class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-amber-200 hover:bg-amber-300 text-amber-950 rounded transition-colors"
											>
												<Building2 class="h-3 w-3" />
												<span>Switch to Detached Mailbox</span>
											</button>
										{/if}
									</div>
									<p class="text-[11px] text-amber-800">
										Targeting calendar ID: <span class="font-mono">{msCalendarId.length > 28 ? msCalendarId.slice(0, 12) + "..." + msCalendarId.slice(-8) : msCalendarId}</span>. You can keep this or select one of your named calendars above.
									</p>
								</div>
							{/if}
						{:else}
							<div class="flex items-center justify-between mb-1">
								<label for="msCalendarId" class="block text-sm font-medium text-gray-700">
									{m.ms_calendar_id ? m.ms_calendar_id() : "Calendar ID"}
								</label>
								<div class="flex items-center gap-2">
									<button
										type="button"
										title={m.ms_refresh_tenant ? m.ms_refresh_tenant() : "Refresh from Microsoft 365"}
										disabled={calendarsQuery?.loading}
										onclick={() => void calendarsQuery?.refresh()}
										class="p-1 text-gray-400 hover:text-gray-600 disabled:opacity-50"
									>
										<RefreshCw class="h-3.5 w-3.5 {calendarsQuery?.loading ? 'animate-spin text-blue-600' : ''}" />
									</button>
									{#if availableCalendars.length > 0}
										<button
											type="button"
											onclick={() => (msCustomCalendar = false)}
											class="text-xs text-blue-600 hover:text-blue-800 underline"
										>
											Pick from list
										</button>
									{/if}
								</div>
							</div>
							<input
								id="msCalendarId"
								type="text"
								bind:value={msCalendarId}
								placeholder="primary"
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
							/>
							<p class="text-xs text-gray-500 mt-1">
								{#if calendarsQuery?.loading}
									Discovering available calendars...
								{:else}
									{m.ms_calendar_id_hint ? m.ms_calendar_id_hint() : "Use 'primary' for default calendar, or enter a calendar ID."}
								{/if}
							</p>
						{/if}
					</div>

					<!-- Coordination & Cross-Provider Options -->
					<div class="space-y-3 pt-2 border-t border-blue-200">
						<label class="flex items-start gap-3 cursor-pointer">
							<input
								type="checkbox"
								checked={msIncludeRoomBookings}
								onchange={(e) => (msIncludeRoomBookings = e.currentTarget.checked)}
								class="mt-1 rounded border-gray-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
							/>
							<div>
								<span class="text-sm font-medium text-gray-900 block">
									{m.ms_include_room_bookings ? m.ms_include_room_bookings() : "Coordinate Room Bookings"}
								</span>
								<span class="text-xs text-gray-500 block">
									{m.ms_include_room_bookings_hint ? m.ms_include_room_bookings_hint() : "Automatically reserve matching rooms in Microsoft 365 when events allocate them."}
								</span>
							</div>
						</label>

						<label class="flex items-start gap-3 cursor-pointer">
							<input
								type="checkbox"
								checked={msIncludeContacts}
								onchange={(e) => {
									msIncludeContacts = e.currentTarget.checked;
									syncParticipants = e.currentTarget.checked;
								}}
								class="mt-1 rounded border-gray-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
							/>
							<div>
								<span class="text-sm font-medium text-gray-900 block">
									{m.ms_include_contacts ? m.ms_include_contacts() : "Invite Event Contacts as Attendees"}
								</span>
								<span class="text-xs text-gray-500 block">
									{m.ms_include_contacts_hint ? m.ms_include_contacts_hint() : "Include linked contacts as meeting attendees on the calendar event."}
								</span>
								{#if msIncludeContacts}
									<span class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5 block">
										{m.ms_shared_contacts_invite_hint ? m.ms_shared_contacts_invite_hint() : "Note: Exchange Online sends meeting invitations to matched attendees' personal calendars. Configure which contacts are invited below under 'Event Participants & Attendee Sync Rules'."}
									</span>
								{/if}
							</div>
						</label>

						<div class="pt-2 border-t border-blue-100">
							<label for="msCalendarVisibility" class="block text-sm font-medium text-gray-700 mb-1">
								{m.ms_calendar_visibility ? m.ms_calendar_visibility() : "Organization Calendar Visibility"}
							</label>
							<select
								id="msCalendarVisibility"
								value={msCalendarVisibility}
								onchange={(e) => {
									msCalendarVisibility = e.currentTarget.value as "unchanged" | "freeBusyRead" | "limitedRead" | "read";
									msCalendarVisibilityTouched = true;
								}}
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
							>
								<option value="read">
									{m.ms_calendar_visibility_read ? m.ms_calendar_visibility_read() : "Show Full Details (Title, Time, Location & Description)"}
								</option>
								<option value="limitedRead">
									{m.ms_calendar_visibility_limited ? m.ms_calendar_visibility_limited() : "Show Title, Time & Location Only"}
								</option>
								<option value="freeBusyRead">
									{m.ms_calendar_visibility_freebusy ? m.ms_calendar_visibility_freebusy() : "Show Free/Busy Only ('Busy')"}
								</option>
								<option value="unchanged">
									{m.ms_calendar_visibility_unchanged ? m.ms_calendar_visibility_unchanged() : "Do Not Modify Calendar Permissions"}
								</option>
							</select>
							<p class="text-xs text-gray-500 mt-1">
								{m.ms_calendar_visibility_hint ? m.ms_calendar_visibility_hint() : "Controls whether colleagues in Outlook see event titles and details or only 'Busy' (Free/Busy)."}
							</p>
						</div>
					</div>
				{/if}

				<!-- Contacts Specific Settings -->
				{#if selectedProvider === "microsoft-contacts"}
					<div>
						{#if !msCustomFolder && availableFolders.length > 0}
							<div class="flex items-center justify-between mb-1">
								<label for="msFolderSelect" class="block text-sm font-medium text-gray-700">
									{m.ms_folder_id ? m.ms_folder_id() : "Contacts Folder ID (Optional)"}
								</label>
								<div class="flex items-center gap-2">
									<button
										type="button"
										title={m.ms_refresh_tenant ? m.ms_refresh_tenant() : "Refresh from Microsoft 365"}
										disabled={foldersQuery?.loading}
										onclick={() => void foldersQuery?.refresh()}
										class="p-1 text-gray-400 hover:text-gray-600 disabled:opacity-50"
									>
										<RefreshCw class="h-3.5 w-3.5 {foldersQuery?.loading ? 'animate-spin text-blue-600' : ''}" />
									</button>
									<button
										type="button"
										onclick={() => (msCustomFolder = true)}
										class="text-xs text-blue-600 hover:text-blue-800 underline"
									>
										Custom ID
									</button>
								</div>
							</div>
							<select
								id="msFolderSelect"
								bind:value={msFolderId}
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-medium"
							>
								<option value="">Default Contacts Folder</option>
								{#each availableFolders as folder (folder.id)}
									<option value={folder.id}>{folder.displayName}</option>
								{/each}
								{#if msFolderId && !availableFolders.some((f) => f.id === msFolderId)}
									<option value={msFolderId}>
										Custom / Unlisted Folder ({msFolderId.length > 20 ? msFolderId.slice(0, 8) + "..." + msFolderId.slice(-6) : msFolderId})
									</option>
								{/if}
							</select>
							{#if selectedFolderObj}
								<div class="mt-2 p-2 bg-blue-50/70 border border-blue-200/80 rounded-lg text-xs flex items-center gap-2 text-blue-900">
									<Folder class="h-3.5 w-3.5 text-blue-600 shrink-0" />
									<span class="font-medium">{selectedFolderObj.displayName}</span>
								</div>
							{:else if msFolderId}
								<div class="mt-2 p-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
									Targeting folder ID: <span class="font-mono">{msFolderId.length > 28 ? msFolderId.slice(0, 12) + "..." + msFolderId.slice(-8) : msFolderId}</span>
								</div>
							{/if}
						{:else}
							<div class="flex items-center justify-between mb-1">
								<label for="msFolderId" class="block text-sm font-medium text-gray-700">
									{m.ms_folder_id ? m.ms_folder_id() : "Contacts Folder ID (Optional)"}
								</label>
								<div class="flex items-center gap-2">
									<button
										type="button"
										title={m.ms_refresh_tenant ? m.ms_refresh_tenant() : "Refresh from Microsoft 365"}
										disabled={foldersQuery?.loading}
										onclick={() => void foldersQuery?.refresh()}
										class="p-1 text-gray-400 hover:text-gray-600 disabled:opacity-50"
									>
										<RefreshCw class="h-3.5 w-3.5 {foldersQuery?.loading ? 'animate-spin text-blue-600' : ''}" />
									</button>
									{#if availableFolders.length > 0}
										<button
											type="button"
											onclick={() => (msCustomFolder = false)}
											class="text-xs text-blue-600 hover:text-blue-800 underline"
										>
											Pick from list
										</button>
									{/if}
								</div>
							</div>
							<input
								id="msFolderId"
								type="text"
								bind:value={msFolderId}
								placeholder={m.ms_folder_id_placeholder ? m.ms_folder_id_placeholder() : "Leave empty for default Contacts folder"}
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
							/>
							<p class="text-xs text-gray-500 mt-1">
								{#if foldersQuery?.loading}
									Discovering contact folders...
								{:else}
									Specify a custom folder ID or leave blank to sync with the primary Outlook contacts folder.
								{/if}
							</p>
						{/if}
					</div>
				{/if}

				<!-- Resources Specific Settings -->
				{#if selectedProvider === "microsoft-resources"}
					<div>
						<span class="block text-sm font-medium text-gray-700 mb-2">
							{m.ms_resource_filter ? m.ms_resource_filter() : "Resource Types to Sync"}
						</span>
						<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
							<label
								class="flex items-center gap-2 p-2.5 rounded-lg border bg-white cursor-pointer {msResourceFilter === 'all' ? 'border-blue-600 ring-1 ring-blue-500' : 'border-gray-200 hover:border-gray-300'}"
							>
								<input
									type="radio"
									value="all"
									checked={msResourceFilter === "all"}
									onchange={() => (msResourceFilter = "all")}
									class="text-blue-600 focus:ring-blue-500"
								/>
								<span class="text-xs font-medium text-gray-800">
									{m.ms_resource_filter_all ? m.ms_resource_filter_all() : "All (Rooms & Equip)"}
								</span>
							</label>

							<label
								class="flex items-center gap-2 p-2.5 rounded-lg border bg-white cursor-pointer {msResourceFilter === 'room' ? 'border-blue-600 ring-1 ring-blue-500' : 'border-gray-200 hover:border-gray-300'}"
							>
								<input
									type="radio"
									value="room"
									checked={msResourceFilter === "room"}
									onchange={() => (msResourceFilter = "room")}
									class="text-blue-600 focus:ring-blue-500"
								/>
								<span class="text-xs font-medium text-gray-800">
									{m.ms_resource_filter_rooms ? m.ms_resource_filter_rooms() : "Meeting Rooms Only"}
								</span>
							</label>

							<label
								class="flex items-center gap-2 p-2.5 rounded-lg border bg-white cursor-pointer {msResourceFilter === 'equipment' ? 'border-blue-600 ring-1 ring-blue-500' : 'border-gray-200 hover:border-gray-300'}"
							>
								<input
									type="radio"
									value="equipment"
									checked={msResourceFilter === "equipment"}
									onchange={() => (msResourceFilter = "equipment")}
									class="text-blue-600 focus:ring-blue-500"
								/>
								<span class="text-xs font-medium text-gray-800">
									{m.ms_resource_filter_equipment ? m.ms_resource_filter_equipment() : "Equipment Only"}
								</span>
							</label>
						</div>
						<p class="text-xs text-gray-500 mt-2">
							Discovers tenant places and mailboxes. When an event is pushed, matching resources in this app are automatically synchronized and booked.
						</p>
					</div>
				{/if}

				<!-- Authentication Mode Selection -->
				<div class="pt-2 border-t border-blue-200">
					<label for="msAuthMode" class="block text-sm font-medium text-gray-700 mb-1">
						{m.ms_auth_mode ? m.ms_auth_mode() : "Authentication Mode"}
					</label>
					<select
						id="msAuthMode"
						bind:value={msAuthMode}
						class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					>
						<option value="auto">
							{m.ms_auth_auto ? m.ms_auth_auto() : "Auto-detect (App Credentials for shared mailboxes, OAuth for personal)"}
						</option>
						<option value="app">
							{m.ms_auth_app ? m.ms_auth_app() : "Application Credentials (Entra ID Client Secret)"}
						</option>
						<option value="user">
							{m.ms_auth_user ? m.ms_auth_user() : "User Delegated OAuth (Signed-in User)"}
						</option>
					</select>
					<p class="text-xs text-gray-500 mt-1">
						Detached and shared mailboxes (like veranstaltung.bhs@ballev.onmicrosoft.com) require App Credentials with Calendars.ReadWrite application permissions.
					</p>
				</div>

				<!-- Target Connection & Diagnostic Testing -->
				<div class="pt-3 border-t border-blue-200">
					<div class="flex items-center justify-between gap-3">
						<div>
							<div class="text-sm font-semibold text-gray-900">
								Verify Target Access
							</div>
							<div class="text-xs text-gray-500">
								Test live connectivity, permissions, and mailbox resolution before saving.
							</div>
						</div>
						<button
							type="button"
							disabled={msTestingState.testing}
							onclick={handleTestMicrosoftTarget}
							class="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-sm"
						>
							{#if msTestingState.testing}
								<RefreshCw class="h-3.5 w-3.5 animate-spin" />
								{m.ms_testing_connection ? m.ms_testing_connection() : "Testing Connection..."}
							{:else}
								<ShieldCheck class="h-3.5 w-3.5" />
								{m.ms_test_connection ? m.ms_test_connection() : "Test Target Connection"}
							{/if}
						</button>
					</div>

					{#if msTestingState.result?.success}
						<div class="mt-3 p-3 rounded-lg bg-green-50 border border-green-200 text-xs text-green-800 space-y-1">
							<div class="flex items-center gap-1.5 font-semibold text-green-900">
								<CheckCircle2 class="h-4 w-4 text-green-600 shrink-0" />
								<span>{msTestingState.result.message}</span>
							</div>
							{#if msTestingState.result.details}
								<div class="text-[11px] text-green-700 pl-5 space-y-0.5">
									<div>Mailbox: {msTestingState.result.details.mailboxEmail || "Current User"}</div>
									<div>Mode: {msTestingState.result.details.authMode}</div>
									{#if msTestingState.result.details.calendarName}
										<div>Calendar: {msTestingState.result.details.calendarName}</div>
									{/if}
									{#if msTestingState.result.details.organizationPermissionRole}
										<div>Organization Visibility: {msTestingState.result.details.organizationPermissionRole}</div>
									{/if}
									{#if msTestingState.result.details.roomsCount !== undefined}
										<div>Rooms discovered in tenant: {msTestingState.result.details.roomsCount}</div>
									{/if}
								</div>
							{/if}
						</div>
					{:else if msTestingState.error}
						<div class="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
							<div class="flex items-center gap-1.5 font-semibold text-red-900">
								<AlertCircle class="h-4 w-4 text-red-600 shrink-0" />
								<span>Target Connection Failed</span>
							</div>
							<p class="pl-5 text-red-700 whitespace-pre-line font-mono text-[11px]">
								{msTestingState.error}
							</p>
						</div>
					{/if}
				</div>

				<!-- Hidden Inputs Bound to Schema Fields -->
				{#if msAuthMode}
					<input {...fields.settings.authMode.as("hidden", msAuthMode)} />
				{/if}
				{#if msMailboxType}
					<input {...fields.settings.mailboxType.as("hidden", msMailboxType)} />
				{/if}
				{#if msMailboxType === "shared" && msMailboxEmail}
					<input {...fields.settings.mailboxEmail.as("hidden", msMailboxEmail)} />
				{/if}
				{#if selectedProvider === "microsoft-calendar" && msCalendarId}
					<input {...fields.settings.calendarId.as("hidden", msCalendarId)} />
				{/if}
				{#if selectedProvider === "microsoft-contacts" && msFolderId}
					<input {...fields.settings.folderId.as("hidden", msFolderId)} />
				{/if}
				{#if selectedProvider === "microsoft-resources" && msResourceFilter}
					<input {...fields.settings.resourceFilter.as("hidden", msResourceFilter)} />
				{/if}
				{#if selectedProvider === "microsoft-calendar"}
					{#if fields?.settings?.includeRoomBookings}
						<input {...fields.settings.includeRoomBookings.as("hidden", msIncludeRoomBookings ? "true" : "false")} />
					{/if}
					{#if fields?.settings?.includeContacts}
						<input {...fields.settings.includeContacts.as("hidden", msIncludeContacts ? "true" : "false")} />
					{/if}
					{#if fields?.settings?.calendarVisibility && msCalendarVisibility}
						<input {...fields.settings.calendarVisibility.as("hidden", msCalendarVisibility)} />
					{/if}
				{/if}
			</div>
		{/if}

		{#if selectedProvider === "berlin-de-main-calendar"}
			<div>
				<label for="company" class="block text-sm font-medium text-gray-700 mb-1">
					Company (Firma)
				</label>
				<input
					{...fields.settings.company.as("text")}
					id="company"
					bind:value={company}
					placeholder="Your organization name"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Company name to include in event submissions
				</p>
			</div>
		{/if}

		{#if selectedProvider === "berlin-de-mh-calendar"}
			<div>
				<label for="mhUsername" class="block text-sm font-medium text-gray-700 mb-1">
					Login Username
				</label>
				<input
					{...fields.credentials.username.as("text")}
					id="mhUsername"
					bind:value={mhUsername}
					placeholder="Username"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
			<div>
				<label for="mhPassword" class="block text-sm font-medium text-gray-700 mb-1">
					Login Password
				</label>
				<input
					{...fields.credentials.password.as("password")}
					id="mhPassword"
					bind:value={mhPassword}
					placeholder="Password"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
		{/if}

		{#if selectedProvider === "kultur-ring"}
			<div>
				<label for="krUsername" class="block text-sm font-medium text-gray-700 mb-1">
					Kultur Ring Username
				</label>
				<input
					{...fields.credentials.username.as("text")}
					id="krUsername"
					bind:value={krUsername}
					required
					placeholder="e.g. Ball-EV-berlin.de"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
			<div>
				<label for="krPassword" class="block text-sm font-medium text-gray-700 mb-1">
					Kultur Ring Password
				</label>
				<input
					{...fields.credentials.password.as("password")}
					id="krPassword"
					bind:value={krPassword}
					required
					placeholder="Password"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
			<div>
				<label for="krEinrichtungId" class="block text-sm font-medium text-gray-700 mb-1">
					Default Einrichtung ID (Optional)
				</label>
				<input
					{...fields.settings.einrichtungId.as("text")}
					id="krEinrichtungId"
					bind:value={krEinrichtungId}
					placeholder="e.g. 210 or 219 (auto-matched by venue if blank)"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Automatically matched against your event venue/location name if left blank.
				</p>
			</div>
		{/if}

		{#if selectedProvider === "hilfsangebote-de"}
			<div class="border border-teal-200 bg-teal-50/40 rounded-xl p-5 space-y-5">
				<div class="flex items-center gap-2 border-b border-teal-200 pb-3">
					<Globe class="h-5 w-5 text-teal-600" />
					<h3 class="font-semibold text-gray-900 text-base">
						{m.hilfsangebote_de()} Configuration
					</h3>
				</div>

				<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
					<div class="md:col-span-2">
						<label for="haBaseUrl" class="block text-sm font-medium text-gray-700 mb-1">
							{m.ha_admin_url()}
						</label>
						<input
							{...fields.settings.baseUrl.as("url")}
							id="haBaseUrl"
							bind:value={haBaseUrl}
							placeholder="https://www.hilfsangebote.de/ha_admin"
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						/>
					</div>

					<div>
						<label for="haUsername" class="block text-sm font-medium text-gray-700 mb-1">
							{m.ha_username()}
						</label>
						<input
							{...fields.credentials.username.as("text")}
							id="haUsername"
							bind:value={haUsername}
							required
							placeholder="adminha"
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						/>
					</div>

					<div>
						<label for="haPassword" class="block text-sm font-medium text-gray-700 mb-1">
							{m.ha_password()}
						</label>
						<input
							{...fields.credentials.password.as("password")}
							id="haPassword"
							bind:value={haPassword}
							required
							placeholder="Password"
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						/>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-3">
					<button
						type="button"
						disabled={haTesting || !haUsername.trim() || !haPassword.trim()}
						onclick={runHaConnectionTest}
						class="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-lg border border-teal-300 bg-white text-teal-800 hover:bg-teal-50 disabled:opacity-50 disabled:cursor-not-allowed"
					>
						<RefreshCw class="h-4 w-4 {haTesting ? 'animate-spin' : ''}" />
						{haTesting ? m.ha_testing() : m.ha_test_and_load()}
					</button>

					{#if haTestResult}
						<div class="flex items-center gap-1.5 text-sm {haTestResult.success ? 'text-green-700' : 'text-red-700'}">
							{#if haTestResult.success}
								<CheckCircle2 class="h-4 w-4 shrink-0" />
							{:else}
								<AlertCircle class="h-4 w-4 shrink-0" />
							{/if}
							<span>{haTestResult.message}</span>
						</div>
					{/if}
				</div>

				<!-- Anbieter Selection -->
				<div class="space-y-2">
					<label for="haAnbieterSelect" class="block text-sm font-medium text-gray-700">
						{m.ha_anbieter_label()}
					</label>
					{#if haAnbieterOptions.length > 0}
						<select
							id="haAnbieterSelect"
							value={haAnbieterId}
							onchange={(e) => {
								haAnbieterId = e.currentTarget.value;
								const found = haAnbieterOptions.find((o) => o.id === haAnbieterId);
								haAnbieterName = found ? found.name : "";
							}}
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						>
							<option value="">{m.ha_anbieter_auto()}</option>
							{#each haAnbieterOptions as opt (opt.id)}
								<option value={opt.id}>{opt.name} (#{opt.id})</option>
							{/each}
						</select>
					{:else}
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
							<input
								id="haAnbieterSelect"
								type="text"
								bind:value={haAnbieterId}
								placeholder="Anbieter ID (optional, e.g. 188)"
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
							/>
							<input
								type="text"
								bind:value={haAnbieterName}
								placeholder="Anbieter Name (auto-match fallback)"
								class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
							/>
						</div>
					{/if}
					<p class="text-xs text-gray-500">{m.ha_anbieter_hint()}</p>
					{#if fields?.settings?.anbieterId}
						<input {...fields.settings.anbieterId.as("hidden", haAnbieterId)} />
					{/if}
					{#if fields?.settings?.anbieterName}
						<input {...fields.settings.anbieterName.as("hidden", haAnbieterName)} />
					{/if}
				</div>

				<!-- Default Categories -->
				<div class="space-y-2">
					<span class="block text-sm font-medium text-gray-700">{m.ha_default_categories()}</span>
					<div class="flex flex-wrap gap-2">
						{#each HA_CATEGORIES as cat (cat)}
							{@const active = haCategories.includes(cat)}
							<button
								type="button"
								onclick={() => (haCategories = toggleHaListValue(haCategories, cat))}
								class="px-3 py-1 rounded-full text-xs font-medium border transition-colors {active ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}"
							>
								{cat}
							</button>
						{/each}
					</div>
					{#if fields?.settings?.hilfsangeboteCategories}
						<input {...fields.settings.hilfsangeboteCategories.as("hidden", JSON.stringify(haCategories))} />
					{/if}
				</div>

				<!-- Default Languages -->
				<div class="space-y-2">
					<span class="block text-sm font-medium text-gray-700">{m.ha_default_languages()}</span>
					<div class="flex flex-wrap gap-2">
						{#each HA_LANGUAGES as lang (lang)}
							{@const active = haLanguages.includes(lang)}
							<button
								type="button"
								onclick={() => (haLanguages = toggleHaListValue(haLanguages, lang))}
								class="px-3 py-1 rounded-full text-xs font-medium border transition-colors {active ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}"
							>
								{lang}
							</button>
						{/each}
					</div>
					{#if fields?.settings?.hilfsangeboteLanguages}
						<input {...fields.settings.hilfsangeboteLanguages.as("hidden", JSON.stringify(haLanguages))} />
					{/if}
				</div>

				<!-- Default Accessibility -->
				<div class="space-y-2">
					<span class="block text-sm font-medium text-gray-700">{m.ha_default_accessibility()}</span>
					<div class="flex flex-wrap gap-2">
						{#each HA_ACCESSIBILITY as acc (acc)}
							{@const active = haAccessibility.includes(acc)}
							<button
								type="button"
								onclick={() => (haAccessibility = toggleHaListValue(haAccessibility, acc))}
								class="px-3 py-1 rounded-full text-xs font-medium border transition-colors {active ? 'bg-teal-600 text-white border-teal-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}"
							>
								{acc}
							</button>
						{/each}
					</div>
					{#if fields?.settings?.hilfsangeboteAccessibility}
						<input {...fields.settings.hilfsangeboteAccessibility.as("hidden", JSON.stringify(haAccessibility))} />
					{/if}
				</div>

				<!-- Ongoing Validity & Default Remark -->
				<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
					<div>
						<label for="haOfferValidityMonths" class="block text-sm font-medium text-gray-700 mb-1">
							{m.ha_validity_months()}
						</label>
						<input
							id="haOfferValidityMonths"
							type="number"
							min="1"
							max="60"
							bind:value={haOfferValidityMonths}
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						/>
						<p class="text-xs text-gray-500 mt-1">{m.ha_validity_months_hint()}</p>
						{#if fields?.settings?.offerValidityMonths}
							<input {...fields.settings.offerValidityMonths.as("hidden", String(haOfferValidityMonths))} />
						{/if}
					</div>

					<div>
						<label for="haDefaultRemark" class="block text-sm font-medium text-gray-700 mb-1">
							{m.ha_default_remark()}
						</label>
						<input
							{...fields.settings.defaultRemark.as("text")}
							id="haDefaultRemark"
							bind:value={haDefaultRemark}
							placeholder="z.B. Anmeldung telefonisch erbeten"
							class="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 text-sm"
						/>
					</div>
				</div>

				<!-- Fallback Contact Details -->
				<details class="border-t border-teal-200/70 pt-3">
					<summary class="text-xs font-semibold text-teal-900 cursor-pointer select-none">
						Fallback Contact (Ansprechpartner)
					</summary>
					<div class="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
						<div>
							<label for="haDefaultContactName" class="block text-xs font-medium text-gray-700 mb-1">
								{m.ha_default_contact_name()}
							</label>
							<input
								{...fields.settings.defaultContactName.as("text")}
								id="haDefaultContactName"
								bind:value={haDefaultContactName}
								class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-md text-xs"
							/>
						</div>
						<div>
							<label for="haDefaultContactPhone" class="block text-xs font-medium text-gray-700 mb-1">
								{m.ha_default_contact_phone()}
							</label>
							<input
								{...fields.settings.defaultContactPhone.as("text")}
								id="haDefaultContactPhone"
								bind:value={haDefaultContactPhone}
								class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-md text-xs"
							/>
						</div>
						<div>
							<label for="haDefaultContactEmail" class="block text-xs font-medium text-gray-700 mb-1">
								{m.ha_default_contact_email()}
							</label>
							<input
								{...fields.settings.defaultContactEmail.as("email")}
								id="haDefaultContactEmail"
								bind:value={haDefaultContactEmail}
								class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-md text-xs"
							/>
						</div>
					</div>
				</details>
			</div>
		{/if}

		{#if selectedProvider === "nebenan-de"}
			<div>
				<label for="nebenanEmail" class="block text-sm font-medium text-gray-700 mb-1">
					Nebenan.de Email / Username
				</label>
				<input
					{...fields.credentials.email.as("text")}
					id="nebenanEmail"
					bind:value={nebenanEmail}
					placeholder="login@example.com"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
			<div>
				<label for="nebenanPassword" class="block text-sm font-medium text-gray-700 mb-1">
					Nebenan.de Password
				</label>
				<input
					{...fields.credentials.password.as("password")}
					id="nebenanPassword"
					bind:value={nebenanPassword}
					placeholder="Password"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
			<div>
				<label for="nebenanProfileId" class="block text-sm font-medium text-gray-700 mb-1">
					Business Profile ID (Gewerbeprofil-ID)
				</label>
				<input
					{...fields.settings.profileId.as("text")}
					id="nebenanProfileId"
					bind:value={nebenanProfileId}
					placeholder="e.g. cbe780d1-9642-49e5-8928-d1c163698658"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					The UUID of your business profile on Nebenan.de
				</p>
			</div>
		{/if}

		{#if selectedProvider === "wp-the-events-calendar"}
			<div>
				<label for="wpBaseUrl" class="block text-sm font-medium text-gray-700 mb-1">
					WordPress Site URL
				</label>
				<input
					{...fields.settings.baseUrl.as("url")}
					id="wpBaseUrl"
					bind:value={wpBaseUrl}
					placeholder="https://yoursite.com"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					The base URL of your WordPress site
				</p>
			</div>
			<div>
				<label for="wpUsername" class="block text-sm font-medium text-gray-700 mb-1">
					WordPress Username
				</label>
				<input
					{...fields.settings.username.as("text")}
					id="wpUsername"
					bind:value={wpUsername}
					placeholder="admin"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					WordPress user with editor or administrator role
				</p>
			</div>
			<div>
				<label for="wpAppPassword" class="block text-sm font-medium text-gray-700 mb-1">
					Application Password
				</label>
				<input
					{...fields.settings.applicationPassword.as("password")}
					id="wpAppPassword"
					bind:value={wpAppPassword}
					placeholder="abcd 1234 efgh 5678 ijkl"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Application password generated in WordPress user profile
				</p>
			</div>
		{/if}

		{#if selectedProvider === "wp-ac-calendar"}
			<div>
				<label for="acCalBaseUrl" class="block text-sm font-medium text-gray-700 mb-1">
					WordPress Site URL
				</label>
				<input
					{...fields.settings.baseUrl.as("url")}
					id="acCalBaseUrl"
					bind:value={acCalBaseUrl}
					placeholder="https://yoursite.com"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					The base URL of your WordPress site running the AC Calendar plugin
				</p>
			</div>

			<div class="space-y-2">
				<span class="block text-sm font-medium text-gray-700">Authentication Method</span>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
					<button
						type="button"
						onclick={() => {
							acCalAuthMethod = "api-key";
							acCalTestResult = null;
						}}
						class="px-3 py-2 text-left rounded-lg border text-sm transition-colors {acCalAuthMethod === 'api-key'
							? 'border-blue-600 bg-blue-50 text-blue-900 font-medium'
							: 'border-gray-300 hover:bg-gray-50 text-gray-700'}"
					>
						API Key (Recommended)
					</button>
					<button
						type="button"
						onclick={() => {
							acCalAuthMethod = "basic";
							acCalTestResult = null;
						}}
						class="px-3 py-2 text-left rounded-lg border text-sm transition-colors {acCalAuthMethod === 'basic'
							? 'border-blue-600 bg-blue-50 text-blue-900 font-medium'
							: 'border-gray-300 hover:bg-gray-50 text-gray-700'}"
					>
						WordPress Application Password
					</button>
				</div>
			</div>

			{#if acCalAuthMethod === "api-key"}
				<div>
					<label for="acCalApiKey" class="block text-sm font-medium text-gray-700 mb-1">
						AC Calendar API Key
					</label>
					<input
						{...fields.credentials.apiKey.as("password")}
						id="acCalApiKey"
						bind:value={acCalApiKey}
						placeholder="ac_live_..."
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
					<p class="text-xs text-gray-500 mt-1">
						Generate a scoped key (events:write) in WordPress Admin → AC Calendar → API Hub
					</p>
				</div>
			{:else}
				<div>
					<label for="acCalUsername" class="block text-sm font-medium text-gray-700 mb-1">
						WordPress Username
					</label>
					<input
						{...fields.credentials.username.as("text")}
						id="acCalUsername"
						bind:value={acCalUsername}
						placeholder="admin"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
				</div>
				<div>
					<label for="acCalAppPassword" class="block text-sm font-medium text-gray-700 mb-1">
						Application Password
					</label>
					<input
						{...fields.credentials.applicationPassword.as("password")}
						id="acCalAppPassword"
						bind:value={acCalAppPassword}
						placeholder="abcd 1234 efgh 5678 ijkl"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
				</div>
			{/if}

			<div>
				<label for="acCalDefaultCategory" class="block text-sm font-medium text-gray-700 mb-1">
					Default Category (Optional)
				</label>
				<input
					{...fields.settings.defaultCategory.as("text")}
					id="acCalDefaultCategory"
					bind:value={acCalDefaultCategory}
					placeholder="e.g., Workshops (optional, comma-separated)"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>

			<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
				<div>
					<label for="acCalHighlightTag" class="block text-sm font-medium text-gray-700 mb-1">
						Highlight Tag (Optional)
					</label>
					<input
						{...fields.settings.highlightTag.as("text")}
						id="acCalHighlightTag"
						bind:value={acCalHighlightTag}
						placeholder="e.g., Highlight"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
				</div>
				<div>
					<label for="acCalHighlightBadge" class="block text-sm font-medium text-gray-700 mb-1">
						Highlight Badge (Optional)
					</label>
					<input
						{...fields.settings.highlightBadge.as("text")}
						id="acCalHighlightBadge"
						bind:value={acCalHighlightBadge}
						placeholder="e.g., Featured"
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
					/>
				</div>
			</div>

			<div class="pt-1 flex flex-wrap items-center gap-3">
				<button
					type="button"
					disabled={acCalTesting || !acCalBaseUrl.trim()}
					onclick={runAcCalConnectionTest}
					class="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
				>
					<RefreshCw class="h-4 w-4 {acCalTesting ? 'animate-spin' : ''}" />
					{acCalTesting ? "Testing..." : "Test Connection"}
				</button>

				{#if acCalTestResult}
					<div class="flex items-center gap-1.5 text-sm {acCalTestResult.success ? 'text-green-700' : 'text-red-700'}">
						{#if acCalTestResult.success}
							<CheckCircle2 class="h-4 w-4 shrink-0" />
						{:else}
							<AlertCircle class="h-4 w-4 shrink-0" />
						{/if}
						<span>{acCalTestResult.message}</span>
					</div>
				{/if}
			</div>
		{/if}

		{#if selectedProvider === "email"}
			<TemplateSelector
				templates={emailTemplates}
				selectedTemplate={emailTemplate}
				onselect={(id) => (emailTemplate = id)}
				label="Select Email Template (Svelte Templating)"
				accent="blue"
			/>
			<input {...fields.settings.selectedTemplate.as("hidden", emailTemplate)} />

			<div>
				<label for="brevoApiKey" class="block text-sm font-medium text-gray-700 mb-1">
					Brevo API Key (Optional)
				</label>
				<input
					{...fields.settings.apiKey.as("password")}
					id="brevoApiKey"
					bind:value={brevoApiKey}
					placeholder="xkeysib-..."
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Your Brevo API Key (Leave empty to use global BREVO_API_KEY env or sandbox mode)
				</p>
			</div>

			<div>
				<label for="recipientEmail" class="block text-sm font-medium text-gray-700 mb-1">
					Default Recipient Email (Optional)
				</label>
				<input
					{...fields.settings.recipientEmail.as("email")}
					id="recipientEmail"
					bind:value={recipientEmail}
					placeholder="recipient@example.com"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					An optional single recipient email address for sync notifications
				</p>
			</div>

			<div class="border-t pt-4 space-y-3">
				<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
					<div>
						<h3 class="text-md font-semibold text-gray-900 flex items-center gap-2">
							<Users size={18} class="text-blue-600" />
							Email Recipients & Contacts
						</h3>
						<p class="text-xs text-gray-500 mt-0.5">
							Recipients automatically include event participants matching your Event Selection and Participant filtering rules (e.g. internal staff by default). You can also associate additional contacts below or exclude specific individuals.
						</p>
					</div>
					<div class="flex items-center gap-2 self-start sm:self-auto shrink-0">
						<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200">
							<Users class="w-3.5 h-3.5 text-blue-600" />
							{combinedRecipientContacts.length} Total Recipient{combinedRecipientContacts.length === 1 ? '' : 's'}
						</span>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-2 text-xs">
					<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
						<ShieldCheck class="w-3 h-3 text-amber-600" />
						{eventDerivedContacts.filter((c) => c.isEmployee).length} Staff from Events
					</span>
					<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 border border-blue-200">
						<Users class="w-3 h-3 text-blue-600" />
						{eventDerivedContacts.filter((c) => !c.isEmployee).length} Public/Event Attendees
					</span>
					<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
						<Plus class="w-3 h-3 text-emerald-600" />
						{recipientContactIds.length} Additional Associated
					</span>
					{#if excludedRecipientContactIds.length > 0}
						<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200">
							<X class="w-3 h-3 text-rose-600" />
							{excludedRecipientContactIds.length} Excluded
						</span>
					{/if}
				</div>

				<EntityManager
					{m}
					title="Recipient Contacts"
					icon={Users}
					mode="embedded"
					initialItems={combinedRecipientContacts}
					filters={getContactFilterGroups(m)}
					onchange={handleRecipientsChange}
					listItemsRemote={listContacts as any}
					createRemote={createContact}
					createSchema={createContactSchema}
					updateRemote={updateContact}
					updateSchema={updateContactSchema}
					readItemRemote={readContact}
					deleteItemRemote={deleteContact}
					searchPredicate={matchContactSearch}
				>
					{#snippet renderItemLabel(contact: any)}
						<span class="font-medium text-gray-900">
							{contact.displayName ||
								`${contact.givenName || ""} ${contact.familyName || ""}`.trim() ||
								contact.company ||
								m.unnamed_contact()}
						</span>
					{/snippet}

					{#snippet renderItemBadge(contact: any)}
						{#if contact.isEventDerived}
							<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full {contact.isEmployee ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-blue-100 text-blue-800 border border-blue-300'}">
								{#if contact.isEmployee}
									<ShieldCheck class="w-3 h-3 text-amber-600" />
									Event Staff
								{:else}
									<Users class="w-3 h-3 text-blue-600" />
									Event Contact ({contact.eventCount})
								{/if}
							</span>
						{:else}
							<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
								<Plus class="w-3 h-3 text-emerald-600" />
								Additional Associated
							</span>
						{/if}
					{/snippet}

					{#snippet renderItemDetail(contact: any)}
						<div class="text-xs text-gray-500 flex flex-wrap items-center gap-2 mt-0.5">
							{#if contact.emails?.[0]?.value}
								<span class="font-mono text-gray-600">{contact.emails.find((e: any) => e.primary)?.value || contact.emails[0].value}</span>
							{/if}
							{#if contact.isEventDerived && contact.eventTitles?.length}
								<span class="text-gray-400">•</span>
								<span class="truncate max-w-xs text-gray-500" title={contact.eventTitles.join(", ")}>
									{contact.eventTitles[0]}{contact.eventTitles.length > 1 ? ` +${contact.eventTitles.length - 1} more` : ''}
								</span>
							{/if}
						</div>
					{/snippet}

					{#snippet renderForm({
						remoteFunction: rfState,
						schema,
						initialData: formData,
						onSuccess,
						onCancel,
						onDelete,
						isDeleting,
						id,
					}: any)}
						<ContactForm
							remoteFunction={rfState}
							schema={schema}
							initialData={formData}
							isUpdating={!!id}
							contactId={id}
							{onSuccess}
							{onCancel}
							{onDelete}
							{isDeleting}
							{m}
						/>
					{/snippet}
				</EntityManager>
				<input {...fields.settings.includeEventContacts.as("hidden", syncParticipants ? "true" : "false")} />
				<input {...fields.settings.recipientContactIds.as("hidden", JSON.stringify(recipientContactIds))} />
				<input {...fields.settings.excludedRecipientContactIds.as("hidden", JSON.stringify(excludedRecipientContactIds))} />
			</div>
		{/if}

		{#if selectedProvider === "instagram"}
			<TemplateSelector
				templates={instagramTemplates}
				selectedTemplate={instagramTemplate}
				onselect={(id) => (instagramTemplate = id)}
				label="Select Template (Svelte Templating)"
				accent="pink"
			/>
			<input {...fields.settings.selectedTemplate.as("hidden", instagramTemplate)} />

			<div>
				<label for="instagramAccountId" class="block text-sm font-medium text-gray-700 mb-1">
					Instagram Account ID / Page ID
				</label>
				<input
					{...fields.settings.instagramAccountId.as("text")}
					id="instagramAccountId"
					bind:value={instagramAccountId}
					placeholder="17841400000000000"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					Your Instagram Business / Creator Account ID (Leave empty for sandbox mode)
				</p>
			</div>

			<div>
				<label for="instagramAccessToken" class="block text-sm font-medium text-gray-700 mb-1">
					Instagram Graph API Access Token
				</label>
				<input
					{...fields.settings.accessToken.as("password")}
					id="instagramAccessToken"
					bind:value={instagramAccessToken}
					placeholder="EAAG..."
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
				<p class="text-xs text-gray-500 mt-1">
					User or Page access token with instagram_content_publish permissions
				</p>
			</div>

			<div>
				<label for="instagramHashtags" class="block text-sm font-medium text-gray-700 mb-1">
					Default Hashtags
				</label>
				<input
					{...fields.settings.defaultHashtags.as("text")}
					id="instagramHashtags"
					bind:value={instagramHashtags}
					placeholder="#events #community #berlin"
					class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
				/>
			</div>
		{/if}

		<div>
			<label for="syncInterval" class="block text-sm font-medium text-gray-700 mb-1">
				Sync Interval (minutes)
			</label>
			<input
				{...fields.settings.syncIntervalMinutes.as("number")}
				id="syncInterval"
				bind:value={syncIntervalMinutes}
				min="15"
				max="1440"
				class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
			/>
			<p class="text-xs text-gray-500 mt-1">
				How often to sync (15 minutes to 24 hours)
			</p>
		</div>

		<div class="border-t pt-4">
			<label class="flex items-start gap-3 cursor-pointer">
				<input
					type="checkbox"
					checked={isDefault}
					onchange={(e) => (isDefault = e.currentTarget.checked)}
					class="mt-1 rounded border-gray-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
				/>
				<div class="flex-1">
					<span class="text-sm font-medium text-gray-900 block">
						{m.default_sync_target ? m.default_sync_target() : "Default Shared Sync Target"}
					</span>
					<span class="text-xs text-gray-500 block mt-0.5">
						{m.default_sync_target_description ? m.default_sync_target_description() : "Automatically select this sync target for newly created events and announcements across all users."}
					</span>
				</div>
			</label>
			<input {...fields.settings.isDefault.as("hidden", isDefault ? "true" : "false")} />
		</div>
	</div>
</div>

<!-- Sync Direction -->
<div class="bg-white shadow rounded-lg p-6 space-y-4">
	<h2 class="text-xl font-semibold mb-4">Sync Direction</h2>
	<div class="space-y-3">
		{#each directions as dir (dir.value)}
			{@const Icon = dir.icon}
			<label
				class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors {direction === dir.value
					? 'border-blue-600 bg-blue-50'
					: 'border-gray-200 hover:border-gray-300'} {(selectedProvider ===
					'berlin-de-main-calendar' ||
					selectedProvider === 'berlin-de-mh-calendar' ||
					selectedProvider === 'kultur-ring' ||
					selectedProvider === 'hilfsangebote-de' ||
					selectedProvider === 'wp-the-events-calendar' ||
					selectedProvider === 'seniorennetz-berlin' ||
					selectedProvider === 'email' ||
					selectedProvider === 'nebenan-de' ||
					selectedProvider === 'instagram' ||
					selectedProvider === 'bewegungsatlas-berlin' ||
					selectedProvider === 'eventbrite' ||
					selectedProvider === 'meetup') &&
				dir.value !== 'push'
					? 'opacity-50 cursor-not-allowed'
					: ''}"
			>
				<input
					{...fields.direction.as("radio", dir.value)}
					checked={direction === dir.value}
					onchange={() => {
						direction = dir.value;
						void remoteFunction.validate().catch(() => {});
					}}
					disabled={(selectedProvider === "berlin-de-main-calendar" ||
						selectedProvider === "berlin-de-mh-calendar" ||
						selectedProvider === "kultur-ring" ||
						selectedProvider === "hilfsangebote-de" ||
						selectedProvider === "wp-the-events-calendar" ||
						selectedProvider === "seniorennetz-berlin" ||
						selectedProvider === "email" ||
						selectedProvider === "nebenan-de" ||
						selectedProvider === "instagram" ||
						selectedProvider === "bewegungsatlas-berlin" ||
						selectedProvider === "eventbrite" ||
						selectedProvider === "meetup") &&
						dir.value !== "push"}
					class="mt-1"
				/>
				<Icon
					class="h-5 w-5 mt-0.5 {direction === dir.value ? 'text-blue-600' : 'text-gray-600'}"
				/>
				<div class="flex-1">
					<div class="font-medium">{dir.label}</div>
					<div class="text-sm text-gray-600">
						{dir.description}
					</div>
					{#if (selectedProvider === "berlin-de-main-calendar" || selectedProvider === "berlin-de-mh-calendar" || selectedProvider === "kultur-ring" || selectedProvider === "hilfsangebote-de" || selectedProvider === "wp-the-events-calendar" || selectedProvider === "seniorennetz-berlin" || selectedProvider === "email" || selectedProvider === "nebenan-de" || selectedProvider === "instagram" || selectedProvider === "bewegungsatlas-berlin" || selectedProvider === "eventbrite" || selectedProvider === "meetup") && dir.value !== "push"}
						<div class="text-xs text-orange-600 mt-1">
							Not supported for {selectedProvider === "berlin-de-main-calendar"
								? "Berlin.de"
								: selectedProvider === "berlin-de-mh-calendar"
									? "Berlin.de (MH)"
									: selectedProvider === "kultur-ring"
										? "Kultur Ring"
										: selectedProvider === "hilfsangebote-de"
											? "Hilfsangebote.de"
											: selectedProvider === "wp-the-events-calendar"
										? "WordPress Events Calendar"
										: selectedProvider === "seniorennetz-berlin"
											? "Seniorennetz Berlin"
											: selectedProvider === "nebenan-de"
											? "Nebenan.de"
											: selectedProvider === "instagram"
											? "Instagram"
											: selectedProvider === "bewegungsatlas-berlin"
											? "Bewegungsatlas Berlin"
											: selectedProvider === "eventbrite"
											? "Eventbrite"
											: selectedProvider === "meetup"
											? "Meetup"
											: "Email (Brevo)"}
						</div>
					{/if}
				</div>
			</label>
		{/each}
	</div>
</div>

{#if isEventProvider}
	<!-- Content Selection & Filtering Rules -->
	<div class="bg-white shadow rounded-lg p-6 space-y-6">
		<div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b pb-4">
			<div>
				<h2 class="text-xl font-semibold flex items-center gap-2 text-gray-900">
					<SlidersHorizontal class="w-5 h-5 text-blue-600" />
					{m.sync_event_selection_title()}
				</h2>
				<p class="text-sm text-gray-600 mt-1">
					{m.sync_event_selection_description()}
				</p>
			</div>
			<div class="shrink-0">
				<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
					<CheckCircle2 class="w-3.5 h-3.5 text-emerald-600" />
					{#if supportsAnnouncements}
						{m.sync_matching_preview_with_ann({
							total: matchingContentStats.totalCount,
							series: matchingContentStats.seriesCount,
							single: matchingContentStats.singleCount,
							announcements: matchingContentStats.announcementCount,
						})}
					{:else}
						{m.sync_matching_preview_count({
							total: matchingContentStats.totalCount,
							series: matchingContentStats.seriesCount,
							single: matchingContentStats.singleCount,
						})}
					{/if}
				</span>
			</div>
		</div>

		<!-- Quick Content Filter Presets -->
		<div class="space-y-2.5">
			<span class="block text-xs font-semibold uppercase tracking-wider text-gray-500">
				{m.sync_content_presets_label()}
			</span>
			<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
				<button
					type="button"
					onclick={() => applyContentPreset("angebot_series")}
					class="p-3 rounded-xl border-2 text-left transition-all flex flex-col justify-between gap-1.5 {activeContentPreset === 'angebot_series' ? 'border-teal-600 bg-teal-50/70 shadow-sm' : selectedProvider === 'hilfsangebote-de' ? 'border-teal-200 bg-teal-50/20 hover:border-teal-400' : 'border-gray-200 hover:border-gray-300 bg-white'}"
				>
					<div class="flex items-center justify-between gap-1.5">
						<span class="text-xs font-bold text-gray-900 flex items-center gap-1">
							<Sparkles class="w-3.5 h-3.5 text-teal-600 shrink-0" />
							{m.sync_preset_angebot_series()}
						</span>
					</div>
					<span class="text-[11px] text-gray-600 leading-snug">
						{m.sync_preset_angebot_series_desc()}
					</span>
					{#if selectedProvider === "hilfsangebote-de"}
						<span class="self-start inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-100 text-teal-800">
							{m.sync_primary_offer_badge()}
						</span>
					{/if}
				</button>

				<button
					type="button"
					onclick={() => applyContentPreset("angebot_all")}
					class="p-3 rounded-xl border-2 text-left transition-all flex flex-col justify-between gap-1.5 {activeContentPreset === 'angebot_all' ? 'border-blue-600 bg-blue-50/60 shadow-sm' : 'border-gray-200 hover:border-gray-300 bg-white'}"
				>
					<span class="text-xs font-bold text-gray-900">{m.sync_preset_angebot_all()}</span>
					<span class="text-[11px] text-gray-600 leading-snug">{m.sync_preset_angebot_all_desc()}</span>
				</button>

				<button
					type="button"
					onclick={() => applyContentPreset("series_all")}
					class="p-3 rounded-xl border-2 text-left transition-all flex flex-col justify-between gap-1.5 {activeContentPreset === 'series_all' ? 'border-blue-600 bg-blue-50/60 shadow-sm' : 'border-gray-200 hover:border-gray-300 bg-white'}"
				>
					<span class="text-xs font-bold text-gray-900">{m.sync_preset_series_all()}</span>
					<span class="text-[11px] text-gray-600 leading-snug">{m.sync_preset_series_all_desc()}</span>
				</button>

				<button
					type="button"
					onclick={() => applyContentPreset("all_public")}
					class="p-3 rounded-xl border-2 text-left transition-all flex flex-col justify-between gap-1.5 {activeContentPreset === 'all_public' ? 'border-blue-600 bg-blue-50/60 shadow-sm' : 'border-gray-200 hover:border-gray-300 bg-white'}"
				>
					<span class="text-xs font-bold text-gray-900">{m.sync_preset_all_public()}</span>
					<span class="text-[11px] text-gray-600 leading-snug">{m.sync_preset_all_public_desc()}</span>
				</button>
			</div>
		</div>

		<!-- Content Types & Series Mode -->
		<div class="bg-blue-50/60 border border-blue-200 rounded-lg p-4 space-y-3">
			<span class="block text-xs font-semibold uppercase tracking-wider text-blue-900">
				{m.sync_content_types_label()}
			</span>
			<div class="grid grid-cols-1 {supportsAnnouncements ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3">
				<label class="flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors {includeSeriesEvents ? 'bg-white border-blue-400 shadow-2xs' : 'bg-white/70 border-gray-200 hover:bg-white'}">
					<input
						type="checkbox"
						checked={includeSeriesEvents}
						onchange={(e) => {
							includeSeriesEvents = e.currentTarget.checked;
							if (!includeSeriesEvents) {
								excludeSeries = true;
								syncSeriesMode = "exclude";
							} else {
								excludeSeries = false;
								syncSeriesMode = includeSingleEvents ? (syncSeriesMode === "master_only" ? "master_only" : "all") : "series_only";
							}
						}}
						class="mt-0.5 rounded border-blue-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
					/>
					<div class="min-w-0">
						<span class="font-semibold text-sm text-gray-900 block">{m.sync_content_series_label()}</span>
						<span class="text-xs text-gray-500 block">{m.sync_content_series_desc()}</span>
					</div>
				</label>

				<label class="flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors {includeSingleEvents ? 'bg-white border-blue-400 shadow-2xs' : 'bg-white/70 border-gray-200 hover:bg-white'}">
					<input
						type="checkbox"
						checked={includeSingleEvents}
						onchange={(e) => {
							includeSingleEvents = e.currentTarget.checked;
							if (includeSeriesEvents) {
								syncSeriesMode = includeSingleEvents ? (syncSeriesMode === "master_only" ? "master_only" : "all") : "series_only";
							}
						}}
						class="mt-0.5 rounded border-blue-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
					/>
					<div class="min-w-0">
						<span class="font-semibold text-sm text-gray-900 block">{m.sync_content_single_label()}</span>
						<span class="text-xs text-gray-500 block">{m.sync_content_single_desc()}</span>
					</div>
				</label>

				{#if supportsAnnouncements}
					<label class="flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors {includeAnnouncements ? 'bg-white border-blue-400 shadow-2xs' : 'bg-white/70 border-gray-200 hover:bg-white'}">
						<input
							type="checkbox"
							checked={includeAnnouncements}
							onchange={(e) => (includeAnnouncements = e.currentTarget.checked)}
							class="mt-0.5 rounded border-blue-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
						/>
						<div class="min-w-0">
							<span class="font-semibold text-sm text-gray-900 flex items-center gap-1">
								<Megaphone class="w-3.5 h-3.5 text-blue-600" />
								{m.sync_content_announcements_label()}
							</span>
							<span class="text-xs text-gray-500 block">{m.sync_content_announcements_desc()}</span>
						</div>
					</label>
				{/if}
			</div>

			{#if includeSeriesEvents && !supportsNativeRecurrence}
				<div class="pt-2 border-t border-blue-200/60">
					<label class="flex items-center gap-2 cursor-pointer text-xs text-blue-900 font-medium">
						<input
							type="checkbox"
							checked={syncSeriesMode === "master_only"}
							onchange={(e) => {
								if (e.currentTarget.checked) {
									syncSeriesMode = "master_only";
								} else {
									syncSeriesMode = includeSingleEvents ? "all" : "series_only";
								}
							}}
							class="rounded border-blue-300 text-blue-600 focus:ring-blue-500 h-3.5 w-3.5"
						/>
						<span>{m.sync_series_master_only()}</span>
					</label>
				</div>
			{/if}
			<p class="text-xs text-blue-800 leading-relaxed">
				{m.sync_series_hint()}
			</p>
		</div>

		<!-- First-Class Tag Filters (Prominent for "Angebot" & other content tags) -->
		<div class="border border-teal-200/80 bg-teal-50/30 rounded-lg p-4 space-y-3">
			<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
				<div>
					<h3 class="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
						<TagIcon class="w-4 h-4 text-teal-600" />
						{m.sync_tag_filters_title()}
					</h3>
					<p class="text-xs text-gray-600">{m.sync_tag_filters_hint()}</p>
				</div>
				<button
					type="button"
					onclick={toggleAngebotIncludedTag}
					class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors self-start sm:self-auto {isAngebotTagIncluded ? 'bg-teal-600 text-white border-teal-600 shadow-2xs' : 'bg-white text-teal-800 border-teal-300 hover:bg-teal-50'}"
				>
					{#if isAngebotTagIncluded}
						<Check class="w-3.5 h-3.5" />
					{:else}
						<Plus class="w-3.5 h-3.5" />
					{/if}
					{m.sync_quick_tag_angebot()}
				</button>
			</div>

			{#if includedTags.length > 0 || excludedTags.length > 0}
				<div class="flex flex-wrap gap-1.5">
					{#each includedTags as tagToken (tagToken)}
						<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-teal-100 text-teal-900 border border-teal-300">
							<span>+ {resolveDisplayTagLabel(tagToken)}</span>
							<button
								type="button"
								aria-label="Remove tag"
								onclick={() => (includedTags = includedTags.filter((t) => t !== tagToken))}
								class="hover:text-teal-700"
							>
								<X class="w-3 h-3" />
							</button>
						</span>
					{/each}
					{#each excludedTags as tagToken (tagToken)}
						<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-100 text-rose-900 border border-rose-300">
							<span>− {resolveDisplayTagLabel(tagToken)}</span>
							<button
								type="button"
								aria-label="Remove excluded tag"
								onclick={() => (excludedTags = excludedTags.filter((t) => t !== tagToken))}
								class="hover:text-rose-700"
							>
								<X class="w-3 h-3" />
							</button>
						</span>
					{/each}
				</div>
			{/if}

			<div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
				<KioskMultiSelect title={m.sync_included_tags_label()} items={tags} bind:selectedIds={includedTags} />
				<KioskMultiSelect title={m.sync_excluded_tags_label()} items={tags} bind:selectedIds={excludedTags} />
			</div>
		</div>

		<!-- Status & Visibility Toggles -->
		<div class="space-y-3">
			<span class="block text-sm font-medium text-gray-700">Status & Visibility Filters</span>
			<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
				<label class="flex items-center gap-2 p-2.5 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
					<input
						type="checkbox"
						checked={excludeNonPublic}
						onchange={(e) => (excludeNonPublic = e.currentTarget.checked)}
						class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
					/>
					<span>{m.exclude_non_public_items()}</span>
				</label>

				<label class="flex items-center gap-2 p-2.5 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
					<input
						type="checkbox"
						checked={excludeTentative}
						onchange={(e) => (excludeTentative = e.currentTarget.checked)}
						class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
					/>
					<span>{m.exclude_tentative_items()}</span>
				</label>

				<label class="flex items-center gap-2 p-2.5 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
					<input
						type="checkbox"
						checked={excludeCancelled}
						onchange={(e) => (excludeCancelled = e.currentTarget.checked)}
						class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
					/>
					<span>{m.exclude_cancelled_items()}</span>
				</label>

				<label class="flex items-center gap-2 p-2.5 rounded-md border border-gray-200 hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
					<input
						type="checkbox"
						checked={excludePastEvents}
						onchange={(e) => (excludePastEvents = e.currentTarget.checked)}
						class="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
					/>
					<span>{m.hide_past_events()}</span>
				</label>
			</div>
		</div>

		<!-- Time Horizon & Date Range -->
		<div class="space-y-4 border-t pt-4">
			<div class="flex items-center justify-between">
				<span class="block text-sm font-medium text-gray-700">{m.time_range_mode()}</span>
				{#if calendarPreview}
					<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
						<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
						{formatDateRangeDisplay(calendarPreview.start, calendarPreview.end)}
					</span>
				{/if}
			</div>

			<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
				<div>
					<select
						bind:value={rangeMode}
						class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm bg-white"
					>
						<option value="all">All Events (no date constraint)</option>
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

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						class="text-xs px-2.5 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'next_week' ? 'bg-blue-600 text-white border-blue-600' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
						onclick={() => applyNextWeek()}
					>
						{m.next_week()}
					</button>
					<button
						type="button"
						class="text-xs px-2.5 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'next_month' ? 'bg-blue-600 text-white border-blue-600' : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'}"
						onclick={() => applyNextMonth()}
					>
						{m.next_month()}
					</button>
					<button
						type="button"
						class="text-xs px-2.5 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'rolling' && lookAheadDays === 30 ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'}"
						onclick={() => applyDaysOffset(30)}
					>
						{m.days_30()}
					</button>
					<button
						type="button"
						class="text-xs px-2.5 py-1.5 rounded-md border font-medium transition-colors {rangeMode === 'rolling' && lookAheadDays === 90 ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border-slate-200'}"
						onclick={() => applyDaysOffset(90)}
					>
						{m.days_90()}
					</button>
				</div>
			</div>

			{#if isRollingDaysMode}
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-gray-50 p-4 rounded-lg border border-gray-200">
					<div>
						<label for="lookAheadDaysInput" class="block text-sm font-medium text-gray-700 mb-1">
							{m.look_ahead_days()}
						</label>
						<input
							type="number"
							id="lookAheadDaysInput"
							bind:value={lookAheadDays}
							min="1"
							max="730"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
						/>
					</div>
					<div>
						<label for="lookPastDaysInput" class="block text-sm font-medium text-gray-700 mb-1">
							{m.look_past_days()}
						</label>
						<input
							type="number"
							id="lookPastDaysInput"
							bind:value={lookPastDays}
							min="0"
							max="365"
							class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
						/>
					</div>
				</div>
			{:else if isFixedMode}
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-gray-50 p-4 rounded-lg border border-gray-200">
					<div>
						<label for="startDateInput" class="block text-sm font-medium text-gray-700 mb-1">
							{m.start_date()}
						</label>
						<input
							type="datetime-local"
							id="startDateInput"
							bind:value={startDate}
							class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
						/>
					</div>
					<div>
						<label for="endDateInput" class="block text-sm font-medium text-gray-700 mb-1">
							{m.end_date()}
						</label>
						<input
							type="datetime-local"
							id="endDateInput"
							bind:value={endDate}
							class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
						/>
					</div>
				</div>
			{/if}
		</div>

		<!-- Fine-grained Locations & Specific Event Overrides -->
		<details
			open={includedLocationIds.length > 0 || excludedLocationIds.length > 0 || includedEventIds.length > 0 || excludedEventIds.length > 0}
			class="space-y-4 border-t pt-4"
		>
			<summary class="text-base font-semibold text-gray-900 cursor-pointer select-none flex items-center justify-between">
				<span>{m.fine_grained_display_selection()} (Locations & Events)</span>
				<span class="text-xs text-gray-500 font-normal">Click to expand</span>
			</summary>

			<div class="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
				<!-- Locations -->
				<div class="space-y-2">
					<KioskMultiSelect title={m.included_locations ? m.included_locations() : "Included Locations"} items={locations} bind:selectedIds={includedLocationIds} />
				</div>
				<div class="space-y-2">
					<KioskMultiSelect title={m.excluded_locations ? m.excluded_locations() : "Excluded Locations"} items={locations} bind:selectedIds={excludedLocationIds} />
				</div>

				<!-- Events Overrides -->
				<div class="space-y-2">
					<KioskMultiSelect title={m.included_events()} items={events} labelKey="summary" bind:selectedIds={includedEventIds} />
				</div>
				<div class="space-y-2">
					<KioskMultiSelect title={m.excluded_events()} items={events} labelKey="summary" bind:selectedIds={excludedEventIds} />
				</div>
			</div>
		</details>

		<!-- Hidden serialized inputs for Remote Form submission -->
		{#if fields?.settings?.excludeSeries}
			<input {...fields.settings.excludeSeries.as("hidden", String(excludeSeries))} />
		{/if}
		{#if fields?.settings?.syncSeriesMode}
			<input {...fields.settings.syncSeriesMode.as("hidden", syncSeriesMode)} />
		{/if}
		{#if fields?.settings?.includeSingleEvents}
			<input {...fields.settings.includeSingleEvents.as("hidden", String(includeSingleEvents))} />
		{/if}
		{#if fields?.settings?.includeSeriesEvents}
			<input {...fields.settings.includeSeriesEvents.as("hidden", String(includeSeriesEvents))} />
		{/if}
		{#if fields?.settings?.includeAnnouncements}
			<input {...fields.settings.includeAnnouncements.as("hidden", String(includeAnnouncements))} />
		{/if}
		{#if fields?.settings?.excludeNonPublic}
			<input {...fields.settings.excludeNonPublic.as("hidden", String(excludeNonPublic))} />
		{/if}
		{#if fields?.settings?.excludeTentative}
			<input {...fields.settings.excludeTentative.as("hidden", String(excludeTentative))} />
		{/if}
		{#if fields?.settings?.excludeCancelled}
			<input {...fields.settings.excludeCancelled.as("hidden", String(excludeCancelled))} />
		{/if}
		{#if fields?.settings?.excludePastEvents}
			<input {...fields.settings.excludePastEvents.as("hidden", String(excludePastEvents))} />
		{/if}

		{#if fields?.settings?.rangeMode}
			<input {...fields.settings.rangeMode.as("hidden", rangeMode)} />
		{/if}
		{#if fields?.settings?.lookAheadDays}
			<input {...fields.settings.lookAheadDays.as("hidden", String(lookAheadDays))} />
		{/if}
		{#if fields?.settings?.lookPastDays}
			<input {...fields.settings.lookPastDays.as("hidden", String(lookPastDays))} />
		{/if}
		{#if fields?.settings?.startDate}
			<input {...fields.settings.startDate.as("hidden", startDate)} />
		{/if}
		{#if fields?.settings?.endDate}
			<input {...fields.settings.endDate.as("hidden", endDate)} />
		{/if}

		{#if fields?.settings?.includedTags}
			<input {...fields.settings.includedTags.as("hidden", JSON.stringify(includedTags))} />
		{/if}
		{#if fields?.settings?.excludedTags}
			<input {...fields.settings.excludedTags.as("hidden", JSON.stringify(excludedTags))} />
		{/if}
		{#if fields?.settings?.includedLocationIds}
			<input {...fields.settings.includedLocationIds.as("hidden", JSON.stringify(includedLocationIds))} />
		{/if}
		{#if fields?.settings?.excludedLocationIds}
			<input {...fields.settings.excludedLocationIds.as("hidden", JSON.stringify(excludedLocationIds))} />
		{/if}
		{#if fields?.settings?.includedEventIds}
			<input {...fields.settings.includedEventIds.as("hidden", JSON.stringify(includedEventIds))} />
		{/if}
		{#if fields?.settings?.excludedEventIds}
			<input {...fields.settings.excludedEventIds.as("hidden", JSON.stringify(excludedEventIds))} />
		{/if}
	</div>
{/if}

{#if isParticipantProvider}
	<!-- Event Participants & Attendee Sync Rules -->
	<div class="bg-white shadow rounded-lg p-6 space-y-6">
		<div class="flex items-start justify-between border-b pb-4">
			<div>
				<h2 class="text-xl font-semibold flex items-center gap-2 text-gray-900">
					<Users class="w-5 h-5 text-indigo-600" />
					{m.sync_participants_title()}
				</h2>
				<p class="text-sm text-gray-600 mt-1">
					{m.sync_participants_description()}
				</p>
			</div>
			<div>
				<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold {!syncParticipants ? 'bg-gray-100 text-gray-600 border border-gray-300' : activePrivacyPreset === 'staff' ? 'bg-amber-100 text-amber-800 border border-amber-300' : activePrivacyPreset === 'staff_public' ? 'bg-blue-100 text-blue-800 border border-blue-300' : activePrivacyPreset === 'public_only' ? 'bg-indigo-100 text-indigo-800 border border-indigo-300' : activePrivacyPreset === 'all' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-gray-100 text-gray-600 border border-gray-300'}">
					{#if !syncParticipants}
						Disabled
					{:else if activePrivacyPreset === 'staff'}
						<ShieldCheck class="w-3.5 h-3.5 text-amber-600" />
						Internal Staff Only (Default)
					{:else if activePrivacyPreset === 'staff_public'}
						<Globe class="w-3.5 h-3.5 text-blue-600" />
						Staff & Public Contacts
					{:else if activePrivacyPreset === 'public_only'}
						<Eye class="w-3.5 h-3.5 text-indigo-600" />
						Public Contacts Only
					{:else if activePrivacyPreset === 'all'}
						<Users class="w-3.5 h-3.5 text-emerald-600" />
						All Participants (Inc. Private)
					{:else}
						<AlertCircle class="w-3.5 h-3.5 text-gray-500" />
						Custom Privacy Scope
					{/if}
				</span>
			</div>
		</div>

		<!-- Master Participants Toggle -->
		<div class="bg-indigo-50/40 border border-indigo-200/80 rounded-xl p-4 sm:p-5 space-y-4">
			<label class="flex items-start gap-3 cursor-pointer">
				<input
					type="checkbox"
					checked={syncParticipants}
					onchange={(e) => {
						syncParticipants = e.currentTarget.checked;
						if (selectedProvider === "microsoft-calendar") {
							msIncludeContacts = e.currentTarget.checked;
						}
					}}
					class="mt-1 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
				/>
				<div>
					<span class="font-semibold text-sm text-indigo-950 block">{m.sync_participants_toggle()}</span>
					<span class="text-xs text-indigo-800">
						Synchronize linked event contacts as calendar attendees (Microsoft / Google Calendar) or into your external contacts directory (Microsoft Contacts).
					</span>
				</div>
			</label>

			{#if syncParticipants}
				<!-- STEP 1: Privacy & Visibility Scope (Base Audience) -->
				<div class="pt-4 border-t border-indigo-200/70 space-y-4">
					<div class="flex items-center justify-between">
						<div>
							<div class="flex items-center gap-2">
								<span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-indigo-200/70 text-indigo-900 border border-indigo-300">
									Step 1: Base Audience
								</span>
								<h3 class="text-sm font-bold text-indigo-950 flex items-center gap-1.5">
									<ShieldCheck class="w-4 h-4 text-indigo-600" />
									Data Privacy & Visibility Scope
								</h3>
							</div>
							<p class="text-xs text-indigo-900/80 mt-1">
								External services copy attendee personal data. Select who is eligible for synchronization based on privacy classification:
							</p>
						</div>
					</div>

					<!-- Privacy Scope Preset Cards (Mutually exclusive & instantly clear) -->
					<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
						<!-- Preset 1: Staff Only -->
						<button
							type="button"
							onclick={() => applyPrivacyPreset('staff')}
							class="text-left p-3.5 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between {activePrivacyPreset === 'staff' ? 'bg-white border-amber-400 ring-2 ring-amber-400/30 shadow-sm' : 'bg-white/70 border-gray-200 hover:bg-white hover:border-gray-300'}"
						>
							<div>
								<div class="flex items-center justify-between gap-1 mb-1.5">
									<span class="inline-flex items-center gap-1.5 font-bold text-xs text-gray-900">
										<ShieldCheck class="w-4 h-4 text-amber-600" />
										Staff Only
									</span>
									<span class="text-[9px] font-bold uppercase px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">Default</span>
								</div>
								<p class="text-[11px] text-gray-600 leading-relaxed">
									Only internal team members (organizers, staff). External participants and attendees are blocked.
								</p>
							</div>
							<div class="mt-3 pt-2 border-t border-gray-100 text-[10px] font-medium text-amber-700 flex items-center gap-1">
								<Lock class="w-3 h-3 text-amber-600" />
								<span>Safest for GDPR</span>
							</div>
						</button>

						<!-- Preset 2: Staff & Public -->
						<button
							type="button"
							onclick={() => applyPrivacyPreset('staff_public')}
							class="text-left p-3.5 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between {activePrivacyPreset === 'staff_public' ? 'bg-white border-blue-500 ring-2 ring-blue-500/30 shadow-sm' : 'bg-white/70 border-gray-200 hover:bg-white hover:border-gray-300'}"
						>
							<div>
								<div class="flex items-center justify-between gap-1 mb-1.5">
									<span class="inline-flex items-center gap-1.5 font-bold text-xs text-gray-900">
										<Globe class="w-4 h-4 text-blue-600" />
										Staff & Public
									</span>
									<span class="text-[9px] font-bold uppercase px-1.5 py-0.5 bg-blue-100 text-blue-800 rounded">Standard</span>
								</div>
								<p class="text-[11px] text-gray-600 leading-relaxed">
									Internal team plus contacts explicitly marked public (e.g. speakers, talent). Private attendees remain protected.
								</p>
							</div>
							<div class="mt-3 pt-2 border-t border-gray-100 text-[10px] font-medium text-blue-700 flex items-center gap-1">
								<Users class="w-3 h-3 text-blue-600" />
								<span>Public Events</span>
							</div>
						</button>

						<!-- Preset 3: Public Only -->
						<button
							type="button"
							onclick={() => applyPrivacyPreset('public_only')}
							class="text-left p-3.5 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between {activePrivacyPreset === 'public_only' ? 'bg-white border-indigo-500 ring-2 ring-indigo-500/30 shadow-sm' : 'bg-white/70 border-gray-200 hover:bg-white hover:border-gray-300'}"
						>
							<div>
								<div class="flex items-center justify-between gap-1 mb-1.5">
									<span class="inline-flex items-center gap-1.5 font-bold text-xs text-gray-900">
										<Eye class="w-4 h-4 text-indigo-600" />
										Public Only
									</span>
								</div>
								<p class="text-[11px] text-gray-600 leading-relaxed">
									Strictly contacts published as public. Zero private staff or attendee personal data is ever shared.
								</p>
							</div>
							<div class="mt-3 pt-2 border-t border-gray-100 text-[10px] font-medium text-indigo-700 flex items-center gap-1">
								<Lock class="w-3 h-3 text-indigo-600" />
								<span>Zero Private Data</span>
							</div>
						</button>

						<!-- Preset 4: All Contacts -->
						<button
							type="button"
							onclick={() => applyPrivacyPreset('all')}
							class="text-left p-3.5 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between {activePrivacyPreset === 'all' ? 'bg-white border-emerald-500 ring-2 ring-emerald-500/30 shadow-sm' : 'bg-white/70 border-gray-200 hover:bg-white hover:border-gray-300'}"
						>
							<div>
								<div class="flex items-center justify-between gap-1 mb-1.5">
									<span class="inline-flex items-center gap-1.5 font-bold text-xs text-gray-900">
										<Users class="w-4 h-4 text-emerald-600" />
										All Participants
									</span>
									<span class="text-[9px] font-bold uppercase px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded">Full</span>
								</div>
								<p class="text-[11px] text-gray-600 leading-relaxed">
									All linked participants including unlisted and private external attendees.
								</p>
							</div>
							<div class="mt-3 pt-2 border-t border-gray-100 text-[10px] font-medium text-amber-700 flex items-center gap-1">
								<AlertCircle class="w-3 h-3 text-amber-600" />
								<span>Syncs Private Data</span>
							</div>
						</button>
					</div>

					<!-- Consent-Based Event Update Guests & Contacts (Active by Default) -->
					<div class="p-3.5 rounded-xl border transition-colors {includeNotifyOnChangesContacts ? 'bg-emerald-50/70 border-emerald-300' : 'bg-white/70 border-gray-200'}">
						<label class="flex items-start gap-3 cursor-pointer">
							<input
								type="checkbox"
								checked={includeNotifyOnChangesContacts}
								onchange={(e) => {
									includeNotifyOnChangesContacts = e.currentTarget.checked;
								}}
								class="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 h-4 w-4"
							/>
							<div class="flex-1">
								<div class="flex items-center justify-between gap-2">
									<span class="font-semibold text-xs text-gray-900">
										{m.sync_participants_notify_consent()}
									</span>
									<span class="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded {includeNotifyOnChangesContacts ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}">
										{includeNotifyOnChangesContacts ? 'Active (Default)' : 'Disabled'}
									</span>
								</div>
								<p class="text-[11px] text-gray-600 mt-0.5 leading-relaxed">
									{m.sync_participants_notify_consent_desc()}
								</p>
							</div>
						</label>
					</div>

					<!-- Fine-tuning disclosure toggle -->
					<div class="pt-1">
						<button
							type="button"
							onclick={() => { showPrivacyFineTuning = !showPrivacyFineTuning; }}
							class="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-800 hover:text-indigo-950 cursor-pointer"
						>
							<SlidersHorizontal class="w-3.5 h-3.5 text-indigo-600" />
							<span>{showPrivacyFineTuning ? "Hide Fine-grained Privacy Controls" : "Customize / Fine-tune Privacy Hierarchy"}</span>
							<ChevronDown class="w-3.5 h-3.5 transition-transform duration-200 {showPrivacyFineTuning ? 'rotate-180' : ''}" />
						</button>

						{#if showPrivacyFineTuning || activePrivacyPreset === 'custom' || activePrivacyPreset === 'none'}
							<div class="mt-3 p-4 bg-white rounded-xl border border-indigo-200/80 shadow-xs space-y-4">
								<div class="text-xs text-gray-600 mb-2">
									Contacts are evaluated against two visibility tiers. Non-public authorization is the master gate for private data:
								</div>

								<!-- Tier 1: Public Contacts -->
								<div class="p-3 rounded-lg border border-gray-200 bg-gray-50/50">
									<label class="flex items-start gap-3 cursor-pointer">
										<input
											type="checkbox"
											checked={includePublicContacts}
											onchange={(e) => {
												includePublicContacts = e.currentTarget.checked;
											}}
											class="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
										/>
										<div>
											<div class="flex items-center gap-1.5 font-semibold text-xs text-gray-900">
												<Globe class="w-3.5 h-3.5 text-blue-600" />
												<span>Tier 1: Sync Public Contacts</span>
											</div>
											<p class="text-[11px] text-gray-600 mt-0.5">
												Allows contacts explicitly marked as public in the directory (performers, public speakers, external partners).
											</p>
										</div>
									</label>
								</div>

								<!-- Tier 2: Non-Public Contacts (Logically Above Staff Selection) -->
								<div class="p-3.5 rounded-lg border border-gray-200 bg-gray-50/50 space-y-3">
									<label class="flex items-start gap-3 cursor-pointer">
										<input
											type="checkbox"
											checked={allowNonPublicContacts}
											onchange={(e) => {
												allowNonPublicContacts = e.currentTarget.checked;
											}}
											class="mt-0.5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4"
										/>
										<div>
											<div class="flex items-center gap-1.5 font-semibold text-xs text-gray-900">
												<Lock class="w-3.5 h-3.5 text-indigo-600" />
												<span>Tier 2: Allow Non-Public / Private Contacts</span>
											</div>
											<p class="text-[11px] text-gray-600 mt-0.5">
												Permission gate for contacts whose personal data is not publicly published.
											</p>
										</div>
									</label>

									<!-- Nested sub-selection: only relevant when non-public is allowed -->
									{#if allowNonPublicContacts}
										<div class="ml-7 pt-2.5 border-t border-gray-200/80 space-y-2">
											<div class="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
												Who among non-public contacts is allowed?
											</div>
											<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
												<button
													type="button"
													onclick={() => { nonPublicScope = 'staff'; }}
													class="text-left flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors {nonPublicScope === 'staff' ? 'bg-amber-50/80 border-amber-300 text-amber-950 shadow-2xs' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-800'}"
												>
													<span class="w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 {nonPublicScope === 'staff' ? 'border-amber-600 bg-amber-600 text-white' : 'border-gray-400 bg-white'}">
														{#if nonPublicScope === 'staff'}
															<span class="w-1.5 h-1.5 rounded-full bg-white"></span>
														{/if}
													</span>
													<div>
														<span class="block font-semibold text-xs">Internal Staff Only</span>
														<span class="block text-[10px] text-gray-600 mt-0.5">
															Employees and organizers only. Private attendees remain blocked.
														</span>
													</div>
												</button>

												<button
													type="button"
													onclick={() => { nonPublicScope = 'all'; }}
													class="text-left flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors {nonPublicScope === 'all' ? 'bg-purple-50/80 border-purple-300 text-purple-950 shadow-2xs' : 'bg-white border-gray-200 hover:bg-gray-50 text-gray-800'}"
												>
													<span class="w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 mt-0.5 {nonPublicScope === 'all' ? 'border-purple-600 bg-purple-600 text-white' : 'border-gray-400 bg-white'}">
														{#if nonPublicScope === 'all'}
															<span class="w-1.5 h-1.5 rounded-full bg-white"></span>
														{/if}
													</span>
													<div>
														<span class="block font-semibold text-xs">All Non-Public Contacts</span>
														<span class="block text-[10px] text-gray-600 mt-0.5">
															Includes private external attendees and unlisted guests.
														</span>
													</div>
												</button>
											</div>
										</div>
									{:else}
										<div class="ml-7 p-2 rounded bg-gray-100/80 text-[11px] text-gray-500 italic flex items-center gap-1.5">
											<Info class="w-3.5 h-3.5 text-gray-400 shrink-0" />
											<span>Non-public contacts are disabled. Neither staff nor private attendees will be synchronized.</span>
										</div>
									{/if}
								</div>

								{#if !includePublicContacts && !allowNonPublicContacts && !includeNotifyOnChangesContacts}
									<div class="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex items-center gap-2">
										<AlertCircle class="w-4 h-4 text-amber-600 shrink-0" />
										<span>No contact categories are selected. Zero participants will be synchronized.</span>
									</div>
								{/if}
							</div>
						{/if}
					</div>
				</div>
			{/if}
		</div>

		{#if syncParticipants}
			<!-- Explicit Pipeline Divider -->
			<div class="relative py-1">
				<div class="absolute inset-0 flex items-center" aria-hidden="true">
					<div class="w-full border-t border-gray-200"></div>
				</div>
				<div class="relative flex justify-center">
					<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 shadow-2xs">
						<Filter class="w-3.5 h-3.5 text-indigo-600" />
						<span>STEP 2: REFINE BY ROLES & TAGS ({participantScopeLogic} FILTER)</span>
					</span>
				</div>
			</div>

			<!-- Chaining Scope & Criteria Controller -->
			<div class="bg-indigo-50/50 border border-indigo-100 rounded-xl p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
				<div class="flex items-center gap-2.5">
					<div class="w-7 h-7 rounded-lg bg-indigo-100 flex items-center justify-center shrink-0">
						<ArrowLeftRight class="w-4 h-4 text-indigo-700" />
					</div>
					<div>
						<span class="font-bold text-gray-900 block">{m.sync_chaining_scope_title()}</span>
						<span class="text-gray-500 text-[11px] block">{m.sync_chaining_scope_desc()}</span>
					</div>
				</div>
				<div class="flex items-center gap-1 bg-white p-1 rounded-lg border border-indigo-200 shadow-2xs shrink-0">
					<button
						type="button"
						onclick={() => { participantScopeLogic = 'AND'; }}
						class="px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer {participantScopeLogic === 'AND' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
					>
						{m.sync_logic_and_both()}
					</button>
					<button
						type="button"
						onclick={() => { participantScopeLogic = 'OR'; }}
						class="px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer {participantScopeLogic === 'OR' ? 'bg-amber-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
					>
						{m.sync_logic_or_either()}
					</button>
				</div>
			</div>

			<!-- Chaining Roles & Tags Controller -->
			<div class="bg-white border border-gray-200 rounded-xl p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs shadow-2xs">
				<div class="flex items-center gap-2.5">
					<div class="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
						<SlidersHorizontal class="w-4 h-4 text-slate-700" />
					</div>
					<div>
						<span class="font-bold text-gray-900 block">{m.sync_chaining_role_tag_title()}</span>
						<span class="text-gray-500 text-[11px] block">{m.sync_chaining_role_tag_desc()}</span>
					</div>
				</div>
				<div class="flex items-center gap-1 bg-gray-100 p-1 rounded-lg shrink-0">
					<button
						type="button"
						onclick={() => { participantFilterLogic = 'AND'; }}
						class="px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer {participantFilterLogic === 'AND' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
					>
						{m.sync_logic_role_and_tag()}
					</button>
					<button
						type="button"
						onclick={() => { participantFilterLogic = 'OR'; }}
						class="px-2.5 py-1 rounded-md text-xs font-bold transition-all cursor-pointer {participantFilterLogic === 'OR' ? 'bg-amber-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}"
					>
						{m.sync_logic_role_or_tag()}
					</button>
				</div>
			</div>

			<div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
				<!-- Filter by Roles Section -->
				<div class="border border-gray-200 rounded-xl p-4 sm:p-5 space-y-4 bg-white shadow-xs flex flex-col justify-between">
					<div class="space-y-3">
						<div class="flex items-center justify-between border-b pb-3">
							<div>
								<h3 class="text-sm font-bold text-gray-900 flex items-center gap-2">
									<Users class="w-4 h-4 text-gray-600" />
									{m.sync_contact_roles_title()}
								</h3>
								<p class="text-xs text-gray-500 mt-0.5">
									{m.sync_contact_roles_desc()}
								</p>
							</div>
							<div class="flex items-center gap-1 bg-gray-100 p-1 rounded-lg shrink-0">
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantRoleFilterMode === 'all' ? 'bg-white text-gray-900 shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => {
										participantRoleFilterMode = 'all';
										includedContactRoles = [];
										excludedContactRoles = [];
									}}
								>
									{m.all_roles?.() ?? 'All Roles'}
								</button>
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantRoleFilterMode === 'include' ? 'bg-blue-600 text-white shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => { participantRoleFilterMode = 'include'; }}
								>
									Include
								</button>
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantRoleFilterMode === 'exclude' ? 'bg-amber-600 text-white shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => { participantRoleFilterMode = 'exclude'; }}
								>
									Exclude
								</button>
							</div>
						</div>

						{#if participantRoleFilterMode === 'all'}
							<div class="p-3 bg-gray-50 rounded-lg text-xs text-gray-600">
								Contacts with <strong>any</strong> assigned event role (or no role assigned) will be eligible.
							</div>
						{:else if participantRoleFilterMode === 'include'}
							<div class="space-y-3">
								<p class="text-xs text-gray-600">
									Only participants who have <strong>at least one</strong> of the selected roles will be synchronized:
								</p>
								<div class="flex flex-wrap gap-2">
									{#each eventRoles as role (role.id)}
										{@const isSelected = includedContactRoles.includes(role.id) || includedContactRoles.includes(role.name)}
										<button
											type="button"
											onclick={() => {
												if (isSelected) {
													includedContactRoles = includedContactRoles.filter(r => r !== role.id && r !== role.name);
												} else {
													includedContactRoles = [...includedContactRoles, role.id];
												}
											}}
											class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer {isSelected ? 'bg-blue-50 border-blue-500 text-blue-900 ring-2 ring-blue-500/20' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}"
										>
											<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: {role.color || '#3b82f6'};"></span>
											<span>{role.name}</span>
											{#if isSelected}
												<Check class="w-3.5 h-3.5 text-blue-600" />
											{/if}
										</button>
									{/each}
									{#if eventRoles.length === 0}
										<span class="text-xs text-gray-400 italic">No event roles found in database.</span>
									{/if}
								</div>
								{#if includedContactRoles.length === 0}
									<p class="text-[11px] text-amber-700 bg-amber-50 p-2 rounded border border-amber-200">
										No roles selected yet. Select at least one role, or switch to "All Roles".
									</p>
								{/if}
							</div>
						{:else if participantRoleFilterMode === 'exclude'}
							<div class="space-y-3">
								<p class="text-xs text-gray-600">
									Participants with any of the selected roles will be <strong>omitted</strong>:
								</p>
								<div class="flex flex-wrap gap-2">
									{#each eventRoles as role (role.id)}
										{@const isSelected = excludedContactRoles.includes(role.id) || excludedContactRoles.includes(role.name)}
										<button
											type="button"
											onclick={() => {
												if (isSelected) {
													excludedContactRoles = excludedContactRoles.filter(r => r !== role.id && r !== role.name);
												} else {
													excludedContactRoles = [...excludedContactRoles, role.id];
												}
											}}
											class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all cursor-pointer {isSelected ? 'bg-red-50 border-red-500 text-red-900 ring-2 ring-red-500/20' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}"
										>
											<span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: {role.color || '#ef4444'};"></span>
											<span>{role.name}</span>
											{#if isSelected}
												<X class="w-3.5 h-3.5 text-red-600" />
											{/if}
										</button>
									{/each}
									{#if eventRoles.length === 0}
										<span class="text-xs text-gray-400 italic">No event roles found in database.</span>
									{/if}
								</div>
							</div>
						{/if}
					</div>
				</div>

				<!-- Filter by Contact Tags Section -->
				<div class="border border-gray-200 rounded-xl p-4 sm:p-5 space-y-4 bg-white shadow-xs flex flex-col justify-between">
					<div class="space-y-3">
						<div class="flex items-center justify-between border-b pb-3">
							<div>
								<h3 class="text-sm font-bold text-gray-900 flex items-center gap-2">
									<Filter class="w-4 h-4 text-gray-600" />
									{m.sync_contact_tags_title()}
								</h3>
								<p class="text-xs text-gray-500 mt-0.5">
									{m.sync_contact_tags_desc()}
								</p>
							</div>
							<div class="flex items-center gap-1 bg-gray-100 p-1 rounded-lg shrink-0">
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantTagFilterMode === 'all' ? 'bg-white text-gray-900 shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => {
										participantTagFilterMode = 'all';
										includedContactTags = [];
										excludedContactTags = [];
									}}
								>
									All Tags
								</button>
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantTagFilterMode === 'include' ? 'bg-blue-600 text-white shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => { participantTagFilterMode = 'include'; }}
								>
									Include
								</button>
								<button
									type="button"
									class="px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer {participantTagFilterMode === 'exclude' ? 'bg-amber-600 text-white shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}"
									onclick={() => { participantTagFilterMode = 'exclude'; }}
								>
									Exclude
								</button>
							</div>
						</div>

						{#if participantTagFilterMode === 'all'}
							<div class="p-3 bg-gray-50 rounded-lg text-xs text-gray-600">
								Contacts with <strong>any</strong> profile tags (or no tags) will be eligible.
							</div>
						{:else if participantTagFilterMode === 'include'}
							<div class="space-y-2">
								<p class="text-xs text-gray-600">
									Only participants who have <strong>at least one</strong> of the selected tags on their contact record will be synced:
								</p>
								<KioskMultiSelect title={m.included_contact_tags()} items={tags} bind:selectedIds={includedContactTags} />
							</div>
						{:else if participantTagFilterMode === 'exclude'}
							<div class="space-y-2">
								<p class="text-xs text-gray-600">
									Participants who have any of the selected tags on their contact record will be <strong>omitted</strong>:
								</p>
								<KioskMultiSelect title={m.excluded_contact_tags()} items={tags} bind:selectedIds={excludedContactTags} />
							</div>
						{/if}
					</div>
				</div>
			</div>

			<!-- Active Pipeline Rule Formula & Live Preview -->
			<div class="bg-gradient-to-r from-slate-50 via-indigo-50/25 to-slate-50 border border-indigo-100 rounded-xl p-4 space-y-2.5">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<Sparkles class="w-4 h-4 text-indigo-600" />
						<span class="text-xs font-bold text-indigo-950 uppercase tracking-wider">
							Active Participant Rule Formula
						</span>
					</div>
					{#if participantStats}
						<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-white text-indigo-900 border border-indigo-200 shadow-2xs">
							<Users class="w-3.5 h-3.5 text-indigo-600" />
							{participantStats.totalMatching} eligible participant{participantStats.totalMatching === 1 ? '' : 's'}
						</span>
					{/if}
				</div>

				<!-- Visual interactive pipeline badges with clickable operator toggles -->
				<div class="flex flex-wrap items-center gap-2 text-xs">
					<div class="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-gray-200 rounded-lg font-semibold text-gray-800 shadow-2xs">
						<span class="text-[10px] text-gray-400 font-bold uppercase">Scope:</span>
						<span>{privacyScopeLabel}</span>
					</div>

					<button
						type="button"
						onclick={() => { participantScopeLogic = participantScopeLogic === 'AND' ? 'OR' : 'AND'; }}
						title="Click to toggle operator between Scope and Filters (Current: {participantScopeLogic})"
						class="font-extrabold text-[11px] px-2.5 py-0.5 rounded-md border transition-all cursor-pointer shadow-2xs flex items-center gap-1.5 {participantScopeLogic === 'OR' ? 'bg-amber-500 text-white border-amber-600 hover:bg-amber-600' : 'bg-indigo-600 text-white border-indigo-700 hover:bg-indigo-700'}"
					>
						<span>{participantScopeLogic}</span>
						<ArrowLeftRight class="w-2.5 h-2.5 opacity-80" />
					</button>

					<div class="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-gray-200 rounded-lg font-semibold text-gray-800 shadow-2xs">
						<span class="text-[10px] text-gray-400 font-bold uppercase">Roles:</span>
						<span>{roleFilterLabel}</span>
					</div>

					<button
						type="button"
						onclick={() => { participantFilterLogic = participantFilterLogic === 'AND' ? 'OR' : 'AND'; }}
						title="Click to toggle operator between Roles and Tags (Current: {participantFilterLogic})"
						class="font-extrabold text-[11px] px-2.5 py-0.5 rounded-md border transition-all cursor-pointer shadow-2xs flex items-center gap-1.5 {participantFilterLogic === 'OR' ? 'bg-amber-500 text-white border-amber-600 hover:bg-amber-600' : 'bg-indigo-600 text-white border-indigo-700 hover:bg-indigo-700'}"
					>
						<span>{participantFilterLogic}</span>
						<ArrowLeftRight class="w-2.5 h-2.5 opacity-80" />
					</button>

					<div class="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-gray-200 rounded-lg font-semibold text-gray-800 shadow-2xs">
						<span class="text-[10px] text-gray-400 font-bold uppercase">Tags:</span>
						<span>{tagFilterLabel}</span>
					</div>
				</div>

				<p class="text-[11px] text-gray-500 pt-0.5">
					{#if participantScopeLogic === 'AND' && participantFilterLogic === 'AND'}
						Sequential evaluation pipeline: Contacts must pass the <strong>Base Audience</strong> scope, <strong>AND</strong> satisfy the <strong>Role filter</strong>, <strong>AND</strong> satisfy the <strong>Tag filter</strong>.
					{:else if participantScopeLogic === 'AND' && participantFilterLogic === 'OR'}
						Scope-guarded alternative criteria: Contacts must pass the <strong>Base Audience</strong> scope, <strong>AND</strong> satisfy either the <strong>Role filter</strong> <em>OR</em> the <strong>Tag filter</strong>.
					{:else if participantScopeLogic === 'OR' && participantFilterLogic === 'AND'}
						Expanded reach: Contacts will be synchronized if they match the <strong>Base Audience</strong> scope <em>OR</em> satisfy (<strong>Role filter</strong> <strong>AND</strong> <strong>Tag filter</strong>).
					{:else}
						Inclusive union: Contacts will be synchronized if they match the <strong>Base Audience</strong> scope <em>OR</em> the <strong>Role filter</strong> <em>OR</em> the <strong>Tag filter</strong>.
					{/if}
				</p>

				{#if participantScopeLogic === 'OR' && (participantRoleFilterMode !== 'all' || participantTagFilterMode !== 'all')}
					<div class="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
						<div class="flex items-start gap-2">
							<AlertCircle class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
							<span>
								{m.sync_scope_or_warning ? m.sync_scope_or_warning() : "Caution with OR: All contacts in the Base Audience (e.g. all Staff) will be synced even if they do NOT match the selected Role or Tag filter. Use AND to require both."}
							</span>
						</div>
						<button
							type="button"
							onclick={() => { participantScopeLogic = 'AND'; }}
							class="shrink-0 px-2.5 py-1 rounded-md bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition-colors cursor-pointer"
						>
							{m.sync_logic_and_both()}
						</button>
					</div>
				{/if}

				{#if previewDerivedContacts.length > 0}
					<div class="pt-2 border-t border-indigo-100/80 space-y-1.5">
						<div class="text-[11px] font-semibold text-indigo-900">
							Matching Contacts Preview ({previewDerivedContacts.length}):
						</div>
						<div class="flex flex-wrap gap-1.5">
							{#each previewDerivedContacts.slice(0, 12) as c (c.id)}
								{@const primaryEmail = c.emails?.find((e) => e.primary)?.value || c.emails?.[0]?.value}
								<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] bg-white border border-gray-200 text-gray-800 shadow-2xs">
									<span class="font-semibold">{c.displayName}</span>
									{#if primaryEmail}
										<span class="text-gray-500 font-mono text-[10px]">({primaryEmail})</span>
									{/if}
									<span class="text-[10px] px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 font-medium">
										{c.eventCount}x
									</span>
									{#if c.notifyOnChanges}
										<span class="text-[10px] px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 font-medium">
											Updates
										</span>
									{/if}
								</span>
							{/each}
							{#if previewDerivedContacts.length > 12}
								<span class="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] bg-gray-100 text-gray-600 font-medium">
									+{previewDerivedContacts.length - 12} more
								</span>
							{/if}
						</div>
					</div>
				{/if}
			</div>
		{/if}

		<!-- Hidden serialized inputs for Participant settings -->
		{#if fields?.settings?.syncParticipants}
			<input {...fields.settings.syncParticipants.as("hidden", String(syncParticipants))} />
		{/if}
		{#if fields?.settings?.onlyEmployeeContacts}
			<input {...fields.settings.onlyEmployeeContacts.as("hidden", String(onlyEmployeeContactsDerived))} />
		{/if}
		{#if fields?.settings?.includeEmployeeContacts}
			<input {...fields.settings.includeEmployeeContacts.as("hidden", String(includeEmployeeContacts))} />
		{/if}
		{#if fields?.settings?.includePublicContacts}
			<input {...fields.settings.includePublicContacts.as("hidden", String(includePublicContacts))} />
		{/if}
		{#if fields?.settings?.includeNonPublicContacts}
			<input {...fields.settings.includeNonPublicContacts.as("hidden", String(includeNonPublicContacts))} />
		{/if}
		{#if fields?.settings?.includeNotifyOnChangesContacts}
			<input {...fields.settings.includeNotifyOnChangesContacts.as("hidden", String(includeNotifyOnChangesContacts))} />
		{/if}
		{#if fields?.settings?.participantRoleFilterMode}
			<input {...fields.settings.participantRoleFilterMode.as("hidden", participantRoleFilterMode)} />
		{/if}
		{#if fields?.settings?.includedContactRoles}
			<input {...fields.settings.includedContactRoles.as("hidden", JSON.stringify(participantRoleFilterMode === 'include' ? includedContactRoles : []))} />
		{/if}
		{#if fields?.settings?.excludedContactRoles}
			<input {...fields.settings.excludedContactRoles.as("hidden", JSON.stringify(participantRoleFilterMode === 'exclude' ? excludedContactRoles : []))} />
		{/if}
		{#if fields?.settings?.participantTagFilterMode}
			<input {...fields.settings.participantTagFilterMode.as("hidden", participantTagFilterMode)} />
		{/if}
		{#if fields?.settings?.includedContactTags}
			<input {...fields.settings.includedContactTags.as("hidden", JSON.stringify(participantTagFilterMode === 'include' ? includedContactTags : []))} />
		{/if}
		{#if fields?.settings?.excludedContactTags}
			<input {...fields.settings.excludedContactTags.as("hidden", JSON.stringify(participantTagFilterMode === 'exclude' ? excludedContactTags : []))} />
		{/if}
		{#if fields?.settings?.participantScopeLogic}
			<input {...fields.settings.participantScopeLogic.as("hidden", participantScopeLogic)} />
		{/if}
		{#if fields?.settings?.participantFilterLogic}
			<input {...fields.settings.participantFilterLogic.as("hidden", participantFilterLogic)} />
		{/if}
	</div>
{/if}
{/if}
