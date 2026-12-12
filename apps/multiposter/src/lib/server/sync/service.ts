import type {
	SyncProvider,
	SyncConfig,
	SyncMapping,
	ExternalEvent,
	ExternalEventSignUp,
	SyncResult,
	SyncDirection,
	ProviderType
} from './types';
import { db, decryptSyncCredentials } from '@ac/db';
import {
	syncConfig as syncConfigTable,
	syncOperation as syncOperationTable,
	syncMapping as syncMappingTable,
	webhookSubscription as webhookSubscriptionTable,
	event as eventTable,
	announcement as announcementTable,
	announcementLocation,
	announcementTag,
	contact as contactTable,
	eventContact as eventContactTable,
	tag as tagTable,
	contactTag as contactTagTable,
	user as userTable,
	contactEmail as contactEmailTable,
	location as locationTable,
	eventLocation as eventLocationTable,
	eventTag,
	recurringSeries,
	campaign as campaignTable,
	emailCampaign as emailCampaignTable,
	eventResource as eventResourceTable,
	resource as resourceTable
} from '@ac/db';
import { getEntityContacts } from '../contacts';
import { resolveEventContact, isEmployeeContact } from '../contact-resolution';
import {
	isPublicContact,
	isPublicLocation,
	isPublicTag,
	extractPublicWorkContactInfo,
	filterWorkEmails
} from '../public-sanitization';
import { eq, and, isNull, isNotNull, lt, gt, gte, lte, or, inArray, desc, sql } from '@ac/db';
import {
	getCampaignTargetIds,
	getItemSyncState,
	createDefaultCampaignContent,
	type CampaignContent
} from '@ac/validations';
import {
	cleanupOrphanedCampaigns,
	isEmptyCampaignContent,
	removeItemsFromCampaignContent
} from '../campaigns/cleanup';
import { GoogleCalendarProvider } from './providers/google-calendar';
import {
	MicrosoftCalendarProvider,
	MicrosoftContactsProvider,
	MicrosoftResourceProvider,
	hasMicrosoftAppCredentials
} from './providers/microsoft/index.js';
import { BerlinDeMainCalendarProvider } from './providers/berlin-de-main-calendar';
import { BerlinDeMhCalendarProvider } from './providers/berlin-de-mh-calendar';
import { KulturRingProvider } from './providers/kultur-ring';
import { WpTheEventsCalendarProvider } from './providers/wp-the-events-calendar';
import { WpAcCalendarProvider } from './providers/wp-ac-calendar';
import { EventbriteProvider } from './providers/eventbrite';
import { MeetupProvider } from './providers/meetup';
import { SeniorennetzBerlinProvider } from './providers/seniorennetz-berlin';
import { BewegungsatlasBerlinProvider } from './providers/bewegungsatlas-berlin';
import { EmailProvider } from './providers/email';
import { NebenanDeProvider } from './providers/nebenan-de';
import { InstagramProvider } from './providers/instagram';
import { HilfsangeboteDeProvider } from './providers/hilfsangebote-de';

import {
	SYNC_WEBHOOK_URL,
	BETTER_AUTH_URL,
	PUBLIC_BASE_URL,
	SYNC_MAX_DURATION_SECONDS,
	MAX_DURATION
} from '$app/env/private';

import { publishEventChange } from '../realtime';
import { invalidateEvent } from '#lib/server/cache/index.js';
import { expandRecurrence, expandRecurrenceRange, expandRecurrenceFrom, computeOccurrenceSignUpClosureDate } from '#lib/server/events/recurrence.js';
import {
	buildEventSignUpUrl,
	DEFAULT_SYNC_PREFERRED_LANGUAGE,
	resolveSyncLanguage
} from './utils/signup';
import { isSeriesItem, getSeriesRootId } from '#lib/utils/event-series.js';
import { computeEventContactsHeadcount } from '#lib/utils/event-signup.js';
import { getNextWeekRange, getThisWeekRange, getNextMonthRange, getThisMonthRange } from '#lib/utils/kiosk-dates.js';

export interface SyncBatchContext {
	eventRecords?: Map<string, typeof eventTable.$inferSelect>;
	campaigns?: Map<string, typeof campaignTable.$inferSelect>;
	associations?: Map<string, any>;
	filterContexts?: Map<string, { locationIds: string[]; tagIds: string[]; tagNames: string[] }>;
	hasActiveMicrosoftResources?: boolean;
}

/**
 * Central sync service orchestrator
 * Manages provider instances and coordinates sync operations
 */
export class SyncService {
	private providers = new Map<ProviderType, new () => SyncProvider>();

	constructor() {
		// Register built-in providers
		this.registerProvider('google-calendar', GoogleCalendarProvider);
		this.registerProvider('microsoft-calendar', MicrosoftCalendarProvider);
		this.registerProvider('microsoft-contacts', MicrosoftContactsProvider);
		this.registerProvider('microsoft-resources', MicrosoftResourceProvider);
		this.registerProvider('berlin-de-main-calendar', BerlinDeMainCalendarProvider);
		this.registerProvider('berlin-de-mh-calendar', BerlinDeMhCalendarProvider);
		this.registerProvider('wp-the-events-calendar', WpTheEventsCalendarProvider);
		this.registerProvider('wp-ac-calendar', WpAcCalendarProvider);
		this.registerProvider('eventbrite', EventbriteProvider);
		this.registerProvider('meetup', MeetupProvider);
		this.registerProvider('seniorennetz-berlin', SeniorennetzBerlinProvider);
		this.registerProvider('bewegungsatlas-berlin', BewegungsatlasBerlinProvider);
		this.registerProvider('email', EmailProvider);
		this.registerProvider('nebenan-de', NebenanDeProvider);
		this.registerProvider('instagram', InstagramProvider);
		this.registerProvider('kultur-ring', KulturRingProvider);
		this.registerProvider('hilfsangebote-de', HilfsangeboteDeProvider);
	}

	/**
	 * Register a new sync provider
	 */
	registerProvider(type: ProviderType, providerClass: new () => SyncProvider): void {
		this.providers.set(type, providerClass);
	}

	/**
	 * Get provider instance for a sync config
	 */
	private async getProviderInstance(config: SyncConfig): Promise<SyncProvider> {
		const ProviderClass = this.providers.get(config.providerType);
		if (!ProviderClass) {
			throw new Error(`Unknown provider type: ${config.providerType}`);
		}

		const credentials = config.credentials
			? await decryptSyncCredentials(config.credentials)
			: undefined;

		const provider = new ProviderClass();
		await provider.initialize({
			...config,
			credentials
		});

		return provider;
	}

	/**
	 * Convert database row to SyncConfig type
	 */
	private rowToConfig(row: typeof syncConfigTable.$inferSelect): SyncConfig {
		return {
			id: row.id,
			userId: row.userId,
			providerId: row.providerId ?? '',
			providerType: row.providerType as ProviderType,
			direction: row.direction as SyncDirection,
			enabled: row.enabled,
			credentials: row.credentials as Record<string, any> | undefined,
			settings: row.settings as Record<string, any> | undefined,
			lastSyncAt: row.lastSyncAt ?? undefined,
			nextSyncAt: row.nextSyncAt ?? undefined,
			syncToken: row.syncToken ?? undefined,
			webhookId: row.webhookId ?? undefined,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt
		};
	}

	/**
	 * Helper to safely retrieve an event record whether it is a real DB row (UUID)
	 * or a virtual recurrence instance (masterId_inst_iso).
	 */
	public async getEventRecord(itemId: string, batchContext?: SyncBatchContext): Promise<typeof eventTable.$inferSelect | null> {
		if (batchContext?.eventRecords?.has(itemId)) {
			return batchContext.eventRecords.get(itemId)!;
		}

		let result: typeof eventTable.$inferSelect | null = null;

		if (itemId.includes('_inst_')) {
			const [masterId, rawIso] = itemId.split('_inst_');
			const decodedIso = decodeURIComponent(rawIso);

			// 1. Check for materialized exception
			const [exception] = await db
				.select()
				.from(eventTable)
				.where(
					and(
						eq(eventTable.recurringEventId, masterId),
						or(
							sql`${eventTable.originalStartTime}->>'dateTime' = ${rawIso}`,
							sql`${eventTable.originalStartTime}->>'dateTime' = ${decodedIso}`
						)
					)
				)
				.limit(1);

			if (exception) {
				result = exception;
			} else {
				// 2. Synthesize from master
				const master = batchContext?.eventRecords?.get(masterId) || (await db
					.select()
					.from(eventTable)
					.where(eq(eventTable.id, masterId)))[0];

				if (!master) return null;

				const targetDate = new Date(decodedIso);
				const durationMs = master.startDateTime && master.endDateTime
					? new Date(master.endDateTime).getTime() - new Date(master.startDateTime).getTime()
					: 3600000;

				const targetSignUpClosureDate =
					master.signUpMode === 'required'
						? computeOccurrenceSignUpClosureDate({
								masterStart: master.startDateTime,
								masterClosureDate: master.signUpClosureDate,
								signUpRecurrence: master.signUpRecurrence,
								occurrenceStart: targetDate,
								timeZone: master.startTimeZone
							})
						: master.signUpClosureDate;

				result = {
					...master,
					id: itemId,
					recurringEventId: master.id,
					isException: false,
					recurrence: null,
					signUpRecurrence: null,
					signUpClosureDate: targetSignUpClosureDate,
					startDateTime: targetDate,
					endDateTime: new Date(targetDate.getTime() + durationMs),
				} as typeof eventTable.$inferSelect;
			}
		} else {
			const [itemRow] = await db
				.select()
				.from(eventTable)
				.where(eq(eventTable.id, itemId));

			result = itemRow || null;
		}

		if (result && batchContext?.eventRecords) {
			batchContext.eventRecords.set(itemId, result);
		}
		return result;
	}

	/**
	 * For an event record that is a materialized recurrence exception, returns all candidate
	 * virtual instance IDs (e.g. `${masterId}_inst_${iso}`) that may have been previously used
	 * to track its sync state before materialization.
	 */
	public getVirtualCandidateKeys(itemRow: any): string[] {
		if (!itemRow?.recurringEventId) return [];
		const masterId = itemRow.recurringEventId;
		const keys = new Set<string>();

		if (itemRow.originalStartTime && typeof itemRow.originalStartTime === 'object' && 'dateTime' in itemRow.originalStartTime) {
			const dt = String((itemRow.originalStartTime as any).dateTime || '').trim();
			if (dt) {
				keys.add(`${masterId}_inst_${dt}`);
				try {
					const iso = new Date(dt).toISOString();
					keys.add(`${masterId}_inst_${iso}`);
				} catch { /* ignore */ }
				try {
					keys.add(`${masterId}_inst_${encodeURIComponent(dt)}`);
				} catch { /* ignore */ }
			}
		}

		if (itemRow.startDateTime) {
			try {
				const startIso = new Date(itemRow.startDateTime).toISOString();
				keys.add(`${masterId}_inst_${startIso}`);
			} catch { /* ignore */ }
		}

		return Array.from(keys);
	}

	/**
	 * Check if an event record represents a series master (has recurrence rule and is not an exception).
	 */
	public isSeriesMaster(event: any): boolean {
		if (!event) return false;
		if (event.isException || event.recurringEventId) return false;
		if (typeof event.id === 'string' && event.id.includes('_inst_')) return false;

		const hasRecurrenceArray = Array.isArray(event.recurrence) && event.recurrence.length > 0 && Boolean(event.recurrence[0]);
		const hasRecurrenceString = typeof event.recurrence === 'string' && event.recurrence.trim().length > 0;
		const hasSeriesId = Boolean(event.seriesId);

		return hasRecurrenceArray || hasRecurrenceString || hasSeriesId;
	}

	/**
	 * Determines whether an event should be synchronized to a target configuration based on the target's
	 * fine-grained filter settings (series exclusion, status, date window, tags, locations, event overrides)
	 * and provider constraints.
	 */
	public shouldSyncEventForConfig(
		event: any,
		config: SyncConfig,
		provider: SyncProvider,
		context?: {
			locationIds?: string[];
			tagIds?: string[];
			tagNames?: string[];
		}
	): boolean {
		if (!event) return false;

		const settings = (config.settings || {}) as Record<string, any>;

		// 1. Explicit Event Inclusion / Exclusion overrides
		const excludedEventIds = Array.isArray(settings.excludedEventIds)
			? settings.excludedEventIds
			: (typeof settings.excludedEventIds === 'string' && settings.excludedEventIds ? JSON.parse(settings.excludedEventIds) : []);
		const rootId = getSeriesRootId(event) || event.id;
		if (excludedEventIds.length > 0) {
			if (excludedEventIds.includes(event.id) || (rootId && excludedEventIds.includes(rootId))) {
				return false;
			}
		}

		const includedEventIds = Array.isArray(settings.includedEventIds)
			? settings.includedEventIds
			: (typeof settings.includedEventIds === 'string' && settings.includedEventIds ? JSON.parse(settings.includedEventIds) : []);
		if (includedEventIds.length > 0) {
			if (!includedEventIds.includes(event.id) && (!rootId || !includedEventIds.includes(rootId))) {
				return false;
			}
		}

		// 2. Event Series / Recurrence handling
		const isSeries = isSeriesItem(event);
		const isMaster = this.isSeriesMaster(event);
		const excludeSeries = settings.excludeSeries === true || settings.excludeSeries === 'true' || settings.syncSeriesMode === 'exclude';
		const seriesMode = settings.syncSeriesMode || (excludeSeries ? 'exclude' : 'all');
		const includeSingleEvents =
			settings.includeSingleEvents !== false &&
			settings.includeSingleEvents !== 'false' &&
			seriesMode !== 'series_only';
		const includeSeriesEvents =
			settings.includeSeriesEvents !== false &&
			settings.includeSeriesEvents !== 'false' &&
			!excludeSeries &&
			seriesMode !== 'exclude';

		if (!isSeries && !includeSingleEvents) {
			return false;
		}
		if (isSeries && !includeSeriesEvents) {
			return false;
		}
		if (seriesMode === 'master_only') {
			// Only allow master event, exclude virtual occurrences and materialized exceptions
			if (isSeries && !isMaster) {
				return false;
			}
		}

		// 3. Status & Visibility checks
		const excludeNonPublic = settings.excludeNonPublic !== undefined
			? (settings.excludeNonPublic === true || settings.excludeNonPublic === 'true')
			: true; // Default: exclude non-public
		if (excludeNonPublic && !event.isPublic) {
			return false;
		}

		const excludeTentative = settings.excludeTentative !== undefined
			? (settings.excludeTentative === true || settings.excludeTentative === 'true')
			: true; // Default: exclude tentative
		if (excludeTentative && event.status === 'tentative') {
			return false;
		}

		const excludeCancelled = settings.excludeCancelled !== undefined
			? (settings.excludeCancelled === true || settings.excludeCancelled === 'true')
			: true; // Default: exclude cancelled
		if (excludeCancelled && event.status === 'cancelled') {
			return false;
		}

		// 4. Date & Time Window checks
		const start = event.startDateTime ? new Date(event.startDateTime) : null;
		const end = event.endDateTime ? new Date(event.endDateTime) : start;
		const now = new Date();

		const rruleStr = isMaster
			? (Array.isArray(event.recurrence) && event.recurrence[0] && typeof event.recurrence[0] === 'string'
				? event.recurrence[0]
				: typeof event.recurrence === 'string' && event.recurrence.trim().length > 0
					? event.recurrence.trim()
					: null)
			: null;
		const exdates = Array.isArray(event.exdates) ? (event.exdates as string[]) : undefined;

		const excludePast = settings.excludePastEvents === true || settings.excludePastEvents === 'true';
		if (excludePast && end && end.getTime() < now.getTime()) {
			if (!rruleStr || !start) {
				return false;
			}
			const upcoming = expandRecurrenceFrom(rruleStr, start, end, now, 1, event.startTimeZone, exdates, true);
			if (upcoming.length === 0) {
				return false;
			}
		}

		const rangeMode = settings.rangeMode || 'all';
		if (rangeMode === 'rolling') {
			const lookAheadDays = settings.lookAheadDays !== undefined ? Number(settings.lookAheadDays) : 30;
			const lookPastDays = settings.lookPastDays !== undefined ? Number(settings.lookPastDays) : 0;
			const windowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - lookPastDays, 0, 0, 0, 0);
			const windowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + lookAheadDays, 23, 59, 59, 999);

