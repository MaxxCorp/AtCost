/**
 * Shared pure utilities for event sign-up management, closure date checks,
 * and default "Kontakt" contact resolution.
 */

import { parseDateTime, toZoned } from '@internationalized/date';
import { getContactHeadcount } from './participants.js';

export const DEFAULT_SIGN_UP_CLOSURE_TIME = '23:59';

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/**
 * Lightweight HTML sanitizer for email templates that strips dangerous executable tags and
 * attributes while preserving safe rich-text markup such as `<p>` and `<a href="...">`.
 * Plain-text input without HTML tags is escaped safely so line breaks still render.
 */
export function sanitizeEmailDescriptionHtml(raw: string | null | undefined): string {
	if (!raw) return '';

	const hasHtmlTags = /<[a-z][\s\S]*>/i.test(raw);
	if (!hasHtmlTags) {
		return escapeHtml(raw);
	}

	return raw
		.replace(/<\s*(script|iframe|object|embed|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
		.replace(/<\s*(script|iframe|object|embed)\b[^>]*\/?>/gi, '')
		.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
		.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

export function parseBoolFlag(val: unknown): boolean {
	return val === true || val === 'true' || val === 'on' || val === '1' || val === 1;
}

/**
 * Combines a local YYYY-MM-DD date, optional HH:mm time (defaulting to 23:59),
 * and an optional IANA timezone (defaulting to runtime local timezone) into a UTC ISO string.
 */
export function combineSignUpClosureDateTime(
	dateStr: string | null | undefined,
	timeStr?: string | null,
	timeZone?: string | null
): string {
	const cleanDate = (dateStr || '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return '';

	const rawTime = (timeStr || '').trim();
	const normalizedTime = /^\d{2}:\d{2}(:\d{2})?$/.test(rawTime)
		? rawTime.length === 5
			? `${rawTime}:00`
			: rawTime
		: `${DEFAULT_SIGN_UP_CLOSURE_TIME}:00`;

	const dString = `${cleanDate}T${normalizedTime}`;
	const calendarDate = parseDateTime(dString);

	const candidates = [
		(timeZone || '').trim(),
		Intl.DateTimeFormat().resolvedOptions().timeZone
	].filter(Boolean);

	for (const tz of candidates) {
		try {
			return toZoned(calendarDate, tz).toDate().toISOString();
		} catch {
			// Ignore invalid/partial timezone while typing and try fallback
		}
	}

	const fallback = new Date(dString);
	return isNaN(fallback.getTime()) ? '' : fallback.toISOString();
}

/**
 * Parses a signup closure date/timestamp into a Date instant (or null if empty/invalid).
 * Bare YYYY-MM-DD strings without a time component default to 23:59 UTC.
 */
export function parseSignUpClosureDate(val: string | Date | null | undefined): Date | null {
	if (!val) return null;
	if (val instanceof Date) {
		return isNaN(val.getTime()) ? null : val;
	}
	const trimmed = String(val).trim();
	if (!trimmed) return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		const d = new Date(`${trimmed}T${DEFAULT_SIGN_UP_CLOSURE_TIME}:00.000Z`);
		return isNaN(d.getTime()) ? null : d;
	}
	const parsed = new Date(trimmed);
	return isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Extracts `{ date: 'YYYY-MM-DD', time: 'HH:mm' }` for a signup closure timestamp
 * in the given IANA timezone (or the runtime local timezone if omitted).
 */
export function extractSignUpClosureParts(
	val: string | Date | null | undefined,
	timeZone?: string
): { date: string; time: string } {
	const d = parseSignUpClosureDate(val);
	if (!d) return { date: '', time: '' };

	try {
		const formatter = new Intl.DateTimeFormat('en-CA', {
			...(timeZone ? { timeZone } : {}),
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			hour12: false
		});
		const parts = formatter.formatToParts(d);
		const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
		const year = get('year');
		const month = get('month');
		const day = get('day');
		let hour = get('hour');
		if (hour === '24') hour = '00';
		const minute = get('minute');
		if (year && month && day && hour && minute) {
			return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
		}
	} catch {
		// Fall through to local getters if timeZone is invalid
	}

	const year = d.getFullYear();
	const month = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	const hours = String(d.getHours()).padStart(2, '0');
	const minutes = String(d.getMinutes()).padStart(2, '0');
	return { date: `${year}-${month}-${day}`, time: `${hours}:${minutes}` };
}

/**
 * Extracts a normalized YYYY-MM-DD string from a Date or ISO/date string in the given
 * timezone (or runtime local timezone), or "" if empty/invalid.
 */
export function formatSignUpClosureDateYmd(
	val: string | Date | null | undefined,
	timeZone?: string
): string {
	return extractSignUpClosureParts(val, timeZone).date;
}

/**
 * Returns true if the closure timestamp resolves to the default end-of-day time (23:59)
 * in the target timezone (or runtime local timezone).
 */
export function isSignUpClosureDefaultTime(
	val: string | Date | null | undefined,
	timeZone?: string
): boolean {
	return extractSignUpClosureParts(val, timeZone).time === DEFAULT_SIGN_UP_CLOSURE_TIME;
}

/**
 * Checks whether online registration has closed for an event.
 * Closure applies only to mandatory sign-up (`signUpMode === 'required'`) with a closure timestamp,
 * closing once `now` reaches or passes the closure instant.
 */
export function isSignUpClosed(
	signUpMode: string | null | undefined,
	signUpClosureDate: string | Date | null | undefined,
	now: Date = new Date()
): boolean {
	if (signUpMode !== 'required') return false;
	const closure = parseSignUpClosureDate(signUpClosureDate);
	if (!closure) return false;
	return now.getTime() >= closure.getTime();
}

/**
 * Parses a positive whole-number capacity from a number or string such as `"50 people"`.
 * Returns `null` when empty, negative, zero, or non-numeric.
 */
export function parsePositiveCapacity(raw: unknown): number | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === 'number') {
		return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
	}
	const str = String(raw).trim();
	if (!str || str.startsWith('-')) return null;
	const match = str.match(/\d+/);
	if (!match) return null;
	const parsed = Number.parseInt(match[0], 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export type DefaultSignUpCapacityResult = {
	capacity: number | null;
	source: 'rooms' | 'locations' | null;
};

/**
 * Computes the default self-signup maximum capacity from associated room resources
 * (priority 1: sum of `maxOccupancy` for `type === 'room'`) or associated locations
 * (priority 2: sum of parsed positive `capacity` across locations).
 */
export function resolveDefaultSignUpCapacity(
	resources?: Array<{ type?: string | null; maxOccupancy?: number | null }> | null,
	locations?: Array<{ capacity?: string | number | null }> | null
): DefaultSignUpCapacityResult {
	if (Array.isArray(resources)) {
		let roomSum = 0;
		for (const r of resources) {
			if (r?.type !== 'room') continue;
			const occ = parsePositiveCapacity(r.maxOccupancy);
			if (occ !== null) roomSum += occ;
		}
		if (roomSum > 0) {
			return { capacity: roomSum, source: 'rooms' };
		}
	}
	if (Array.isArray(locations)) {
		let locSum = 0;
		for (const l of locations) {
			const cap = parsePositiveCapacity(l?.capacity);
			if (cap !== null) locSum += cap;
		}
		if (locSum > 0) {
			return { capacity: locSum, source: 'locations' };
		}
	}
	return { capacity: null, source: null };
}

/**
 * Resolves the active maximum participant limit for self-signup when mode is
 * `'recommended'` or `'required'` and `signUpLimitEnabled` is true.
 */
export function resolveEffectiveSignUpMaxParticipants(
	event:
		| {
				signUpMode?: string | null;
				signUpLimitEnabled?: boolean | string | null;
				signUpMaxParticipants?: number | string | null;
		  }
		| null
		| undefined
): number | null {
	if (!event) return null;
	if (event.signUpMode !== 'recommended' && event.signUpMode !== 'required') return null;
	if (!parseBoolFlag(event.signUpLimitEnabled)) return null;
	return parsePositiveCapacity(event.signUpMaxParticipants);
}

/**
 * Computes the total registered headcount from associated event contacts,
 * accounting for each non-declined contact's `partySize` (>= 1).
 */
export function computeEventContactsHeadcount(
	event:
		| {
				signUpOccupancy?: number | null;
				contacts?: any[];
				participationStatuses?: Record<string, string>;
		  }
		| null
		| undefined
): number {
	if (!event) return 0;
	if (typeof event.signUpOccupancy === 'number' && Number.isFinite(event.signUpOccupancy)) {
		return Math.max(0, Math.floor(event.signUpOccupancy));
	}
	if (!Array.isArray(event.contacts) || event.contacts.length === 0) return 0;
	let total = 0;
	for (const c of event.contacts) {
		const id = typeof c === 'string' ? c : c?.id ?? c?.contact?.id;
		const statusFromMap = id ? event.participationStatuses?.[id] : undefined;
		const participationStatus =
			typeof c === 'object' && c !== null
				? c.participationStatus ?? statusFromMap
				: statusFromMap;
		const partySize = typeof c === 'object' && c !== null ? c.partySize : 1;
		total += getContactHeadcount({ partySize, participationStatus });
	}
	return total;
}

export function isSignUpOccupancyReached(
	occupancy: number,
	maxParticipants: number | null | undefined
): boolean {
	return (
		maxParticipants !== null &&
		maxParticipants !== undefined &&
		Number.isFinite(maxParticipants) &&
		maxParticipants > 0 &&
		occupancy >= maxParticipants
	);
}

export function getSignUpRemainingSpots(
	occupancy: number,
	maxParticipants: number | null | undefined
): number | null {
	if (
		maxParticipants === null ||
		maxParticipants === undefined ||
		!Number.isFinite(maxParticipants) ||
		maxParticipants <= 0
	) {
		return null;
	}
	return Math.max(0, maxParticipants - occupancy);
}

/**
 * Checks whether self-signup is closed due to either the mandatory closure timestamp
 * having elapsed OR the optional capacity limit (`signUpLimitEnabled`) having been reached.
 */
export function isEventSignUpClosed(
	event:
		| {
				signUpMode?: string | null;
				signUpClosureDate?: string | Date | null;
				signUpLimitEnabled?: boolean | string | null;
				signUpMaxParticipants?: number | string | null;
				signUpOccupancy?: number | null;
				contacts?: any[];
				participationStatuses?: Record<string, string>;
		  }
		| null
		| undefined,
	now: Date = new Date()
): boolean {
	if (!event) return false;
	if (event.signUpMode !== 'recommended' && event.signUpMode !== 'required') return false;
	if (isSignUpClosed(event.signUpMode, event.signUpClosureDate, now)) return true;
	const max = resolveEffectiveSignUpMaxParticipants(event);
	if (max === null) return false;
	return isSignUpOccupancyReached(computeEventContactsHeadcount(event), max);
}

/**
 * Formats a signup closure date (and optional time when differing from default 23:59)
 * for UI display in the viewer's local timezone (or explicit `timeZone`).
 */
export function formatSignUpClosureDateDisplay(
	val: string | Date | null | undefined,
	locale?: string,
	timeZone?: string
): string {
	const d = parseSignUpClosureDate(val);
	if (!d) return '';
	const datePart = d.toLocaleDateString(locale || undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		...(timeZone ? { timeZone } : {})
	});
	if (isSignUpClosureDefaultTime(d, timeZone)) {
		return datePart;
	}
	const timePart = d.toLocaleTimeString(locale || undefined, {
		hour: '2-digit',
		minute: '2-digit',
		...(timeZone ? { timeZone } : {})
	});
	return `${datePart}, ${timePart}`;
}

/**
 * Formats a compact closure date string (without year) for space-constrained kiosk layouts,
 * appending the time only when it differs from the default 23:59.
 */
export function formatSignUpClosureDateShort(
	val: string | Date | null | undefined,
	locale?: string,
	timeZone?: string
): string {
	const d = parseSignUpClosureDate(val);
	if (!d) return '';
	const isDe = (locale || '').toLowerCase().startsWith('de');
	const datePart = d.toLocaleDateString(locale || undefined, {
		year: '2-digit',
		month: isDe ? '2-digit' : 'numeric',
		day: isDe ? '2-digit' : 'numeric',
		...(timeZone ? { timeZone } : {})
	});
	if (isSignUpClosureDefaultTime(d, timeZone)) {
		return datePart;
	}
	const timePart = d.toLocaleTimeString(locale || undefined, {
		hour: isDe ? '2-digit' : 'numeric',
		minute: '2-digit',
		...(timeZone ? { timeZone } : {})
	});
	return `${datePart} ${timePart}`;
}

/**
 * Formats only the time part of a signup closure date when it differs from the default 23:59.
 * Returns `""` when unset or equal to default 23:59.
 */
export function formatSignUpClosureTimeText(
	val: string | Date | null | undefined,
	locale?: string,
	timeZone?: string,
	compact = false
): string {
	const d = parseSignUpClosureDate(val);
	if (!d || isSignUpClosureDefaultTime(d, timeZone)) return '';
	const isDe = (locale || '').toLowerCase().startsWith('de');
	return d.toLocaleTimeString(locale || undefined, {
		hour: compact && !isDe ? 'numeric' : '2-digit',
		minute: '2-digit',
		...(timeZone ? { timeZone } : {})
	});
}

/**
 * Normalizes a signup recurrence field (`string | string[] | null | undefined`) into
 * a non-empty `string[]` (matching `event.recurrence`), or `null` when empty.
 */
export function normalizeSignUpRecurrence(
	val: string | string[] | null | undefined
): string[] | null {
	if (!val) return null;
	if (Array.isArray(val)) {
		const cleaned = val
			.map((s) => (typeof s === 'string' ? s.trim() : ''))
			.filter((s) => s.length > 0);
		return cleaned.length > 0 ? cleaned : null;
	}
	if (typeof val === 'string') {
		const trimmed = val.trim();
		return trimmed.length > 0 ? [trimmed] : null;
	}
	return null;
}

/**
 * Produces a single, ultra-compact signup cue string for kiosk layouts when `signUpMode === 'required'`.
 * Returns `""` when not required so callers can guard rendering easily.
 */
export function formatKioskSignUpCompact(
	event: {
		signUpMode?: string | null;
		signUpClosureDate?: string | Date | null;
		signUpRecurrence?: string[] | string | null;
		signUpLimitEnabled?: boolean | string | null;
		signUpMaxParticipants?: number | string | null;
		signUpOccupancy?: number | null;
		contacts?: any[];
		participationStatuses?: Record<string, string>;
		resolvedSignUpContact?: { name?: string | null; phone?: string | null; email?: string | null } | null;
	} | null | undefined,
	labels: {
		req: string;
		by: (date: string) => string;
		orContact: (contact: string) => string;
		closed: string;
		full?: (current: number, max: number) => string;
		reqPlain?: string;
		reqContact?: (contact: string) => string;
		byPlain?: (date: string) => string;
		viaContact?: (contact: string) => string;
	},
	locale?: string,
	timeZone?: string,
	options?: {
		recurringDeadlineLabel?: string;
		allOccurrencesClosed?: boolean;
		allOccurrencesFull?: boolean;
		showQrCode?: boolean;
	}
): string {
	if (!event || (event.signUpMode !== 'required' && event.signUpMode !== 'recommended')) {
		return '';
	}

	const c = event.resolvedSignUpContact;
	const contactChannel = c?.phone?.trim() || c?.email?.trim() || '';
	const recurringLabel = options?.recurringDeadlineLabel?.trim();
	const showQrCode = options?.showQrCode ?? true;

	const max = resolveEffectiveSignUpMaxParticipants(event);
	const occ = computeEventContactsHeadcount(event);
	const isSingleFull = isSignUpOccupancyReached(occ, max);
	const isFull = recurringLabel ? Boolean(options?.allOccurrencesFull) : isSingleFull;

	if (event.signUpMode === 'recommended') {
		if (!isFull) return '';
		return max !== null && labels.full ? labels.full(occ, max) : labels.closed;
	}

	if (isFull) {
		const fullLabel = max !== null && labels.full ? labels.full(occ, max) : labels.closed;
		return contactChannel ? `${fullLabel} (${contactChannel})` : fullLabel;
	}

	const isClosed = recurringLabel
		? Boolean(options?.allOccurrencesClosed)
		: isSignUpClosed(event.signUpMode, event.signUpClosureDate);

	if (isClosed) {
		return contactChannel ? `${labels.closed} (${contactChannel})` : labels.closed;
	}

	const deadlineText =
		recurringLabel || formatSignUpClosureDateShort(event.signUpClosureDate, locale, timeZone);

	if (showQrCode) {
		const base = deadlineText ? labels.by(deadlineText) : labels.req;
		return contactChannel ? `${base}${labels.orContact(contactChannel)}` : base;
	}

	if (deadlineText) {
		const base = labels.byPlain ? labels.byPlain(deadlineText) : deadlineText;
		return contactChannel && labels.viaContact
			? `${base}${labels.viaContact(contactChannel)}`
			: base;
	}

	if (contactChannel && labels.reqContact) {
		return labels.reqContact(contactChannel);
	}
	return labels.reqPlain ?? labels.req;
}

/**
 * Normalizes event sign-up persistence fields. When signUpMode is `'off'`,
 * all signup fields are cleared. When `'recommended'`, capacity limits are preserved
 * while closure date, signup recurrence, and contact overrides are cleared.
 */
export function extractSignUpFields(data: {
	signUpMode?: string | null;
	signUpClosureDate?: string | Date | null;
	signUpRecurrence?: string[] | string | null;
	signUpContactId?: string | null;
	signUpContactOverridden?: boolean | string | null;
	signUpLimitEnabled?: boolean | string | null;
	signUpMaxParticipants?: number | string | null;
	signUpMaxParticipantsOverridden?: boolean | string | null;
	recurrence?: string[] | string | null;
}) {
	const mode = (data.signUpMode || 'off') as 'off' | 'recommended' | 'required';
	if (mode === 'off') {
		return {
			signUpMode: mode,
			signUpClosureDate: null as Date | null,
			signUpRecurrence: null as string[] | null,
			signUpContactId: null as string | null,
			signUpContactOverridden: false,
			signUpLimitEnabled: false,
			signUpMaxParticipants: null as number | null,
			signUpMaxParticipantsOverridden: false
		};
	}

	const limitEnabled = parseBoolFlag(data.signUpLimitEnabled);
	const maxParticipants = limitEnabled ? parsePositiveCapacity(data.signUpMaxParticipants) : null;
	const maxOverridden = limitEnabled ? parseBoolFlag(data.signUpMaxParticipantsOverridden) : false;

	if (mode !== 'required') {
		return {
			signUpMode: mode,
			signUpClosureDate: null as Date | null,
			signUpRecurrence: null as string[] | null,
			signUpContactId: null as string | null,
			signUpContactOverridden: false,
			signUpLimitEnabled: limitEnabled,
			signUpMaxParticipants: maxParticipants,
			signUpMaxParticipantsOverridden: maxOverridden
		};
	}

	const closureDate = parseSignUpClosureDate(data.signUpClosureDate);
	const rawContactId =
		typeof data.signUpContactId === 'string' ? data.signUpContactId.trim() : '';

	const explicitSignUpRecurrence = normalizeSignUpRecurrence(data.signUpRecurrence);
	const seriesRecurrence = normalizeSignUpRecurrence(data.recurrence);
	const explicitlyCleared =
		typeof data.signUpRecurrence === 'string' && data.signUpRecurrence.trim() === '';
	const effectiveSignUpRecurrence =
		explicitSignUpRecurrence ?? (explicitlyCleared ? null : seriesRecurrence);

	return {
		signUpMode: mode,
		signUpClosureDate: closureDate,
		signUpRecurrence: effectiveSignUpRecurrence,
		signUpContactId: rawContactId.length > 0 ? rawContactId : null,
		signUpContactOverridden: parseBoolFlag(data.signUpContactOverridden),
		signUpLimitEnabled: limitEnabled,
		signUpMaxParticipants: maxParticipants,
		signUpMaxParticipantsOverridden: maxOverridden
	};
}

/**
 * Matches the primary contact role name ("Kontakt" or English "Contact").
 */
export function isKontaktRoleName(name: string | null | undefined): boolean {
	if (!name) return false;
	const norm = name.trim().toLowerCase();
	return norm === 'kontakt' || norm === 'contact';
}

/**
 * Finds the contact in the event's Contacts Manager that currently has the "Kontakt" role
 * (preferring exact "Kontakt" match, then English "Contact").
 */
export function findDefaultKontaktContact<T extends { id?: string; roles?: any[] }>(
	contacts: T[],
	contactRolesState: Record<string, string[]>,
	availableRoles: Array<{ id: string; name: string }>
): T | null {
	if (!Array.isArray(contacts) || contacts.length === 0) return null;

	const roleNameById = new Map<string, string>();
	for (const r of availableRoles) {
		if (r?.id) roleNameById.set(r.id, (r.name || '').trim().toLowerCase());
	}

	const getContactRoleNames = (c: T): string[] => {
		const id = c?.id;
		const assignedIds = id ? contactRolesState[id] : undefined;
		if (roleNameById.size > 0) {
			if (!Array.isArray(assignedIds) || assignedIds.length === 0) return [];
			return assignedIds.map((rid) => roleNameById.get(rid) || '').filter(Boolean);
		}
		if (Array.isArray(assignedIds) && assignedIds.length === 0) return [];
		// Fallback to embedded roles only while availableRoles hasn't loaded yet
		if (Array.isArray(c?.roles)) {
			return c.roles
				.map((r: any) =>
					(typeof r === 'string' ? r : r?.name || r?.role?.name || '').trim().toLowerCase()
				)
				.filter(Boolean);
		}
		return [];
	};

	let contactAliasMatch: T | null = null;
	for (const c of contacts) {
		const roleNames = getContactRoleNames(c);
		if (roleNames.includes('kontakt')) return c;
		if (!contactAliasMatch && roleNames.includes('contact')) {
			contactAliasMatch = c;
		}
	}
	return contactAliasMatch;
}
