import type {
	SyncProvider,
	SyncConfig,
	ExternalEvent,
	ProviderType,
	SyncDirection
} from '../types';

import {
	WP_AC_CALENDAR_BASE_URL,
	WP_AC_CALENDAR_API_KEY,
	WP_AC_CALENDAR_USERNAME,
	WP_AC_CALENDAR_APP_PASSWORD,
	PUBLIC_BASE_URL,
	BETTER_AUTH_URL
} from '$app/env/private';

import { parseDateTime, toZoned } from '@internationalized/date';
import { formatProviderDescription } from '../utils/signup';

export interface AcCalendarRecurrenceRule {
	freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
	interval?: number;
	byweekday?: string[];
	bymonthday?: number[];
	bymonth?: number[];
	bysetpos?: number[];
	count?: number | null;
	until?: string | null;
	wkst?: string;
	rdates?: string[];
	exdates?: string[];
}

export interface AcCalendarVenue {
	id: number;
	name: string;
	slug?: string;
	description?: string;
	address_line1?: string;
	address_line2?: string;
	city?: string;
	state?: string;
	postal_code?: string;
	country?: string;
	phone?: string;
	email?: string;
	website?: string;
	is_virtual?: boolean;
	virtual_url?: string;
}

export interface AcCalendarOrganizer {
	id: number;
	name: string;
	slug?: string;
	bio?: string;
	email?: string;
	phone?: string;
	website?: string;
	role?: string;
}

export interface AcCalendarCategory {
	id: number;
	name: string;
	slug?: string;
	color?: string;
}

export interface AcCalendarTag {
	id: number;
	name: string;
	slug?: string;
}

export interface AcCalendarEvent {
	id: number;
	external_id?: string;
	title: string;
	slug?: string;
	description?: string;
	excerpt?: string;
	permalink?: string;
	start_datetime: string;
	end_datetime: string;
	timezone?: string;
	all_day?: boolean;
	status?: 'scheduled' | 'cancelled' | 'postponed' | 'tentative' | 'moved_online' | string;
	highlighted?: boolean;
	highlight_badge?: string;
	highlight_color?: string;
	color?: string;
	is_virtual?: boolean;
	is_hybrid?: boolean;
	online_url?: string;
	external_url?: string;
	ticket_url?: string;
	price_label?: string;
	capacity?: number | null;
	rsvp_enabled?: boolean;
	featured_image_url?: string;
	venue_ids?: number[];
	venues?: AcCalendarVenue[];
	organizers?: AcCalendarOrganizer[];
	category_ids?: number[];
	categories?: AcCalendarCategory[];
	tag_ids?: number[];
	tags?: AcCalendarTag[];
	is_recurring?: boolean;
	recurrence?: AcCalendarRecurrenceRule | null;
	rrule?: string;
	recurrence_summary?: string;
	created_at?: string;
	updated_at?: string;
}

const VALID_FREQS = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
const VALID_DAYS = new Set(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);

/**
 * Build a WordPress REST API URL for the ac-calendar/v1 namespace.
 * Supports root site URLs, subdirectory WordPress installs (preserving trailing slash to prevent
 * POST/PUT/DELETE 301 redirects), and explicit `/wp-json/ac-calendar/v1` or `rest_route=` base URLs.
 */
export function buildAcCalendarApiUrl(baseUrl: string, path: string, params?: URLSearchParams): string {
	const cleanBase = baseUrl.trim().replace(/\/+$/, '');
	const cleanPath = path.startsWith('/') ? path : `/${path}`;

	if (cleanBase.includes('/wp-json/ac-calendar/v1') || cleanBase.includes('rest_route=')) {
		const full = `${cleanBase}${cleanPath}`;
		const qs = params?.toString();
		if (!qs) return full;
		return full.includes('?') ? `${full}&${qs}` : `${full}?${qs}`;
	}

	const url = new URL(cleanBase);
	if (!url.pathname.endsWith('/')) {
		url.pathname += '/';
	}
	url.searchParams.set('rest_route', `/ac-calendar/v1${cleanPath}`);

	if (params) {
		for (const [key, value] of params.entries()) {
			url.searchParams.append(key, value);
		}
	}

	return url.toString();
}

/**
 * Formats a Date into local ISO-8601 (`YYYY-MM-DDTHH:mm:ss`) in the specified IANA timezone.
 */
export function formatLocalIso(date: Date, timeZone: string): string {
	try {
		const parts = new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hour12: false
		}).formatToParts(date);

		const p: Record<string, string> = {};
		for (const part of parts) {
			p[part.type] = part.value;
		}
		if (p.hour === '24') p.hour = '00';

		return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
	} catch {
		return date.toISOString().split('.')[0];
	}
}

/**
 * Parses a local ISO-8601 datetime string in the given IANA timezone to a UTC Date.
 */
