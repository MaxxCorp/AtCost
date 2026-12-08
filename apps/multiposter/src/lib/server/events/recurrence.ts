import { RRule } from '#lib/utils/rrule-compat.js';
import { parseDateTime, toZoned } from '@internationalized/date';

function getWallClockComponents(date: Date, timeZone?: string | null) {
	const tz = timeZone || 'UTC';
	try {
		const formatter = new Intl.DateTimeFormat('en-US', {
			timeZone: tz,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit',
			hour12: false,
		});
		const parts = formatter.formatToParts(date);
		const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
		let hour = getPart('hour');
		if (hour === '24') hour = '00';
		return {
			year: parseInt(getPart('year'), 10),
			month: parseInt(getPart('month'), 10),
			day: parseInt(getPart('day'), 10),
			hour: parseInt(hour, 10),
			minute: parseInt(getPart('minute'), 10),
			second: parseInt(getPart('second'), 10),
		};
	} catch {
		return {
			year: date.getUTCFullYear(),
			month: date.getUTCMonth() + 1,
			day: date.getUTCDate(),
			hour: date.getUTCHours(),
			minute: date.getUTCMinutes(),
			second: date.getUTCSeconds(),
		};
	}
}

export function rruleDateToZoned(d: Date, tz?: string | null): Date {
	const resolvedTz = tz || 'UTC';
	if (resolvedTz !== 'UTC') {
		const yearStr = String(d.getUTCFullYear()).padStart(4, '0');
		const monthStr = String(d.getUTCMonth() + 1).padStart(2, '0');
		const dayStr = String(d.getUTCDate()).padStart(2, '0');
		const hourStr = String(d.getUTCHours()).padStart(2, '0');
		const minStr = String(d.getUTCMinutes()).padStart(2, '0');
		const secStr = String(d.getUTCSeconds()).padStart(2, '0');
		try {
			const wallClockIso = `${yearStr}-${monthStr}-${dayStr}T${hourStr}:${minStr}:${secStr}`;
			const calendarDate = parseDateTime(wallClockIso);
			const zonedDate = toZoned(calendarDate, resolvedTz);
			return zonedDate.toDate();
		} catch {
			return new Date(
				Date.UTC(
					d.getUTCFullYear(),
					d.getUTCMonth(),
					d.getUTCDate(),
					d.getUTCHours(),
					d.getUTCMinutes(),
					d.getUTCSeconds()
				)
			);
		}
	}
	return new Date(
		Date.UTC(
			d.getUTCFullYear(),
			d.getUTCMonth(),
			d.getUTCDate(),
			d.getUTCHours(),
			d.getUTCMinutes(),
			d.getUTCSeconds()
		)
	);
}

export function expandRecurrence(
	recurrenceRule: string,
	start: Date,
	end: Date | null,
	limitCount: number = 50,
	limitYear: boolean = true,
	startTimeZone?: string | null,
	exdates?: string[]
): { date: Date; end: Date | null }[] {
	try {
		const ruleOptions = RRule.parseString(recurrenceRule);
		const hasExplicitBound = Boolean(ruleOptions.count || ruleOptions.until);

		// Default safety limits
		if (!hasExplicitBound) {
			ruleOptions.count = limitCount;
		}

		const tz = startTimeZone || 'UTC';
		const wallClock = getWallClockComponents(start, tz);

		ruleOptions.dtstart = new Date(
			Date.UTC(
				wallClock.year,
				wallClock.month - 1,
				wallClock.day,
				wallClock.hour,
				wallClock.minute,
				wallClock.second
			)
		);

		// Re-create rule with start date context
		const rruleObj = new RRule(ruleOptions);

		const now = new Date();
		const oneYearFromNow = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());

		const allDates = rruleObj.all((date: Date, i: number) => {
			if (limitYear && !hasExplicitBound && date >= oneYearFromNow) return false;
			return i < limitCount * 2; // Safety break
		});

		// Duration for end time calculation
		const durationMs = end ? end.getTime() - start.getTime() : 0;

		const exdateSet = new Set<string>();
		if (exdates && Array.isArray(exdates)) {
			for (const ex of exdates) {
				const exD = new Date(ex);
				if (!isNaN(exD.getTime())) {
					exdateSet.add(exD.toISOString());
					exdateSet.add(String(exD.getTime()));
					exdateSet.add(exD.toISOString().split('T')[0]);
				}
			}
		}

		const instances: { date: Date; end: Date | null }[] = [];

		for (const d of allDates) {
			const instanceStart = rruleDateToZoned(d, tz);

			// Skip the master event instance (same start time)
			if (instanceStart.getTime() === start.getTime()) continue;

			// Skip exdates
			if (
				exdateSet.has(instanceStart.toISOString()) ||
				exdateSet.has(String(instanceStart.getTime())) ||
				exdateSet.has(instanceStart.toISOString().split('T')[0])
			) {
				continue;
			}

			const instanceEnd = end ? new Date(instanceStart.getTime() + durationMs) : null;
			instances.push({ date: instanceStart, end: instanceEnd });

			if (instances.length >= limitCount) break;
		}

		return instances;
	} catch (e) {
		console.error('Error expanding recurrence:', e);
		return [];
	}
}