			if (start && end) {
				if (end.getTime() < windowStart.getTime() || start.getTime() > windowEnd.getTime()) {
					if (!rruleStr || expandRecurrenceRange(rruleStr, start, end, windowStart, windowEnd, event.startTimeZone, exdates, true, 1).length === 0) {
						return false;
					}
				}
			}
		} else if (rangeMode === 'fixed') {
			const fixedStart = settings.startDate ? new Date(settings.startDate) : null;
			const fixedEnd = settings.endDate ? new Date(settings.endDate) : null;

			if (rruleStr && start && (fixedStart || fixedEnd)) {
				const masterMissesStart = Boolean(fixedStart && end && end.getTime() < fixedStart.getTime());
				const masterMissesEnd = Boolean(fixedEnd && start.getTime() > fixedEnd.getTime());
				if (masterMissesStart || masterMissesEnd) {
					let hasOccurrenceInRange = false;
					if (fixedStart && fixedEnd) {
						hasOccurrenceInRange = expandRecurrenceRange(rruleStr, start, end, fixedStart, fixedEnd, event.startTimeZone, exdates, true, 1).length > 0;
					} else if (fixedStart) {
						hasOccurrenceInRange = expandRecurrenceFrom(rruleStr, start, end, fixedStart, 1, event.startTimeZone, exdates, true).length > 0;
					} else if (fixedEnd) {
						hasOccurrenceInRange = expandRecurrenceRange(rruleStr, start, end, start, fixedEnd, event.startTimeZone, exdates, true, 1).length > 0;
					}
					if (!hasOccurrenceInRange) {
						return false;
					}
				}
			} else {
				if (fixedStart && start) {
					if (end && end.getTime() < fixedStart.getTime()) {
						return false;
					}
				}
				if (fixedEnd && end) {
					if (start && start.getTime() > fixedEnd.getTime()) {
						return false;
					}
				}
			}
		} else if (rangeMode === 'next_week' || rangeMode === 'this_week' || rangeMode === 'next_month' || rangeMode === 'this_month') {
			let calRange: { start: Date; end: Date } | null = null;
			if (rangeMode === 'next_week') calRange = getNextWeekRange(now);
			else if (rangeMode === 'this_week') calRange = getThisWeekRange(now);
			else if (rangeMode === 'next_month') calRange = getNextMonthRange(now);
			else if (rangeMode === 'this_month') calRange = getThisMonthRange(now);

			if (calRange && start && end) {
				if (end.getTime() < calRange.start.getTime() || start.getTime() > calRange.end.getTime()) {
					if (!rruleStr || expandRecurrenceRange(rruleStr, start, end, calRange.start, calRange.end, event.startTimeZone, exdates, true, 1).length === 0) {
						return false;
					}
				}
			}
		}

		// 5. Location / Venue filtering
		const includedLocs = Array.isArray(settings.includedLocationIds)
			? settings.includedLocationIds
			: (typeof settings.includedLocationIds === 'string' && settings.includedLocationIds ? JSON.parse(settings.includedLocationIds) : []);
		const excludedLocs = Array.isArray(settings.excludedLocationIds)
			? settings.excludedLocationIds
			: (typeof settings.excludedLocationIds === 'string' && settings.excludedLocationIds ? JSON.parse(settings.excludedLocationIds) : []);

		const eventLocIds: string[] = [];
		if (context?.locationIds && context.locationIds.length > 0) {
			eventLocIds.push(...context.locationIds);
		}
		if (event.locationId) eventLocIds.push(event.locationId);
		if (event.venueId) eventLocIds.push(event.venueId);
		if (event.location?.id) eventLocIds.push(event.location.id);
		if (event.venue?.id) eventLocIds.push(event.venue.id);
		if (Array.isArray(event.locationIds)) eventLocIds.push(...event.locationIds);

		if (excludedLocs.length > 0 && eventLocIds.some(id => excludedLocs.includes(id))) {
			return false;
		}
		if (includedLocs.length > 0 && !eventLocIds.some(id => includedLocs.includes(id))) {
			return false;
		}

		// 6. Tag filtering (case-insensitive match against tag IDs and tag names)
		const includedTags = Array.isArray(settings.includedTags)
			? settings.includedTags
			: (typeof settings.includedTags === 'string' && settings.includedTags ? JSON.parse(settings.includedTags) : []);
		const excludedTags = Array.isArray(settings.excludedTags)
			? settings.excludedTags
			: (typeof settings.excludedTags === 'string' && settings.excludedTags ? JSON.parse(settings.excludedTags) : []);

		const eventTagIdsOrNames: string[] = [];
		if (context?.tagIds) eventTagIdsOrNames.push(...context.tagIds);
		if (context?.tagNames) eventTagIdsOrNames.push(...context.tagNames);
		if (Array.isArray(event.tags)) {
			for (const t of event.tags) {
				if (typeof t === 'string') eventTagIdsOrNames.push(t);
				else if (t?.id) eventTagIdsOrNames.push(t.id);
				if (t?.name) eventTagIdsOrNames.push(t.name);
			}
		}
		if (Array.isArray(event.tagIds)) eventTagIdsOrNames.push(...event.tagIds);

		const eventTagLower = new Set(
			eventTagIdsOrNames.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
		);
		const excludedTagsLower = excludedTags.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean);
		const includedTagsLower = includedTags.map((t: any) => String(t).trim().toLowerCase()).filter(Boolean);

		if (excludedTagsLower.length > 0 && excludedTagsLower.some((t: string) => eventTagLower.has(t))) {
			return false;
		}
		if (includedTagsLower.length > 0 && !includedTagsLower.some((t: string) => eventTagLower.has(t))) {
			return false;
		}

		// 7. Provider-specific additional filtering (e.g. Berlin.de specific constraints)
		if (provider.shouldSyncEvent) {
			if (!provider.shouldSyncEvent(event)) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Determines whether an announcement should be synchronized to a target configuration
	 * based on entity-type toggles, status, visibility, location, and tag filters.
	 */
	public shouldSyncAnnouncementForConfig(
		announcement: any,
		config: SyncConfig,
		provider: SyncProvider,
		context?: {
			locationIds?: string[];
			tagIds?: string[];
			tagNames?: string[];
		}
	): boolean {
		if (!announcement || !provider.supportedEntityTypes.includes('announcement')) return false;
		const settings = (config.settings || {}) as Record<string, any>;

		if (settings.includeAnnouncements === false || settings.includeAnnouncements === 'false') {
			return false;
		}
		if (announcement.status !== 'active') {
			return false;
		}
		const excludeNonPublic = settings.excludeNonPublic !== undefined
			? (settings.excludeNonPublic === true || settings.excludeNonPublic === 'true')
			: true;
		if (excludeNonPublic && !announcement.isPublic) {
			return false;
		}

		const includedLocs = this.normalizeFilterList(settings.includedLocationIds);
		const excludedLocs = this.normalizeFilterList(settings.excludedLocationIds);
		const annLocIds: string[] = [];
		if (context?.locationIds) annLocIds.push(...context.locationIds);
		if (Array.isArray(announcement.locationIds)) annLocIds.push(...announcement.locationIds);

		if (excludedLocs.length > 0 && annLocIds.some((id) => excludedLocs.includes(id))) {
			return false;
		}
		if (includedLocs.length > 0 && !annLocIds.some((id) => includedLocs.includes(id))) {
			return false;
		}

		const includedTags = this.normalizeFilterList(settings.includedTags);
		const excludedTags = this.normalizeFilterList(settings.excludedTags);
		const annTags: string[] = [];
		if (context?.tagIds) annTags.push(...context.tagIds);
		if (context?.tagNames) annTags.push(...context.tagNames);
		if (Array.isArray(announcement.tags)) {
			for (const t of announcement.tags) {
				if (typeof t === 'string') annTags.push(t);
				else {
					if (t?.id) annTags.push(t.id);
					if (t?.name) annTags.push(t.name);
				}
			}
		}
		if (Array.isArray(announcement.tagIds)) annTags.push(...announcement.tagIds);

		const annTagLower = new Set(annTags.map((t) => String(t).trim().toLowerCase()).filter(Boolean));
		const excludedTagsLower = excludedTags.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
		const includedTagsLower = includedTags.map((t) => String(t).trim().toLowerCase()).filter(Boolean);

		if (excludedTagsLower.length > 0 && excludedTagsLower.some((t) => annTagLower.has(t))) {
			return false;
		}
		if (includedTagsLower.length > 0 && !includedTagsLower.some((t) => annTagLower.has(t))) {
			return false;
		}

		return true;
	}

	private hasLocationOrTagFilters(config: SyncConfig): { hasLocationFilters: boolean; hasTagFilters: boolean } {
		const s = (config.settings || {}) as Record<string, any>;
		const hasLocationFilters =
			this.normalizeFilterList(s.includedLocationIds).length > 0 ||
			this.normalizeFilterList(s.excludedLocationIds).length > 0;
		const hasTagFilters =
			this.normalizeFilterList(s.includedTags).length > 0 ||
			this.normalizeFilterList(s.excludedTags).length > 0;
		return { hasLocationFilters, hasTagFilters };
	}

	private async getEntityFilterContext(
		entityType: 'event' | 'announcement',
		itemId: string,
		masterId?: string | null,
		batchContext?: SyncBatchContext,
		config?: SyncConfig
	): Promise<{ locationIds: string[]; tagIds: string[]; tagNames: string[] } | undefined> {
		if (config) {
			const { hasLocationFilters, hasTagFilters } = this.hasLocationOrTagFilters(config);
			if (!hasLocationFilters && !hasTagFilters) return undefined;
		}

		const directId = itemId.includes('_inst_') ? itemId.split('_inst_')[0] : itemId;
		const cacheKey = `${entityType}:${directId}:${masterId || ''}`;
		const cached = batchContext?.filterContexts?.get(cacheKey);
		if (cached) return cached;

		const locationIds = new Set<string>();
		const tagIds = new Set<string>();
		const tagNames = new Set<string>();

		const lookupIds = masterId && masterId !== directId ? [directId, masterId] : [directId];

		try {
			const locRows = entityType === 'event'
				? await db
					.select({ locationId: eventLocationTable.locationId })
					.from(eventLocationTable)
					.where(inArray(eventLocationTable.eventId, lookupIds))
				: await db
					.select({ locationId: announcementLocation.locationId })
					.from(announcementLocation)
					.where(inArray(announcementLocation.announcementId, lookupIds));

			if (Array.isArray(locRows)) {
				for (const row of locRows) {
					if (row?.locationId) locationIds.add(row.locationId);
				}
			}
		} catch {
			// Ignore in partial test mocks
		}

		try {
			const tagRows = entityType === 'event'
				? await db
					.select({ tagId: eventTag.tagId, tagName: tagTable.name })
					.from(eventTag)
					.innerJoin(tagTable, eq(eventTag.tagId, tagTable.id))
					.where(inArray(eventTag.eventId, lookupIds))
				: await db
					.select({ tagId: announcementTag.tagId, tagName: tagTable.name })
					.from(announcementTag)
					.innerJoin(tagTable, eq(announcementTag.tagId, tagTable.id))
					.where(inArray(announcementTag.announcementId, lookupIds));

			if (Array.isArray(tagRows)) {
				for (const row of tagRows) {
					if (row?.tagId) tagIds.add(row.tagId);
					if (row?.tagName) tagNames.add(row.tagName);
				}
			}
		} catch {
			// Ignore in partial test mocks
		}

		const result = {
			locationIds: Array.from(locationIds),
			tagIds: Array.from(tagIds),
			tagNames: Array.from(tagNames)
		};
		batchContext?.filterContexts?.set(cacheKey, result);
		return result;
	}

	/**
	 * For a series master event, expand its occurrences (master + virtual occurrences + materialized exceptions)
	 * for providers that do not natively support recurrence rules (like WP The Events Calendar).
	 */
	public async getMasterOccurrenceIds(
		master: typeof eventTable.$inferSelect,
		options?: { windowPastDays?: number; excludeNonPublic?: boolean; excludeTentative?: boolean }
	): Promise<string[]> {
		const excludeNonPublic = options?.excludeNonPublic ?? true;
		const excludeTentative = options?.excludeTentative ?? false;
		const isMasterEligible =
			master.status !== 'cancelled' &&
			(!excludeNonPublic || master.isPublic !== false) &&
			(!excludeTentative || master.status !== 'tentative');

		let rruleStr: string | null = null;
		const rec = master.recurrence as unknown;
		if (Array.isArray(rec) && rec[0] && typeof rec[0] === 'string') {
			rruleStr = rec[0];
		} else if (typeof rec === 'string' && rec.trim().length > 0) {
			rruleStr = rec;
		} else if (master.seriesId) {
			const [series] = await db
				.select()
				.from(recurringSeries)
				.where(eq(recurringSeries.id, master.seriesId));
			if (series?.rrule) rruleStr = series.rrule;
		}

		if (!rruleStr || !master.startDateTime) {
			return isMasterEligible ? [master.id] : [];
		}

		const exdates = Array.isArray(master.exdates) ? master.exdates as string[] : [];
		const instances = expandRecurrence(rruleStr, new Date(master.startDateTime), master.endDateTime ? new Date(master.endDateTime) : null, 50, true, master.startTimeZone, exdates);

		const exceptions = await db
			.select({
				id: eventTable.id,
				originalStartTime: eventTable.originalStartTime,
				status: eventTable.status,
				isPublic: eventTable.isPublic
			})
			.from(eventTable)
			.where(eq(eventTable.recurringEventId, master.id));

		const exceptionMap = new Map<string, typeof exceptions[0]>();
		for (const ex of exceptions) {
			if (ex.originalStartTime && typeof ex.originalStartTime === 'object' && 'dateTime' in (ex.originalStartTime as any)) {
				const iso = (ex.originalStartTime as any).dateTime;
				exceptionMap.set(iso, ex);
				try {
					exceptionMap.set(new Date(iso).toISOString(), ex);
				} catch { /* ignore */ }
			}
		}

		const occurrenceIds: string[] = [];
		const windowPastDays = options?.windowPastDays ?? 14;
		const cutoff = windowPastDays > 0 ? new Date(Date.now() - windowPastDays * 24 * 60 * 60 * 1000) : null;

		// Occurrence #0: Master event itself
		if (isMasterEligible) {
			if (!cutoff || !master.startDateTime || new Date(master.startDateTime) >= cutoff) {
				occurrenceIds.push(master.id);
			}
		}

		// Subsequent occurrences
		for (const inst of instances) {
			if (cutoff && inst.date < cutoff) {
				continue;
			}
			const instIso = inst.date.toISOString();
			const ex = exceptionMap.get(instIso);
			if (ex) {
				const isExEligible =
					ex.status !== 'cancelled' &&
					(!excludeNonPublic || ex.isPublic !== false) &&
					(!excludeTentative || ex.status !== 'tentative');
				if (isExEligible) {
					occurrenceIds.push(ex.id);
				}
			} else if (isMasterEligible) {
				occurrenceIds.push(`${master.id}_inst_${instIso}`);
			}
		}

		return occurrenceIds;
	}

	/**
	 * Sync events for a specific configuration
	 * Handles bidirectional sync (pull from provider, push local changes)
	 */
	async syncEvents(configId: string): Promise<SyncResult> {
		const startRes = await this.startBulkSync(configId);
		let done = startRes.done;
		let lastBatchRes: any = null;

		while (!done) {
			lastBatchRes = await this.processBulkSyncBatch(configId, startRes.operationId, 25);
			done = lastBatchRes.done;
		}

		return {
			success: (lastBatchRes?.errors?.length || 0) === 0,
			pulled: startRes.pulled,
			pushed: lastBatchRes?.pushed || 0,
			errors: lastBatchRes?.errors || []
		};
	}

	/**
	 * Start a bulk sync process for a configuration.
	 * Executes pull if applicable, compiles the full queue of eligible events (handling series and instances)
	 * and announcements, and creates the operation record for chunked batch execution.
	 */
	async startBulkSync(configId: string): Promise<{ operationId: string; total: number; pulled: number; done: boolean }> {
		const [configRow] = await db
			.select()
			.from(syncConfigTable)
			.where(and(eq(syncConfigTable.id, configId), eq(syncConfigTable.enabled, true)));

		if (!configRow) {
			console.error(`[SyncService] Sync config not found or disabled: ${configId}`);
			throw new Error(`Sync config not found or disabled: ${configId}`);
		}

		const config = this.rowToConfig(configRow);
		const provider = await this.getProviderInstance(config);

		// Validate calendar access for providers like Microsoft Calendar to avoid silent fallbacks or syncing to unintended calendars
		if (typeof provider.validateCalendarAccess === 'function') {
			try {
				await provider.validateCalendarAccess();
			} catch (valErr: any) {
				console.error(`[SyncService] Calendar validation failed for config ${configId}:`, valErr);
				await db.insert(syncOperationTable).values({
					syncConfigId: configId,
					operation: config.direction === 'pull' ? 'pull' : 'push',
					status: 'failed',
					entityType: 'event',
					startedAt: new Date(),
					completedAt: new Date(),
					error: valErr.message || String(valErr),
					results: { total: 0, processed: 0, pushed: 0, pulled: 0, errors: [{ message: valErr.message || String(valErr) }] }
				});
				throw valErr;
			}
		}

		let pulled = 0;
		const errors: any[] = [];

		// Pull events from provider if applicable
		if (config.direction === 'pull' || config.direction === 'bidirectional') {
			try {
				const pullResult = await this.pullFromProvider(config, provider);
				pulled = pullResult.pulled;
				errors.push(...pullResult.errors);
			} catch (e: any) {
				console.error(`[SyncService] Pull operation failed:`, e);
				errors.push({ message: `Pull failed: ${e.message}` });
			}
		}

		// If direction is pull-only, no push is needed
		if (config.direction === 'pull') {
			const [op] = await db.insert(syncOperationTable).values({
				syncConfigId: configId,
				operation: 'pull',
				status: errors.length > 0 ? 'failed' : 'completed',
				entityType: 'event',
				startedAt: new Date(),
				completedAt: new Date(),
				error: errors.length > 0 ? JSON.stringify(errors) : null,
				results: { total: 0, processed: 0, pushed: 0, pulled, errors }
			}).returning({ id: syncOperationTable.id });

			await db.update(syncConfigTable).set({
				lastSyncAt: new Date(),
				nextSyncAt: this.calculateNextSync(config)
			}).where(eq(syncConfigTable.id, configId));

			return { operationId: op.id, total: 0, pulled, done: true };
		}

		// Fetch existing mappings for this config
		const existingMappings = await db
			.select()
			.from(syncMappingTable)
			.where(eq(syncMappingTable.syncConfigId, config.id));

		const eventMappingMap = new Map<string, typeof syncMappingTable.$inferSelect>();
		const announcementMappingMap = new Map<string, typeof syncMappingTable.$inferSelect>();
		for (const m of existingMappings) {
			if (m.eventId) eventMappingMap.set(m.eventId, m);
			if (m.announcementId) announcementMappingMap.set(m.announcementId, m);
		}

		type SyncQueueItem = {
			id: string;
			entityType: 'event' | 'announcement';
			action: 'sync' | 'unpublish';
			mappingId?: string;
			externalId?: string;
		};

		const itemsToSync: SyncQueueItem[] = [];

		// 1. Process Events (if provider supports events)
		const processedEventIds = new Set<string>();
		if (provider.supportedEntityTypes.includes('event')) {
			const allEventsWithCampaign = await db
				.select({
					event: eventTable,
					campaign: campaignTable
				})
				.from(eventTable)
				.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id));

			// Detect instances needing master event campaign (healing bit rot)
			const instancesNeedingMaster = allEventsWithCampaign.filter((r) => !r.campaign && (r.event.recurringEventId || r.event.seriesId));

			const masterCampaignMap = new Map<string, typeof campaignTable.$inferSelect>();
			const seriesCampaignMap = new Map<string, typeof campaignTable.$inferSelect>();

			if (instancesNeedingMaster.length > 0) {
				const masterIds = Array.from(new Set(instancesNeedingMaster.map((r) => r.event.recurringEventId).filter(Boolean) as string[]));
				const seriesIds = Array.from(new Set(instancesNeedingMaster.map((r) => r.event.seriesId).filter(Boolean) as string[]));

				if (masterIds.length > 0) {
					const masterEvents = await db
						.select({
							event: eventTable,
							campaign: campaignTable
						})
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(inArray(eventTable.id, masterIds));

					for (const m of masterEvents) {
						if (m.campaign) masterCampaignMap.set(m.event.id, m.campaign);
					}
				}

				if (seriesIds.length > 0) {
					const seriesMasterEvents = await db
						.select({
							event: eventTable,
							campaign: campaignTable
						})
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(and(inArray(eventTable.seriesId, seriesIds), isNull(eventTable.recurringEventId)));

					for (const sm of seriesMasterEvents) {
						if (sm.campaign && sm.event.seriesId) {
							seriesCampaignMap.set(sm.event.seriesId, sm.campaign);
						}
					}
				}
			}

			const hasLocationFilters = Boolean(
				(config.settings?.includedLocationIds && (Array.isArray(config.settings.includedLocationIds) ? config.settings.includedLocationIds.length > 0 : Boolean(config.settings.includedLocationIds))) ||
				(config.settings?.excludedLocationIds && (Array.isArray(config.settings.excludedLocationIds) ? config.settings.excludedLocationIds.length > 0 : Boolean(config.settings.excludedLocationIds)))
			);
			const hasTagFilters = Boolean(
				(config.settings?.includedTags && (Array.isArray(config.settings.includedTags) ? config.settings.includedTags.length > 0 : Boolean(config.settings.includedTags))) ||
				(config.settings?.excludedTags && (Array.isArray(config.settings.excludedTags) ? config.settings.excludedTags.length > 0 : Boolean(config.settings.excludedTags)))
			);

			const eventLocationsMap = new Map<string, string[]>();
			if (hasLocationFilters) {
				try {
					const rows = await db
						.select({ eventId: eventLocationTable.eventId, locationId: eventLocationTable.locationId })
						.from(eventLocationTable);
					if (Array.isArray(rows)) {
						for (const row of rows) {
							if (row && row.eventId) {
								if (!eventLocationsMap.has(row.eventId)) eventLocationsMap.set(row.eventId, []);
								eventLocationsMap.get(row.eventId)!.push(row.locationId);
							}
						}
					}
				} catch {
					// Ignore if not present
				}
			}

			const eventTagsMap = new Map<string, string[]>();
			const eventTagNamesMap = new Map<string, string[]>();
			if (hasTagFilters) {
				try {
					const joinQuery = db
						.select({ eventId: eventTag.eventId, tagId: eventTag.tagId, tagName: tagTable.name })
						.from(eventTag);
					const rows = typeof (joinQuery as any).innerJoin === 'function'
						? await (joinQuery as any).innerJoin(tagTable, eq(eventTag.tagId, tagTable.id))
						: await db.select({ eventId: eventTag.eventId, tagId: eventTag.tagId }).from(eventTag);
					if (Array.isArray(rows)) {
						for (const row of rows) {
							if (row && row.eventId) {
								if (!eventTagsMap.has(row.eventId)) eventTagsMap.set(row.eventId, []);
								if (row.tagId) eventTagsMap.get(row.eventId)!.push(row.tagId);
								if (row.tagName) {
									if (!eventTagNamesMap.has(row.eventId)) eventTagNamesMap.set(row.eventId, []);
									eventTagNamesMap.get(row.eventId)!.push(row.tagName);
								}
							}
						}
					}
				} catch {
					// Ignore if not present
				}
			}

			for (const r of allEventsWithCampaign) {
				processedEventIds.add(r.event.id);
				let eventCampaign = r.campaign;

				// Heal instance bit rot if missing campaignId
				if (!eventCampaign) {
					if (r.event.recurringEventId && masterCampaignMap.has(r.event.recurringEventId)) {
						eventCampaign = masterCampaignMap.get(r.event.recurringEventId)!;
						await db.update(eventTable).set({ campaignId: eventCampaign.id }).where(eq(eventTable.id, r.event.id));
					} else if (r.event.seriesId && seriesCampaignMap.has(r.event.seriesId)) {
						eventCampaign = seriesCampaignMap.get(r.event.seriesId)!;
						await db.update(eventTable).set({ campaignId: eventCampaign.id }).where(eq(eventTable.id, r.event.id));
					}
				}

				const syncIds = getCampaignTargetIds(eventCampaign?.content);
				let shouldBeSynced = syncIds.includes(config.id);

				const masterId = r.event.recurringEventId || r.event.id;
				const filterContext = {
					locationIds: eventLocationsMap.get(r.event.id) || (masterId ? eventLocationsMap.get(masterId) : []) || [],
					tagIds: eventTagsMap.get(r.event.id) || (masterId ? eventTagsMap.get(masterId) : []) || [],
					tagNames: eventTagNamesMap.get(r.event.id) || (masterId ? eventTagNamesMap.get(masterId) : []) || []
				};

				if (shouldBeSynced) {
					shouldBeSynced = this.shouldSyncEventForConfig(r.event, config, provider, filterContext);
				}

				const excludeSeries = config.settings?.excludeSeries === true || config.settings?.excludeSeries === 'true' || config.settings?.syncSeriesMode === 'exclude';
				const syncSeriesMode = config.settings?.syncSeriesMode || (excludeSeries ? 'exclude' : 'all');

				if (provider.supportsNativeRecurrence !== true && this.isSeriesMaster(r.event)) {
					const occIds = await this.getMasterOccurrenceIds(r.event, {
						excludeNonPublic: config.settings?.excludeNonPublic !== false && config.settings?.excludeNonPublic !== 'false',
						excludeTentative: config.settings?.excludeTentative !== false && config.settings?.excludeTentative !== 'false'
					});
					for (const occId of occIds) {
						processedEventIds.add(occId);
						const itemSyncState = getItemSyncState(eventCampaign?.content, occId, config.id);
						const existingExternalId = itemSyncState?.externalId;

						// If series are excluded or master_only, occurrences must NOT be synced!
						if (shouldBeSynced && !excludeSeries && syncSeriesMode !== 'master_only') {
							let priority = 2; // Default: brand new / unsynced
							if (existingExternalId) {
								const lastSyncedAt = itemSyncState?.lastSyncedAt ? new Date(itemSyncState.lastSyncedAt) : null;
								const isModified = r.event.updatedAt && lastSyncedAt && new Date(r.event.updatedAt) > lastSyncedAt;
								priority = isModified ? 3 : 4;
							}
							itemsToSync.push({ id: occId, entityType: 'event', action: 'sync', _priority: priority } as any);
						} else if (existingExternalId) {
							itemsToSync.push({
								id: occId,
								entityType: 'event',
								action: 'unpublish',
								externalId: existingExternalId,
								_priority: 1
							} as any);
						}
					}

					// If syncSeriesMode === 'master_only', sync the master event itself as a single item!
					if (shouldBeSynced && syncSeriesMode === 'master_only') {
						const existingMapping = eventMappingMap.get(r.event.id);
						const itemSyncState = getItemSyncState(eventCampaign?.content, r.event.id, config.id);
						const existingExternalId = itemSyncState?.externalId || existingMapping?.externalId;

						let priority = 2;
						if (existingExternalId) {
							const lastSyncedAt = itemSyncState?.lastSyncedAt
								? new Date(itemSyncState.lastSyncedAt)
								: existingMapping?.lastSyncedAt ? new Date(existingMapping.lastSyncedAt) : null;
							const isModified = r.event.updatedAt && lastSyncedAt && new Date(r.event.updatedAt) > lastSyncedAt;
							priority = isModified ? 3 : 4;
						}
						itemsToSync.push({
							id: r.event.id,
							entityType: 'event',
							action: 'sync',
							mappingId: existingMapping?.id,
							externalId: existingExternalId,
							_priority: priority
						} as any);
					}

					// Also check for previously synced occurrences in campaign content that are no longer active
					if (eventCampaign?.content) {
						const cItems = (eventCampaign.content as CampaignContent).items || {};
						const masterExceptions = await db
							.select({ id: eventTable.id })
							.from(eventTable)
							.where(eq(eventTable.recurringEventId, r.event.id));
						const masterExceptionIds = new Set(masterExceptions.map((e) => e.id));

						for (const k of Object.keys(cItems)) {
							const isMasterOccurrence = k.startsWith(`${r.event.id}_inst_`) || k === r.event.id || masterExceptionIds.has(k);
							if (isMasterOccurrence && !occIds.includes(k)) {
								const syncEntry = cItems[k]?.syncs?.[config.id];
								if (syncEntry?.externalId) {
									itemsToSync.push({
										id: k,
										entityType: 'event',
										action: 'unpublish',
										externalId: syncEntry.externalId,
										_priority: 1
									} as any);
								}
							}
						}
					}
					continue;
				}

				// If it's an exception of a master event and was already queued, don't duplicate it
				if (provider.supportsNativeRecurrence !== true && r.event.recurringEventId && itemsToSync.some((item) => item.id === r.event.id)) {
					continue;
				}

				// Unpublish any stale virtual occurrences if recurrence was removed from this event
				if (provider.supportsNativeRecurrence !== true && !r.event.recurringEventId && eventCampaign?.content) {
					const cItems = (eventCampaign.content as CampaignContent).items || {};
					for (const k of Object.keys(cItems)) {
						if (k.startsWith(`${r.event.id}_inst_`)) {
							const syncEntry = cItems[k]?.syncs?.[config.id];
							if (syncEntry?.externalId) {
								itemsToSync.push({
									id: k,
									entityType: 'event',
									action: 'unpublish',
									externalId: syncEntry.externalId,
									_priority: 1
								} as any);
							}
						}
					}
				}

				const existingMapping = eventMappingMap.get(r.event.id);
				const itemSyncState = getItemSyncState(eventCampaign?.content, r.event.id, config.id);
				const existingExternalId = itemSyncState?.externalId || existingMapping?.externalId;

				if (shouldBeSynced) {
					let priority = 2; // Default: brand new / unsynced
					if (existingExternalId) {
						const lastSyncedAt = itemSyncState?.lastSyncedAt
							? new Date(itemSyncState.lastSyncedAt)
							: existingMapping?.lastSyncedAt ? new Date(existingMapping.lastSyncedAt) : null;

						const isModified = r.event.updatedAt && lastSyncedAt && new Date(r.event.updatedAt) > lastSyncedAt;
						priority = isModified ? 3 : 4;
					}
					itemsToSync.push({
						id: r.event.id,
						entityType: 'event',
						action: 'sync',
						_priority: priority,
						_isException: Boolean(r.event.recurringEventId) ? 1 : 0
					} as any);
				} else if (existingExternalId) {
					itemsToSync.push({
						id: r.event.id,
						entityType: 'event',
						action: 'unpublish',
						mappingId: existingMapping?.id,
						externalId: existingExternalId,
						_priority: 1
					} as any);
				}
			}
		}

		// Handle orphan event mappings (where event was deleted from DB)
		for (const [eventId, mapping] of eventMappingMap.entries()) {
			if (!processedEventIds.has(eventId)) {
				itemsToSync.push({
					id: eventId,
					entityType: 'event',
					action: 'unpublish',
					mappingId: mapping.id,
					externalId: mapping.externalId,
					_priority: 1
				} as any);
			}
		}

		// 2. Process Announcements (if provider supports announcements)
		const processedAnnouncementIds = new Set<string>();
		if (provider.supportedEntityTypes.includes('announcement')) {
			const allAnnouncementsWithCampaign = await db
				.select({
					announcement: announcementTable,
					campaign: campaignTable
				})
				.from(announcementTable)
				.leftJoin(campaignTable, eq(announcementTable.campaignId, campaignTable.id));

			const { hasLocationFilters: hasAnnLocationFilters, hasTagFilters: hasAnnTagFilters } =
				this.hasLocationOrTagFilters(config);
			const annLocationsMap = new Map<string, string[]>();
			const annTagIdsMap = new Map<string, string[]>();
			const annTagNamesMap = new Map<string, string[]>();

			if (hasAnnLocationFilters) {
				try {
					const rows = await db
						.select({ announcementId: announcementLocation.announcementId, locationId: announcementLocation.locationId })
						.from(announcementLocation);
					if (Array.isArray(rows)) {
						for (const row of rows) {
							if (row?.announcementId && row.locationId) {
								if (!annLocationsMap.has(row.announcementId)) annLocationsMap.set(row.announcementId, []);
								annLocationsMap.get(row.announcementId)!.push(row.locationId);
							}
						}
					}
				} catch {
					// Ignore if not present
				}
			}

			if (hasAnnTagFilters) {
				try {
					const joinQuery = db
						.select({ announcementId: announcementTag.announcementId, tagId: announcementTag.tagId, tagName: tagTable.name })
						.from(announcementTag);
					const rows = typeof (joinQuery as any).innerJoin === 'function'
						? await (joinQuery as any).innerJoin(tagTable, eq(announcementTag.tagId, tagTable.id))
						: await db.select({ announcementId: announcementTag.announcementId, tagId: announcementTag.tagId }).from(announcementTag);
					if (Array.isArray(rows)) {
						for (const row of rows) {
							if (row?.announcementId) {
								if (!annTagIdsMap.has(row.announcementId)) annTagIdsMap.set(row.announcementId, []);
								if (row.tagId) annTagIdsMap.get(row.announcementId)!.push(row.tagId);
								if (row.tagName) {
									if (!annTagNamesMap.has(row.announcementId)) annTagNamesMap.set(row.announcementId, []);
									annTagNamesMap.get(row.announcementId)!.push(row.tagName);
								}
							}
						}
					}
				} catch {
					// Ignore if not present
				}
			}

			for (const r of allAnnouncementsWithCampaign) {
				processedAnnouncementIds.add(r.announcement.id);
				const syncIds = getCampaignTargetIds(r.campaign?.content);
				let shouldBeSynced = syncIds.includes(config.id);
				if (shouldBeSynced) {
					const annFilterContext = (hasAnnLocationFilters || hasAnnTagFilters)
						? {
							locationIds: annLocationsMap.get(r.announcement.id) || [],
							tagIds: annTagIdsMap.get(r.announcement.id) || [],
							tagNames: annTagNamesMap.get(r.announcement.id) || []
						}
						: undefined;
					shouldBeSynced = this.shouldSyncAnnouncementForConfig(r.announcement, config, provider, annFilterContext);
				}

				const existingMapping = announcementMappingMap.get(r.announcement.id);
				const itemSyncState = getItemSyncState(r.campaign?.content, r.announcement.id, config.id);
				const existingExternalId = itemSyncState?.externalId || existingMapping?.externalId;

				if (shouldBeSynced) {
					let priority = 2; // Default: brand new / unsynced
					if (existingExternalId) {
						const lastSyncedAt = itemSyncState?.lastSyncedAt
							? new Date(itemSyncState.lastSyncedAt)
							: existingMapping?.lastSyncedAt ? new Date(existingMapping.lastSyncedAt) : null;

						const isModified = r.announcement.updatedAt && lastSyncedAt && new Date(r.announcement.updatedAt) > lastSyncedAt;
						priority = isModified ? 3 : 4;
					}
					itemsToSync.push({ id: r.announcement.id, entityType: 'announcement', action: 'sync', _priority: priority } as any);
				} else if (existingExternalId) {
					itemsToSync.push({
						id: r.announcement.id,
						entityType: 'announcement',
						action: 'unpublish',
						mappingId: existingMapping?.id,
						externalId: existingExternalId,
						_priority: 1
					} as any);
				}
			}
		}

		// Handle orphan announcement mappings or stale announcement mappings on non-announcement providers
		for (const [announcementId, mapping] of announcementMappingMap.entries()) {
			if (!processedAnnouncementIds.has(announcementId)) {
				itemsToSync.push({
					id: announcementId,
					entityType: 'announcement',
					action: 'unpublish',
					mappingId: mapping.id,
					externalId: mapping.externalId,
					_priority: 1
				} as any);
			}
		}

		// Sort items by priority: unpublish (1) -> unsynced (2) -> modified (3) -> already synced (4)
		// Within the same priority, process series masters/regular events before exceptions
		itemsToSync.sort((a, b) => {
			const pDiff = ((a as any)._priority ?? 2) - ((b as any)._priority ?? 2);
			if (pDiff !== 0) return pDiff;
			return ((a as any)._isException ?? 0) - ((b as any)._isException ?? 0);
		});
		for (const item of itemsToSync) {
			delete (item as any)._priority;
			delete (item as any)._isException;
		}

		// If queue is empty, finish immediately
		if (itemsToSync.length === 0) {
			const [op] = await db.insert(syncOperationTable).values({
				syncConfigId: configId,
				operation: 'push',
				status: 'completed',
				entityType: 'event',
				startedAt: new Date(),
				completedAt: new Date(),
				results: { total: 0, processed: 0, pushed: 0, pulled, errors }
			}).returning({ id: syncOperationTable.id });

			await db.update(syncConfigTable).set({
				lastSyncAt: new Date(),
				nextSyncAt: this.calculateNextSync(config)
			}).where(eq(syncConfigTable.id, configId));

			return { operationId: op.id, total: 0, pulled, done: true };
		}

		// Create operation record with queue for chunked batch execution
		const [operationRow] = await db.insert(syncOperationTable).values({
			syncConfigId: configId,
			operation: 'push',
			status: 'pending',
			entityType: 'event',
			startedAt: new Date(),
			results: {
				total: itemsToSync.length,
				processed: 0,
				pushed: 0,
				pulled,
				errors,
				itemsToSync
			}
		}).returning({ id: syncOperationTable.id });

		return {
			operationId: operationRow.id,
			total: itemsToSync.length,
			pulled,
			done: false
		};
	}

	/**
	 * Process a batch of items for an ongoing bulk sync operation.
	 * Runs within safe serverless execution limits (e.g. 10 items per batch).
	 */
	async processBulkSyncBatch(
		configId: string,
		operationId: string,
		batchSize = 10
	): Promise<{ done: boolean; processed: number; total: number; pushed: number; errors: any[] }> {
		const [opRow] = await db
			.select()
			.from(syncOperationTable)
			.where(eq(syncOperationTable.id, operationId));

		if (!opRow) {
			throw new Error(`Sync operation not found: ${operationId}`);
		}

		const results = opRow.results as any || {};
		const itemsToSync = results.itemsToSync as any[] || [];
		const total = Number(results.total || itemsToSync.length);
		let processed = Number(results.processed || 0);
		let pushed = Number(results.pushed || 0);
		const pulled = Number(results.pulled || 0);
		const errors = results.errors as any[] || [];

		if (opRow.status === 'completed' || processed >= total) {
			return { done: true, processed: total, total, pushed, errors };
		}

		const [configRow] = await db
			.select()
			.from(syncConfigTable)
			.where(eq(syncConfigTable.id, configId));

		if (!configRow) {
			throw new Error(`Sync config not found: ${configId}`);
		}

		const config = this.rowToConfig(configRow);
		const provider = await this.getProviderInstance(config);

		const batch = itemsToSync.slice(processed, processed + batchSize);

		for (const item of batch) {
			try {
				if (item.action === 'unpublish') {
					if (item.externalId) {
						try {
							await provider.deleteEvent(item.externalId);
						} catch (delErr: any) {
							console.warn(`[BulkSync] Provider delete warning for ${item.externalId}:`, delErr);
						}
					}
					if (item.mappingId) {
						await db.delete(syncMappingTable).where(eq(syncMappingTable.id, item.mappingId));
					}
					// Also clean up from campaign
					let campaignId: string | null = null;
					if (item.entityType === 'event' && item.id.includes('_inst_')) {
						const [masterId] = item.id.split('_inst_');
						const [mRow] = await db.select({ campaignId: eventTable.campaignId }).from(eventTable).where(eq(eventTable.id, masterId));
						campaignId = mRow?.campaignId || null;
					} else {
						const table = item.entityType === 'event' ? eventTable : announcementTable;
						const [itemRow] = await db.select({ campaignId: table.campaignId }).from(table).where(eq(table.id, item.id));
						campaignId = itemRow?.campaignId || null;
					}

					const scrubbedCampaignIds: string[] = [];
					const scrubCampaignRecord = async (camp: typeof campaignTable.$inferSelect) => {
						if ((camp.content as any)?.version !== 1) return;
						const cContent = camp.content as CampaignContent;
						let changed = false;
						if (cContent.items?.[item.id]?.syncs?.[config.id]) {
							delete cContent.items[item.id].syncs[config.id];
							if (Object.keys(cContent.items[item.id].syncs).length === 0) {
								delete cContent.items[item.id];
							}
							changed = true;
						}
						if (item.externalId && cContent.externalIds?.[item.externalId]) {
							delete cContent.externalIds[item.externalId];
							changed = true;
						}
						if (cContent.externalIds) {
							for (const [extId, extMapping] of Object.entries(cContent.externalIds)) {
								if (extMapping?.itemId === item.id && extMapping?.configId === config.id) {
									delete cContent.externalIds[extId];
									changed = true;
								}
							}
						}
						if (!changed) return;
						if (isEmptyCampaignContent(cContent)) {
							await db.delete(campaignTable).where(eq(campaignTable.id, camp.id));
						} else {
							await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, camp.id));
							scrubbedCampaignIds.push(camp.id);
						}
					};

					if (campaignId) {
						const [camp] = await db.select().from(campaignTable).where(eq(campaignTable.id, campaignId));
						if (camp) await scrubCampaignRecord(camp);
					} else {
						const matchingCamps = await db
							.select()
							.from(campaignTable)
							.where(
								item.externalId
									? or(
											sql`(${campaignTable.content}->'items' ? ${item.id})`,
											sql`(${campaignTable.content}->'externalIds' ? ${item.externalId})`
										)
									: sql`(${campaignTable.content}->'items' ? ${item.id})`
							);
						for (const camp of matchingCamps) {
							await scrubCampaignRecord(camp);
						}
						if (scrubbedCampaignIds.length > 0) {
							await cleanupOrphanedCampaigns(scrubbedCampaignIds);
						}
					}
				} else if (item.action === 'sync') {
					await this.executeSyncItem(config, provider, item.id, item.entityType);
					pushed++;
				}
			} catch (err: any) {
				console.error(`[BulkSync] Failed to process ${item.entityType} ${item.id}:`, err);
				errors.push({ id: item.id, message: err.message || String(err) });
			}
		}

		processed += batch.length;
		const done = processed >= total;

		if (done) {
			await db.update(syncOperationTable).set({
				status: errors.length > 0 && pushed === 0 ? 'failed' : 'completed',
				completedAt: new Date(),
				error: errors.length > 0 ? JSON.stringify(errors) : null,
				results: {
					total,
					processed,
					pushed,
					pulled,
					errors,
					itemsToSync: [] // clear queue to minimize storage
				}
			}).where(eq(syncOperationTable.id, operationId));

			await db.update(syncConfigTable).set({
				lastSyncAt: new Date(),
				nextSyncAt: this.calculateNextSync(config)
			}).where(eq(syncConfigTable.id, configId));

			// Opportunistically prune old completed operations in the background
			this.pruneOldOperations().catch((err) =>
				console.error('[SyncService] Opportunistic pruneOldOperations failed:', err)
			);
		} else {
			await db.update(syncOperationTable).set({
				results: {
					total,
					processed,
					pushed,
					pulled,
					errors,
					itemsToSync
				}
			}).where(eq(syncOperationTable.id, operationId));
		}

		return { done, processed, total, pushed, errors };
	}

	/**
	 * Pull events from external provider and update local database
	 */
	private async pullFromProvider(
		config: SyncConfig,
		provider: SyncProvider
	): Promise<{ pulled: number; errors: SyncResult['errors'] }> {
		const result = { pulled: 0, errors: [] as SyncResult['errors'] };

		try {
			// Pull events using sync token if available
			const { events, nextSyncToken } = await provider.pullEvents(config.syncToken);

			for (const externalEvent of events) {
				try {
					await this.processExternalEvent(config, externalEvent);
					result.pulled++;
				} catch (error: any) {
					console.error(`[SyncService] Failed to process event ${externalEvent.externalId}:`, error);
					result.errors.push({
						externalId: externalEvent.externalId,
						message: `Failed to process event ${externalEvent.externalId}: ${error.message}`
					});
				}
			}

			// Store new sync token for incremental syncs
			if (nextSyncToken) {
				await db
					.update(syncConfigTable)
					.set({ syncToken: nextSyncToken })
					.where(eq(syncConfigTable.id, config.id));
			}
		} catch (error: any) {
			console.error(`[SyncService] Pull operation failed:`, error);
			console.error(`[SyncService] Error details:`, {
				message: error.message,
				code: error.code,
				status: error.status,
				stack: error.stack
			});
			result.errors.push({
				message: `Pull failed: ${error.message}${error.code ? ` (code: ${error.code})` : ''}${error.status ? ` (status: ${error.status})` : ''}`
			});
		}

		return result;
	}

	/**
	 * Record an item's sync state in its campaign content (creating campaign if missing).
	 */
	private async recordItemSyncInCampaign(
		event: typeof eventTable.$inferSelect,
		config: SyncConfig,
		externalId: string,
		etag?: string
	): Promise<void> {
		let campaignRow: typeof campaignTable.$inferSelect | undefined;
		if (event.campaignId) {
			const [camp] = await db.select().from(campaignTable).where(eq(campaignTable.id, event.campaignId));
			campaignRow = camp;
		}

		if (!campaignRow) {
			const initialContent: CampaignContent = {
				version: 1,
				targets: { [config.id]: { enabled: true } },
				items: {
					[event.id]: {
						entityType: 'event',
						syncs: {
							[config.id]: {
								status: 'idle',
								externalId,
								etag,
								lastSyncedAt: new Date().toISOString()
							}
						}
					}
				},
				externalIds: {
					[externalId]: {
						itemId: event.id,
						configId: config.id
					}
				}
			};

			const [newCamp] = await db.insert(campaignTable).values({
				name: event.summary || 'Campaign',
				userId: event.userId || config.userId,
				content: initialContent
			}).returning();

			await db.update(eventTable).set({ campaignId: newCamp.id }).where(eq(eventTable.id, event.id));
		} else {
			let content: CampaignContent = (campaignRow.content as any)?.version === 1
				? campaignRow.content as CampaignContent
				: createDefaultCampaignContent(getCampaignTargetIds(campaignRow.content));

			content.targets[config.id] = { enabled: true };
			if (!content.items) content.items = {};
			if (!content.items[event.id]) {
				content.items[event.id] = { entityType: 'event', syncs: {} };
			}
			content.items[event.id].syncs[config.id] = {
				status: 'idle',
				externalId,
				etag,
				lastSyncedAt: new Date().toISOString()
			};
			if (!content.externalIds) content.externalIds = {};
			content.externalIds[externalId] = {
				itemId: event.id,
				configId: config.id
			};

			await db.update(campaignTable).set({ content, updatedAt: new Date() }).where(eq(campaignTable.id, campaignRow.id));
		}
	}

	/**
	 * Process an external event from a provider (create or update local event)
	 */
	private async processExternalEvent(config: SyncConfig, externalEvent: ExternalEvent): Promise<void> {
		// First, check for mapping via campaign.content.externalIds, then legacy syncMappingTable
		const [campWithExtId] = await db
			.select()
			.from(campaignTable)
			.where(sql`(${campaignTable.content}->'externalIds' ? ${externalEvent.externalId})`);

		const [legacyMapping] = await db
			.select()
			.from(syncMappingTable)
			.where(
				and(
					eq(syncMappingTable.syncConfigId, config.id),
					eq(syncMappingTable.externalId, externalEvent.externalId)
				)
			);

		const mappedEventId = campWithExtId
			? (campWithExtId.content as any)?.externalIds?.[externalEvent.externalId]?.itemId
			: legacyMapping?.eventId;

		if (externalEvent.status === 'cancelled') {
			if (mappedEventId) {
				if (campWithExtId) {
					const [existingEvent] = await db
						.select({ id: eventTable.id })
						.from(eventTable)
						.where(eq(eventTable.id, mappedEventId));

					if (!existingEvent) {
						if (legacyMapping) {
							await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
						}
						if ((campWithExtId.content as any)?.version === 1) {
							const cContent = campWithExtId.content as CampaignContent;
							removeItemsFromCampaignContent(cContent, new Set([mappedEventId]));
							if (cContent.externalIds?.[externalEvent.externalId]) {
								delete cContent.externalIds[externalEvent.externalId];
							}
							if (isEmptyCampaignContent(cContent)) {
								await db.delete(campaignTable).where(eq(campaignTable.id, campWithExtId.id));
							} else {
								const deleted = await cleanupOrphanedCampaigns([campWithExtId.id]);
								if (deleted.length === 0) {
									await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, campWithExtId.id));
								}
							}
						}
						return;
					}
				}

				await db
					.update(eventTable)
					.set({ status: 'cancelled', updatedAt: new Date() })
					.where(eq(eventTable.id, mappedEventId));
				if (legacyMapping) {
					await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
				}
				if (campWithExtId && (campWithExtId.content as any)?.version === 1) {
					const cContent = campWithExtId.content as CampaignContent;
					if (cContent.items?.[mappedEventId]?.syncs?.[config.id]) {
						cContent.items[mappedEventId].syncs[config.id].status = 'idle';
						cContent.items[mappedEventId].syncs[config.id].lastSyncedAt = new Date().toISOString();
						if (cContent.externalIds) {
							cContent.externalIds[externalEvent.externalId] = {
								itemId: mappedEventId,
								configId: config.id
							};
						}
						await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, campWithExtId.id));
					}
				}
				await invalidateEvent(mappedEventId);
				await publishEventChange('update', [mappedEventId]);
			}
			return;
		}

		if (mappedEventId) {
			// Update existing event
			const [currentEvent] = await db
				.select()
				.from(eventTable)
				.where(eq(eventTable.id, mappedEventId));

			if (!currentEvent) {
				if (legacyMapping) {
					await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
				}
				if (campWithExtId && (campWithExtId.content as any)?.version === 1) {
					const cContent = campWithExtId.content as CampaignContent;
					removeItemsFromCampaignContent(cContent, new Set([mappedEventId]));
					if (cContent.externalIds?.[externalEvent.externalId]) {
						delete cContent.externalIds[externalEvent.externalId];
					}
					if (isEmptyCampaignContent(cContent)) {
						await db.delete(campaignTable).where(eq(campaignTable.id, campWithExtId.id));
					} else {
						const deleted = await cleanupOrphanedCampaigns([campWithExtId.id]);
						if (deleted.length === 0) {
							await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, campWithExtId.id));
						}
					}
				}
				return;
			}

			// Skip update if we just modified it locally (within last 30 seconds)
			const timeSinceUpdate = Date.now() - currentEvent.updatedAt.getTime();
			if (timeSinceUpdate < 30000) {
				if (legacyMapping) {
					await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
				}
				return;
			}

			const updateParts = await this.mapExternalToInternalWithContacts(externalEvent, config.userId);

			await db
				.update(eventTable)
				.set(updateParts)
				.where(eq(eventTable.id, mappedEventId));

			if (legacyMapping) {
				await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
			}

			if (campWithExtId && (campWithExtId.content as any)?.version === 1) {
				const cContent = campWithExtId.content as CampaignContent;
				if (cContent.items?.[mappedEventId]?.syncs?.[config.id]) {
					cContent.items[mappedEventId].syncs[config.id].etag = externalEvent.etag ?? undefined;
					cContent.items[mappedEventId].syncs[config.id].lastSyncedAt = new Date().toISOString();
					if (cContent.externalIds) {
						cContent.externalIds[externalEvent.externalId] = {
							itemId: mappedEventId,
							configId: config.id
						};
					}
					await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, campWithExtId.id));
				}
			}

			await invalidateEvent(mappedEventId);
			await publishEventChange('update', [mappedEventId]);

			// Update event contacts status
			if (externalEvent.attendees) {
				for (const attendee of externalEvent.attendees) {
					const [contactRecord] = await db.query.contact.findMany({
						where: (c, { eq, exists }) => exists(
							db.select().from(contactEmailTable)
								.where(and(
									eq(contactEmailTable.contactId, c.id),
									eq(contactEmailTable.value, attendee.email)
								))
						),
						limit: 1
					});

					if (contactRecord) {
						await db.insert(eventContactTable).values({
							eventId: mappedEventId,
							contactId: contactRecord.id,
							participationStatus: attendee.responseStatus || 'needsAction'
						}).onConflictDoUpdate({
							target: [eventContactTable.eventId, eventContactTable.contactId],
							set: { participationStatus: attendee.responseStatus || 'needsAction' }
						});
					}
				}
			}

		} else {
			// Check if this is an "echo" of an event we created/pushed
			const appEventId = externalEvent.metadata?.app_event_id;
			let identifiedInternalId: string | undefined = appEventId;

			// Support deterministic Google IDs (mp + dashless uuid)
			if (!identifiedInternalId && externalEvent.externalId.startsWith('mp')) {
				const dashless = externalEvent.externalId.substring(2);
				if (dashless.length === 32) {
					// Reconstruct UUID format
					identifiedInternalId = `${dashless.substring(0, 8)}-${dashless.substring(8, 12)}-${dashless.substring(12, 16)}-${dashless.substring(16, 20)}-${dashless.substring(20)}`;
					console.log(`[SyncService] Identified internal ID ${identifiedInternalId} from deterministic external ID ${externalEvent.externalId}`);
				}
			}

			if (identifiedInternalId) {
				const [existingEvent] = await db
					.select()
					.from(eventTable)
					.where(eq(eventTable.id, identifiedInternalId));

				if (existingEvent) {
					console.log(`[SyncService] Identified echo for event ${identifiedInternalId}. Healing/Updating campaign sync state.`);

					await this.recordItemSyncInCampaign(existingEvent, config, externalEvent.externalId, externalEvent.etag ?? undefined);
					return;
				} else {
					console.log(`[SyncService] Detected echo for deleted event ${identifiedInternalId}. Ignoring to prevent resurrection.`);
					return;
				}
			}

			// Before creating a new event, check if we already have a local event with similar properties
			const timeWindow = 2 * 60 * 1000; // 2 minutes
			let startTimeCheck = undefined;

			if (externalEvent.startDateTime) {
				const t = externalEvent.startDateTime.getTime();
				startTimeCheck = and(
					gte(eventTable.startDateTime, new Date(t - timeWindow)),
					lte(eventTable.startDateTime, new Date(t + timeWindow))
				);
			}

			const recentEvents = await db
				.select()
				.from(eventTable)
				.where(
					or(
						eq(eventTable.summary, externalEvent.summary),
						startTimeCheck
					)
				);

			for (const recentEvent of recentEvents) {
				let startTimesMatch = false;

				if (recentEvent.startDateTime && externalEvent.startDateTime) {
					const t1 = recentEvent.startDateTime.getTime();
					const t2 = externalEvent.startDateTime.getTime();
					startTimesMatch = Math.abs(t1 - t2) < 1000;
				}

				if (startTimesMatch) {
					console.log(`[SyncService] Fuzzy match found! healing campaign sync state for event ${recentEvent.id}`);
					await this.recordItemSyncInCampaign(recentEvent, config, externalEvent.externalId, externalEvent.etag ?? undefined);
					return; // Don't create duplicate
				}
			}

			// Create new event - no matching local event found
			const mappedFields = await this.mapExternalToInternalWithContacts(externalEvent, config.userId);
			const [newEvent] = await db.insert(eventTable).values({
				...mappedFields,
				createdAt: new Date(),
				summary: mappedFields.summary || externalEvent.summary || 'Untitled Event',
				userId: mappedFields.userId || config.userId,
				startDateTime: mappedFields.startDateTime || externalEvent.startDateTime || new Date()
			} as any).returning({ id: eventTable.id });

			const initialContent: CampaignContent = {
				version: 1,
				targets: { [config.id]: { enabled: true } },
				items: {
					[newEvent.id]: {
						entityType: 'event',
						syncs: {
							[config.id]: {
								status: 'idle',
								externalId: externalEvent.externalId,
								etag: externalEvent.etag ?? undefined,
								lastSyncedAt: new Date().toISOString()
							}
						}
					}
				},
				externalIds: {
					[externalEvent.externalId]: {
						itemId: newEvent.id,
						configId: config.id
					}
				}
			};

			const [newCamp] = await db.insert(campaignTable).values({
				name: mappedFields.summary || externalEvent.summary || 'Untitled Event',
				userId: mappedFields.userId || config.userId,
				content: initialContent
			}).returning();

			await db.update(eventTable).set({ campaignId: newCamp.id }).where(eq(eventTable.id, newEvent.id));

			// Generate assets for the new event
			await import('#lib/server/events/assets.js').then((m) => m.generateEventAssets(newEvent.id));

			await invalidateEvent(newEvent.id);
			await publishEventChange('create', [newEvent.id]);

			// Update event contacts associations and their status
			if (externalEvent.attendees) {
				for (const attendee of externalEvent.attendees) {
					const [contactRecord] = await db.query.contact.findMany({
						where: (c, { eq, exists }) => exists(
							db.select().from(contactEmailTable)
								.where(and(
									eq(contactEmailTable.contactId, c.id),
									eq(contactEmailTable.value, attendee.email)
								))
						),
						limit: 1
					});

					if (contactRecord) {
						await db.insert(eventContactTable).values({
							eventId: newEvent.id,
							contactId: contactRecord.id,
							participationStatus: attendee.responseStatus || 'needsAction'
						}).onConflictDoUpdate({
							target: [eventContactTable.eventId, eventContactTable.contactId],
							set: { participationStatus: attendee.responseStatus || 'needsAction' }
						});
					}
				}
			}
		}
	}

	public async handleWebhook(
		providerId: ProviderType,
		payload: any
	): Promise<{ configId: string; processed: boolean }> {
		const configIdsToSync = new Set<string>();

		if (providerId === 'google-calendar' && payload?.channelToken) {
			configIdsToSync.add(payload.channelToken);
		} else if (providerId === 'microsoft-calendar' && payload?.value && Array.isArray(payload.value)) {
			// Extract clientState from each notification
			for (const notification of payload.value) {
				if (notification.clientState) {
					configIdsToSync.add(notification.clientState);
				}
			}
		}

		if (configIdsToSync.size > 0) {
			const configs = await db
				.select()
				.from(syncConfigTable)
				.where(and(
					eq(syncConfigTable.providerType, providerId),
					eq(syncConfigTable.enabled, true),
					inArray(syncConfigTable.id, Array.from(configIdsToSync))
				));

			for (const configRow of configs) {
				this.syncEvents(configRow.id).catch((error) => {
					console.error(`Webhook-triggered sync failed for config ${configRow.id}:`, error);
				});
			}

			return {
				configId: configs[0]?.id || '',
				processed: true
			};
		}

		// Fallback: If payload lacks specific config info, sync all configs for the provider
		const configs = await db
			.select()
			.from(syncConfigTable)
			.where(and(eq(syncConfigTable.providerType, providerId), eq(syncConfigTable.enabled, true)));

		for (const configRow of configs) {
			// Trigger async sync (don't await - run in background)
			this.syncEvents(configRow.id).catch((error) => {
				console.error(`Webhook-triggered sync failed for config ${configRow.id}:`, error);
			});
		}

		return {
			configId: configs[0]?.id || '',
			processed: true
		};
	}

	/**
	 * Setup webhook for a sync config
	 */
	async setupWebhook(configId: string): Promise<void> {
		const [configRow] = await db.select().from(syncConfigTable).where(eq(syncConfigTable.id, configId));

		if (!configRow) {
			throw new Error(`Sync config not found: ${configId}`);
		}

		const config = this.rowToConfig(configRow);
		const provider = await this.getProviderInstance(config);

		if (!provider.supportsWebhooks) {
			return;
		}

		// Cancel existing webhooks
		// Cancel existing webhooks
		await this.removeWebhook(configId);

		// Construct callback URL
		// Microsoft Graph requires a publicly accessible HTTPS URL.
		const baseUrl = (SYNC_WEBHOOK_URL || BETTER_AUTH_URL || 'https://localhost:5173').replace(/\/$/, '');
		let callbackUrl = `${baseUrl}/api/sync/webhook/${config.providerType}`;
		
		// Ensure it uses https if it's the default localhost fallback
		if (callbackUrl.startsWith('http://localhost') && provider.type === 'microsoft-calendar') {
			// Note: This will still fail actual delivery because localhost isn't public, 
			// but we keep it here as a fallback or if they are testing behind a proxy that accepts https.
			// The proper fix is using SYNC_WEBHOOK_URL with ngrok.
		}

		// Setup new webhook
		if (provider.setupWebhook) {
			const subscription = await provider.setupWebhook(callbackUrl);

			if (subscription) {
				await db.insert(webhookSubscriptionTable).values(subscription as any);
				await db
					.update(syncConfigTable)
					.set({ webhookId: subscription.id })
					.where(eq(syncConfigTable.id, configId));
			}
		}
	}


	/**
	 * Remove webhook for a sync config
	 */
	async removeWebhook(configId: string): Promise<void> {
		const [configRow] = await db.select().from(syncConfigTable).where(eq(syncConfigTable.id, configId));
		if (!configRow) return;

		const config = this.rowToConfig(configRow);

		// We try to get the provider, but if it fails (e.g. auth error), we still want to delete the subscription from DB
		let provider: SyncProvider | undefined;
		try {
			provider = await this.getProviderInstance(config);
		} catch (e) {
			console.warn(`[SyncService] Could not get provider instance while removing webhook:`, e);
		}

		const existingSubscriptions = await db
			.select()
			.from(webhookSubscriptionTable)
			.where(eq(webhookSubscriptionTable.syncConfigId, configId));

		for (const sub of existingSubscriptions) {
			try {
				if (provider && provider.cancelWebhook) {
					await provider.cancelWebhook(sub as any);
				}
			} catch (error) {
				console.error('Failed to cancel existing webhook:', error);
			}
			await db.delete(webhookSubscriptionTable).where(eq(webhookSubscriptionTable.id, sub.id));
		}

		await db
			.update(syncConfigTable)
			.set({ webhookId: null })
			.where(eq(syncConfigTable.id, configId));
	}

	/**
	 * Check webhook status for a sync config
	 */
	async checkWebhookStatus(configId: string): Promise<{ active: boolean; expiresAt?: Date }> {
		const [subscription] = await db
			.select()
			.from(webhookSubscriptionTable)
			.where(eq(webhookSubscriptionTable.syncConfigId, configId))
			.orderBy(desc(webhookSubscriptionTable.createdAt))
			.limit(1);

		if (!subscription) {
			return { active: false };
		}

		const now = new Date();
		if (subscription.expiresAt && subscription.expiresAt < now) {
			return { active: false, expiresAt: subscription.expiresAt };
		}

		return { active: true, expiresAt: subscription.expiresAt ?? undefined };
	}

	/**
	 * Renew expiring webhooks
	 * Should be called periodically (e.g., daily cron job)
	 */
	async renewWebhooks(): Promise<void> {
		const expiringDate = new Date();
		expiringDate.setHours(expiringDate.getHours() + 24);

		const expiring = await db
			.select()
			.from(webhookSubscriptionTable)
			.where(lt(webhookSubscriptionTable.expiresAt, expiringDate));

		for (const subscription of expiring) {
			try {

				const [configRow] = await db
					.select()
					.from(syncConfigTable)
					.where(eq(syncConfigTable.id, subscription.syncConfigId));

				if (!configRow || !configRow.enabled) {
					await db
						.delete(webhookSubscriptionTable)
						.where(eq(webhookSubscriptionTable.id, subscription.id));
					continue;
				}

				const config = this.rowToConfig(configRow);
				const provider = await this.getProviderInstance(config);

				if (!provider.supportsWebhooks || !provider.renewWebhook) {
					continue;
				}

				const newSubscription = await provider.renewWebhook(subscription as any);

				if (newSubscription) {
					// Delete old subscription
					await db
						.delete(webhookSubscriptionTable)
						.where(eq(webhookSubscriptionTable.id, subscription.id));

					// Insert new subscription
					await db.insert(webhookSubscriptionTable).values(newSubscription as any);

					// Update sync config with new webhook ID
					await db
						.update(syncConfigTable)
						.set({ webhookId: newSubscription.id })
						.where(eq(syncConfigTable.id, config.id));
				}
			} catch (error: any) {
				console.error(`[SyncService] Failed to renew webhook for subscription ${subscription.id}:`, error);
			}
		}
	}

	/**
	 * Prune old sync operations based on rolling retention policy.
	 * - Completed operations older than retentionHours (default: 48h) are permanently deleted.
	 * - Stale pending operations older than 24 hours (crashed/interrupted serverless runs) are cleaned up.
	 * - Failed operations are retained permanently for user inspection and troubleshooting.
	 */
	async pruneOldOperations(retentionHours = 48): Promise<{ deletedCompleted: number; deletedStalePending: number }> {
		const cutoffDate = new Date(Date.now() - retentionHours * 60 * 60 * 1000);
		const stalePendingCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

		try {
			// Delete completed operations older than cutoffDate (checking completedAt, falling back to createdAt if completedAt is null)
			const deletedCompleted = await db
				.delete(syncOperationTable)
				.where(
					and(
						eq(syncOperationTable.status, 'completed'),
						or(
							lt(syncOperationTable.completedAt, cutoffDate),
							and(isNull(syncOperationTable.completedAt), lt(syncOperationTable.createdAt, cutoffDate))
						)
					)
				)
				.returning({ id: syncOperationTable.id });

			// Clean up stale pending operations older than 24 hours
			const deletedStalePending = await db
				.delete(syncOperationTable)
				.where(
					and(
						eq(syncOperationTable.status, 'pending'),
						lt(syncOperationTable.startedAt, stalePendingCutoff)
					)
				)
				.returning({ id: syncOperationTable.id });

			return {
				deletedCompleted: deletedCompleted.length,
				deletedStalePending: deletedStalePending.length
			};
		} catch (error) {
			console.error('[SyncService] Error during pruneOldOperations:', error);
			throw error;
		}
	}

	/**
	 * Map external event to internal event format with owner resolution
	 */
	private async mapExternalToInternalWithContacts(
		external: ExternalEvent,
		defaultUserId: string
	): Promise<Partial<typeof eventTable.$inferInsert>> {
		let resolvedUserId = defaultUserId;

		// Attempt to resolve owner via contact email
		const resolvedContact = await resolveEventContact(external);
		if (resolvedContact?.email) {
			const [userRow] = await db
				.select()
				.from(userTable)
				.where(eq(userTable.email, resolvedContact.email))
				.limit(1);

			if (userRow) {
				resolvedUserId = userRow.id;
			}
		}

		const result: Partial<typeof eventTable.$inferInsert> = {
			userId: resolvedUserId,
			summary: external.summary,
			updatedAt: new Date()
		};

		if (external.description !== undefined) result.description = external.description;
		// if (external.location !== undefined) result.location = external.location;
		if (external.startDateTime !== undefined) result.startDateTime = external.startDateTime;
		if (external.startTimeZone !== undefined) result.startTimeZone = external.startTimeZone;
		if (external.endDateTime !== undefined) result.endDateTime = external.endDateTime;
		if (external.endTimeZone !== undefined) result.endTimeZone = external.endTimeZone;
		if (external.isAllDay !== undefined) result.isAllDay = external.isAllDay;
		if (external.attendees !== undefined) result.attendees = external.attendees as any;
		if (external.recurrence !== undefined) result.recurrence = external.recurrence;
		if (external.reminders !== undefined) result.reminders = external.reminders as any;

		return result;
	}

	private normalizeFilterList(val: any): string[] {
		return normalizeSyncFilterList(val);
	}

	/**
	 * Determines whether a contact linked to an event should be included in synchronization
	/**
	 * Determines whether a contact linked to an event should be included in synchronization
	 * (e.g. as an attendee on Microsoft/Google Calendar, or synced to Microsoft Contacts, or sent via Email).
	 */
	public shouldSyncContactForEvent(contact: any, config?: SyncConfig): boolean {
		return shouldSyncContactForEvent(contact, config);
	}

	/**
	 * Checks whether at least one enabled microsoft-resources sync configuration exists.
	 */
	private async hasActiveMicrosoftResourcesConfig(batchContext?: SyncBatchContext): Promise<boolean> {
		if (batchContext?.hasActiveMicrosoftResources !== undefined) {
			return batchContext.hasActiveMicrosoftResources;
		}
		let hasActive = false;
		try {
			const rows = await db
				.select({ id: syncConfigTable.id, providerType: syncConfigTable.providerType })
				.from(syncConfigTable)
				.where(and(
					eq(syncConfigTable.enabled, true),
					eq(syncConfigTable.providerType, 'microsoft-resources')
				))
				.limit(1);
			hasActive = Array.isArray(rows) && rows.some((r) => r && r.providerType === 'microsoft-resources');
		} catch {
			hasActive = false;
		}
		if (batchContext) {
			batchContext.hasActiveMicrosoftResources = hasActive;
		}
		return hasActive;
	}

	/**
	 * Determines whether room bookings for a sync config will be managed directly on the room
	 * calendars (via an active microsoft-resources config or microsoft-calendar with app credentials).
	 */
	private async canUseDirectMicrosoftRoomBooking(
		config?: SyncConfig,
		batchContext?: SyncBatchContext
	): Promise<boolean> {
		if (await this.hasActiveMicrosoftResourcesConfig(batchContext)) {
			return true;
		}
		if (config?.providerType !== 'microsoft-calendar') {
			return false;
		}
		const plainCredentials = config.credentials
			? await decryptSyncCredentials(config.credentials)
			: undefined;
		return hasMicrosoftAppCredentials({
			...config,
			credentials: plainCredentials
		});
	}

	/**
	 * Map internal event to external event format
	 */
	private async mapInternalToExternal(
		internal: any,
		providerId: ProviderType,
		batchContext?: SyncBatchContext,
		config?: SyncConfig
	): Promise<ExternalEvent> {

		const isEvent = 'summary' in internal;
		const entityType = isEvent ? 'event' : 'announcement';

		const summary = internal.summary || internal.title || '';
		const descriptionRaw = internal.description || internal.content || '';

		let recurrenceRules: string[] | undefined = undefined;
		const isVirtual = typeof internal.id === 'string' && internal.id.includes('_inst_');
		const isException = Boolean(internal.isException || internal.recurringEventId);

		if (providerId !== 'wp-the-events-calendar' && !isVirtual && !isException) {
			if (internal.recurrence) {
				recurrenceRules = Array.isArray(internal.recurrence)
					? internal.recurrence.filter(Boolean)
					: [internal.recurrence];
			} else if (internal.seriesId) {
				const [series] = await db
					.select()
					.from(recurringSeries)
					.where(eq(recurringSeries.id, internal.seriesId));
				if (series?.rrule) {
					recurrenceRules = [series.rrule];
				}
			}
		}

		const directEventId = (isVirtual ? internal.id.split('_inst_')[0] : internal.id) as string;
		const fallbackMasterId = (internal.recurringEventId || (isVirtual ? internal.id.split('_inst_')[0] : null)) as string | null;

		let attendees: NonNullable<ExternalEvent['attendees']> = [];
		let venues: ExternalEvent['venues'] | undefined;
		let venue: ExternalEvent['venue'] | undefined;
		let venueId: string | undefined;
		let organizer: ExternalEvent['organizer'] | undefined;
		let organizerId: string | undefined;
		let locationHeroImage: string | null | undefined = undefined;
		let rawAssociatedContacts: any[] = [];
		const tags: Array<{ id: string; name: string }> = [];

		const assocCacheKey = `${config?.id || providerId}:${directEventId}`;
		const cachedAssoc = batchContext?.associations?.get(assocCacheKey);
		if (cachedAssoc) {
			attendees = [...cachedAssoc.attendees];
			venues = cachedAssoc.venues;
			venue = cachedAssoc.venue;
			venueId = cachedAssoc.venueId;
			organizer = cachedAssoc.organizer;
			organizerId = cachedAssoc.organizerId;
			locationHeroImage = cachedAssoc.locationHeroImage;
			rawAssociatedContacts = cachedAssoc.rawAssociatedContacts ?? [];
			tags.push(...cachedAssoc.tags);
		} else {
			// Fetch associated contacts (check direct event first, fallback to master if exception has no contacts linked)
			let associatedContacts = await getEntityContacts(entityType, directEventId) || [];
			if (associatedContacts.length === 0 && fallbackMasterId && fallbackMasterId !== directEventId) {
				associatedContacts = await getEntityContacts(entityType, fallbackMasterId) || [];
			}
			rawAssociatedContacts = associatedContacts;

			const allowNonPublicContacts =
				config?.settings?.includeNonPublicContacts === true ||
				config?.settings?.includeNonPublicContacts === 'true';
			const includeNotifyOnChanges =
				config?.settings?.includeNotifyOnChangesContacts !== undefined
					? (config.settings.includeNotifyOnChangesContacts === true ||
						config.settings.includeNotifyOnChangesContacts === 'true')
					: true;

			// Filter and sync associated contacts based on configuration rules (roles, tags, employee-only)
			for (const contact of associatedContacts) {
				if ((contact as any)?.obfuscationStatus === 'obfuscated') continue;
				if (this.shouldSyncContactForEvent(contact, config)) {
					const hasNotifyConsent =
						Boolean((contact as any)?.notifyOnChanges) ||
						Boolean((contact as any)?.contact?.notifyOnChanges);
					const allowNonWorkEmail =
						allowNonPublicContacts ||
						isEmployeeContact(contact) ||
						(hasNotifyConsent && includeNotifyOnChanges);
					const rawEmails = ((contact as any).emails || []) as any[];
					const workEmails = filterWorkEmails(rawEmails);
					// Prefer work email; for non-employee public contacts when non-public/consented personal details are disallowed, strictly require work email
					const email = !allowNonWorkEmail
						? (workEmails.find((e: any) => e.primary)?.value || workEmails[0]?.value)
						: (workEmails.find((e: any) => e.primary)?.value ||
							workEmails[0]?.value ||
							rawEmails.find((e: any) => e.primary)?.value ||
							rawEmails[0]?.value);

					if (email) {
						// Find the association to get participation status
						let participationStatus: string | null = null;

						if (isEvent) {
							let [assoc] = await db
								.select()
								.from(eventContactTable)
								.where(and(
									eq(eventContactTable.eventId, directEventId),
									eq(eventContactTable.contactId, contact.id)
								))
								.limit(1);

							if (!assoc && fallbackMasterId && fallbackMasterId !== directEventId) {
								[assoc] = await db
									.select()
									.from(eventContactTable)
									.where(and(
										eq(eventContactTable.eventId, fallbackMasterId),
										eq(eventContactTable.contactId, contact.id)
									))
									.limit(1);
							}
							participationStatus = assoc?.participationStatus || null;
						}

						attendees.push({
							email,
							displayName: contact.displayName || `${contact.givenName || ''} ${contact.familyName || ''}`.trim(),
							responseStatus: participationStatus || 'needsAction'
						});
					}
				}
			}

			// Resolve Attached Resources
			if (isEvent) {
				const includeRoomBookings = config?.settings?.includeRoomBookings !== false && (config?.settings?.autoBookOnCalendar !== false);
				if (includeRoomBookings) {
					let linkedResources = await db
						.select({ resource: resourceTable })
						.from(eventResourceTable)
						.innerJoin(resourceTable, eq(eventResourceTable.resourceId, resourceTable.id))
						.where(eq(eventResourceTable.eventId, directEventId));

					if (linkedResources.length === 0 && fallbackMasterId && fallbackMasterId !== directEventId) {
						linkedResources = await db
							.select({ resource: resourceTable })
							.from(eventResourceTable)
							.innerJoin(resourceTable, eq(eventResourceTable.resourceId, resourceTable.id))
							.where(eq(eventResourceTable.eventId, fallbackMasterId));
					}

					for (const { resource: res } of linkedResources) {
						let calendars: any[] = [];
						if (typeof res.allocationCalendars === 'string') {
							try { calendars = JSON.parse(res.allocationCalendars); } catch { calendars = []; }
						} else if (Array.isArray(res.allocationCalendars)) {
							calendars = res.allocationCalendars;
						}

						let foundEmail = false;
						for (const cal of calendars) {
							const email = cal.calendarId || cal.email;
							if (email && typeof email === 'string' && email.includes('@')) {
								attendees.push({
									email,
									displayName: res.name || cal.name || 'Resource',
									responseStatus: 'accepted',
									type: 'resource',
									resourceId: res.id
								});
								foundEmail = true;
							}
						}

						if (!foundEmail) {
							const [resMap] = await db
								.select()
								.from(syncMappingTable)
								.where(and(
									eq(syncMappingTable.resourceId, res.id),
									isNotNull(syncMappingTable.externalId)
								))
								.limit(1);

							if (resMap?.externalId && resMap.externalId.includes('@')) {
								attendees.push({
									email: resMap.externalId,
									displayName: res.name || 'Resource',
									responseStatus: 'accepted',
									type: 'resource',
									resourceId: res.id
								});
							}
						}
					}
				}
			}

			// Resolve Venues (Locations) - only public locations may be synced externally
			const locationTableToUse = isEvent ? eventLocationTable : announcementLocation;

			const whereClause = isEvent
				? eq(eventLocationTable.eventId, directEventId)
				: eq(announcementLocation.announcementId, internal.id);

			let rawLocations = await db.select({ location: locationTable }).from(locationTableToUse as any).innerJoin(locationTable, eq((locationTableToUse as any).locationId, locationTable.id)).where(whereClause as any);

			if (rawLocations.length === 0 && isEvent && fallbackMasterId && fallbackMasterId !== directEventId) {
				rawLocations = await db
					.select({ location: locationTable })
					.from(eventLocationTable as any)
					.innerJoin(locationTable, eq(eventLocationTable.locationId, locationTable.id))
					.where(eq(eventLocationTable.eventId, fallbackMasterId));
			}

			const locations = rawLocations.filter((l: any) => isPublicLocation(l));

			if (locations.length > 0) {
				venues = locations.map((l) => ({
					id: l.location.id,
					name: l.location.name,
					address: l.location.street ? `${l.location.street} ${l.location.houseNumber || ''}`.trim() : undefined,
					street: l.location.street ?? undefined,
					houseNumber: l.location.houseNumber ?? undefined,
					city: l.location.city ?? undefined,
					country: l.location.country ?? undefined,
					zip: l.location.zip ?? undefined,
					province: l.location.state ?? undefined,
					latitude: l.location.latitude ?? undefined,
					longitude: l.location.longitude ?? undefined,
					inclusivitySupport: l.location.inclusivitySupport ?? undefined,
				}));

				// For backward compatibility, pick the first one as primary
				const primary = locations[0].location;
				venueId = primary.id;
				locationHeroImage = primary.heroImage;
				venue = {
					id: primary.id,
					name: primary.name,
					address: primary.street ? `${primary.street} ${primary.houseNumber || ''}`.trim() : undefined,
					street: primary.street ?? undefined,
					houseNumber: primary.houseNumber ?? undefined,
					city: primary.city ?? undefined,
					country: primary.country ?? undefined,
					zip: primary.zip ?? undefined,
					province: primary.state ?? undefined,
					latitude: primary.latitude ?? undefined,
					longitude: primary.longitude ?? undefined,
					inclusivitySupport: primary.inclusivitySupport ?? undefined,
				};
			} else if (rawLocations.length === 0 && internal.location) {
				// Fallback to text location only if no structured locations were linked at all
				venue = {
					name: internal.location
				};
				venues = [venue];
			}

			// Resolve Organizer: must be an Employee contact that is public (isPublic === true),
			// allowed by config contact sync rules, and only work email / work phone are exposed.
			for (const contact of associatedContacts) {
				if (!isEmployeeContact(contact)) continue;
				if (!isPublicContact(contact)) continue;
				if (config && !this.shouldSyncContactForEvent(contact, config)) continue;

				const publicWorkInfo = extractPublicWorkContactInfo(contact);
				if (publicWorkInfo) {
					organizerId = contact.id;
					organizer = {
						name: publicWorkInfo.name,
						email: publicWorkInfo.email,
						phone: publicWorkInfo.phone
					};
					break; // Only one organizer
				}
			}

			// Resolve Tags: strictly filter to external tags (visibility === 'external')
			const tagTableToUse = isEvent ? eventTag : announcementTag;

			const tagWhereClause = isEvent
				? eq(eventTag.eventId, directEventId)
				: eq(announcementTag.announcementId, internal.id);

			let entityTags = await db.select({ tag: tagTable }).from(tagTableToUse as any).innerJoin(tagTable, eq((tagTableToUse as any).tagId, tagTable.id)).where(tagWhereClause as any);

			if (entityTags.length === 0 && isEvent && fallbackMasterId && fallbackMasterId !== directEventId) {
				entityTags = await db
					.select({ tag: tagTable })
					.from(eventTag as any)
					.innerJoin(tagTable, eq(eventTag.tagId, tagTable.id))
					.where(eq(eventTag.eventId, fallbackMasterId));
			}

			const publicEntityTags = entityTags.filter((t: any) => isPublicTag(t));
			if (publicEntityTags.length > 0) {
				tags.push(...publicEntityTags.map((t: { tag: { id: string; name: string } }) => ({ id: t.tag.id, name: t.tag.name })));
			}

			if (batchContext?.associations) {
				batchContext.associations.set(assocCacheKey, {
					attendees,
					venues,
					venue,
					venueId,
					organizer,
					organizerId,
					locationHeroImage,
					rawAssociatedContacts,
					tags: [...tags]
				});
			}
		}

		// Helper to resolve absolute URLs
		const resolveUrl = (url: string | null | undefined) => {
			if (!url) return undefined;
			if (url.startsWith('http')) return url;
			const authUrl = BETTER_AUTH_URL || (typeof process !== 'undefined' && process.env?.BETTER_AUTH_URL) || 'http://localhost:5173';

			return `${authUrl}${url.startsWith('/') ? '' : '/'}${url}`;
		};

		// Map Image (Pick hero image OR first image from description)
		let image: ExternalEvent['image'] | undefined;

		// 1. Use hero image if it exists
		if (internal.heroImage) {
			image = {
				url: resolveUrl(internal.heroImage)!,
				title: summary
			};
		}

		let description = descriptionRaw || undefined;

		// 2. Fall back to the first image embedded in the description
		if (!image && description) {
			const imgMatch = description.match(/<img[^>]+src="([^">]+)"/);
			if (imgMatch && imgMatch[1]) {
				image = {
					url: resolveUrl(imgMatch[1])!,
					title: summary
				};
			}
		}

		// 3. Fall back to the hero image of the associated location
		if (!image && locationHeroImage) {
			image = {
				url: resolveUrl(locationHeroImage)!,
				title: summary
			};
		}



		// Ensure all content URLs are absolute
		if (description) {
			description = description.replace(
				/(src|href)="(\/[^"]+)"/g,
				(match: string, attr: string, path: string) => `${attr}="${resolveUrl(path)}"`
			);
		}

		const preferredLanguage = resolveSyncLanguage(
			config?.settings?.preferredLanguage as string | undefined,
			DEFAULT_SYNC_PREFERRED_LANGUAGE
		);

		let signUp: ExternalEventSignUp | undefined;

		// Build structured sign-up metadata so providers can translate prompts or map native signup APIs
		if (isEvent && (internal.signUpMode === 'recommended' || internal.signUpMode === 'required')) {
			let resolvedSignUpContact: { name: string; email?: string; phone?: string } | null = null;
			if (internal.signUpMode === 'required') {
				let contactCandidate: any = internal.signUpContact ?? null;
				const signUpContactId = internal.signUpContactId as string | null | undefined;

				if (!contactCandidate && signUpContactId) {
					contactCandidate =
						rawAssociatedContacts.find(
							(c: any) => (c?.contact?.id || c?.contactId || c?.id) === signUpContactId
						) ?? null;
				}

				if (!contactCandidate && signUpContactId) {
					try {
						const queried = await (db.query as any)?.contact?.findFirst?.({
							where: eq(contactTable.id, signUpContactId),
							with: { emails: true, phones: true }
						});
						if (queried) {
							contactCandidate = queried;
						}
					} catch {
						// Ignore DB lookup errors in partial mock environments
					}
				}

				if (contactCandidate) {
					resolvedSignUpContact = extractPublicWorkContactInfo(contactCandidate);
				}
			}

			const baseUrl =
				PUBLIC_BASE_URL ||
				BETTER_AUTH_URL ||
				(typeof process !== 'undefined' && process.env?.PUBLIC_BASE_URL) ||
				(typeof process !== 'undefined' && process.env?.BETTER_AUTH_URL) ||
				'http://localhost:5173';
			const isRecurringSeries =
				!isVirtual &&
				!isException &&
				Boolean(internal.seriesId || (recurrenceRules && recurrenceRules.length > 0));

			const occupancy = internal.signUpLimitEnabled
				? computeEventContactsHeadcount({ contacts: rawAssociatedContacts })
				: null;

			signUp = {
				mode: internal.signUpMode,
				closureDate: internal.signUpClosureDate ?? null,
				recurrence: internal.signUpRecurrence ?? null,
				limitEnabled: Boolean(internal.signUpLimitEnabled),
				maxParticipants: internal.signUpMaxParticipants ?? null,
				occupancy,
				isRecurringSeries,
				startTimeZone: internal.startTimeZone ?? null,
				signUpUrl: buildEventSignUpUrl(baseUrl, internal.id),
				contact: resolvedSignUpContact
			};
		}

		let startDateTime = internal.startDateTime || internal.createdAt || new Date();
		let endDateTime = internal.endDateTime || null;

		if (isEvent && config?.providerType === 'microsoft-calendar' && config.settings?.mailboxType === 'room') {
			const prepMs = (internal.prepMinutes || 0) * 60000;
			const teardownMs = (internal.teardownMinutes || 0) * 60000;
			if (startDateTime && prepMs > 0) {
				startDateTime = new Date(new Date(startDateTime).getTime() - prepMs);
			}
			if (endDateTime && teardownMs > 0) {
				endDateTime = new Date(new Date(endDateTime).getTime() + teardownMs);
			}
		}

		const includeRoomBookings = config?.settings?.includeRoomBookings !== false && (config?.settings?.autoBookOnCalendar !== false);
		let roomBookingsManagedByResourceProvider = false;
		if (
			isEvent &&
			config?.providerType === 'microsoft-calendar' &&
			includeRoomBookings &&
			attendees.some((a) => a.type === 'resource')
		) {
			roomBookingsManagedByResourceProvider = await this.canUseDirectMicrosoftRoomBooking(config, batchContext);
		}

		let exceptionOriginalStartTimes: string[] | undefined = undefined;
		if (
			providerId === 'berlin-de-mh-calendar' &&
			recurrenceRules &&
			recurrenceRules.length > 0 &&
			internal.id &&
			!isVirtual &&
			!isException
		) {
			try {
				const childExceptions = await db
					.select({ originalStartTime: eventTable.originalStartTime })
					.from(eventTable)
					.where(eq(eventTable.recurringEventId, internal.id));
				const times = childExceptions
					.map((c) => (c.originalStartTime as any)?.dateTime)
					.filter((dt): dt is string => typeof dt === 'string' && dt.trim().length > 0);
				if (times.length > 0) {
					exceptionOriginalStartTimes = times;
				}
			} catch {
				// Ignore in partial test mocks
			}
		}

		return {
			externalId: '',
			providerId,
			summary,
			status: internal.status,
			description,
			preferredLanguage,
			signUp,
			location: venue?.name || internal.location || undefined,
			isAllDay: Boolean(internal.isAllDay),
			startDateTime,
			startTimeZone: internal.startTimeZone || 'UTC',
			endDateTime,
			endTimeZone: internal.endTimeZone || internal.startTimeZone || 'UTC',
			attendees: attendees.length > 0 ? attendees : undefined,
			recurrence: recurrenceRules,
			reminders: internal.reminders as any ?? undefined,
			source: internal.source as any ?? undefined,
			ticketPrice: internal.ticketPrice ?? undefined,
			ticketPriceUnknown: Boolean(internal.ticketPriceUnknown),
			venue,
			venues,
			venueId,
			organizer,
			tags,
			image,
			metadata: {
				entityType,
				eventId: isEvent ? internal.id : undefined,
				announcementId: !isEvent ? internal.id : undefined,
				seriesId: (internal as any).seriesId ?? undefined,
				app_event_id: internal.id,
				organizerId,
				locationId: venueId,
				categoryBerlinDotDe: internal.categoryBerlinDotDe ?? undefined,
				ticketPriceUnknown: Boolean(internal.ticketPriceUnknown),
				registrationRequired: isEvent ? internal.signUpMode === 'required' : undefined,
				signUpMode: isEvent ? (internal.signUpMode ?? 'off') : undefined,
				exdates: Array.isArray(internal.exdates) && internal.exdates.length > 0 ? internal.exdates : undefined,
				...(exceptionOriginalStartTimes ? { exceptionOriginalStartTimes } : {}),
				recurringEventId: internal.recurringEventId ?? undefined,
				isException: Boolean(internal.isException) || undefined,
				originalStartTime: internal.originalStartTime ?? undefined,
				...(roomBookingsManagedByResourceProvider ? { roomBookingsManagedByResourceProvider: true } : {})
			}
		};

	}

	/**
	 * Determines the execution budget in milliseconds for a sync operation or sweep.
	 * Prioritizes per-config settings, then dynamic env vars, and defaults to 60s.
	 */
	public getMaxSyncDurationMs(config?: SyncConfig): number {
		if (config?.settings && typeof config.settings === 'object') {
			const configLimit = (config.settings as any).maxDurationSeconds || (config.settings as any).timeoutSeconds;
			if (typeof configLimit === 'number' && configLimit > 0) {
				return configLimit * 1000;
			}
		}

		const envVal = SYNC_MAX_DURATION_SECONDS || MAX_DURATION || (typeof process !== 'undefined' && process.env
			? process.env.SYNC_MAX_DURATION_SECONDS || process.env.MAX_DURATION
			: undefined);

		if (envVal) {
			const parsed = Number(envVal);
			if (!isNaN(parsed) && parsed > 0) {
				return parsed * 1000;
			}
		}

		// Default fallback: 60 seconds
		return 60000;
	}

	/**
	 * Calculate next sync time based on config settings
	 */
	private calculateNextSync(config: SyncConfig): Date {
		const now = new Date();
		const intervalMinutes = config.settings?.syncIntervalMinutes as number || 60;
		now.setMinutes(now.getMinutes() + intervalMinutes);
		return now;
	}

	async syncItems(userId: string, itemIds: string[], entityType: 'event' | 'announcement' = 'event'): Promise<void> {
		if (!itemIds || itemIds.length === 0) {
			return;
		}

		try {
			const syncStartTime = Date.now();
			const totalMaxDurationMs = this.getMaxSyncDurationMs();

			// 1. Identify relevant sync config IDs for these items to avoid evaluating irrelevant providers
			const relevantConfigIds = new Set<string>();
			const eventRowMap = new Map<string, typeof eventTable.$inferSelect>();
			const campaignRowMap = new Map<string, typeof campaignTable.$inferSelect>();

			if (entityType === 'event') {
				const realItemIds = itemIds.filter((id) => !id.includes('_inst_'));
				const virtualMasterIds = itemIds.filter((id) => id.includes('_inst_')).map((id) => id.split('_inst_')[0]);
				const lookupIds = Array.from(new Set([...realItemIds, ...virtualMasterIds]));

				const items = lookupIds.length > 0 ? await db
					.select({
						event: eventTable,
						campaign: campaignTable
					})
					.from(eventTable)
					.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
					.where(inArray(eventTable.id, lookupIds)) : [];

				for (const r of items) {
					eventRowMap.set(r.event.id, r.event);
					if (r.campaign) campaignRowMap.set(r.event.id, r.campaign);
				}

				// Handle any instances needing master/series campaign inheritance
				const masterIds = Array.from(new Set(items.filter((r) => !r.campaign && r.event.recurringEventId).map((r) => r.event.recurringEventId as string)));

				const seriesIds = Array.from(new Set(items.filter((r) => !r.campaign && r.event.seriesId).map((r) => r.event.seriesId as string)));
				const inheritedCampaigns: (typeof campaignTable.$inferSelect | null)[] = [];
				if (masterIds.length > 0) {
					const masters = await db
						.select({ campaign: campaignTable })
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(inArray(eventTable.id, masterIds));
					for (const m of masters) {
						if (m.campaign) inheritedCampaigns.push(m.campaign);
					}
				}
				if (seriesIds.length > 0) {
					const seriesMasters = await db
						.select({ campaign: campaignTable })
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(and(inArray(eventTable.seriesId, seriesIds), isNull(eventTable.recurringEventId)));
					for (const sm of seriesMasters) {
						if (sm.campaign) inheritedCampaigns.push(sm.campaign);
					}
				}

				for (const r of items) {
					if (r.campaign?.content) {
						const targets = getCampaignTargetIds(r.campaign.content);
						for (const t of targets) relevantConfigIds.add(t);
						const content = r.campaign.content as CampaignContent;
						if (content.items?.[r.event.id]?.syncs) {
							for (const cfgId of Object.keys(content.items[r.event.id].syncs)) {
								relevantConfigIds.add(cfgId);
							}
						}
					}
				}

				for (const c of inheritedCampaigns) {
					if (c?.content) {
						const targets = getCampaignTargetIds(c.content);
						for (const t of targets) relevantConfigIds.add(t);
					}
				}

				const mappings = realItemIds.length > 0 ? await db
					.select({ syncConfigId: syncMappingTable.syncConfigId })
					.from(syncMappingTable)
					.where(inArray(syncMappingTable.eventId, realItemIds)) : [];
				for (const m of mappings) {
					relevantConfigIds.add(m.syncConfigId);
				}
			} else {
				const items = await db
					.select({
						announcement: announcementTable,
						campaign: campaignTable
					})
					.from(announcementTable)
					.leftJoin(campaignTable, eq(announcementTable.campaignId, campaignTable.id))
					.where(inArray(announcementTable.id, itemIds));

				for (const r of items) {
					if (r.campaign?.content) {
						const targets = getCampaignTargetIds(r.campaign.content);
						for (const t of targets) relevantConfigIds.add(t);
						const content = r.campaign.content as CampaignContent;
						if (content.items?.[r.announcement.id]?.syncs) {
							for (const cfgId of Object.keys(content.items[r.announcement.id].syncs)) {
								relevantConfigIds.add(cfgId);
							}
						}
					}
				}

				const mappings = await db
					.select({ syncConfigId: syncMappingTable.syncConfigId })
					.from(syncMappingTable)
					.where(inArray(syncMappingTable.announcementId, itemIds));
				for (const m of mappings) {
					relevantConfigIds.add(m.syncConfigId);
				}
			}

			if (relevantConfigIds.size === 0) {
				console.log(`[SyncService] syncItems: No relevant sync configs or mappings found for ${itemIds.length} ${entityType}(s).`);
				return;
			}

			// Get all enabled sync configs that are actually relevant for these items
			const syncConfigs = await db
				.select()
				.from(syncConfigTable)
				.where(
					and(
						eq(syncConfigTable.enabled, true),
						inArray(syncConfigTable.id, Array.from(relevantConfigIds))
					)
				);

			const candidateConfigs = syncConfigs.map((row) => this.rowToConfig(row)).filter((config) => config.direction === 'push' || config.direction === 'bidirectional');

			// Prepare batch context to share master events, campaigns, and associations across occurrences
			const batchEventRecords = new Map<string, typeof eventTable.$inferSelect>(eventRowMap);
			const batchCampaigns = new Map<string, typeof campaignTable.$inferSelect>();
			const batchAssociations = new Map<string, any>();

			const batchContext: SyncBatchContext = {
				eventRecords: batchEventRecords,
				campaigns: batchCampaigns,
				associations: batchAssociations,
				filterContexts: new Map()
			};

			for (const [key, camp] of campaignRowMap) {
				batchCampaigns.set(key, camp);
				if (camp.id) batchCampaigns.set(camp.id, camp);
			}

			// Pre-fetch any existing exceptions for series masters in this batch
			if (entityType === 'event') {
				const seriesMasterIds = Array.from(eventRowMap.values()).filter((row) => this.isSeriesMaster(row)).map((row) => row.id);

				if (seriesMasterIds.length > 0) {
					const existingExceptions = await db
						.select()
						.from(eventTable)
						.where(inArray(eventTable.recurringEventId, seriesMasterIds));
					for (const exc of existingExceptions) {
						const origTime = (exc.originalStartTime as any)?.dateTime;
						if (origTime) {
							batchEventRecords.set(`${exc.recurringEventId}_inst_${origTime}`, exc);
						}
						batchEventRecords.set(exc.id, exc);
					}
				}
			}

			for (let i = 0; i < candidateConfigs.length; i++) {
				const config = candidateConfigs[i];
				const elapsedTotal = Date.now() - syncStartTime;
				const remainingTotalMs = totalMaxDurationMs - elapsedTotal;

				if (remainingTotalMs <= 3000) {
					console.warn(`[SyncService] Execution budget reached (${Math.round(elapsedTotal / 1000)}s / ${totalMaxDurationMs / 1000}s). Skipping remaining ${candidateConfigs.length - i} configs.`);
					await db.insert(syncOperationTable).values({
						syncConfigId: config.id,
						operation: 'push',
						status: 'failed',
						errorMessage: `Sync skipped: Serverless execution budget (${totalMaxDurationMs / 1000}s) reached before this provider could run.`,
						entityType,
						startedAt: new Date(),
						completedAt: new Date()
					});
					continue;
				}

				// Allocate fair time budget for this config: remaining time divided by remaining configs
				const remainingConfigsCount = candidateConfigs.length - i;
				const configBudgetMs = Math.max(5000, Math.floor(remainingTotalMs / remainingConfigsCount));
				const configStartTime = Date.now();

				// Instantiate provider once per config for pre-flight and execution
				let provider: SyncProvider;
				try {
					provider = await this.getProviderInstance(config);
				} catch (providerInitErr) {
					console.warn(`[SyncService] Could not initialize provider for config ${config.id} (${config.providerType}):`, providerInitErr);
					continue;
				}

				// Pre-flight check: see if ANY of the items need sync for THIS config
				// If provider does NOT support native recurrence, expand any series master into occurrences (unless syncSeriesMode === 'master_only')
				const expandedItemIds: string[] = [];
				const syncSeriesMode = config.settings?.syncSeriesMode;
				for (const itemId of itemIds) {
					if (entityType === 'event' && provider.supportsNativeRecurrence !== true && syncSeriesMode !== 'master_only') {
						const evtRow = eventRowMap.get(itemId);
						if (this.isSeriesMaster(evtRow)) {
							const occIds = await this.getMasterOccurrenceIds(evtRow!, {
								excludeNonPublic: config.settings?.excludeNonPublic !== false && config.settings?.excludeNonPublic !== 'false',
								excludeTentative: config.settings?.excludeTentative !== false && config.settings?.excludeTentative !== 'false'
							});
							expandedItemIds.push(...occIds);

							// Also unpublish any removed/stale occurrences from campaign
							const camp = campaignRowMap.get(itemId);
							if (camp?.content) {
								const cItems = (camp.content as CampaignContent).items || {};
								const masterExceptions = await db
									.select({ id: eventTable.id })
									.from(eventTable)
									.where(eq(eventTable.recurringEventId, (evtRow!).id));
								const masterExceptionIds = new Set(masterExceptions.map((e) => e.id));

								for (const k of Object.keys(cItems)) {
									const isMasterOccurrence = k.startsWith(`${(evtRow!).id}_inst_`) || k === (evtRow!).id || masterExceptionIds.has(k);
									if (isMasterOccurrence && !occIds.includes(k)) {
										const syncEntry = cItems[k]?.syncs?.[config.id];
										if (syncEntry?.externalId) {
											expandedItemIds.push(k);
										}
									}
								}
							}
							continue;
						} else if (evtRow && !evtRow.recurringEventId) {
							const camp = campaignRowMap.get(itemId);
							if (camp?.content) {
								const cItems = (camp.content as CampaignContent).items || {};
								for (const k of Object.keys(cItems)) {
									if (k.startsWith(`${itemId}_inst_`) && cItems[k]?.syncs?.[config.id]?.externalId) {
										expandedItemIds.push(k);
									}
								}
							}
						}
					}
					expandedItemIds.push(itemId);
				}

				const itemsToProcess: string[] = [];
				for (const itemId of expandedItemIds) {
					const { needsSync } = await this.checkSyncRequirement(config, itemId, entityType, provider, batchContext);
					if (needsSync) {
						itemsToProcess.push(itemId);
					}
				}

				console.log(`[SyncService] syncItems: Config ${config.id} (${config.providerType}) - ${itemsToProcess.length}/${expandedItemIds.length} items to process (Budget: ${Math.round(configBudgetMs / 1000)}s)`);

				if (itemsToProcess.length === 0) {
					continue;
				}

				// Validate calendar access for providers like Microsoft Calendar before processing items
				if (typeof provider.validateCalendarAccess === 'function') {
					try {
						await provider.validateCalendarAccess();
					} catch (valErr: any) {
						console.error(`[SyncService] Calendar validation failed for config ${config.id} in syncItems:`, valErr);
						await db.insert(syncOperationTable).values({
							syncConfigId: config.id,
							operation: 'push',
							status: 'failed',
							entityType,
							startedAt: new Date(),
							completedAt: new Date(),
							error: valErr.message || String(valErr),
							results: { total: itemsToProcess.length, processed: 0, pushed: 0, pulled: 0, errors: [{ message: valErr.message || String(valErr) }] }
						});
						continue;
					}
				}

				// Create operation record for transparency
				const [operationRow] = await db.insert(syncOperationTable).values({
					syncConfigId: config.id,
					operation: 'push',
					status: 'pending',
					entityType,
					startedAt: new Date(),
					entityId: itemsToProcess.length === 1 ? itemsToProcess[0] : null,
				}).returning({ id: syncOperationTable.id });

				const operationId = operationRow.id;
				let timedOut = false;
				let processedCount = 0;
				const syncErrors: any[] = [];

				try {
					for (const itemId of itemsToProcess) {
						const configElapsed = Date.now() - configStartTime;
						const overallElapsed = Date.now() - syncStartTime;

						if (configElapsed > configBudgetMs || totalMaxDurationMs - overallElapsed <= 3000) {
							console.warn(`[SyncService] Execution budget reached for config ${config.id} (${config.providerType}) after ${Math.round(configElapsed / 1000)}s (${processedCount}/${itemsToProcess.length} items synced). Yielding to next config.`);
							timedOut = true;
							break;
						}

						try {
							await this.syncSingleItem(config, provider, itemId, entityType, batchContext);
							processedCount++;
						} catch (itemErr: any) {
							syncErrors.push({ itemId, message: itemErr.message || String(itemErr) });
						}
					}

					// Update operation status
					await db
						.update(syncOperationTable)
						.set({
							status: (timedOut && processedCount === 0) || (syncErrors.length > 0 && processedCount === 0)
								? 'failed'
								: syncErrors.length > 0 ? 'failed' : 'completed',
							errorMessage: timedOut
								? `Time budget reached: ${processedCount}/${itemsToProcess.length} items synced before budget limit.`
								: syncErrors.length > 0
									? `${syncErrors.length} item(s) failed during synchronization.`
									: null,
							error: syncErrors.length > 0 ? JSON.stringify(syncErrors) : null,
							results: {
								total: itemsToProcess.length,
								processed: processedCount + syncErrors.length,
								pushed: processedCount,
								errors: syncErrors
							},
							completedAt: new Date()
						})
						.where(eq(syncOperationTable.id, operationId));

				} catch (error: any) {
					console.error(`[SyncService] Failed to sync with config ${config.id}:`, error);

					await db
						.update(syncOperationTable)
						.set({
							status: 'failed',
							completedAt: new Date(),
							errorMessage: error.message || String(error),
							error: `${error.message}\n\nStack:\n${error.stack}`,
							results: {
								total: itemsToProcess.length,
								processed: processedCount,
								pushed: processedCount,
								errors: [{ message: error.message || String(error) }]
							}
						})
						.where(eq(syncOperationTable.id, operationId));
				}
			}

		} catch (error: any) {
			console.error(`[SyncService] Error in syncItems:`, error);
			// Don't throw - sync failures shouldn't break CRUD operations
		}
	}

	/**
	 * Helper to check if an item actually needs processing for a specific sync config.
	 * Returns true if the item is explicitly selected OR if a mapping exists (needs update/delete).
	 */
	private async checkSyncRequirement(
		config: SyncConfig,
		itemId: string,
		entityType: 'event' | 'announcement',
		providerInstance?: SyncProvider,
		batchContext?: SyncBatchContext
	): Promise<{ needsSync: boolean }> {
		const provider = providerInstance || await this.getProviderInstance(config);
		if (!provider.supportedEntityTypes.includes(entityType)) {
			return { needsSync: false };
		}

		const isVirtual = itemId.includes('_inst_');

		// Check for existing mapping in legacy table (only if real UUID)
		let mapping: typeof syncMappingTable.$inferSelect | undefined;
		if (!isVirtual) {
			const mappingWhere = entityType === 'event'
				? and(eq(syncMappingTable.eventId, itemId), eq(syncMappingTable.syncConfigId, config.id), isNull(syncMappingTable.resourceId))
				: and(eq(syncMappingTable.announcementId, itemId), eq(syncMappingTable.syncConfigId, config.id));

			const [m] = await db
				.select()
				.from(syncMappingTable)
				.where(mappingWhere);
			mapping = m;
		}

		// Check granular sync settings (campaign-based)
		let itemRow: any = null;
		let campaign: typeof campaignTable.$inferSelect | null = null;

		if (entityType === 'event') {
			itemRow = await this.getEventRecord(itemId, batchContext);
			const masterId = itemRow?.recurringEventId || (isVirtual ? itemId.split('_inst_')[0] : null);

			if (itemRow?.campaignId && batchContext?.campaigns?.has(itemRow.campaignId)) {
				campaign = batchContext.campaigns.get(itemRow.campaignId) || null;
			} else if (masterId && batchContext?.campaigns?.has(masterId)) {
				campaign = batchContext.campaigns.get(masterId) || null;
			} else if (itemRow?.campaignId) {
				const [camp] = await db.select().from(campaignTable).where(eq(campaignTable.id, itemRow.campaignId));
				campaign = camp || null;
				if (campaign && batchContext?.campaigns) {
					batchContext.campaigns.set(itemRow.campaignId, campaign);
				}
			} else if (itemRow) {
				if (masterId) {
					const [master] = await db
						.select({ campaign: campaignTable })
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(eq(eventTable.id, masterId))
						.limit(1);
					if (master?.campaign) {
						campaign = master.campaign;
						if (batchContext?.campaigns) {
							batchContext.campaigns.set(masterId, master.campaign);
						}
						const targetUpdateId = !isVirtual ? itemId : (itemRow.id && !itemRow.id.includes('_inst_') ? itemRow.id : null);
						if (targetUpdateId && !itemRow.campaignId) {
							await db.update(eventTable).set({ campaignId: master.campaign.id }).where(eq(eventTable.id, targetUpdateId));
							itemRow.campaignId = master.campaign.id;
						}
					}
				}
			}
		} else {
			const [annWithCamp] = await db
				.select({
					item: announcementTable,
					campaign: campaignTable
				})
				.from(announcementTable)
				.leftJoin(campaignTable, eq(announcementTable.campaignId, campaignTable.id))
				.where(eq(announcementTable.id, itemId))
				.limit(1);
			itemRow = annWithCamp?.item;
			campaign = annWithCamp?.campaign || null;
		}

		if (!itemRow) {
			return { needsSync: !!mapping };
		}

		const syncIds = getCampaignTargetIds(campaign?.content);
		let shouldBeSynced = syncIds.includes(config.id);

		if (entityType === 'event' && shouldBeSynced) {
			if (isVirtual && !itemRow?.isException) {
				const vMasterId = itemId.split('_inst_')[0];
				const masterRecord = vMasterId ? await this.getEventRecord(vMasterId, batchContext) : null;
				if (!masterRecord || !this.isSeriesMaster(masterRecord)) {
					shouldBeSynced = false;
				}
			}
			if (shouldBeSynced) {
				try {
					const masterId = itemRow?.recurringEventId || (isVirtual ? itemId.split('_inst_')[0] : null);
					const filterContext = await this.getEntityFilterContext('event', itemId, masterId, batchContext, config);
					shouldBeSynced = this.shouldSyncEventForConfig(itemRow, config, provider, filterContext);
				} catch (e) {
					if (itemRow.status === 'tentative' || !itemRow.isPublic) shouldBeSynced = false;
				}
			}
		} else if (entityType === 'announcement' && shouldBeSynced) {
			const filterContext = await this.getEntityFilterContext('announcement', itemId, null, batchContext, config);
			shouldBeSynced = this.shouldSyncAnnouncementForConfig(itemRow, config, provider, filterContext);
		}

		let hasCampaignSync = !!((campaign?.content as any)?.version === 1 && ((campaign!).content as CampaignContent).items?.[itemId]?.syncs?.[config.id]?.externalId);
		if (!hasCampaignSync && (campaign?.content as any)?.version === 1 && itemRow?.recurringEventId) {
			const cContent = (campaign!).content as CampaignContent;
			for (const vk of this.getVirtualCandidateKeys(itemRow)) {
				if (cContent.items?.[vk]?.syncs?.[config.id]?.externalId) {
					hasCampaignSync = true;
					break;
				}
			}
			if (!hasCampaignSync && itemRow.id !== itemId && cContent.items?.[itemRow.id]?.syncs?.[config.id]?.externalId) {
				hasCampaignSync = true;
			}
		}
		const needsSync = shouldBeSynced || !!mapping || hasCampaignSync;
		if (!needsSync) {
			console.log(`[SyncService] Item ${itemId} checkSync skipped: shouldBeSynced=${shouldBeSynced} (targets: [${syncIds.join(', ')}]), hasMapping=${!!mapping}, hasCampaignSync=${hasCampaignSync} for config ${config.id} (${config.providerType})`);
		}

		return {
			needsSync
		};
	}

	/**
	 * Synchronize a single item (push new or update existing mapping)
	 */
	public async executeSyncItem(
		config: SyncConfig,
		provider: SyncProvider,
		itemId: string,
		entityType: 'event' | 'announcement',
		batchContext?: SyncBatchContext
	): Promise<void> {
		const isVirtual = itemId.includes('_inst_');
		let itemRow: any = null;
		if (entityType === 'event') {
			itemRow = await this.getEventRecord(itemId, batchContext);
		} else {
			const [ann] = await db.select().from(announcementTable).where(eq(announcementTable.id, itemId));
			itemRow = ann;
		}

		if (!itemRow) {
			console.warn(`[SyncService] ${entityType} ${itemId} not found in database.`);
			return;
		}

		const excludeNonPublic = config.settings?.excludeNonPublic !== false && config.settings?.excludeNonPublic !== 'false';
		if (excludeNonPublic && itemRow.isPublic === false) {
			console.warn(`[SyncService] Refusing to push non-public ${entityType} ${itemId} to ${config.providerType}`);
			return;
		}

		// Find campaign for this item
		let campaignId = itemRow.campaignId;
		let campaignRow: typeof campaignTable.$inferSelect | undefined;
		const masterId = itemRow.recurringEventId || (isVirtual ? itemId.split('_inst_')[0] : null);

		if (campaignId && batchContext?.campaigns?.has(campaignId)) {
			campaignRow = batchContext.campaigns.get(campaignId);
		} else if (masterId && batchContext?.campaigns?.has(masterId)) {
			campaignRow = batchContext.campaigns.get(masterId);
		} else if (campaignId) {
			[campaignRow] = await db.select().from(campaignTable).where(eq(campaignTable.id, campaignId));
			if (campaignRow && batchContext?.campaigns) {
				batchContext.campaigns.set(campaignId, campaignRow);
			}
		}
		if (!campaignRow && entityType === 'event') {
			if (masterId) {
				const [master] = await db.select().from(eventTable).where(eq(eventTable.id, masterId));
				if (master?.campaignId) {
					campaignId = master.campaignId;
					[campaignRow] = await db.select().from(campaignTable).where(eq(campaignTable.id, campaignId));
					if (campaignRow && batchContext?.campaigns) {
						batchContext.campaigns.set(masterId, campaignRow);
					}
					if (!isVirtual) {
						await db.update(eventTable).set({ campaignId }).where(eq(eventTable.id, itemId));
					}
				}
			} else if (itemRow.seriesId) {
				const [master] = await db.select().from(eventTable).where(
					and(
						eq(eventTable.seriesId, itemRow.seriesId),
						isNull(eventTable.recurringEventId)
					)
				);
				if (master?.campaignId) {
					campaignId = master.campaignId;
					[campaignRow] = await db.select().from(campaignTable).where(eq(campaignTable.id, campaignId));
					if (campaignRow && batchContext?.campaigns) {
						batchContext.campaigns.set(itemRow.seriesId, campaignRow);
					}
					if (!isVirtual) {
						await db.update(eventTable).set({ campaignId }).where(eq(eventTable.id, itemId));
					}
				}
			}
		}

		let legacyMapping: typeof syncMappingTable.$inferSelect | undefined;
		if (!isVirtual) {
			const mappingWhere = entityType === 'event'
				? and(eq(syncMappingTable.eventId, itemId), eq(syncMappingTable.syncConfigId, config.id), isNull(syncMappingTable.resourceId))
				: and(eq(syncMappingTable.announcementId, itemId), eq(syncMappingTable.syncConfigId, config.id));

			const [lm] = await db.select().from(syncMappingTable).where(mappingWhere);
			legacyMapping = lm;
		}

		let campContent: CampaignContent = (campaignRow?.content as any)?.version === 1
			? campaignRow?.content as any
			: createDefaultCampaignContent([config.id]);

		let existingItemSync = campContent.items?.[itemId]?.syncs?.[config.id];
		let existingExternalId = existingItemSync?.externalId || legacyMapping?.externalId;
		let migratedFromVirtualKey: string | null = null;

		if (!existingExternalId && campContent.items && itemRow?.recurringEventId) {
			for (const vk of this.getVirtualCandidateKeys(itemRow)) {
				const vSync = campContent.items[vk]?.syncs?.[config.id];
				if (vSync?.externalId) {
					existingExternalId = vSync.externalId;
					existingItemSync = vSync;
					migratedFromVirtualKey = vk;
					break;
				}
			}
		}

		const externalItem = await this.mapInternalToExternal(itemRow, config.providerType, batchContext, config);
		if (itemRow?.recurringEventId) {
			const masterExternalId = campContent.items?.[itemRow.recurringEventId]?.syncs?.[config.id]?.externalId;
			if (masterExternalId) {
				externalItem.metadata = {
					...(externalItem.metadata || {}),
					masterExternalId
				};
			}
		}

		let finalExternalId = existingExternalId;
		let finalEtag: string | null | undefined = existingItemSync?.etag || legacyMapping?.etag;

		if (existingExternalId) {
			// Update existing item
			try {
				const { etag } = await provider.updateEvent(existingExternalId, externalItem);
				finalEtag = etag;
			} catch (err: any) {
				if (err?.message?.includes('404')) {
					console.warn(`[SyncService] External item ${existingExternalId} returned 404 on update. Deleting legacy mapping and re-pushing.`);
					if (legacyMapping) {
						await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
					}
					const { externalId, etag } = await provider.pushEvent(externalItem);
					finalExternalId = externalId;
					finalEtag = etag;
				} else {
					throw err;
				}
			}
		} else {
			// Create new item
			const { externalId, etag } = await provider.pushEvent(externalItem);
			finalExternalId = externalId;
			finalEtag = etag;
		}

		if (finalExternalId) {
			campContent.targets[config.id] = { enabled: true };
			if (!campContent.items) campContent.items = {};
			if (!campContent.items[itemId]) campContent.items[itemId] = { entityType, syncs: {} };
			campContent.items[itemId].syncs[config.id] = {
				status: 'synced',
				externalId: finalExternalId,
				etag: finalEtag ?? undefined,
				lastSyncedAt: new Date().toISOString()
			};
			if (!campContent.externalIds) campContent.externalIds = {};
			campContent.externalIds[finalExternalId] = { itemId, configId: config.id };

			// Clean up virtual key if we migrated from it
			if (migratedFromVirtualKey && campContent.items[migratedFromVirtualKey]) {
				delete campContent.items[migratedFromVirtualKey].syncs[config.id];
				if (Object.keys(campContent.items[migratedFromVirtualKey].syncs).length === 0) {
					delete campContent.items[migratedFromVirtualKey];
				}
			}

			// Clean up any stale duplicate virtual occurrences from this provider
			if (itemRow?.recurringEventId) {
				for (const vk of this.getVirtualCandidateKeys(itemRow)) {
					if (vk !== itemId && campContent.items?.[vk]?.syncs?.[config.id]) {
						const staleExternalId = campContent.items[vk].syncs[config.id].externalId;
						if (staleExternalId && staleExternalId !== finalExternalId) {
							console.log(`[SyncService] Cleaning up duplicate external event ${staleExternalId} from provider ${config.providerType}`);
							try {
								await provider.deleteEvent(staleExternalId);
							} catch (delErr) {
								console.warn(`[SyncService] Warning while deleting duplicate external event ${staleExternalId}:`, delErr);
							}
							if (campContent.externalIds?.[staleExternalId]) {
								delete campContent.externalIds[staleExternalId];
							}
						}
						delete campContent.items[vk].syncs[config.id];
						if (Object.keys(campContent.items[vk].syncs).length === 0) {
							delete campContent.items[vk];
						}
					}
				}
			}

			if (campaignRow) {
				await db.update(campaignTable).set({ content: campContent, updatedAt: new Date() }).where(eq(campaignTable.id, campaignRow.id));
			} else {
				const [newCamp] = await db.insert(campaignTable).values({
					userId: itemRow.userId || config.userId,
					name: `Campaign for ${itemRow.summary || itemRow.title || itemId}`,
					content: campContent
				}).returning();
				if (newCamp) {
					if (batchContext?.campaigns) {
						batchContext.campaigns.set(newCamp.id, newCamp);
						if (masterId) batchContext.campaigns.set(masterId, newCamp);
					}
					if (!isVirtual) {
						const table = entityType === 'event' ? eventTable : announcementTable;
						await db.update(table).set({ campaignId: newCamp.id } as any).where(eq(table.id, itemId));
					} else if (entityType === 'event' && masterId) {
						await db.update(eventTable).set({ campaignId: newCamp.id }).where(and(eq(eventTable.id, masterId), isNull(eventTable.campaignId)));
					}
				}
			}

			if (legacyMapping) {
				await db.delete(syncMappingTable).where(eq(syncMappingTable.id, legacyMapping.id));
			}

			// Coordinate with dependent resource sync providers (e.g. microsoft-resources) for room bookings
			const includeRoomBookings = config.settings?.includeRoomBookings !== false && (config.settings?.autoBookOnCalendar !== false);
			if (includeRoomBookings && entityType === 'event') {
				if (itemRow.status === 'cancelled') {
					await this.releaseEventRoomBookings(itemRow.id);
				} else {
					const resourceAttendees = (externalItem.attendees || []).filter((a) => a.type === 'resource' && a.email?.includes('@'));
					await this.coordinateResourceBooking(itemRow, resourceAttendees, config, batchContext, externalItem.recurrence);
				}
			}

			// Coordinate with dependent contacts sync providers (e.g. microsoft-contacts) for participants
			const includeContacts = config.settings?.includeContacts !== false && (config.settings?.syncParticipants !== false);
			if (includeContacts && entityType === 'event') {
				await this.coordinateContactsSync(itemRow, config, batchContext);
			}
		}
	}

	/**
	 * Release all (or a specific) Microsoft resource room booking(s) for an event.
	 */
	private async releaseEventRoomBookings(eventId: string, resourceId?: string): Promise<void> {
		try {
			if (!eventId || eventId.includes('_inst_')) {
				return;
			}

			const mappingConditions = [eq(syncMappingTable.eventId, eventId)];
			if (resourceId) {
				mappingConditions.push(eq(syncMappingTable.resourceId, resourceId));
			} else {
				mappingConditions.push(isNotNull(syncMappingTable.resourceId));
			}

			const rawMappings = await db
				.select()
				.from(syncMappingTable)
				.where(and(...mappingConditions));

			const mappings = (Array.isArray(rawMappings) ? rawMappings : []).filter(
				(m) => m && m.id && m.syncConfigId && m.resourceId && m.externalId !== undefined
			);
			if (mappings.length === 0) return;

			const uniqueConfigIds = Array.from(new Set(mappings.map((m) => m.syncConfigId)));
			const rawConfigs = await db
				.select()
				.from(syncConfigTable)
				.where(inArray(syncConfigTable.id, uniqueConfigIds));

			const validConfigs = (Array.isArray(rawConfigs) ? rawConfigs : []).filter(
				(c) => c && (c.providerType === 'microsoft-resources' || c.providerType === 'microsoft-calendar')
			);
			if (validConfigs.length === 0) return;

			const configMap = new Map(validConfigs.map((c) => [c.id, this.rowToConfig(c)]));
			const providerCache = new Map<string, any>();

			for (const m of mappings) {
				const cfg = configMap.get(m.syncConfigId);
				if (!cfg) continue;

				if (cfg.providerType !== 'microsoft-resources' && m.providerId !== 'microsoft-resources') {
					continue;
				}

				let provider = providerCache.get(cfg.id);
				if (!provider) {
					try {
						const resCfg: SyncConfig = cfg.providerType === 'microsoft-resources'
							? cfg
							: { ...cfg, providerType: 'microsoft-resources' as ProviderType };
						provider = await this.getProviderInstance(resCfg);
						providerCache.set(cfg.id, provider);
					} catch (initErr) {
						console.warn(`[SyncService] Failed to initialize provider ${cfg.id} for room release:`, initErr);
						continue;
					}
				}

				const roomEmail = (m.metadata as any)?.roomEmail;
				try {
					if (typeof provider.releaseRoom === 'function') {
						if (roomEmail && m.externalId) {
							await provider.releaseRoom(roomEmail, m.externalId);
						} else if (m.resourceId) {
							await provider.releaseRoom(eventId, m.resourceId);
						}
					}
				} catch (relErr) {
					console.warn(`[SyncService] Failed to release room booking ${m.externalId} on ${roomEmail || m.resourceId}:`, relErr);
				}

				await db.delete(syncMappingTable).where(eq(syncMappingTable.id, m.id));
			}
		} catch (err) {
			console.warn(`[SyncService] Failed to release room bookings for event ${eventId}:`, err);
		}
	}

	/**
	 * Coordinates room booking with dependent Microsoft resource sync providers.
	 * Releases removed/changed rooms, verifies room availability, books or updates rooms,
	 * creates/updates sync mappings, and logs results.
	 */
	private async coordinateResourceBooking(
		itemRow: any,
		resourceAttendees: Array<{ email: string; displayName?: string; resourceId?: string }>,
		calendarConfig: SyncConfig,
		batchContext?: SyncBatchContext,
		recurrence?: string[]
	): Promise<void> {
		try {
			if (!itemRow?.id || String(itemRow.id).includes('_inst_')) {
				return;
			}

			// Find active microsoft-resources sync configs
			const rawResourceConfigs = await db
				.select()
				.from(syncConfigTable)
				.where(and(
					eq(syncConfigTable.enabled, true),
					eq(syncConfigTable.providerType, 'microsoft-resources')
				));

			let targetConfigs: Array<typeof syncConfigTable.$inferSelect | SyncConfig> = (
				Array.isArray(rawResourceConfigs) ? rawResourceConfigs : []
			).filter((r) => r && r.providerType === 'microsoft-resources');

			if (targetConfigs.length === 0 && calendarConfig?.providerType === 'microsoft-calendar') {
				const plainCreds = calendarConfig.credentials
					? await decryptSyncCredentials(calendarConfig.credentials)
					: undefined;
				if (hasMicrosoftAppCredentials({ ...calendarConfig, credentials: plainCreds })) {
					targetConfigs = [{
						...calendarConfig,
						providerType: 'microsoft-resources' as ProviderType
					}];
				}
			}

			if (targetConfigs.length === 0) return;

			const desiredResourceIds = new Set(
				resourceAttendees.map((r) => r.resourceId).filter((id): id is string => Boolean(id))
			);

			for (const resRow of targetConfigs) {
				const resConfig = this.rowToConfig(resRow as any);
				const provider = await this.getProviderInstance(resConfig) as any;

				// 1. Release any previously booked rooms for this event that are no longer attached
				try {
					const rawMappings = await db
						.select()
						.from(syncMappingTable)
						.where(and(
							eq(syncMappingTable.syncConfigId, resConfig.id),
							eq(syncMappingTable.eventId, itemRow.id),
							isNotNull(syncMappingTable.resourceId)
						));

					const existingMappings = (Array.isArray(rawMappings) ? rawMappings : []).filter(
						(m) => m && m.id && m.resourceId && m.syncConfigId
					);

					for (const mapping of existingMappings) {
						if (!mapping.resourceId || desiredResourceIds.has(mapping.resourceId)) {
							continue;
						}

						const oldRoomEmail = (mapping.metadata as any)?.roomEmail;
						try {
							if (typeof provider.releaseRoom === 'function') {
								if (oldRoomEmail && mapping.externalId) {
									await provider.releaseRoom(oldRoomEmail, mapping.externalId);
								} else {
									await provider.releaseRoom(itemRow.id, mapping.resourceId);
								}
							}
							await db.delete(syncMappingTable).where(eq(syncMappingTable.id, mapping.id));

							try {
								await db.insert(syncOperationTable).values({
									syncConfigId: resConfig.id,
									operation: 'delete',
									status: 'completed',
									entityType: 'resource',
									entityId: mapping.resourceId,
									results: {
										roomRelease: {
											roomEmail: oldRoomEmail,
											bookingId: mapping.externalId
										},
										eventId: itemRow.id
									},
									startedAt: new Date(),
									completedAt: new Date()
								});
							} catch (opLogErr) {
								console.warn('[SyncService] Could not record room release operation:', opLogErr);
							}
						} catch (releaseErr) {
							console.warn(`[SyncService] Failed to release stale room ${oldRoomEmail || mapping.resourceId} for event ${itemRow.id}:`, releaseErr);
						}
					}
				} catch (lookupErr) {
					console.warn(`[SyncService] Could not check existing room mappings for event ${itemRow.id}:`, lookupErr);
				}

				// 2. Book / update currently attached rooms
				if (typeof provider.bookRoom === 'function') {
					for (const room of resourceAttendees) {
						if (!room.resourceId) continue;

						const prepMs = (itemRow.prepMinutes || 0) * 60000;
						const teardownMs = (itemRow.teardownMinutes || 0) * 60000;
						const effectiveStart = itemRow.startDateTime
							? new Date(new Date(itemRow.startDateTime).getTime() - prepMs)
							: itemRow.startDateTime;
						const effectiveEnd = itemRow.endDateTime
							? new Date(new Date(itemRow.endDateTime).getTime() + teardownMs)
							: itemRow.endDateTime;
						const startTimeZone = itemRow.startTimeZone || 'UTC';
						const endTimeZone = itemRow.endTimeZone || startTimeZone;

						const bookingResult = await provider.bookRoom({
							eventId: itemRow.id,
							resourceId: room.resourceId,
							roomEmail: room.email,
							roomName: room.displayName || room.email,
							summary: itemRow.summary || itemRow.title || 'Event',
							description: itemRow.description,
							start: effectiveStart,
							end: effectiveEnd,
							startTimeZone,
							endTimeZone,
							isAllDay: Boolean(itemRow.isAllDay),
							recurrence
						});

						try {
							if (!bookingResult.success) {
								console.warn(`[SyncService] Room booking failed for ${room.displayName}:`, bookingResult.message);
								await db.insert(syncOperationTable).values({
									syncConfigId: resConfig.id,
									operation: 'push',
									status: 'failed',
									entityType: 'resource',
									entityId: room.resourceId,
									errorMessage: bookingResult.message,
									error: bookingResult.message,
									results: {
										roomBooking: bookingResult,
										eventId: itemRow.id
									},
									startedAt: new Date(),
									completedAt: new Date()
								});
							} else {
								console.log(`[SyncService] Room booking successful:`, bookingResult.message);
								await db.insert(syncOperationTable).values({
									syncConfigId: resConfig.id,
									operation: 'push',
									status: 'completed',
									entityType: 'resource',
									entityId: room.resourceId,
									results: {
										roomBooking: bookingResult,
										eventId: itemRow.id
									},
									startedAt: new Date(),
									completedAt: new Date()
								});
							}
						} catch (opLogErr) {
							console.warn('[SyncService] Could not record room booking operation:', opLogErr);
						}
					}
				}
			}
		} catch (err: any) {
			console.error('[SyncService] Failed to coordinate resource bookings:', err);
		}
	}

	/**
	 * Coordinates participant synchronization with active Microsoft Contacts sync providers.
	 * Pushes or updates associated contacts who meet the sync filter criteria into external contact folders.
	 */
	private async coordinateContactsSync(
		itemRow: any,
		triggerConfig?: SyncConfig,
		batchContext?: SyncBatchContext
	): Promise<void> {
		try {
			// Find active microsoft-contacts sync configs
			const contactConfigs = await db
				.select()
				.from(syncConfigTable)
				.where(and(
					eq(syncConfigTable.enabled, true),
					eq(syncConfigTable.providerType, 'microsoft-contacts')
				));

			if (contactConfigs.length === 0) return;

			const isVirtual = typeof itemRow.id === 'string' && itemRow.id.includes('_inst_');
			const directEventId = (isVirtual ? itemRow.id.split('_inst_')[0] : itemRow.id) as string;
			const fallbackMasterId = (itemRow.recurringEventId || (isVirtual ? itemRow.id.split('_inst_')[0] : null)) as string | null;

			let associatedContacts = await getEntityContacts('event', directEventId) || [];
			if (associatedContacts.length === 0 && fallbackMasterId && fallbackMasterId !== directEventId) {
				associatedContacts = await getEntityContacts('event', fallbackMasterId) || [];
			}

			if (associatedContacts.length === 0) return;

			for (const cRow of contactConfigs) {
				const cConfig = this.rowToConfig(cRow);
				const provider = await this.getProviderInstance(cConfig) as any;
				if (typeof provider.pushContact !== 'function') continue;

				for (const contact of associatedContacts) {
					if (!this.shouldSyncContactForEvent(contact, cConfig)) continue;

					try {
						const existingMappings = await db
							.select()
							.from(syncMappingTable)
							.where(and(
								eq(syncMappingTable.syncConfigId, cConfig.id),
								eq(syncMappingTable.contactId, contact.id)
							))
							.limit(1);

						if (existingMappings.length > 0 && existingMappings[0].externalId) {
							if (typeof provider.updateContact === 'function') {
								await provider.updateContact(existingMappings[0].externalId, contact);
							}
						} else {
							const { externalId } = await provider.pushContact(contact);
							if (externalId) {
								await db.insert(syncMappingTable).values({
									syncConfigId: cConfig.id,
									contactId: contact.id,
									externalId,
									providerId: cConfig.providerType,
									lastSyncedAt: new Date()
								});
							}
						}
					} catch (pushErr: any) {
						console.warn(`[SyncService] Failed to coordinate contact sync for ${contact.displayName || contact.id}:`, pushErr);
					}
				}
			}
		} catch (err: any) {
			console.error('[SyncService] Failed to coordinate contacts sync:', err);
		}
	}

	/**
	 * Sync a single item to a provider (create, update, or delete)
	 */
	private async syncSingleItem(
		config: SyncConfig,
		provider: SyncProvider,
		itemId: string,
		entityType: 'event' | 'announcement' = 'event',
		batchContext?: SyncBatchContext
	): Promise<void> {
		try {
			if (!provider.supportedEntityTypes.includes(entityType)) {
				console.log(`[SyncService] Provider ${config.providerType} does not support entityType ${entityType}. Skipping.`);
				return;
			}

			const isVirtual = itemId.includes('_inst_');
			let itemRow: any = null;
			if (entityType === 'event') {
				itemRow = await this.getEventRecord(itemId, batchContext);
			} else {
				const [ann] = await db.select().from(announcementTable).where(eq(announcementTable.id, itemId));
				itemRow = ann;
			}

			let mapping: typeof syncMappingTable.$inferSelect | undefined;
			if (!isVirtual) {
				const mappingWhere = entityType === 'event'
					? and(eq(syncMappingTable.eventId, itemId), eq(syncMappingTable.syncConfigId, config.id), isNull(syncMappingTable.resourceId))
					: and(eq(syncMappingTable.announcementId, itemId), eq(syncMappingTable.syncConfigId, config.id));

				const [m] = await db
					.select()
					.from(syncMappingTable)
					.where(mappingWhere);
				mapping = m;
			}

			let campaign: typeof campaignTable.$inferSelect | null = null;
			if (itemRow?.campaignId && batchContext?.campaigns?.has(itemRow.campaignId)) {
				campaign = batchContext.campaigns.get(itemRow.campaignId) || null;
			} else if (itemRow?.campaignId) {
				const [camp] = await db.select().from(campaignTable).where(eq(campaignTable.id, itemRow.campaignId));
				campaign = camp || null;
				if (campaign && batchContext?.campaigns) {
					batchContext.campaigns.set(itemRow.campaignId, campaign);
				}
			} else if (itemRow && entityType === 'event') {
				const masterId = itemRow.recurringEventId || (isVirtual ? itemId.split('_inst_')[0] : null);
				if (masterId && batchContext?.campaigns?.has(masterId)) {
					campaign = batchContext.campaigns.get(masterId) || null;
				} else if (masterId) {
					const [master] = await db
						.select({ campaign: campaignTable })
						.from(eventTable)
						.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
						.where(eq(eventTable.id, masterId))
						.limit(1);
					if (master?.campaign) {
						campaign = master.campaign;
						if (batchContext?.campaigns) {
							batchContext.campaigns.set(masterId, master.campaign);
						}
						const targetUpdateId = !isVirtual ? itemId : (itemRow.id && !itemRow.id.includes('_inst_') ? itemRow.id : null);
						if (targetUpdateId && !itemRow.campaignId) {
							await db.update(eventTable).set({ campaignId: master.campaign.id }).where(eq(eventTable.id, targetUpdateId));
							itemRow.campaignId = master.campaign.id;
						}
					}
				} else if (itemRow.seriesId) {
					if (batchContext?.campaigns?.has(itemRow.seriesId)) {
						campaign = batchContext.campaigns.get(itemRow.seriesId) || null;
					} else {
						const [master] = await db
							.select({ campaign: campaignTable })
							.from(eventTable)
							.leftJoin(campaignTable, eq(eventTable.campaignId, campaignTable.id))
							.where(and(eq(eventTable.seriesId, itemRow.seriesId), isNull(eventTable.recurringEventId)))
							.limit(1);
						if (master?.campaign) {
							campaign = master.campaign;
							if (batchContext?.campaigns) {
								batchContext.campaigns.set(itemRow.seriesId, master.campaign);
							}
							if (!isVirtual) {
								await db.update(eventTable).set({ campaignId: master.campaign.id }).where(eq(eventTable.id, itemId));
							}
						}
					}
				}
			}

			const syncIds = getCampaignTargetIds(campaign?.content);
			const isTargetConfig = syncIds.includes(config.id);
			let shouldBeSynced = isTargetConfig;

			if (entityType === 'event' && shouldBeSynced) {
				if (!itemRow) {
					shouldBeSynced = false;
				} else if (isVirtual && !itemRow.isException) {
					const vMasterId = itemId.split('_inst_')[0];
					const masterRecord = vMasterId ? await this.getEventRecord(vMasterId, batchContext) : null;
					if (!masterRecord || !this.isSeriesMaster(masterRecord)) {
						shouldBeSynced = false;
					}
				}
				if (shouldBeSynced) {
					try {
						const eventMasterId = itemRow?.recurringEventId || (isVirtual ? itemId.split('_inst_')[0] : null);
						const filterContext = await this.getEntityFilterContext('event', itemId, eventMasterId, batchContext, config);
						shouldBeSynced = this.shouldSyncEventForConfig(itemRow, config, provider, filterContext);
					} catch (e) {
						if (itemRow.status === 'tentative' || !itemRow.isPublic) shouldBeSynced = false;
					}
				}
			} else if (entityType === 'announcement' && shouldBeSynced) {
				const filterContext = await this.getEntityFilterContext('announcement', itemId, null, batchContext, config);
				shouldBeSynced = this.shouldSyncAnnouncementForConfig(itemRow, config, provider, filterContext);
			}

			const campContent = (campaign?.content as any)?.version === 1 ? (campaign!).content as CampaignContent : null;
			let existingItemSync = campContent?.items?.[itemId]?.syncs?.[config.id];
			let existingExternalId = existingItemSync?.externalId || mapping?.externalId;
			let matchedVirtualKey: string | null = null;

			if (!existingExternalId && campContent?.items && itemRow?.recurringEventId) {
				for (const vk of this.getVirtualCandidateKeys(itemRow)) {
					const vSync = campContent.items[vk]?.syncs?.[config.id];
					if (vSync?.externalId) {
						existingExternalId = vSync.externalId;
						existingItemSync = vSync;
						matchedVirtualKey = vk;
						break;
					}
				}
			}
			if (!existingExternalId && campContent?.items && isVirtual && itemRow && itemRow.id !== itemId) {
				const exSync = campContent.items[itemRow.id]?.syncs?.[config.id];
				if (exSync?.externalId) {
					existingExternalId = exSync.externalId;
					existingItemSync = exSync;
				}
			}

			if (!shouldBeSynced && !existingExternalId) {
				if (entityType === 'event' && itemRow?.status === 'cancelled') {
					await this.releaseEventRoomBookings(itemId);
				}
				console.log(`[SyncService] Skipping ${entityType} ${itemId}: not selected or not eligible for synchronization config ${config.id}`);
				return;
			}

			// Un-publish if explicitly deselected from campaign targets, filtered out by sync rules, or cancelled
			const isCancelled = itemRow?.status === 'cancelled';
			if ((!shouldBeSynced || isCancelled) && existingExternalId) {
				console.log(`[SyncService] Un-publishing ${entityType} ${itemId} from provider: filtered out, deselected or cancelled for config ${config.id}`);
				try {
					await provider.deleteEvent(existingExternalId);
					if (mapping) {
						await db.delete(syncMappingTable).where(eq(syncMappingTable.id, mapping.id));
					}
					if (campContent) {
						if (campContent.items?.[itemId]?.syncs?.[config.id]) {
							delete campContent.items[itemId].syncs[config.id];
							if (Object.keys(campContent.items[itemId].syncs).length === 0) {
								delete campContent.items[itemId];
							}
						}
						if (matchedVirtualKey && campContent.items?.[matchedVirtualKey]?.syncs?.[config.id]) {
							delete campContent.items[matchedVirtualKey].syncs[config.id];
							if (Object.keys(campContent.items[matchedVirtualKey].syncs).length === 0) {
								delete campContent.items[matchedVirtualKey];
							}
						}
						if (itemRow?.recurringEventId) {
							for (const vk of this.getVirtualCandidateKeys(itemRow)) {
								if (campContent.items?.[vk]?.syncs?.[config.id]) {
									delete campContent.items[vk].syncs[config.id];
									if (Object.keys(campContent.items[vk].syncs).length === 0) {
										delete campContent.items[vk];
									}
								}
							}
						}
						if (campContent.externalIds?.[existingExternalId]) {
							delete campContent.externalIds[existingExternalId];
						}
						if (campContent.externalIds) {
							for (const [extId, extMapping] of Object.entries(campContent.externalIds)) {
								if (extMapping?.itemId === itemId && extMapping?.configId === config.id) {
									delete campContent.externalIds[extId];
								}
							}
						}
						if (isEmptyCampaignContent(campContent)) {
							await db.delete(campaignTable).where(eq(campaignTable.id, (campaign!).id));
							batchContext?.campaigns?.delete((campaign!).id);
						} else {
							await db.update(campaignTable).set({ content: campContent, updatedAt: new Date() }).where(eq(campaignTable.id, (campaign!).id));
						}
					}
					if (entityType === 'event') {
						if (isCancelled) {
							await this.releaseEventRoomBookings(itemId);
						} else if (!shouldBeSynced && config.providerType === 'microsoft-calendar') {
							const remainingSyncs = Object.values(campContent?.items?.[itemId]?.syncs || {});
							const hasAnyRemainingSync = remainingSyncs.some((s) => Boolean(s?.externalId));
							if (!hasAnyRemainingSync) {
								await this.releaseEventRoomBookings(itemId);
							}
						}
					}
				} catch (e: any) {
					console.error(`[SyncService] Failed to un-publish ${entityType} ${itemId}:`, e);
				}
				return;
			}

			if (!shouldBeSynced) {
				// Eligible in targets, but skipped by provider-level filter (e.g. past event)
				return;
			}

			if (!itemRow) {
				console.warn(`[SyncService] ${entityType} ${itemId} not found in database.`);
				return;
			}

			console.log(`[SyncService] Syncing ${entityType} ${itemId} ("${itemRow.summary || itemRow.title}") to provider: ${config.providerType}. Status: ${existingExternalId ? 'update' : 'create'}`);
			await this.executeSyncItem(config, provider, itemId, entityType, batchContext);

		} catch (error: any) {
			console.error(`[SyncService] Failed to sync ${entityType} ${itemId}:`, error);
			try {
				await db.insert(syncOperationTable).values({
					syncConfigId: config.id,
					operation: 'push',
					status: 'failed',
					entityType,
					entityId: itemId,
					errorMessage: error.message || String(error),
					error: error.message || String(error),
					results: {
						itemId,
						providerType: config.providerType,
						error: error.message || String(error)
					},
					startedAt: new Date(),
					completedAt: new Date()
				});
			} catch (logErr) {
				console.error('[SyncService] Failed to record sync operation failure:', logErr);
			}
			throw error;
		}
	}


	/**
	 * Delete event mappings for specific events (called after event deletion)
	 */
	async deleteEventMappings(userId: string, eventIds: string[]): Promise<void> {
		try {
			if (!eventIds || eventIds.length === 0) return;

			// Get all sync configs
			const configs = await db
				.select()
				.from(syncConfigTable);

			const configMap = new Map(configs.map((c) => [c.id, this.rowToConfig(c)]));
			const deletedExternalKeys = new Set<string>();

			const realEventIds = eventIds.filter((id) => !id.includes('_inst_'));
			const virtualEventIds = eventIds.filter((id) => id.includes('_inst_'));

			// 1. Find campaigns containing these events or their virtual instances or child exceptions
			const childExceptions = realEventIds.length > 0
				? await db
					.select({ id: eventTable.id })
					.from(eventTable)
					.where(inArray(eventTable.recurringEventId, realEventIds))
				: [];
			const allTargetIds = new Set([...eventIds, ...childExceptions.map((c) => c.id)]);
			const realTargetIds = new Set([...realEventIds, ...childExceptions.map((c) => c.id)]);
			const realCampaignLookupIds = Array.from(new Set([
				...realTargetIds,
				...virtualEventIds.map((v) => v.split('_inst_')[0]).filter(Boolean)
			]));

			const allIdList = sql.join(Array.from(allTargetIds).map((id) => sql`${id}`), sql`, `);
			const jsonbItemPredicate = realTargetIds.size > 0
				? sql`EXISTS (
						SELECT 1 FROM jsonb_object_keys(COALESCE(${campaignTable.content}->'items', '{}'::jsonb)) AS k
						WHERE k IN (${allIdList}) OR split_part(k, '_inst_', 1) IN (${sql.join(Array.from(realTargetIds).map((id) => sql`${id}`), sql`, `)})
					)`
				: sql`EXISTS (
						SELECT 1 FROM jsonb_object_keys(COALESCE(${campaignTable.content}->'items', '{}'::jsonb)) AS k
						WHERE k IN (${allIdList})
					)`;

			const campaignsToUpdate = await db.select().from(campaignTable).where(
				realCampaignLookupIds.length > 0
					? or(
							jsonbItemPredicate,
							sql`${campaignTable.id} IN (
								SELECT ${eventTable.campaignId} FROM ${eventTable}
								WHERE ${eventTable.id} IN (${sql.join(realCampaignLookupIds.map((id) => sql`${id}`), sql`, `)}) AND ${eventTable.campaignId} IS NOT NULL
							)`
						)
					: jsonbItemPredicate
			);

			for (const camp of campaignsToUpdate) {
				const content = camp.content as CampaignContent;
				if (!content || content.version !== 1 || !content.items) continue;

				const keysToDelete = Object.keys(content.items).filter(
					(k) => allTargetIds.has(k) || realTargetIds.has(k.split('_inst_')[0])
				);
				const keysToDeleteSet = new Set(keysToDelete);

				for (const itemKey of keysToDelete) {
					const item = content.items[itemKey];
					if (!item || !item.syncs) continue;

					for (const [configId, syncState] of Object.entries(item.syncs)) {
						if (syncState.externalId) {
							const dedupeKey = `${configId}:${syncState.externalId}`;
							const config = configMap.get(configId);
							if (config && (config.direction === 'push' || config.direction === 'bidirectional')) {
								if (!deletedExternalKeys.has(dedupeKey)) {
									deletedExternalKeys.add(dedupeKey);
									try {
										const provider = await this.getProviderInstance(config);
										console.log(`[SyncService] Deleting event ${syncState.externalId} from provider ${config.providerType}`);
										await provider.deleteEvent(syncState.externalId);
									} catch (delErr) {
										console.warn(`[SyncService] Delete error on provider for ${syncState.externalId}:`, delErr);
									}
								}
							}
							if (content.externalIds) {
								delete content.externalIds[syncState.externalId];
							}
						}
					}
					delete content.items[itemKey];
				}

				if (content.externalIds) {
					for (const [extId, mapping] of Object.entries(content.externalIds)) {
						if (mapping && (keysToDeleteSet.has(mapping.itemId) || allTargetIds.has(mapping.itemId))) {
							delete content.externalIds[extId];
						}
					}
				}

				await db.update(campaignTable).set({ content, updatedAt: new Date() }).where(eq(campaignTable.id, camp.id));
			}

			// 2. Also delete legacy mappings from syncMappingTable (only for real UUIDs)
			if (realEventIds.length > 0) {
				for (const configRow of configs) {
					const config = this.rowToConfig(configRow);
					const mappings = await db
						.select()
						.from(syncMappingTable)
						.where(
							and(
								eq(syncMappingTable.syncConfigId, config.id),
								inArray(syncMappingTable.eventId, realEventIds)
							)
						);

					if (mappings.length === 0) continue;

					if (config.direction === 'push' || config.direction === 'bidirectional') {
						try {
							const provider = await this.getProviderInstance(config);
							let resourceProvider: any = config.providerType === 'microsoft-resources' ? provider : null;
							for (const mapping of mappings) {
								const dedupeKey = `${config.id}:${mapping.externalId}`;
								if (!deletedExternalKeys.has(dedupeKey)) {
									deletedExternalKeys.add(dedupeKey);
									try {
										if (config.providerType === 'microsoft-resources' || (mapping.providerId === 'microsoft-resources' && mapping.resourceId)) {
											if (!resourceProvider) {
												resourceProvider = await this.getProviderInstance({
													...config,
													providerType: 'microsoft-resources' as ProviderType
												});
											}
											const roomEmail = (mapping.metadata as any)?.roomEmail;
											if (roomEmail && typeof resourceProvider.releaseRoom === 'function') {
												await resourceProvider.releaseRoom(roomEmail, mapping.externalId);
											}
										} else {
											await provider.deleteEvent(mapping.externalId);
										}
									} catch (error: any) {
										console.error(`[SyncService] Failed to delete event ${mapping.externalId} from provider:`, error);
									}
								}
							}
						} catch (error: any) {
							console.error(`[SyncService] Failed to initialize provider for deletion:`, error);
						}
					}
				}

				await db
					.delete(syncMappingTable)
					.where(inArray(syncMappingTable.eventId, realEventIds));
			}

			await invalidateEvent(realEventIds.length > 0 ? realEventIds : eventIds);
		} catch (error: any) {
			console.error(`[SyncService] Error in deleteEventMappings:`, error);
		}
	}

	/**
	 * Delete announcement mappings and unpublish external items before announcement deletion.
	 */
	async deleteAnnouncementMappings(userId: string, announcementIds: string[]): Promise<void> {
		try {
			if (!announcementIds || announcementIds.length === 0) return;

			const configs = await db.select().from(syncConfigTable);
			const configMap = new Map(configs.map((c) => [c.id, this.rowToConfig(c)]));
			const deletedExternalKeys = new Set<string>();
			const targetIdSet = new Set(announcementIds);

			const idList = sql.join(announcementIds.map((id) => sql`${id}`), sql`, `);
			const campaignsToUpdate = await db.select().from(campaignTable).where(
				or(
					sql`EXISTS (
						SELECT 1 FROM jsonb_object_keys(COALESCE(${campaignTable.content}->'items', '{}'::jsonb)) AS k
						WHERE k IN (${idList})
					)`,
					sql`${campaignTable.id} IN (
						SELECT ${announcementTable.campaignId} FROM ${announcementTable}
						WHERE ${announcementTable.id} IN (${idList}) AND ${announcementTable.campaignId} IS NOT NULL
					)`
				)
			);

			for (const camp of campaignsToUpdate) {
				const content = camp.content as CampaignContent;
				if (!content || content.version !== 1 || !content.items) continue;

				for (const itemKey of Object.keys(content.items)) {
					if (!targetIdSet.has(itemKey)) continue;
					const item = content.items[itemKey];
					if (item?.syncs) {
						for (const [configId, syncState] of Object.entries(item.syncs)) {
							if (syncState.externalId) {
								const dedupeKey = `${configId}:${syncState.externalId}`;
								const config = configMap.get(configId);
								if (config && (config.direction === 'push' || config.direction === 'bidirectional')) {
									if (!deletedExternalKeys.has(dedupeKey)) {
										deletedExternalKeys.add(dedupeKey);
										try {
											const provider = await this.getProviderInstance(config);
											await provider.deleteEvent(syncState.externalId);
										} catch (delErr) {
											console.warn(`[SyncService] Delete error on provider for announcement ${syncState.externalId}:`, delErr);
										}
									}
								}
								if (content.externalIds) {
									delete content.externalIds[syncState.externalId];
								}
							}
						}
					}
					delete content.items[itemKey];
				}

				if (content.externalIds) {
					for (const [extId, mapping] of Object.entries(content.externalIds)) {
						if (mapping && targetIdSet.has(mapping.itemId)) {
							delete content.externalIds[extId];
						}
					}
				}

				await db.update(campaignTable).set({ content, updatedAt: new Date() }).where(eq(campaignTable.id, camp.id));
			}

			for (const configRow of configs) {
				const config = this.rowToConfig(configRow);
				const mappings = await db
					.select()
					.from(syncMappingTable)
					.where(
						and(
							eq(syncMappingTable.syncConfigId, config.id),
							inArray(syncMappingTable.announcementId, announcementIds)
						)
					);
				if (mappings.length === 0) continue;

				if (config.direction === 'push' || config.direction === 'bidirectional') {
					try {
						const provider = await this.getProviderInstance(config);
						for (const mapping of mappings) {
							const dedupeKey = `${config.id}:${mapping.externalId}`;
							if (!deletedExternalKeys.has(dedupeKey)) {
								deletedExternalKeys.add(dedupeKey);
								try {
									await provider.deleteEvent(mapping.externalId);
								} catch (err) {
									console.warn(`[SyncService] Failed to delete announcement ${mapping.externalId} from provider:`, err);
								}
							}
						}
					} catch (err) {
						console.error(`[SyncService] Failed to initialize provider for announcement deletion:`, err);
					}
				}
			}

			await db.delete(syncMappingTable).where(inArray(syncMappingTable.announcementId, announcementIds));
		} catch (error: any) {
			console.error(`[SyncService] Error in deleteAnnouncementMappings:`, error);
		}
	}

	/**
	 * Best-effort unpublish of external provider items tracked inside campaign.content before campaign deletion.
	 */
	async unpublishCampaignExternalItems(campaignIds: string[]): Promise<void> {
		if (!campaignIds || campaignIds.length === 0) return;
		try {
			const campaigns = await db
				.select()
				.from(campaignTable)
				.where(inArray(campaignTable.id, campaignIds));

			const pairs = new Map<string, { configId: string; externalId: string }>();
			for (const camp of campaigns) {
				const content = camp.content as CampaignContent | null;
				if (!content || content.version !== 1) continue;
				if (content.items) {
					for (const item of Object.values(content.items)) {
						if (!item?.syncs) continue;
						for (const [configId, syncState] of Object.entries(item.syncs)) {
							if (syncState?.externalId) {
								pairs.set(`${configId}:${syncState.externalId}`, { configId, externalId: syncState.externalId });
							}
						}
					}
				}
				if (content.externalIds) {
					for (const [externalId, mapping] of Object.entries(content.externalIds)) {
						if (externalId && mapping?.configId) {
							pairs.set(`${mapping.configId}:${externalId}`, { configId: mapping.configId, externalId });
						}
					}
				}
			}

			if (pairs.size === 0) return;

			const configIds = Array.from(new Set(Array.from(pairs.values()).map((p) => p.configId)));
			const configs = await db
				.select()
				.from(syncConfigTable)
				.where(inArray(syncConfigTable.id, configIds));

			const providerCache = new Map<string, SyncProvider | null>();
			for (const row of configs) {
				const cfg = this.rowToConfig(row);
				if (cfg.direction !== 'push' && cfg.direction !== 'bidirectional') {
					providerCache.set(cfg.id, null);
					continue;
				}
				try {
					providerCache.set(cfg.id, await this.getProviderInstance(cfg));
				} catch (err) {
					console.warn(`[SyncService] Failed to init provider ${cfg.id} during campaign unpublish:`, err);
					providerCache.set(cfg.id, null);
				}
			}

			for (const { configId, externalId } of pairs.values()) {
				const provider = providerCache.get(configId);
				if (!provider) continue;
				try {
					await provider.deleteEvent(externalId);
				} catch (err) {
					console.warn(`[SyncService] Failed to unpublish external item ${externalId} for campaign cleanup:`, err);
				}
			}
		} catch (error: any) {
			console.error(`[SyncService] Error in unpublishCampaignExternalItems:`, error);
		}
	}


	/**
	 * Triggered when a resource association to an event changes (link or unlink).
	 */
	async syncResourceAssociationsChange(
		userId: string,
		eventId: string,
		resourceId: string,
		action: 'link' | 'unlink'
	): Promise<void> {
		try {
			let targetEventId = eventId;
			if (eventId.includes('_inst_')) {
				const resolved = await this.getEventRecord(eventId);
				if (resolved?.id && !resolved.id.includes('_inst_')) {
					targetEventId = resolved.id;
				}
			}

			if (action === 'unlink') {
				// Release room booking in external providers BEFORE deleting sync_mapping records
				await this.releaseEventRoomBookings(targetEventId, resourceId);

				if (!targetEventId.includes('_inst_')) {
					// Remove any remaining sync_mapping records for this event + resource
					await db
						.delete(syncMappingTable)
						.where(
							and(
								eq(syncMappingTable.eventId, targetEventId),
								eq(syncMappingTable.resourceId, resourceId)
							)
						);
				}
			}
			// Trigger re-sync of the event so external calendar events update (adding or removing room attendee)
			await this.syncItems(userId, [targetEventId], 'event');
		} catch (err) {
			console.error(`[SyncService] Failed to sync resource association change (${action}) for event ${eventId}:`, err);
		}
	}

	/**
	 * Triggered when a resource's allocation configuration or resource entity itself changes.
	 */
	async syncResourceConfigChange(userId: string, resourceId: string): Promise<void> {
		try {
			// Find all events associated with this resource
			const linkedEvents = await db
				.select({ eventId: eventResourceTable.eventId })
				.from(eventResourceTable)
				.where(eq(eventResourceTable.resourceId, resourceId));

			const eventIds = Array.from(new Set(linkedEvents.map((e) => e.eventId)));
			if (eventIds.length > 0) {
				console.log(`[SyncService] Re-syncing ${eventIds.length} events affected by resource ${resourceId} configuration change.`);
				await this.syncItems(userId, eventIds, 'event');
			}
		} catch (err) {
			console.error(`[SyncService] Failed to sync resource config change for resource ${resourceId}:`, err);
		}
	}

	/**
	 * Triggered when a contact association to an event changes (link, unlink, status change, or role update).
	 */
	async syncContactAssociationsChange(
		userId: string,
		eventId: string,
		contactId: string,
		action: 'link' | 'unlink' | 'status_update' | 'role_update'
	): Promise<void> {
		try {
			console.log(`[SyncService] Contact association changed (${action}) for event ${eventId}, contact ${contactId}. Triggering event re-sync.`);
			// Trigger re-sync of the event so external calendar events update their attendees
			await this.syncItems(userId, [eventId], 'event');
		} catch (err) {
			console.error(`[SyncService] Failed to sync contact association change (${action}) for event ${eventId}:`, err);
		}
	}

	/**
	 * Cancel webhook for a sync configuration
	 * Stops receiving push notifications from the provider
	 */
	async cancelWebhook(configId: string): Promise<void> {
		try {
			// Get sync config
			const [configRow] = await db
				.select()
				.from(syncConfigTable)
				.where(eq(syncConfigTable.id, configId));

			if (!configRow || !configRow.webhookId) {
				return;
			}

			const config = this.rowToConfig(configRow);

			// Get webhook subscription
			const [subscription] = await db
				.select()
				.from(webhookSubscriptionTable)
				.where(eq(webhookSubscriptionTable.id, configRow.webhookId));

			if (!subscription) {
				return;
			}

			// Initialize provider
			const provider = await this.getProviderInstance(config);

			// Cancel webhook with provider
			if (provider.supportsWebhooks && provider.cancelWebhook) {
				await provider.cancelWebhook(subscription as any);
			}

			// Delete subscription from database
			await db
				.delete(webhookSubscriptionTable)
				.where(eq(webhookSubscriptionTable.id, subscription.id));

			// Clear webhook ID from sync config
			await db
				.update(syncConfigTable)
				.set({ webhookId: null })
				.where(eq(syncConfigTable.id, configId));
		} catch (error: any) {
			console.error(`[SyncService] Failed to cancel webhook:`, error);
			// Don't throw - webhook may have already expired or been deleted
		}
	}

	/**
	 * Trigger push sync for a user
	 * Should be called when a user creates/updates an event locally
	 */
	async triggerPushSync(userId: string, itemId?: string, entityType: 'event' | 'announcement' = 'event'): Promise<void> {
		try {
			if (itemId) {
				// optimized path: sync only the specific item
				await this.syncItems(userId, [itemId], entityType);
				return;
			}


			// Find all enabled sync configs with push direction (Global sweep)
			const configs = await db
				.select()
				.from(syncConfigTable)
				.where(
					eq(syncConfigTable.enabled, true)
				);

			for (const configRow of configs) {
				const config = this.rowToConfig(configRow);
				if (config.direction === 'push' || config.direction === 'bidirectional') {
					// Trigger async sync (background)
					this.syncEvents(config.id).catch((error) => {
						console.error(`[SyncService] Triggered push sync failed for config ${config.id}:`, error);
					});
				}
			}
		} catch (error) {
			console.error(`[SyncService] Failed to trigger push sync for user ${userId}:`, error);
		}
	}

	/**
	 * Get email campaigns by sync configuration ID
	 */
	async getEmailCampaigns(configId: string): Promise<any[]> {
		try {
			const campaigns = await db
				.select()
				.from(emailCampaignTable)
				.where(eq(emailCampaignTable.syncConfigId, configId));

			return campaigns.map((c) => ({ ...c, sentAt: c.sentAt.toISOString() }));
		} catch(error) {
			console.error(`[SyncService] Failed to get email campaigns for config ${configId}:`, error);
			return [];
		}
	}
}