export function parseLocalIsoInTimeZone(localIso?: string | null, timeZone?: string | null): Date | undefined {
	if (!localIso || typeof localIso !== 'string') return undefined;
	const trimmed = localIso.trim();
	if (!trimmed) return undefined;

	if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
		const d = new Date(trimmed);
		return isNaN(d.getTime()) ? undefined : d;
	}

	const tz = (timeZone || '').trim();
	if (!tz || tz.toUpperCase() === 'UTC') {
		const d = new Date(`${trimmed}Z`);
		return isNaN(d.getTime()) ? undefined : d;
	}

	try {
		const noFrac = trimmed.replace(/\.\d+$/, '');
		const cal = parseDateTime(noFrac);
		const zoned = toZoned(cal, tz);
		const d = zoned.toDate();
		return isNaN(d.getTime()) ? undefined : d;
	} catch {
		const d = new Date(trimmed);
		return isNaN(d.getTime()) ? undefined : d;
	}
}

/**
 * Formats an ICS UNTIL token into ISO-8601 accepted by ac-calendar's RecurrenceRule.
 */
function parseIcsUntilDate(raw: string): string | null {
	const trimmed = raw.trim();
	const dtMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
	if (dtMatch) {
		return `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}T${dtMatch[4]}:${dtMatch[5]}:${dtMatch[6]}${dtMatch[7]}`;
	}
	const dateMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
	if (dateMatch) {
		return `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T23:59:59`;
	}
	const d = new Date(trimmed);
	return isNaN(d.getTime()) ? null : trimmed;
}

/**
 * Converts an RFC 5545 RRULE string (plus optional exdates) into ac-calendar's structured RecurrenceRule.
 */
export function parseRRuleToAcCalendarRecurrence(
	rruleStr?: string | null,
	exdates?: string[]
): AcCalendarRecurrenceRule | null {
	if (!rruleStr || typeof rruleStr !== 'string') return null;

	const firstLine = rruleStr.split(/\r?\n/)[0].trim();
	const clean = firstLine.replace(/^RRULE:/i, '').trim();
	if (!clean) return null;

	const parts = clean.split(';');
	let freq: AcCalendarRecurrenceRule['freq'] | null = null;
	let interval = 1;
	let byweekday: string[] = [];
	let bymonthday: number[] = [];
	let bymonth: number[] = [];
	let bysetpos: number[] = [];
	let count: number | null = null;
	let until: string | null = null;
	let wkst = 'MO';

	for (const part of parts) {
		const eqIdx = part.indexOf('=');
		if (eqIdx === -1) continue;
		const key = part.slice(0, eqIdx).trim().toUpperCase();
		const val = part.slice(eqIdx + 1).trim();

		switch (key) {
			case 'FREQ': {
				const upper = val.toUpperCase();
				if (VALID_FREQS.has(upper)) {
					freq = upper as AcCalendarRecurrenceRule['freq'];
				}
				break;
			}
			case 'INTERVAL': {
				const parsed = parseInt(val, 10);
				if (!isNaN(parsed) && parsed >= 1) interval = parsed;
				break;
			}
			case 'BYDAY': {
				const tokens = val
					.split(',')
					.map((t) => t.trim().toUpperCase())
					.filter((t) => /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.test(t));
				byweekday = Array.from(new Set(tokens));
				break;
			}
			case 'BYMONTHDAY': {
				const nums = val
					.split(',')
					.map((n) => parseInt(n.trim(), 10))
					.filter((n) => !isNaN(n) && n >= -31 && n <= 31 && n !== 0);
				bymonthday = Array.from(new Set(nums));
				break;
			}
			case 'BYMONTH': {
				const nums = val
					.split(',')
					.map((n) => parseInt(n.trim(), 10))
					.filter((n) => !isNaN(n) && n >= 1 && n <= 12);
				bymonth = Array.from(new Set(nums));
				break;
			}
			case 'BYSETPOS': {
				const nums = val
					.split(',')
					.map((n) => parseInt(n.trim(), 10))
					.filter((n) => !isNaN(n) && n >= -366 && n <= 366 && n !== 0);
				bysetpos = Array.from(new Set(nums));
				break;
			}
			case 'COUNT': {
				const parsed = parseInt(val, 10);
				if (!isNaN(parsed) && parsed >= 1 && parsed <= 1000) {
					count = parsed;
				}
				break;
			}
			case 'UNTIL': {
				const parsed = parseIcsUntilDate(val);
				if (parsed) until = parsed;
				break;
			}
			case 'WKST': {
				const upper = val.toUpperCase();
				if (VALID_DAYS.has(upper)) wkst = upper;
				break;
			}
		}
	}

	if (!freq) return null;

	const rule: AcCalendarRecurrenceRule = {
		freq,
		interval,
		wkst
	};

	if (byweekday.length > 0) rule.byweekday = byweekday;
	if (bymonthday.length > 0) rule.bymonthday = bymonthday;
	if (bymonth.length > 0) rule.bymonth = bymonth;
	if (bysetpos.length > 0) rule.bysetpos = bysetpos;
	if (count !== null) rule.count = count;
	if (until !== null) rule.until = until;

	if (Array.isArray(exdates) && exdates.length > 0) {
		const cleanExdates = Array.from(new Set(exdates.map((e) => String(e).trim()).filter(Boolean)));
		if (cleanExdates.length > 0) {
			rule.exdates = cleanExdates;
		}
	}

	return rule;
}