export function expandRecurrenceRange(
	recurrenceRule: string,
	start: Date,
	end: Date | null,
	rangeStart: Date,
	rangeEnd: Date,
	startTimeZone?: string | null,
	exdates?: string[],
	includeMaster: boolean = true,
	maxCount?: number
): { date: Date; end: Date | null }[] {
	try {
		const ruleOptions = RRule.parseString(recurrenceRule);
		const tz = startTimeZone || 'UTC';
		const wallClock = getWallClockComponents(start, tz);

		ruleOptions.dtstart = new Date(
			Date.UTC(
				wallClock.year,
				wallClock.month - 1,
				wallClock.day,
				wallClock.hour,
				wallClock.minute,
				wallClock.second
			)
		);

		const rruleObj = new RRule(ruleOptions);

		const rangeStartWall = getWallClockComponents(rangeStart, tz);
		const rangeEndWall = getWallClockComponents(rangeEnd, tz);

		const rruleRangeStart = new Date(
			Date.UTC(
				rangeStartWall.year,
				rangeStartWall.month - 1,
				rangeStartWall.day,
				rangeStartWall.hour,
				rangeStartWall.minute,
				rangeStartWall.second
			)
		);
		const rruleRangeEnd = new Date(
			Date.UTC(
				rangeEndWall.year,
				rangeEndWall.month - 1,
				rangeEndWall.day,
				rangeEndWall.hour,
				rangeEndWall.minute,
				rangeEndWall.second
			)
		);

		const allDates = rruleObj.between(rruleRangeStart, rruleRangeEnd, true);
		const durationMs = end ? end.getTime() - start.getTime() : 0;

		const exdateSet = new Set<string>();
		if (exdates && Array.isArray(exdates)) {
			for (const ex of exdates) {
				const exD = new Date(ex);
				if (!isNaN(exD.getTime())) {
					exdateSet.add(exD.toISOString());
					exdateSet.add(String(exD.getTime()));
					exdateSet.add(exD.toISOString().split('T')[0]);
				}
			}
		}

		const instances: { date: Date; end: Date | null }[] = [];

		for (const d of allDates) {
			const instanceStart = rruleDateToZoned(d, tz);

			if (!includeMaster && instanceStart.getTime() === start.getTime()) {
				continue;
			}

			// Skip exdates
			if (
				exdateSet.has(instanceStart.toISOString()) ||
				exdateSet.has(String(instanceStart.getTime())) ||
				exdateSet.has(instanceStart.toISOString().split('T')[0])
			) {
				continue;
			}

			const instanceEnd = end ? new Date(instanceStart.getTime() + durationMs) : null;
			instances.push({ date: instanceStart, end: instanceEnd });

			if (maxCount !== undefined && instances.length >= maxCount) {
				break;
			}
		}

		return instances;
	} catch (e) {
		console.error('Error expanding recurrence range:', e);
		return [];
	}
}

/**
 * Expands up to `limitCount` recurring occurrences starting at or overlapping `rangeStart` (open-ended forward).
 */
export function expandRecurrenceFrom(
	recurrenceRule: string,
	start: Date,
	end: Date | null,
	rangeStart: Date,
	limitCount: number = 100,
	startTimeZone?: string | null,
	exdates?: string[],
	includeMaster: boolean = true
): { date: Date; end: Date | null }[] {
	try {
		if (limitCount <= 0) return [];
		const ruleOptions = RRule.parseString(recurrenceRule);
		const tz = startTimeZone || 'UTC';
		const wallClock = getWallClockComponents(start, tz);

		ruleOptions.dtstart = new Date(
			Date.UTC(
				wallClock.year,
				wallClock.month - 1,
				wallClock.day,
				wallClock.hour,
				wallClock.minute,
				wallClock.second
			)
		);

		const rruleObj = new RRule(ruleOptions);
		const durationMs = end ? Math.max(0, end.getTime() - start.getTime()) : 0;

		const lookbackDate = new Date(rangeStart.getTime() - durationMs - 2 * 3600 * 1000);
		const cursorWall = getWallClockComponents(lookbackDate, tz);
		let cursor = new Date(
			Date.UTC(
				cursorWall.year,
				cursorWall.month - 1,
				cursorWall.day,
				cursorWall.hour,
				cursorWall.minute,
				cursorWall.second
			)
		);

		const exdateSet = new Set<string>();
		if (exdates && Array.isArray(exdates)) {
			for (const ex of exdates) {
				const exD = new Date(ex);
				if (!isNaN(exD.getTime())) {
					exdateSet.add(exD.toISOString());
					exdateSet.add(String(exD.getTime()));
					exdateSet.add(exD.toISOString().split('T')[0]);
				}
			}
		}

		const instances: { date: Date; end: Date | null }[] = [];
		const maxIterations = limitCount * 4 + 100;
		const rangeStartMs = rangeStart.getTime();

		for (let i = 0; i < maxIterations; i++) {
			const nextRaw = rruleObj.after(cursor, i === 0);
			if (!nextRaw) break;
			cursor = nextRaw;

			const instanceStart = rruleDateToZoned(nextRaw, tz);
			if (!includeMaster && instanceStart.getTime() === start.getTime()) {
				continue;
			}

			if (
				exdateSet.has(instanceStart.toISOString()) ||
				exdateSet.has(String(instanceStart.getTime())) ||
				exdateSet.has(instanceStart.toISOString().split('T')[0])
			) {
				continue;
			}

			const instanceEnd = end ? new Date(instanceStart.getTime() + durationMs) : null;
			const startMs = instanceStart.getTime();
			const endMs = instanceEnd ? instanceEnd.getTime() : null;
			const overlapsStart = endMs !== null && endMs > startMs ? endMs > rangeStartMs : startMs >= rangeStartMs;

			if (!overlapsStart) {
				continue;
			}

			instances.push({ date: instanceStart, end: instanceEnd });
			if (instances.length >= limitCount) {
				break;
			}
		}

		return instances;
	} catch (e) {
		console.error('Error expanding recurrence from start:', e);
		return [];
	}
}

