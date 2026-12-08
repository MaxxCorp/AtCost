import { RRule } from '#lib/utils/rrule-compat.js';
import { rruleDateToZoned } from '#lib/server/events/recurrence.js';

export const BERLIN_TZ = 'Europe/Berlin';
export const BERLIN_DE_MH_MAX_HORIZON_DAYS = 364; // 365 inclusive calendar days: [today, today + 364]
export const DEFAULT_MAX_FALLBACK_DATES = 52;

export interface BerlinDeMhDatePlanInput {
	startDateTime: Date | string;
	endDateTime?: Date | string | null;
	startTimeZone?: string | null;
	endTimeZone?: string | null;
	isAllDay?: boolean;
	recurrence?: string[] | string | null;
	exdates?: string[] | null;
	exceptionOriginalStartTimes?: string[] | null;
	now?: Date;
	maxFallbackDates?: number;
}

export interface BerlinDeMhRuleEntry {
	terminregel: string;
	daterefdatum: string;
	daterefende: string;
	startTime: string;
	endTime?: string;
}

export interface BerlinDeMhSingleDateEntry {
	date: string;
	startTime: string;
	endTime?: string;
}

export type BerlinDeMhDatePlan =
	| {
			kind: 'single';
			terminmodus: '1';
			date: string;
			startTime: string;
			endTime?: string;
	  }
	| {
			kind: 'rules';
			terminmodus: '2' | '3';
			rules: BerlinDeMhRuleEntry[];
			excludeDatesDE: string[];
	  }
	| {
			kind: 'weekly_special';
			terminmodus: '4';
			weekdays: number[]; // Berlin.de indices: 2 (Mo) .. 8 (So)
			daterefdatum: string;
			daterefende: string;
			startTime: string;
			endTime?: string;
			excludeDatesDE: string[];
	  }
	| {
			kind: 'individual_dates';
			terminmodus: '1';
			dates: BerlinDeMhSingleDateEntry[];
			truncated: boolean;
	  }
	| {
			kind: 'empty';
			reason: string;
	  };

interface CalendarDate {
	year: number;
	month: number; // 1..12
	day: number; // 1..31
}

interface WallClock extends CalendarDate {
	hour: number;
	minute: number;
	second: number;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function toValidDate(val: Date | string | null | undefined): Date | null {
	if (!val) return null;
	const d = val instanceof Date ? val : new Date(val);
	return isNaN(d.getTime()) ? null : d;
}

export function getWallClockInTimeZone(date: Date, timeZone: string = BERLIN_TZ): WallClock {
	try {
		const formatter = new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hour12: false
		});
		const parts = formatter.formatToParts(date);
		const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
		let hour = parseInt(get('hour'), 10);
		if (hour === 24) hour = 0;
		return {
			year: parseInt(get('year'), 10),
			month: parseInt(get('month'), 10),
			day: parseInt(get('day'), 10),
			hour,
			minute: parseInt(get('minute'), 10),
			second: parseInt(get('second'), 10)
		};
	} catch {
		return {
			year: date.getUTCFullYear(),
			month: date.getUTCMonth() + 1,
			day: date.getUTCDate(),
			hour: date.getUTCHours(),
			minute: date.getUTCMinutes(),
			second: date.getUTCSeconds()
		};
	}
}

export function getBerlinCalendarDate(date: Date): CalendarDate {
	const wc = getWallClockInTimeZone(date, BERLIN_TZ);
	return { year: wc.year, month: wc.month, day: wc.day };
}

function calendarDateToUtcMs(c: CalendarDate): number {
	return Date.UTC(c.year, c.month - 1, c.day);
}

function addCalendarDays(c: CalendarDate, days: number): CalendarDate {
	const d = new Date(calendarDateToUtcMs(c) + days * ONE_DAY_MS);
	return {
		year: d.getUTCFullYear(),
		month: d.getUTCMonth() + 1,
		day: d.getUTCDate()
	};
}

function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
	return calendarDateToUtcMs(a) - calendarDateToUtcMs(b);
}

/** Format CalendarDate as DD.MM.YYYY */
export function formatCalendarDateDE(c: CalendarDate): string {
	const dd = String(c.day).padStart(2, '0');
	const mm = String(c.month).padStart(2, '0');
	const yyyy = String(c.year).padStart(4, '0');
	return `${dd}.${mm}.${yyyy}`;
}