/**
 * Normalizes a date/datetime value into a UTC `YYYY-MM-DDTHH:mm:ssZ` occurrence key
 * matching ac-calendar's `ExceptionRepository::normalize_key`.
 */
export function normalizeOccurrenceKeyUtc(rawDate: string | Date): string | null {
	const d = rawDate instanceof Date ? rawDate : new Date(rawDate);
	if (isNaN(d.getTime())) return null;
	return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function parseWpGmtDate(raw?: string): Date | undefined {
	if (!raw || typeof raw !== 'string') return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
		? `${trimmed.replace(' ', 'T')}Z`
		: trimmed;
	const d = new Date(normalized);
	return isNaN(d.getTime()) ? undefined : d;
}

/**
 * Maps an ac-calendar REST event object into multiposter's ExternalEvent shape.
 */
export function mapAcCalendarEventToExternal(wpEvent: AcCalendarEvent): ExternalEvent {
	const tz = wpEvent.timezone || 'UTC';
	const status: ExternalEvent['status'] =
		wpEvent.status === 'cancelled'
			? 'cancelled'
			: wpEvent.status === 'tentative'
				? 'tentative'
				: 'confirmed';

	const startDateTime = parseLocalIsoInTimeZone(wpEvent.start_datetime, tz);
	const endDateTime = parseLocalIsoInTimeZone(wpEvent.end_datetime, tz);

	let recurrence: string[] | undefined;
	if (wpEvent.rrule && wpEvent.rrule.trim()) {
		const trimmedRule = wpEvent.rrule.trim();
		recurrence = [trimmedRule.toUpperCase().startsWith('RRULE:') ? trimmedRule : `RRULE:${trimmedRule}`];
	}

	const mappedVenues = Array.isArray(wpEvent.venues) && wpEvent.venues.length > 0
		? wpEvent.venues.map((v) => ({
				name: v.name,
				address: [v.address_line1, v.address_line2].filter(Boolean).join(', ') || undefined,
				city: v.city || undefined,
				country: v.country || undefined,
				province: v.state || undefined,
				zip: v.postal_code || undefined,
				phone: v.phone || undefined,
				website: v.website || undefined
			}))
		: undefined;

	const primaryVenue = mappedVenues?.[0];

	const primaryOrg = Array.isArray(wpEvent.organizers) && wpEvent.organizers.length > 0
		? {
				name: wpEvent.organizers[0].name,
				email: wpEvent.organizers[0].email || undefined,
				phone: wpEvent.organizers[0].phone || undefined,
				website: wpEvent.organizers[0].website || undefined
			}
		: undefined;

	const tags = Array.isArray(wpEvent.tags) && wpEvent.tags.length > 0
		? wpEvent.tags.map((t) => ({ id: String(t.id), name: t.name }))
		: undefined;

	const image = wpEvent.featured_image_url
		? { url: wpEvent.featured_image_url, title: wpEvent.title }
		: undefined;

	const updatedAt = parseWpGmtDate(wpEvent.updated_at);

	return {
		externalId: String(wpEvent.id),
		providerId: 'wp-ac-calendar',
		summary: wpEvent.title,
		status,
		description: wpEvent.description || undefined,
		location: primaryVenue?.name,
		isAllDay: Boolean(wpEvent.all_day),
		startDateTime,
		startTimeZone: tz,
		endDateTime,
		endTimeZone: tz,
		recurrence,
		venues: mappedVenues,
		venue: primaryVenue,
		organizer: primaryOrg,
		tags,
		image,
		ticketPrice: wpEvent.price_label || undefined,
		etag: wpEvent.updated_at || undefined,
		updatedAt,
		source: wpEvent.permalink ? { url: wpEvent.permalink, title: wpEvent.title } : undefined,
		metadata: {
			acCalendarId: wpEvent.id,
			permalink: wpEvent.permalink,
			...(wpEvent.external_id ? { app_event_id: wpEvent.external_id } : {})
		}
	};
}

/**
 * WordPress AC Calendar sync provider implementation.
 * Interfaces with the ac-calendar WordPress plugin REST API (`/ac-calendar/v1`).
 * Supports bidirectional sync, scoped API Key or WP Application Password auth,
 * native RFC 5545 recurrence rules, occurrence exceptions, multiple venues, organizers, tags, and categories.
 */
export class WpAcCalendarProvider implements SyncProvider {
	readonly type: ProviderType = 'wp-ac-calendar';
	readonly name = 'WP AC Calendar';
	readonly supportsWebhooks = false;
	readonly supportedDirections: SyncDirection[] = ['push', 'pull', 'bidirectional'];
	readonly supportedEntityTypes: ('event' | 'announcement')[] = ['event'];
	readonly supportsNativeRecurrence = true;
	readonly supportsNativeSignUp = false;

	private config?: SyncConfig;
	private baseUrl = '';
	private apiKey = '';
	private username = '';
	private applicationPassword = '';

	// In-memory caches scoped to a single initialized sync run
	private venueCache = new Map<string, number>();
	private organizerCache = new Map<string, number>();
	private tagCache = new Map<string, number>();
	private tagsLoaded = false;
	private categoryCache = new Map<string, number>();
	private categoriesLoaded = false;
	private externalIdToWpId = new Map<string, string>();

	async initialize(config: SyncConfig): Promise<void> {
		this.config = config;
		this.venueCache.clear();
		this.organizerCache.clear();
		this.tagCache.clear();
		this.tagsLoaded = false;
		this.categoryCache.clear();
		this.categoriesLoaded = false;
		this.externalIdToWpId.clear();

		const settings = (config.settings || {}) as Record<string, any>;
		const credentials = (config.credentials || {}) as Record<string, any>;

		this.baseUrl = String(settings.baseUrl || WP_AC_CALENDAR_BASE_URL || '').trim().replace(/\/+$/, '');
		this.apiKey = String(credentials.apiKey || settings.apiKey || WP_AC_CALENDAR_API_KEY || '').trim();
		this.username = String(credentials.username || settings.username || WP_AC_CALENDAR_USERNAME || '').trim();
		this.applicationPassword = String(
			credentials.applicationPassword || settings.applicationPassword || WP_AC_CALENDAR_APP_PASSWORD || ''
		).trim();

		if (!this.baseUrl) {
			throw new Error('WordPress Site URL (baseUrl) is required for WP AC Calendar');
		}

		const hasWriteAuth = Boolean(this.apiKey || (this.username && this.applicationPassword));
		if (config.direction !== 'pull' && !hasWriteAuth) {
			throw new Error('AC Calendar API Key or WordPress Username + Application Password is required');
		}
	}

	private getAuthHeaders(): Record<string, string> {
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			Accept: 'application/json'
		};

		if (this.apiKey) {
			headers['X-AC-API-Key'] = this.apiKey;
		} else if (this.username && this.applicationPassword) {
			const encoded = Buffer.from(`${this.username}:${this.applicationPassword}`).toString('base64');
			headers.Authorization = `Basic ${encoded}`;
		}

		return headers;
	}

	async validateConnection(): Promise<boolean> {
		try {
			const hasWriteAuth = Boolean(this.apiKey || (this.username && this.applicationPassword));
			if (hasWriteAuth || this.config?.direction !== 'pull') {
				const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/events/batch'), {
					method: 'POST',
					headers: this.getAuthHeaders(),
					body: JSON.stringify({ events: [] })
				});

				if (!response.ok) {
					const text = await response.text().catch(() => '');
					console.error(`[WP-AC-Calendar] Connection validation failed: ${response.status} ${response.statusText}`, text);
					return false;
				}
				return true;
			}

			const response = await fetch(
				buildAcCalendarApiUrl(this.baseUrl, '/events', new URLSearchParams({ per_page: '1' })),
				{
					method: 'GET',
					headers: { Accept: 'application/json' }
				}
			);
			if (!response.ok) return false;
			const data = await response.json();
			return Array.isArray(data?.items);
		} catch (error) {
			console.error('[WP-AC-Calendar] Failed to validate connection:', error);
			return false;
		}
	}

	async pullEvents(syncToken?: string): Promise<{
		events: ExternalEvent[];
		nextSyncToken?: string;
	}> {
		if (!this.config) {
			throw new Error('Provider not initialized');
		}

		const syncCutoff = syncToken ? new Date(syncToken) : null;
		const validCutoff = syncCutoff && !isNaN(syncCutoff.getTime()) ? syncCutoff : null;
		const collected: ExternalEvent[] = [];

		let page = 1;
		let totalPages = 1;
		const maxPages = 100;

		while (page <= totalPages && page <= maxPages) {
			const params = new URLSearchParams({
				page: String(page),
				per_page: '100',
				order: 'ASC'
			});

			const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/events', params), {
				method: 'GET',
				headers: this.getAuthHeaders()
			});

			if (!response.ok) {
				const errText = await response.text().catch(() => '');
				throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errText}`);
			}

			const data = await response.json();
			const items: AcCalendarEvent[] = Array.isArray(data?.items) ? data.items : [];
			totalPages = Math.max(1, Number(data?.meta?.total_pages ?? 1));

			for (const item of items) {
				if (validCutoff) {
					const updatedAt = parseWpGmtDate(item.updated_at);
					if (updatedAt && updatedAt.getTime() < validCutoff.getTime()) {
						continue;
					}
				}
				collected.push(mapAcCalendarEventToExternal(item));
			}

			page++;
		}

		return {
			events: collected,
			nextSyncToken: new Date().toISOString()
		};
	}

	async pushEvent(event: ExternalEvent): Promise<{ externalId: string; etag?: string }> {
		if (!this.config) {
			throw new Error('Provider not initialized');
		}

		// Handle materialized recurrence exceptions natively via /events/{id}/exceptions
		if (event.metadata?.isException && event.metadata?.originalStartTime?.dateTime) {
			const masterWpId =
				event.metadata?.masterExternalId ||
				(event.metadata?.recurringEventId ? this.externalIdToWpId.get(String(event.metadata.recurringEventId)) : undefined);
			const occurrenceKey = normalizeOccurrenceKeyUtc(event.metadata.originalStartTime.dateTime);

			if (masterWpId && /^\d+$/.test(String(masterWpId)) && occurrenceKey) {
				const res = await this.upsertException(String(masterWpId), occurrenceKey, event);
				return {
					externalId: `exception:${masterWpId}:${occurrenceKey}`,
					etag: res.updated_at
				};
			}
		}

		const payload = await this.buildEnrichedEventPayload(event);

		if (payload.external_id) {
			const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/events/batch'), {
				method: 'POST',
				headers: this.getAuthHeaders(),
				body: JSON.stringify({ events: [payload] })
			});

			if (!response.ok) {
				const errorText = await response.text().catch(() => '');
				throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errorText}`);
			}

			const batchRes = await response.json();
			if (Array.isArray(batchRes?.errors) && batchRes.errors.length > 0) {
				throw new Error(`AC Calendar batch upsert error: ${batchRes.errors[0].message || JSON.stringify(batchRes.errors[0])}`);
			}

			const created = Array.isArray(batchRes?.items) ? batchRes.items[0] : null;
			if (!created?.id) {
				throw new Error('AC Calendar batch upsert did not return an event ID');
			}

			const wpId = String(created.id);
			this.externalIdToWpId.set(String(payload.external_id), wpId);

			return {
				externalId: wpId,
				etag: created.updated_at
			};
		}

		const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/events'), {
			method: 'POST',
			headers: this.getAuthHeaders(),
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			const errorText = await response.text().catch(() => '');
			throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errorText}`);
		}

		const created = await response.json();
		return {
			externalId: String(created.id),
			etag: created.updated_at
		};
	}

	async updateEvent(externalId: string, event: ExternalEvent): Promise<{ etag?: string }> {
		if (!this.config) {
			throw new Error('Provider not initialized');
		}

		if (externalId.startsWith('exception:')) {
			const [, masterWpId, ...keyParts] = externalId.split(':');
			const occurrenceKey = keyParts.join(':');
			if (!masterWpId || !occurrenceKey) {
				throw new Error(`Invalid exception externalId: ${externalId}`);
			}
			const res = await this.upsertException(masterWpId, occurrenceKey, event, true);
			return { etag: res.updated_at };
		}

		const payload = await this.buildEnrichedEventPayload(event);

		const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, `/events/${encodeURIComponent(externalId)}`), {
			method: 'PUT',
			headers: this.getAuthHeaders(),
			body: JSON.stringify(payload)
		});

		if (!response.ok) {
			const errorText = await response.text().catch(() => '');
			throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errorText}`);
		}

		const updated = await response.json();
		if (payload.external_id) {
			this.externalIdToWpId.set(String(payload.external_id), String(externalId));
		}

		return {
			etag: updated.updated_at
		};
	}

	async deleteEvent(externalId: string): Promise<void> {
		if (!this.config) {
			throw new Error('Provider not initialized');
		}

		let path: string;
		if (externalId.startsWith('exception:')) {
			const [, masterWpId, ...keyParts] = externalId.split(':');
			const occurrenceKey = keyParts.join(':');
			if (!masterWpId || !occurrenceKey) {
				return;
			}
			path = `/events/${encodeURIComponent(masterWpId)}/exceptions/${encodeURIComponent(occurrenceKey)}`;
		} else {
			path = `/events/${encodeURIComponent(externalId)}`;
		}

		const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, path), {
			method: 'DELETE',
			headers: this.getAuthHeaders()
		});

		if (!response.ok) {
			if (response.status === 404) {
				console.log(`[WP-AC-Calendar] Resource ${externalId} already deleted on WordPress`);
				return;
			}
			const errorText = await response.text().catch(() => '');
			throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errorText}`);
		}
	}

	private async upsertException(
		masterWpId: string,
		occurrenceKey: string,
		event: ExternalEvent,
		usePut = false
	): Promise<{ updated_at?: string }> {
		const isCancelled = event.status === 'cancelled';
		const exceptionType = isCancelled ? 'cancelled' : 'modified';

		const body: Record<string, any> = {
			occurrence_key: occurrenceKey,
			exception_type: exceptionType
		};

		if (!isCancelled) {
			const basePayload = this.mapEventToAcCalendarPayload(event);
			const venueIds = await this.resolveVenueIds(event);
			const organizers = await this.resolveOrganizers(event);

			const overrides: Record<string, any> = {
				title: basePayload.title,
				description: basePayload.description,
				start_datetime: basePayload.start_datetime,
				end_datetime: basePayload.end_datetime,
				all_day: basePayload.all_day,
				status: basePayload.status,
				highlighted: basePayload.highlighted,
				highlight_badge: basePayload.highlight_badge
			};

			if (venueIds.length > 0) {
				overrides.venue_ids = venueIds;
			}
			if (organizers.length > 0) {
				overrides.organizers = organizers;
			}

			body.overrides = overrides;
		}

		const path = usePut
			? `/events/${encodeURIComponent(masterWpId)}/exceptions/${encodeURIComponent(occurrenceKey)}`
			: `/events/${encodeURIComponent(masterWpId)}/exceptions`;

		const response = await fetch(buildAcCalendarApiUrl(this.baseUrl, path), {
			method: usePut ? 'PUT' : 'POST',
			headers: this.getAuthHeaders(),
			body: JSON.stringify(body)
		});

		if (!response.ok) {
			const errorText = await response.text().catch(() => '');
			throw new Error(`AC Calendar API error: ${response.status} ${response.statusText} - ${errorText}`);
		}

		return await response.json();
	}

	private async buildEnrichedEventPayload(event: ExternalEvent): Promise<Record<string, any>> {
		const payload = this.mapEventToAcCalendarPayload(event);

		const venueIds = await this.resolveVenueIds(event);
		if (venueIds.length > 0) {
			payload.venue_ids = venueIds;
		}

		const organizers = await this.resolveOrganizers(event);
		if (organizers.length > 0) {
			payload.organizers = organizers;
		}

		if (event.tags && event.tags.length > 0) {
			const tagIds: number[] = [];
			for (const tag of event.tags) {
				const tagId = await this.ensureTag(tag);
				if (tagId) tagIds.push(tagId);
			}
			if (tagIds.length > 0) {
				payload.tag_ids = tagIds;
			}
		}

		const defaultCatSetting = String(this.config?.settings?.defaultCategory || '').trim();
		if (defaultCatSetting) {
			const catIds: number[] = [];
			for (const entry of defaultCatSetting.split(',').map((s) => s.trim()).filter(Boolean)) {
				const catId = await this.ensureCategory(entry);
				if (catId) catIds.push(catId);
			}
			if (catIds.length > 0) {
				payload.category_ids = catIds;
			}
		}

		return payload;
	}

	private async resolveVenueIds(event: ExternalEvent): Promise<number[]> {
		const venueIds: number[] = [];
		const venuesToProcess =
			event.venues && event.venues.length > 0 ? event.venues : event.venue ? [event.venue] : [];

		for (const v of venuesToProcess) {
			const vId = await this.ensureVenue(v, v.id || event.metadata?.locationId || event.venueId);
			if (vId) venueIds.push(vId);
		}
		return venueIds;
	}

	private async resolveOrganizers(event: ExternalEvent): Promise<Array<{ id: number; role?: string }>> {
		if (!event.organizer) return [];
		const organizerId = await this.ensureOrganizer(event.organizer, event.metadata?.organizerId);
		if (!organizerId) return [];
		return [{ id: organizerId, role: 'Organizer' }];
	}

	private async ensureVenue(
		venue: NonNullable<ExternalEvent['venue']>,
		internalId?: string
	): Promise<number | undefined> {
		if (!this.config || !venue?.name || (venue as any).isPublic === false) return undefined;

		try {
			const cacheKey = internalId || venue.name.toLowerCase();
			if (this.venueCache.has(cacheKey)) {
				return this.venueCache.get(cacheKey);
			}
			if (this.venueCache.has(venue.name.toLowerCase())) {
				return this.venueCache.get(venue.name.toLowerCase());
			}

			const searchParams = new URLSearchParams({
				search: venue.name,
				per_page: '50'
			});

			const searchResponse = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/venues', searchParams), {
				method: 'GET',
				headers: this.getAuthHeaders()
			});

			let resolvedId: number | undefined;

			if (searchResponse.ok) {
				const searchResult = await searchResponse.json();
				const items: AcCalendarVenue[] = Array.isArray(searchResult?.items) ? searchResult.items : [];
				const targetName = venue.name.trim().toLowerCase();
				const match = items.find((v) => v.name?.trim().toLowerCase() === targetName);
				if (match?.id) {
					resolvedId = match.id;
				}
			}

			if (!resolvedId) {
				const venuePayload: Record<string, any> = {
					name: venue.name,
					address_line1: venue.address || '',
					city: venue.city || '',
					state: venue.province || '',
					postal_code: venue.zip || '',
					country: venue.country || '',
					phone: venue.phone || '',
					website: venue.website || ''
				};

				const createResponse = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/venues'), {
					method: 'POST',
					headers: this.getAuthHeaders(),
					body: JSON.stringify(venuePayload)
				});

				if (createResponse.ok) {
					const createdVenue = await createResponse.json();
					if (createdVenue?.id) {
						resolvedId = Number(createdVenue.id);
					}
				} else {
					const errorText = await createResponse.text().catch(() => '');
					console.error(`[WP-AC-Calendar] Failed to create venue: ${createResponse.status} - ${errorText}`);
				}
			}

			if (resolvedId) {
				this.venueCache.set(cacheKey, resolvedId);
				this.venueCache.set(venue.name.toLowerCase(), resolvedId);
			}

			return resolvedId;
		} catch (error) {
			console.error('[WP-AC-Calendar] Error ensuring venue:', error);
			return undefined;
		}
	}

	private async ensureOrganizer(
		organizer: NonNullable<ExternalEvent['organizer']>,
		internalId?: string
	): Promise<number | undefined> {
		if (!this.config || !organizer?.name || (organizer as any).isPublic === false) return undefined;

		try {
			const cacheKey = internalId || organizer.email?.toLowerCase() || organizer.name.toLowerCase();
			if (this.organizerCache.has(cacheKey)) {
				return this.organizerCache.get(cacheKey);
			}

			const searchParams = new URLSearchParams({
				search: organizer.email || organizer.name,
				per_page: '50'
			});

			const searchResponse = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/organizers', searchParams), {
				method: 'GET',
				headers: this.getAuthHeaders()
			});

			let resolvedId: number | undefined;

			if (searchResponse.ok) {
				const searchResult = await searchResponse.json();
				const items: AcCalendarOrganizer[] = Array.isArray(searchResult?.items) ? searchResult.items : [];
				if (organizer.email) {
					const targetEmail = organizer.email.trim().toLowerCase();
					const match = items.find((o) => o.email?.trim().toLowerCase() === targetEmail);
					if (match?.id) resolvedId = match.id;
				}
				if (!resolvedId) {
					const targetName = organizer.name.trim().toLowerCase();
					const match = items.find((o) => o.name?.trim().toLowerCase() === targetName);
					if (match?.id) resolvedId = match.id;
				}
			}

			if (!resolvedId) {
				const orgPayload: Record<string, any> = {
					name: organizer.name,
					email: organizer.email || '',
					phone: organizer.phone || '',
					website: organizer.website || ''
				};

				const createResponse = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/organizers'), {
					method: 'POST',
					headers: this.getAuthHeaders(),
					body: JSON.stringify(orgPayload)
				});

				if (createResponse.ok) {
					const createdOrg = await createResponse.json();
					if (createdOrg?.id) {
						resolvedId = Number(createdOrg.id);
					}
				} else {
					const errorText = await createResponse.text().catch(() => '');
					console.error(`[WP-AC-Calendar] Failed to create organizer: ${createResponse.status} - ${errorText}`);
				}
			}

			if (resolvedId) {
				this.organizerCache.set(cacheKey, resolvedId);
				if (organizer.email) this.organizerCache.set(organizer.email.toLowerCase(), resolvedId);
				this.organizerCache.set(organizer.name.toLowerCase(), resolvedId);
			}

			return resolvedId;
		} catch (error) {
			console.error('[WP-AC-Calendar] Error ensuring organizer:', error);
			return undefined;
		}
	}

	private async ensureTag(tag: { id: string; name: string; visibility?: string }): Promise<number | undefined> {
		if (!this.config || !tag?.name || (tag.visibility && tag.visibility !== 'external')) return undefined;

		try {
			const lowerName = tag.name.trim().toLowerCase();
			if (this.tagCache.has(lowerName)) {
				return this.tagCache.get(lowerName);
			}

			if (!this.tagsLoaded) {
				const listResp = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/tags'), {
					method: 'GET',
					headers: this.getAuthHeaders()
				});
				if (listResp.ok) {
					const existingTags = await listResp.json();
					if (Array.isArray(existingTags)) {
						for (const t of existingTags as AcCalendarTag[]) {
							if (t?.id && t?.name) {
								this.tagCache.set(t.name.trim().toLowerCase(), Number(t.id));
							}
						}
					}
				}
				this.tagsLoaded = true;
			}

			if (this.tagCache.has(lowerName)) {
				return this.tagCache.get(lowerName);
			}

			const createResp = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/tags'), {
				method: 'POST',
				headers: this.getAuthHeaders(),
				body: JSON.stringify({ name: tag.name.trim() })
			});

			if (createResp.ok) {
				const createdTag = await createResp.json();
				if (createdTag?.id) {
					const id = Number(createdTag.id);
					this.tagCache.set(lowerName, id);
					return id;
				}
			} else {
				const errorText = await createResp.text().catch(() => '');
				console.error(`[WP-AC-Calendar] Failed to create tag: ${createResp.status} - ${errorText}`);
			}
		} catch (error) {
			console.error('[WP-AC-Calendar] Error ensuring tag:', error);
		}

		return undefined;
	}

	private async ensureCategory(nameOrId: string): Promise<number | undefined> {
		const trimmed = nameOrId.trim();
		if (!this.config || !trimmed) return undefined;

		try {
			const lowerKey = trimmed.toLowerCase();
			if (this.categoryCache.has(lowerKey)) {
				return this.categoryCache.get(lowerKey);
			}

			if (!this.categoriesLoaded) {
				const listResp = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/categories'), {
					method: 'GET',
					headers: this.getAuthHeaders()
				});
				if (listResp.ok) {
					const existingCats = await listResp.json();
					if (Array.isArray(existingCats)) {
						for (const c of existingCats as AcCalendarCategory[]) {
							if (c?.id) {
								this.categoryCache.set(String(c.id), Number(c.id));
								if (c.name) this.categoryCache.set(c.name.trim().toLowerCase(), Number(c.id));
								if (c.slug) this.categoryCache.set(c.slug.trim().toLowerCase(), Number(c.id));
							}
						}
					}
				}
				this.categoriesLoaded = true;
			}

			if (this.categoryCache.has(lowerKey)) {
				return this.categoryCache.get(lowerKey);
			}

			if (/^\d+$/.test(trimmed)) {
				return Number(trimmed);
			}

			const createResp = await fetch(buildAcCalendarApiUrl(this.baseUrl, '/categories'), {
				method: 'POST',
				headers: this.getAuthHeaders(),
				body: JSON.stringify({ name: trimmed })
			});

			if (createResp.ok) {
				const createdCat = await createResp.json();
				if (createdCat?.id) {
					const id = Number(createdCat.id);
					this.categoryCache.set(lowerKey, id);
					this.categoryCache.set(String(id), id);
					return id;
				}
			}
		} catch (error) {
			console.error('[WP-AC-Calendar] Error ensuring category:', error);
		}

		return undefined;
	}

	public mapEventToAcCalendarPayload(event: ExternalEvent): Record<string, any> {
		const formattedDescription = formatProviderDescription(event, {
			supportsHtml: true,
			configLanguage: this.config?.settings?.preferredLanguage,
			skipSignUpPrompt: this.supportsNativeSignUp
		});

		const tz = event.startTimeZone || process.env.TZ || 'Europe/Berlin';
		const isAllDay = Boolean(event.isAllDay);

		const startDate = event.startDateTime ? new Date(event.startDateTime) : new Date();
		let endDate = event.endDateTime
			? new Date(event.endDateTime)
			: isAllDay
				? new Date(startDate)
				: new Date(startDate.getTime() + 60 * 60 * 1000);

		if (endDate.getTime() < startDate.getTime()) {
			endDate = new Date(startDate);
		}

		const startLocal = formatLocalIso(startDate, tz);
		const endLocal = formatLocalIso(endDate, event.endTimeZone || tz);

		const start_datetime = isAllDay ? `${startLocal.slice(0, 10)}T00:00:00` : startLocal;
		let end_datetime = isAllDay ? `${endLocal.slice(0, 10)}T23:59:59` : endLocal;
		if (end_datetime < start_datetime) {
			end_datetime = isAllDay ? `${startLocal.slice(0, 10)}T23:59:59` : start_datetime;
		}

		const status: AcCalendarEvent['status'] =
			event.status === 'cancelled'
				? 'cancelled'
				: event.status === 'tentative'
					? 'tentative'
					: 'scheduled';

		const externalId = String(event.metadata?.app_event_id || event.metadata?.eventId || '').trim();

		const appBaseUrl = (
			PUBLIC_BASE_URL ||
			BETTER_AUTH_URL ||
			(typeof process !== 'undefined' ? process.env?.PUBLIC_BASE_URL || process.env?.BETTER_AUTH_URL : '') ||
			''
		).replace(/\/+$/, '');

		const externalUrl =
			event.metadata?.eventId && appBaseUrl
				? `${appBaseUrl}/events/${event.metadata.eventId}/view`
				: event.source?.url || '';

		const ticketUrl =
			event.signUp && event.signUp.mode !== 'off' && event.signUp.signUpUrl
				? event.signUp.signUpUrl
				: '';

		const isPriceUnknown = Boolean(
			event.ticketPriceUnknown ||
			event.metadata?.ticketPriceUnknown ||
			(event.ticketPrice &&
				['unbekannt', 'unknown', 'bitte erfragen', 'preis bitte erfragen'].includes(
					event.ticketPrice.trim().toLowerCase()
				))
		);
		const priceLabel = isPriceUnknown ? '' : String(event.ticketPrice || '').trim();

		const highlightTag = String(this.config?.settings?.highlightTag || '').trim().toLowerCase();
		const isHighlighted =
			Boolean(highlightTag) &&
			Boolean(
				event.tags?.some((t) => {
					const vis = (t as any).visibility;
					if (vis && vis !== 'external') return false;
					return t.name?.trim().toLowerCase() === highlightTag;
				})
			);
		const highlightBadge = isHighlighted ? String(this.config?.settings?.highlightBadge || '').trim() : '';

		const recurrence =
			event.recurrence && event.recurrence.length > 0
				? parseRRuleToAcCalendarRecurrence(event.recurrence[0], event.metadata?.exdates)
				: null;

		const customFields: Record<string, any> = {
			...(event.metadata?.customFields && typeof event.metadata.customFields === 'object'
				? event.metadata.customFields
				: {}),
			...(externalId ? { atcost_event_id: externalId } : {})
		};

		const payload: Record<string, any> = {
			title: event.summary || 'Untitled Event',
			description: formattedDescription ?? '',
			start_datetime,
			end_datetime,
			timezone: tz,
			all_day: isAllDay,
			status,
			highlighted: isHighlighted,
			highlight_badge: highlightBadge,
			featured_image_url: event.image?.url || '',
			external_url: externalUrl,
			ticket_url: ticketUrl,
			price_label: priceLabel,
			recurrence,
			custom_fields: customFields
		};

		if (externalId) {
			payload.external_id = externalId;
		}

		return payload;
	}
}