// Export singleton instance
export const syncService = new SyncService();

function normalizeSyncFilterList(val: any): string[] {
	if (!val) return [];
	if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
	if (typeof val === 'string' && val.trim()) {
		try {
			const parsed = JSON.parse(val);
			if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
		} catch {
			// not JSON
		}
		return [val.trim()];
	}
	return [];
}

/**
 * Determines whether a contact linked to an event should be included in synchronization
 * (e.g. as an attendee on Microsoft/Google Calendar, or synced to Microsoft Contacts, or sent via Email).
 */
export function shouldSyncContactForEvent(contact: any, config?: SyncConfig): boolean {
	if (!contact) return false;
	if (!config) {
		// Default backwards compatibility fallback: sync if contact is an employee
		return isEmployeeContact(contact);
	}

	const settings = (config.settings || {}) as Record<string, any>;

	// 1. Master toggle: if any participant/contact sync toggle is explicitly disabled, block all contacts
	if (
		settings.syncParticipants === false ||
		settings.syncParticipants === 'false' ||
		settings.includeContacts === false ||
		settings.includeContacts === 'false' ||
		settings.includeEventContacts === false ||
		settings.includeEventContacts === 'false'
	) {
		return false;
	}

	const contactId = String(contact?.contact?.id || contact?.id || '').trim();
	if (contactId) {
		const excludedIds = [
			...normalizeSyncFilterList(settings.excludedContactIds),
			...normalizeSyncFilterList(settings.excludedRecipientContactIds)
		];
		if (excludedIds.includes(contactId)) {
			return false;
		}
	}

	// 2. Data privacy / Employee, Public, and Non-Public Scope check
	const isEmployee = isEmployeeContact(contact);
	const isPublic = contact.isPublic === true || contact.contact?.isPublic === true;

	// Default scope: internal staff only (includeEmployee: true, includePublic: false, includeNonPublic: false)
	// If legacy onlyEmployeeContacts was explicitly false (and new fields not set), allow all.
	const isLegacyAllowAll = settings.onlyEmployeeContacts === false &&
		settings.includeEmployeeContacts === undefined &&
		settings.includePublicContacts === undefined &&
		settings.includeNonPublicContacts === undefined;

	const includeEmployee = settings.includeEmployeeContacts !== undefined
		? settings.includeEmployeeContacts === true
		: (settings.onlyEmployeeContacts !== false);

	const includePublic = settings.includePublicContacts !== undefined
		? settings.includePublicContacts === true
		: isLegacyAllowAll;

	const includeNonPublic = settings.includeNonPublicContacts !== undefined
		? settings.includeNonPublicContacts === true
		: isLegacyAllowAll;

	const includeNotifyOnChanges = settings.includeNotifyOnChangesContacts !== undefined
		? (settings.includeNotifyOnChangesContacts === true || settings.includeNotifyOnChangesContacts === 'true')
		: true;

	const hasNotifyConsent =
		contact.notifyOnChanges === true || contact.contact?.notifyOnChanges === true;

	let matchesPrivacyScope = false;
	if (isEmployee && includeEmployee) {
		matchesPrivacyScope = true;
	} else if (isPublic && includePublic) {
		matchesPrivacyScope = true;
	} else if (!isEmployee && !isPublic && includeNonPublic) {
		matchesPrivacyScope = true;
	} else if (hasNotifyConsent && includeNotifyOnChanges) {
		matchesPrivacyScope = true;
	}

	// 3. Contact Roles filtering
	const roleFilterMode = settings.participantRoleFilterMode || 'all';
	const contactRoles: Array<{ id: string; name: string }> = contact.roles || contact.contact?.roles || contact.eventRoles || [];
	const contactRoleIds = new Set(contactRoles.map((r: any) => String(r.id || r.role?.id || '').toLowerCase()));
	const contactRoleNames = new Set(contactRoles.map((r: any) => String(r.name || r.role?.name || '').toLowerCase().trim()));

	const excludedRoles = normalizeSyncFilterList(settings.excludedContactRoles);
	const includedRoles = normalizeSyncFilterList(settings.includedContactRoles);

	let roleFilterActive = false;
	let roleMatches = true;

	if (roleFilterMode === 'include') {
		roleFilterActive = true;
		roleMatches = includedRoles.length > 0 && includedRoles.some(
			(role) => contactRoleIds.has(role.toLowerCase()) || contactRoleNames.has(role.toLowerCase().trim())
		);
	} else if (roleFilterMode === 'exclude' && excludedRoles.length > 0) {
		roleFilterActive = true;
		roleMatches = !excludedRoles.some(
			(role) => contactRoleIds.has(role.toLowerCase()) || contactRoleNames.has(role.toLowerCase().trim())
		);
	}

	// 4. Contact Tags filtering
	const tagFilterMode = settings.participantTagFilterMode || 'all';
	const contactTags: Array<{ id: string; name: string }> = (contact.tags || contact.contact?.tags || []).map((t: any) => t.tag || t);
	const contactTagIds = new Set(contactTags.map((t: any) => String(t?.id || '').toLowerCase()).filter(Boolean));
	const contactTagNames = new Set(contactTags.map((t: any) => String(t?.name || '').toLowerCase().trim()).filter(Boolean));

	const excludedTags = normalizeSyncFilterList(settings.excludedContactTags);
	const includedTags = normalizeSyncFilterList(settings.includedContactTags);

	let tagFilterActive = false;
	let tagMatches = true;

	if (tagFilterMode === 'include') {
		tagFilterActive = true;
		tagMatches = includedTags.length > 0 && includedTags.some(
			(tag) => contactTagIds.has(tag.toLowerCase()) || contactTagNames.has(tag.toLowerCase().trim())
		);
	} else if (tagFilterMode === 'exclude' && excludedTags.length > 0) {
		tagFilterActive = true;
		tagMatches = !excludedTags.some(
			(tag) => contactTagIds.has(tag.toLowerCase()) || contactTagNames.has(tag.toLowerCase().trim())
		);
	}

	// 5. Role and Tag logic chaining
	const filterLogic = (settings.participantFilterLogic || 'AND').toUpperCase();
	const refinementActive = roleFilterActive || tagFilterActive;
	let refinementMatches = true;

	if (roleFilterActive && tagFilterActive) {
		if (filterLogic === 'OR') {
			refinementMatches = roleMatches || tagMatches;
		} else {
			refinementMatches = roleMatches && tagMatches;
		}
	} else if (roleFilterActive) {
		refinementMatches = roleMatches;
	} else if (tagFilterActive) {
		refinementMatches = tagMatches;
	}

	// 6. Scope and Refinement logic chaining
	if (!refinementActive) {
		return matchesPrivacyScope;
	}

	const scopeLogic = (settings.participantScopeLogic || 'AND').toUpperCase();
	if (scopeLogic === 'OR') {
		return matchesPrivacyScope || refinementMatches;
	} else {
		return matchesPrivacyScope && refinementMatches;
	}
}