export interface SignUpClosureRecurrenceInput {
	masterStart: Date | string | null | undefined;
	masterClosureDate: Date | string | null | undefined;
	signUpRecurrence: string[] | string | null | undefined;
	timeZone?: string | null;
}

function toValidDate(val: Date | string | null | undefined): Date | null {
	if (!val) return null;
	const d = val instanceof Date ? val : new Date(val);
	return isNaN(d.getTime()) ? null : d;
}

function extractRRuleString(rules: string[] | string | null | undefined): string | null {
	if (!rules) return null;
	const arr = Array.isArray(rules) ? rules : [rules];
	const rrule = arr.find((r) => typeof r === 'string' && r.trim().toUpperCase().startsWith('RRULE:'));
	if (rrule) return rrule.trim();
	const first = arr.find((r) => typeof r === 'string' && r.trim().length > 0);
	return first ? first.trim() : null;
}

function toWallClockUtc(date: Date, tz: string): Date {
	const wc = getWallClockComponents(date, tz);
	return new Date(Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, wc.second));
}

/**
 * Builds a fast per-series resolver that maps any occurrence `occurrenceStart`
 * to its concrete sign-up closure `Date` according to the series' `signUpRecurrence`
 * (or falls back to `masterClosureDate` when no signup recurrence is set).
 */
export function createSignUpClosureResolver(
	input: SignUpClosureRecurrenceInput
): (occurrenceStart: Date | string) => Date | null {
	const mClosure = toValidDate(input.masterClosureDate);
	if (!mClosure) return () => null;

	const ruleStr = extractRRuleString(input.signUpRecurrence);
	if (!ruleStr) return () => mClosure;

	try {
		const tz = input.timeZone || 'UTC';
		const mStart = toValidDate(input.masterStart);
		const leadOffsetMs = mStart ? mStart.getTime() - mClosure.getTime() : 0;

		const ruleOptions = RRule.parseString(ruleStr);
		ruleOptions.dtstart = toWallClockUtc(mClosure, tz);
		const rruleObj = new RRule(ruleOptions);

		const HALF_WINDOW_MS = 200 * 24 * 60 * 60 * 1000;
		let boundedAll: Date[] | null = null;

		return (occurrenceStart: Date | string): Date | null => {
			const occDate = toValidDate(occurrenceStart);
			if (!occDate) return mClosure;

			const expectedTargetMs = occDate.getTime() - leadOffsetMs;
			const winStart = toWallClockUtc(new Date(expectedTargetMs - HALF_WINDOW_MS), tz);
			const winEnd = toWallClockUtc(new Date(expectedTargetMs + HALF_WINDOW_MS), tz);

			let rawCandidates = rruleObj.between(winStart, winEnd, true);
			if (rawCandidates.length === 0 && (ruleOptions.count || ruleOptions.until)) {
				if (!boundedAll) {
					boundedAll = rruleObj.all();
				}
				rawCandidates = boundedAll;
			}

			if (rawCandidates.length === 0) {
				return new Date(expectedTargetMs);
			}

			let best: Date | null = null;
			let bestDist = Infinity;
			for (const raw of rawCandidates) {
				const zoned = rruleDateToZoned(raw, tz);
				const dist = Math.abs(zoned.getTime() - expectedTargetMs);
				if (dist < bestDist) {
					bestDist = dist;
					best = zoned;
				}
			}

			return best ?? mClosure;
		};
	} catch (e) {
		console.error('Error building signUpRecurrence resolver:', e);
		return () => mClosure;
	}
}

/**
 * Convenience single-occurrence helper to compute an occurrence's concrete sign-up closure date.
 */
export function computeOccurrenceSignUpClosureDate(
	input: SignUpClosureRecurrenceInput & { occurrenceStart: Date | string }
): Date | null {
	return createSignUpClosureResolver(input)(input.occurrenceStart);
}