/** Format Date in Europe/Berlin timezone as DD.MM.YYYY */
export function formatBerlinDateDE(date: Date): string {
	return formatCalendarDateDE(getBerlinCalendarDate(date));
}

/** Format Date in Europe/Berlin timezone as HH:MM */
export function formatBerlinTime(date: Date): string {
	const wc = getWallClockInTimeZone(date, BERLIN_TZ);
	return `${String(wc.hour).padStart(2, '0')}:${String(wc.minute).padStart(2, '0')}`;
}

/** Return RRule weekday (0 = MO .. 6 = SU) for a CalendarDate */
function getRRuleWeekday(c: CalendarDate): number {
	const utcDay = new Date(calendarDateToUtcMs(c)).getUTCDay(); // 0=SU..6=SA
	return (utcDay + 6) % 7;
}

function extractRRuleString(recurrence: string[] | string | null | undefined): string | null {
	if (!recurrence) return null;
	if (Array.isArray(recurrence)) {
		const first = recurrence.find((r) => typeof r === 'string' && r.trim().length > 0);
		return first ? first.trim() : null;
	}
	return typeof recurrence === 'string' && recurrence.trim().length > 0 ? recurrence.trim() : null;
}

function parseExcludeDateDE(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const dateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (dateOnly) {
		return `${dateOnly[3]}.${dateOnly[2]}.${dateOnly[1]}`;
	}
	const parsed = new Date(trimmed);
	if (isNaN(parsed.getTime())) return null;
	return formatBerlinDateDE(parsed);
}

function collectExcludeDates(
	exdates?: string[] | null,
	exceptionOriginalStartTimes?: string[] | null
): { excludeDatesDE: Set<string>; excludeExactSet: Set<string> } {
	const excludeDatesDE = new Set<string>();
	const excludeExactSet = new Set<string>();

	const addRaw = (raw: unknown) => {
		if (typeof raw !== 'string') return;
		const de = parseExcludeDateDE(raw);
		if (de) excludeDatesDE.add(de);
		const d = new Date(raw);
		if (!isNaN(d.getTime())) {
			excludeExactSet.add(d.toISOString());
			excludeExactSet.add(String(d.getTime()));
		}
	};

	if (Array.isArray(exdates)) {
		for (const ex of exdates) addRaw(ex);
	}
	if (Array.isArray(exceptionOriginalStartTimes)) {
		for (const orig of exceptionOriginalStartTimes) addRaw(orig);
	}

	return { excludeDatesDE, excludeExactSet };
}

function extractWeekdaysFromByweekday(
	byweekday: any
): { weekdays: number[]; hasNth: boolean; entries: Array<{ weekday: number; n?: number }> } {
	if (byweekday === undefined || byweekday === null) {
		return { weekdays: [], hasNth: false, entries: [] };
	}
	const rawArr = Array.isArray(byweekday) ? byweekday : [byweekday];
	const entries: Array<{ weekday: number; n?: number }> = [];
	const weekdaySet = new Set<number>();
	let hasNth = false;

	for (const item of rawArr) {
		if (typeof item === 'number' && item >= 0 && item <= 6) {
			entries.push({ weekday: item });
			weekdaySet.add(item);
		} else if (item && typeof item === 'object' && typeof item.weekday === 'number') {
			const n = typeof item.n === 'number' && item.n !== 0 ? item.n : undefined;
			if (n !== undefined) hasNth = true;
			entries.push({ weekday: item.weekday, n });
			weekdaySet.add(item.weekday);
		}
	}

	return {
		weekdays: Array.from(weekdaySet).sort((a, b) => a - b),
		hasNth,
		entries
	};
}

function arraysEqual(a: number[], b: number[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function formatTimeRange(
	startDate: Date,
	endDate: Date | null,
	isAllDay: boolean,
	durationMs: number
): { startTime: string; endTime?: string } {
	if (isAllDay) {
		return { startTime: '00:00' };
	}
	const startTime = formatBerlinTime(startDate);
	if (endDate && durationMs > 0 && durationMs < ONE_DAY_MS) {
		return { startTime, endTime: formatBerlinTime(endDate) };
	}
	return { startTime };
}

function buildWallClockUtc(wc: WallClock): Date {
	return new Date(Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, wc.second));
}

function hasUnsupportedRRuleModifiers(ruleOptions: any): boolean {
	const hasVal = (v: unknown) =>
		v !== undefined && v !== null && (!Array.isArray(v) || v.length > 0);
	return (
		hasVal(ruleOptions.bymonth) ||
		hasVal(ruleOptions.bymonthday) ||
		hasVal(ruleOptions.byyearday) ||
		hasVal(ruleOptions.byweekno) ||
		hasVal(ruleOptions.byhour) ||
		hasVal(ruleOptions.byminute) ||
		hasVal(ruleOptions.bysecond)
	);
}

/**
 * Computes the Berlin.de MH date/recurrence submission plan for an event.
 * Maps single events, bounded/unbounded recurring rules, multi-weekday rules,
 * exdates/exceptions, and complex rules (via individual-date fallback) while
 * enforcing Berlin.de's [today, today + 364 days] window and non-empty daterefende constraint.
 */
export function planBerlinDeMhDate(input: BerlinDeMhDatePlanInput): BerlinDeMhDatePlan {
	const now = input.now ?? new Date();
	const start = toValidDate(input.startDateTime);
	if (!start) {
		return { kind: 'empty', reason: 'Missing or invalid startDateTime' };
	}
	const end = toValidDate(input.endDateTime);
	const isAllDay = Boolean(input.isAllDay);
	const todayBerlin = getBerlinCalendarDate(now);
	const maxBerlin = addCalendarDays(todayBerlin, BERLIN_DE_MH_MAX_HORIZON_DAYS);
	const durationMs = end ? Math.max(0, end.getTime() - start.getTime()) : 0;

	const rruleStr = extractRRuleString(input.recurrence);

	// 1. Non-recurring single event
	if (!rruleStr) {
		const startCal = getBerlinCalendarDate(start);
		if (isAllDay) {
			const endCal = end ? getBerlinCalendarDate(new Date(end.getTime() - 1)) : startCal;
			if (compareCalendarDates(endCal, todayBerlin) < 0) {
				return { kind: 'empty', reason: 'Event ended in the past' };
			}
		} else {
			const effectiveEnd = end ?? start;
			if (effectiveEnd.getTime() < now.getTime()) {
				return { kind: 'empty', reason: 'Event ended in the past' };
			}
		}

		if (compareCalendarDates(startCal, maxBerlin) > 0) {
			return { kind: 'empty', reason: 'Event starts more than 365 days in the future' };
		}

		const times = formatTimeRange(start, end, isAllDay, durationMs);
		return {
			kind: 'single',
			terminmodus: '1',
			date: formatCalendarDateDE(startCal),
			startTime: times.startTime,
			...(times.endTime ? { endTime: times.endTime } : {})
		};
	}

	// 2. Recurring event series
	let ruleOptions: any;
	try {
		ruleOptions = RRule.parseString(rruleStr);
	} catch {
		return { kind: 'empty', reason: 'Invalid RRULE string' };
	}

	const tz = input.startTimeZone || BERLIN_TZ;
	const dtstartWall = getWallClockInTimeZone(start, tz);
	ruleOptions.dtstart = buildWallClockUtc(dtstartWall);

	let rruleObj: any;
	try {
		rruleObj = new RRule(ruleOptions);
	} catch {
		return { kind: 'empty', reason: 'Failed to construct RRule' };
	}

	const rangeStartWall = getWallClockInTimeZone(
		new Date(Date.UTC(todayBerlin.year, todayBerlin.month - 1, todayBerlin.day, 0, 0, 0)),
		tz
	);
	// Expand slightly beyond todayBerlin 00:00 and maxBerlin 23:59:59 in tz so DST/timezone offsets never clip boundary dates
	const windowStartRRule = new Date(
		Date.UTC(todayBerlin.year, todayBerlin.month - 1, todayBerlin.day - 1, 0, 0, 0)
	);
	const windowEndRRule = new Date(
		Date.UTC(maxBerlin.year, maxBerlin.month - 1, maxBerlin.day + 1, 23, 59, 59)
	);
	void rangeStartWall;

	const rawRRuleDates: Date[] = rruleObj.between(windowStartRRule, windowEndRRule, true);

	const { excludeDatesDE, excludeExactSet } = collectExcludeDates(
		input.exdates,
		input.exceptionOriginalStartTimes
	);

	interface ExpandedOcc {
		date: Date;
		end: Date | null;
		calDate: CalendarDate;
		dateDE: string;
	}

	const rawFutureOccurrences: ExpandedOcc[] = [];
	const validOccurrences: ExpandedOcc[] = [];

	for (const rawD of rawRRuleDates) {
		const occStart = rruleDateToZoned(rawD, tz);
		const occEnd = end ? new Date(occStart.getTime() + durationMs) : null;
		const occCal = getBerlinCalendarDate(occStart);

		if (compareCalendarDates(occCal, todayBerlin) < 0 || compareCalendarDates(occCal, maxBerlin) > 0) {
			continue;
		}

		const dateDE = formatCalendarDateDE(occCal);

		// If occurrence is today and has already ended, skip it and ensure native rules exclude today
		if (!isAllDay) {
			const effectiveOccEnd = occEnd ?? occStart;
			if (effectiveOccEnd.getTime() < now.getTime()) {
				if (compareCalendarDates(occCal, todayBerlin) === 0) {
					excludeDatesDE.add(dateDE);
				}
				continue;
			}
		}

		const occEntry: ExpandedOcc = {
			date: occStart,
			end: occEnd,
			calDate: occCal,
			dateDE
		};
		rawFutureOccurrences.push(occEntry);

		const isExcluded =
			excludeDatesDE.has(dateDE) ||
			excludeExactSet.has(occStart.toISOString()) ||
			excludeExactSet.has(String(occStart.getTime()));

		if (!isExcluded) {
			validOccurrences.push(occEntry);
		}
	}

	if (validOccurrences.length === 0) {
		return {
			kind: 'empty',
			reason: 'No valid recurring occurrences within Berlin.de 365-day window'
		};
	}

	const isUnbounded = !ruleOptions.until && !ruleOptions.count;
	const terminmodus: '2' | '3' = isUnbounded ? '3' : '2';

	const effectiveStartDate = rawFutureOccurrences[0].calDate;
	const effectiveEndDate = isUnbounded
		? maxBerlin
		: rawFutureOccurrences[rawFutureOccurrences.length - 1].calDate;

	const startTimes = formatTimeRange(rawFutureOccurrences[0].date, rawFutureOccurrences[0].end, isAllDay, durationMs);
	const startTime = startTimes.startTime;
	const endTime = startTimes.endTime;

	const excludeDatesList = Array.from(excludeDatesDE).sort();

	// Helper for individual-date fallback
	const buildFallbackPlan = (): BerlinDeMhDatePlan => {
		const maxDates = input.maxFallbackDates ?? DEFAULT_MAX_FALLBACK_DATES;
		const seen = new Set<string>();
		const dates: BerlinDeMhSingleDateEntry[] = [];
		let truncated = false;

		for (const occ of validOccurrences) {
			const t = formatTimeRange(occ.date, occ.end, isAllDay, durationMs);
			const dedupeKey = `${occ.dateDE}|${t.startTime}`;
			if (seen.has(dedupeKey)) continue;
			if (dates.length >= maxDates) {
				truncated = true;
				break;
			}
			seen.add(dedupeKey);
			dates.push({
				date: occ.dateDE,
				startTime: t.startTime,
				...(t.endTime ? { endTime: t.endTime } : {})
			});
		}

		return {
			kind: 'individual_dates',
			terminmodus: '1',
			dates,
			truncated
		};
	};

	// Check for modifiers Berlin.de native terminregel cannot express
	if (hasUnsupportedRRuleModifiers(ruleOptions)) {
		return buildFallbackPlan();
	}

	let freq: number = ruleOptions.freq;
	let interval: number = Math.max(1, Number(ruleOptions.interval || 1));
	const bysetposRaw: number[] = Array.isArray(ruleOptions.bysetpos)
		? ruleOptions.bysetpos
		: ruleOptions.bysetpos !== undefined && ruleOptions.bysetpos !== null
			? [ruleOptions.bysetpos]
			: [];
	const extractedByWeekday = extractWeekdaysFromByweekday(ruleOptions.byweekday);

	// Normalize DAILY with interval in {7, 14, 21, 28} and no byweekday/bysetpos to WEEKLY
	if (
		freq === RRule.DAILY &&
		[7, 14, 21, 28].includes(interval) &&
		extractedByWeekday.weekdays.length === 0 &&
		bysetposRaw.length === 0
	) {
		freq = RRule.WEEKLY;
		interval = interval / 7;
	}

	const startWeekday = getRRuleWeekday(getBerlinCalendarDate(start));

	// Helper to map a set of weekdays (0..6) with interval === 1
	const mapWeeklyInterval1 = (days: number[]): BerlinDeMhDatePlan | null => {
		const startDE = formatCalendarDateDE(effectiveStartDate);
		const endDE = formatCalendarDateDE(effectiveEndDate);

		if (arraysEqual(days, [0, 1, 2, 3, 4, 5, 6])) {
			return {
				kind: 'rules',
				terminmodus,
				rules: [{ terminregel: '1', daterefdatum: startDE, daterefende: endDE, startTime, ...(endTime ? { endTime } : {}) }],
				excludeDatesDE: excludeDatesList
			};
		}
		if (arraysEqual(days, [0, 1, 2, 3, 4])) {
			return {
				kind: 'rules',
				terminmodus,
				rules: [{ terminregel: '58', daterefdatum: startDE, daterefende: endDE, startTime, ...(endTime ? { endTime } : {}) }],
				excludeDatesDE: excludeDatesList
			};
		}
		if (arraysEqual(days, [5, 6])) {
			return {
				kind: 'rules',
				terminmodus,
				rules: [{ terminregel: '59', daterefdatum: startDE, daterefende: endDE, startTime, ...(endTime ? { endTime } : {}) }],
				excludeDatesDE: excludeDatesList
			};
		}
		if (days.length === 1) {
			return {
				kind: 'rules',
				terminmodus,
				rules: [
					{
						terminregel: String(days[0] + 2),
						daterefdatum: startDE,
						daterefende: endDE,
						startTime,
						...(endTime ? { endTime } : {})
					}
				],
				excludeDatesDE: excludeDatesList
			};
		}
		if (days.length >= 2) {
			if (!isUnbounded) {
				return {
					kind: 'weekly_special',
					terminmodus: '4',
					weekdays: days.map((d) => d + 2),
					daterefdatum: startDE,
					daterefende: endDE,
					startTime,
					...(endTime ? { endTime } : {}),
					excludeDatesDE: excludeDatesList
				};
			}
			// Unbounded multi-weekday: stack individual "Jeden <Tag>" rules in Mode 3
			return {
				kind: 'rules',
				terminmodus: '3',
				rules: days.map((d) => ({
					terminregel: String(d + 2),
					daterefdatum: startDE,
					daterefende: endDE,
					startTime,
					...(endTime ? { endTime } : {})
				})),
				excludeDatesDE: excludeDatesList
			};
		}
		return null;
	};

	// 3. Map DAILY
	if (freq === RRule.DAILY) {
		if (interval !== 1 || bysetposRaw.length > 0 || extractedByWeekday.hasNth) {
			return buildFallbackPlan();
		}
		const days = extractedByWeekday.weekdays.length > 0 ? extractedByWeekday.weekdays : [0, 1, 2, 3, 4, 5, 6];
		const mapped = mapWeeklyInterval1(days);
		return mapped ?? buildFallbackPlan();
	}

	// 4. Map WEEKLY
	if (freq === RRule.WEEKLY) {
		if (bysetposRaw.length > 0 || extractedByWeekday.hasNth) {
			return buildFallbackPlan();
		}
		const days = extractedByWeekday.weekdays.length > 0 ? extractedByWeekday.weekdays : [startWeekday];

		if (interval === 1) {
			const mapped = mapWeeklyInterval1(days);
			return mapped ?? buildFallbackPlan();
		}

		if (interval >= 2 && interval <= 4) {
			const endDE = formatCalendarDateDE(effectiveEndDate);
			const rules: BerlinDeMhRuleEntry[] = [];

			for (const d of days) {
				const firstForDay = rawFutureOccurrences.find((occ) => getRRuleWeekday(occ.calDate) === d);
				if (!firstForDay) continue;

				const terminregel = String(9 + d * 7 + (interval - 2));
				rules.push({
					terminregel,
					daterefdatum: formatCalendarDateDE(firstForDay.calDate),
					daterefende: endDE,
					startTime,
					...(endTime ? { endTime } : {})
				});
			}

			if (rules.length === 0) {
				return buildFallbackPlan();
			}

			return {
				kind: 'rules',
				terminmodus,
				rules,
				excludeDatesDE: excludeDatesList
			};
		}

		return buildFallbackPlan();
	}

	// 5. Map MONTHLY
	if (freq === RRule.MONTHLY) {
		if (interval !== 1) {
			return buildFallbackPlan();
		}

		const startDE = formatCalendarDateDE(effectiveStartDate);
		const endDE = formatCalendarDateDE(effectiveEndDate);

		if (bysetposRaw.length > 0) {
			// Only single weekday + positions in {1, 2, 3, 4} map cleanly to Berlin.de terminregel
			if (
				!extractedByWeekday.hasNth &&
				extractedByWeekday.weekdays.length === 1 &&
				bysetposRaw.every((p) => p >= 1 && p <= 4)
			) {
				const d = extractedByWeekday.weekdays[0];
				const rules: BerlinDeMhRuleEntry[] = bysetposRaw.map((pos) => ({
					terminregel: String(9 + d * 7 + 2 + pos),
					daterefdatum: startDE,
					daterefende: endDE,
					startTime,
					...(endTime ? { endTime } : {})
				}));
				return {
					kind: 'rules',
					terminmodus,
					rules,
					excludeDatesDE: excludeDatesList
				};
			}
			return buildFallbackPlan();
		}

		if (
			extractedByWeekday.entries.length > 0 &&
			extractedByWeekday.entries.every((e) => e.n !== undefined && e.n >= 1 && e.n <= 4)
		) {
			const rules: BerlinDeMhRuleEntry[] = extractedByWeekday.entries.map((e) => ({
				terminregel: String(9 + e.weekday * 7 + 2 + e.n!),
				daterefdatum: startDE,
				daterefende: endDE,
				startTime,
				...(endTime ? { endTime } : {})
			}));
			return {
				kind: 'rules',
				terminmodus,
				rules,
				excludeDatesDE: excludeDatesList
			};
		}

		return buildFallbackPlan();
	}

	// 6. YEARLY or any other frequency -> individual dates fallback
	return buildFallbackPlan();
}

/**
 * Extracts all existing rule IDs from `remove_terminregel=<id>` links in Berlin.de date tab HTML.
 */
export function parseTerminregelIdsFromHtml(html: string): string[] {
	const ids = new Set<string>();
	for (const match of html.matchAll(/remove_terminregel=(\d+)/gi)) {
		if (match[1]) ids.add(match[1]);
	}
	return Array.from(ids);
}

/**
 * Extracts active materialized occurrences `(dateDE, terminId)` from Berlin.de date tab HTML.
 */
export function parseActiveTermineFromHtml(html: string): Array<{ dateDE: string; terminId: string }> {
	const results: Array<{ dateDE: string; terminId: string }> = [];
	const seenIds = new Set<string>();
	const regex = /remove_termin=(\d+)/gi;
	let lastIndex = 0;

	for (const match of html.matchAll(regex)) {
		const terminId = match[1];
		const matchIdx = match.index ?? 0;
		if (!terminId || seenIds.has(terminId)) {
			lastIndex = matchIdx + match[0].length;
			continue;
		}
		const sliceStart = Math.max(lastIndex, matchIdx - 400);
		const segment = html.slice(sliceStart, matchIdx);
		const dateMatches = [...segment.matchAll(/(\d{2}\.\d{2}\.\d{4})/g)];
		if (dateMatches.length > 0) {
			const dateDE = dateMatches[dateMatches.length - 1][1];
			results.push({ dateDE, terminId });
			seenIds.add(terminId);
		}
		lastIndex = matchIdx + match[0].length;
	}

	return results;
}
