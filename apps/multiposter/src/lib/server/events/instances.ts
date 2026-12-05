import { db, event, recurringSeries, inArray, eq, asc } from '@ac/db';
import { doesOccurrenceOverlapRange } from '#lib/utils/event-series.js';
import { computeEventContactsHeadcount } from '#lib/utils/event-signup.js';
import { expandRecurrence, expandRecurrenceFrom, expandRecurrenceRange, createSignUpClosureResolver } from './recurrence';

export interface SeriesInstanceItem {
	id: string;
	summary?: string | null;
	startDateTime: string | null;
	endDateTime: string | null;
	signUpMode?: string | null;
	signUpClosureDate?: string | null;
	signUpLimitEnabled?: boolean;
	signUpMaxParticipants?: number | null;
	signUpMaxParticipantsOverridden?: boolean;
	signUpOccupancy?: number;
	status?: string | null;
	isPublic?: boolean;
	locations?: any[];
	locationIds?: string[];
	resources?: any[];
	[key: string]: any;
}

export interface SeriesMasterSummary {
	id: string;
	summary?: string | null;
	startDateTime: string | null;
	endDateTime: string | null;
	status?: string | null;
	isAllDay?: boolean;
	recurrence?: string[] | null;
	signUpMode?: string | null;
	signUpClosureDate?: string | null;
	signUpRecurrence?: string[] | null;
	signUpLimitEnabled?: boolean;
	signUpMaxParticipants?: number | null;
	signUpMaxParticipantsOverridden?: boolean;
	signUpOccupancy?: number;
	isPublic?: boolean;
	locations?: any[];
	locationIds?: string[];
	resources?: any[];
	instances?: SeriesInstanceItem[];
}

function extractInstanceLocations(inst: any, publicOnly?: boolean): any[] | undefined {
	if (!Array.isArray(inst?.locations)) return undefined;
	const locs = inst.locations.map((l: any) => l?.location || l).filter(Boolean);
	return publicOnly ? locs.filter((loc: any) => loc?.isPublic === true) : locs;
}

function extractInstanceResources(inst: any, publicOnly?: boolean): any[] | undefined {
	if (!Array.isArray(inst?.resources)) return undefined;
	const ress = inst.resources.map((r: any) => r?.resource || r).filter(Boolean);
	return publicOnly
		? ress.filter((res: any) => !res?.location || res.location.isPublic === true)
		: ress;
}

function toIsoSafe(d: any): string | null {
	if (!d) return null;
	if (d instanceof Date) return d.toISOString();
	const parsed = new Date(d);
	return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Returns all instances (real DB exceptions + projected virtual occurrences) for a given master event.
 * When `options.publicOnly` is true, non-public materialized exceptions (`isPublic !== true`) are excluded
 * from the returned list while still blocking their time slots so virtual public occurrences are not synthesized over them.
 */
export async function getSeriesInstances(
	master: {
		id: string;
		summary?: string | null;
		startDateTime?: Date | string | null;
		endDateTime?: Date | string | null;
		recurrence?: string[] | null;
		exdates?: string[] | null;
		startTimeZone?: string | null;
		recurringEventId?: string | null;
		seriesId?: string | null;
		isPublic?: boolean | null;
		signUpMode?: string | null;
		signUpClosureDate?: Date | string | null;
		signUpRecurrence?: string[] | null;
		status?: string | null;
	},
	maxProjected: number = 100,
	options: { publicOnly?: boolean } = {}
): Promise<SeriesInstanceItem[]> {
	const masterId = master.id;
	if (!masterId) return [];
	if (options.publicOnly && master.isPublic === false) return [];

	const fetchedInstances = await db.query.event.findMany({
		where: eq(event.recurringEventId, masterId),
		with: {
			locations: { with: { location: true } },
			resources: { with: { resource: { with: { location: true } } } },
			contacts: { columns: { contactId: true, partySize: true, participationStatus: true } },
		},
		orderBy: [asc(event.startDateTime)],
	});

	const visibleDbInstances = options.publicOnly
		? fetchedInstances.filter((inst: any) => inst.isPublic === true)
		: fetchedInstances;

	const instances: SeriesInstanceItem[] = visibleDbInstances.map((inst: any) => {
		const locs = extractInstanceLocations(inst, options.publicOnly);
		const ress = extractInstanceResources(inst, options.publicOnly);
		return {
			id: inst.id,
			summary: inst.summary,
			startDateTime: toIsoSafe(inst.startDateTime),
			endDateTime: toIsoSafe(inst.endDateTime),
			signUpMode: inst.signUpMode ?? master.signUpMode ?? 'off',
			signUpClosureDate: toIsoSafe(inst.signUpClosureDate),
			signUpLimitEnabled: Boolean(inst.signUpLimitEnabled),
			signUpMaxParticipants: inst.signUpMaxParticipants ?? null,
			signUpMaxParticipantsOverridden: Boolean(inst.signUpMaxParticipantsOverridden),
			signUpOccupancy: computeEventContactsHeadcount(inst),
			status: inst.status,
			isPublic: Boolean(inst.isPublic),
			...(locs !== undefined
				? {
						locations: locs,
						locationIds: locs.map((l: any) => l.id).filter(Boolean),
					}
				: {}),
			...(ress !== undefined ? { resources: ress } : {}),
		};
	});

	const rec: any = master.recurrence;
	let rruleStr: string | null = null;
	if (rec && Array.isArray(rec) && rec[0]) {
		rruleStr = rec[0];
	} else if (typeof rec === 'string' && rec.trim().length > 0) {
		rruleStr = rec.trim();
	} else if (master.seriesId) {
		const [seriesRecord] = await db.select().from(recurringSeries).where(eq(recurringSeries.id, master.seriesId));
		if (seriesRecord?.rrule) rruleStr = seriesRecord.rrule;
	}

	if (rruleStr && master.startDateTime) {
		const exdates = Array.isArray(master.exdates) ? (master.exdates as string[]) : [];
		const startDate = master.startDateTime instanceof Date ? master.startDateTime : new Date(master.startDateTime);
		const endDate = master.endDateTime
			? (master.endDateTime instanceof Date ? master.endDateTime : new Date(master.endDateTime))
			: null;

		const projected = expandRecurrence(
			rruleStr,
			startDate,
			endDate,
			maxProjected,
			true,
			master.startTimeZone || undefined,
			exdates
		);

		// Register ALL DB exceptions (even non-public ones) in existingTimes so virtual public slots aren't synthesized over privatized exceptions
		const existingTimes = new Set<number>();
		for (const inst of fetchedInstances) {
			if (inst.startDateTime) {
				const instTime = new Date(inst.startDateTime).getTime();
				if (!isNaN(instTime)) existingTimes.add(instTime);
			}
			if (inst.originalStartTime && typeof inst.originalStartTime === 'object' && 'dateTime' in (inst.originalStartTime as any)) {
				const origTime = new Date((inst.originalStartTime as any).dateTime).getTime();
				if (!isNaN(origTime)) {
					existingTimes.add(origTime);
				}
			}
		}

		const resolveClosureDate =
			master.signUpMode === 'required'
				? createSignUpClosureResolver({
						masterStart: startDate,
						masterClosureDate: master.signUpClosureDate,
						signUpRecurrence: master.signUpRecurrence,
						timeZone: master.startTimeZone
					})
				: () => master.signUpClosureDate ?? null;

		for (const p of projected) {
			const pTime = p.date.getTime();
			if (!existingTimes.has(pTime)) {
				instances.push({
					id: `${masterId}_inst_${p.date.toISOString()}`,
					summary: master.summary,
					startDateTime: p.date.toISOString(),
					endDateTime: p.end ? p.end.toISOString() : null,
					signUpMode: master.signUpMode ?? 'off',
					signUpClosureDate: toIsoSafe(resolveClosureDate(p.date)),
					signUpLimitEnabled: Boolean((master as any).signUpLimitEnabled),
					signUpMaxParticipants: (master as any).signUpMaxParticipants ?? null,
					signUpMaxParticipantsOverridden: Boolean((master as any).signUpMaxParticipantsOverridden),
					signUpOccupancy:
						typeof (master as any).signUpOccupancy === 'number'
							? (master as any).signUpOccupancy
							: computeEventContactsHeadcount(master as any),
					status: master.status || 'confirmed',
					isPublic: master.isPublic !== false,
				});
				existingTimes.add(pTime);
			}
		}

		instances.sort((a, b) => new Date(a.startDateTime || 0).getTime() - new Date(b.startDateTime || 0).getTime());
	}

	return instances;
}

/**
 * Batch populates `instances` and `seriesMaster` onto a list of events.
 * Executes a single DB query for all recurring masters in the list, then calculates
 * recurrence projections in-memory.
 */
export async function populateSeriesInstances(
	events: any[],
	maxProjected: number = 100,
	options: { publicOnly?: boolean; rangeStart?: Date | null; rangeEnd?: Date | null; hydratedInstancesById?: Map<string, any> } = {}
): Promise<void> {
	if (!events || events.length === 0) return;

	// Find all master events that are recurring series
	const seriesMasters = events.filter((e) => {
		if (options.publicOnly && e.isPublic === false) return false;
		const isMaster = !e.recurringEventId;
		const rec: any = e.recurrence;
		const hasRecurrence = Boolean(
			(rec && Array.isArray(rec) && rec.length > 0) ||
			(typeof rec === 'string' && rec.trim().length > 0)
		);
		const hasSeriesId = Boolean(e.seriesId);
		return isMaster && (hasRecurrence || hasSeriesId || e.isSeries);
	});

	if (seriesMasters.length === 0) return;

	const masterIds = seriesMasters.map((m) => m.id);

	// Fetch all real database instances (exceptions) in a single query
	const allDbInstances = await db.query.event.findMany({
		where: inArray(event.recurringEventId, masterIds),
		with: {
			locations: { with: { location: true } },
			resources: { with: { resource: { with: { location: true } } } },
			contacts: { columns: { contactId: true, partySize: true, participationStatus: true } },
		},
		orderBy: [asc(event.startDateTime)],
	});

	// Group DB instances by recurringEventId
	const dbInstancesByMaster = new Map<string, any[]>();
	for (const inst of allDbInstances) {
		if (inst.recurringEventId) {
			const list = dbInstancesByMaster.get(inst.recurringEventId) || [];
			list.push(inst);
			dbInstancesByMaster.set(inst.recurringEventId, list);
		}
	}

	// Batch fetch all recurringSeries records for masters that have seriesId
	const seriesIds = Array.from(
		new Set(
			seriesMasters
				.map((m) => m.seriesId)
				.filter((id): id is string => Boolean(id))
		)
	);
	const seriesMap = new Map<string, string>();
	if (seriesIds.length > 0) {
		const seriesRecords = await db
			.select({ id: recurringSeries.id, rrule: recurringSeries.rrule })
			.from(recurringSeries)
			.where(inArray(recurringSeries.id, seriesIds));
		for (const s of seriesRecords) {
			if (s.rrule) seriesMap.set(s.id, s.rrule);
		}
	}

	// For each master event, build the instances list
	for (const master of seriesMasters) {
		const fetchedInstances = dbInstancesByMaster.get(master.id) || [];
		const visibleDbInstances = options.publicOnly
			? fetchedInstances.filter((inst: any) => inst.isPublic === true)
			: fetchedInstances;

		const instances: SeriesInstanceItem[] = visibleDbInstances.map((inst: any) => {
			const hydrated = options.hydratedInstancesById?.get(inst.id);
			const locs = extractInstanceLocations(inst, options.publicOnly);
			const ress = extractInstanceResources(inst, options.publicOnly);
			const base: SeriesInstanceItem = {
				id: inst.id,
				summary: inst.summary,
				startDateTime: toIsoSafe(inst.startDateTime),
				endDateTime: toIsoSafe(inst.endDateTime),
				signUpMode: inst.signUpMode ?? master.signUpMode ?? 'off',
				signUpClosureDate: toIsoSafe(inst.signUpClosureDate),
				signUpLimitEnabled: Boolean(inst.signUpLimitEnabled),
				signUpMaxParticipants: inst.signUpMaxParticipants ?? null,
				signUpMaxParticipantsOverridden: Boolean(inst.signUpMaxParticipantsOverridden),
				signUpOccupancy: computeEventContactsHeadcount(inst),
				status: inst.status,
				isPublic: Boolean(inst.isPublic),
				...(!hydrated?.locations && locs !== undefined
					? {
							locations: locs,
							locationIds: locs.map((l: any) => l.id).filter(Boolean),
						}
					: {}),
				...(!hydrated?.resources && ress !== undefined ? { resources: ress } : {}),
			};
			return hydrated ? { ...hydrated, ...base } : base;
		});

		const rec: any = master.recurrence;
		let rruleStr: string | null = null;
		if (rec && Array.isArray(rec) && rec[0]) {
			rruleStr = rec[0];
		} else if (typeof rec === 'string' && rec.trim().length > 0) {
			rruleStr = rec.trim();
		} else if (master.seriesId) {
			rruleStr = seriesMap.get(master.seriesId) || null;
		}

		if (rruleStr && (!master.recurrence || (Array.isArray(master.recurrence) && master.recurrence.length === 0))) {
			master.recurrence = [rruleStr];
		}

		if (rruleStr && master.startDateTime) {
			const exdates = Array.isArray(master.exdates) ? (master.exdates as string[]) : [];
			const startDate = master.startDateTime instanceof Date ? master.startDateTime : new Date(master.startDateTime);
			const endDate = master.endDateTime
				? (master.endDateTime instanceof Date ? master.endDateTime : new Date(master.endDateTime))
				: null;

			const hasRange = Boolean(options.rangeStart || options.rangeEnd);
			let projected: { date: Date; end: Date | null }[];
			if (hasRange) {
				const durationMs = endDate ? Math.max(0, endDate.getTime() - startDate.getTime()) : 0;
				if (options.rangeStart && options.rangeEnd) {
					const paddedStart = new Date(options.rangeStart.getTime() - durationMs - 2 * 3600 * 1000);
					const paddedEnd = new Date(options.rangeEnd.getTime() + 2 * 3600 * 1000);
					projected = expandRecurrenceRange(
						rruleStr,
						startDate,
						endDate,
						paddedStart,
						paddedEnd,
						master.startTimeZone || undefined,
						exdates,
						false,
						maxProjected
					);
				} else if (options.rangeStart) {
					projected = expandRecurrenceFrom(
						rruleStr,
						startDate,
						endDate,
						options.rangeStart,
						maxProjected,
						master.startTimeZone || undefined,
						exdates,
						false
					);
				} else {
					const rangeEnd = options.rangeEnd!;
					if (startDate.getTime() <= rangeEnd.getTime()) {
						const paddedEnd = new Date(rangeEnd.getTime() + 2 * 3600 * 1000);
						projected = expandRecurrenceRange(
							rruleStr,
							startDate,
							endDate,
							startDate,
							paddedEnd,
							master.startTimeZone || undefined,
							exdates,
							false,
							maxProjected
						);
					} else {
						projected = [];
					}
				}
				projected = projected.filter((p) =>
					doesOccurrenceOverlapRange(p.date, p.end, options.rangeStart ?? null, options.rangeEnd ?? null)
				);
			} else {
				projected = expandRecurrence(
					rruleStr,
					startDate,
					endDate,
					maxProjected,
					true,
					master.startTimeZone || undefined,
					exdates
				);
			}

			const existingTimes = new Set<number>();
			for (const inst of fetchedInstances) {
				if (inst.startDateTime) {
					const instTime = new Date(inst.startDateTime).getTime();
					if (!isNaN(instTime)) existingTimes.add(instTime);
				}
				if (inst.originalStartTime && typeof inst.originalStartTime === 'object' && 'dateTime' in (inst.originalStartTime as any)) {
					const origTime = new Date((inst.originalStartTime as any).dateTime).getTime();
					if (!isNaN(origTime)) {
						existingTimes.add(origTime);
					}
				}
			}

			const resolveClosureDate =
				master.signUpMode === 'required'
					? createSignUpClosureResolver({
							masterStart: startDate,
							masterClosureDate: master.signUpClosureDate,
							signUpRecurrence: master.signUpRecurrence,
							timeZone: master.startTimeZone
						})
					: () => master.signUpClosureDate ?? null;

			for (const p of projected) {
				const pTime = p.date.getTime();
				if (!existingTimes.has(pTime)) {
					instances.push({
						id: `${master.id}_inst_${p.date.toISOString()}`,
						summary: master.summary,
						startDateTime: p.date.toISOString(),
						endDateTime: p.end ? p.end.toISOString() : null,
						signUpMode: master.signUpMode ?? 'off',
						signUpClosureDate: toIsoSafe(resolveClosureDate(p.date)),
						signUpLimitEnabled: Boolean(master.signUpLimitEnabled),
						signUpMaxParticipants: master.signUpMaxParticipants ?? null,
						signUpMaxParticipantsOverridden: Boolean(master.signUpMaxParticipantsOverridden),
						signUpOccupancy:
							typeof master.signUpOccupancy === 'number'
								? master.signUpOccupancy
								: computeEventContactsHeadcount(master),
						status: master.status || 'confirmed',
						isPublic: master.isPublic !== false,
					});
					existingTimes.add(pTime);
				}
			}

			instances.sort((a, b) => new Date(a.startDateTime || 0).getTime() - new Date(b.startDateTime || 0).getTime());
		}

		master.instances = instances;
		master.seriesMaster = {
			id: master.id,
			summary: master.summary,
			startDateTime: toIsoSafe(master.startDateTime),
			endDateTime: toIsoSafe(master.endDateTime),
			status: master.status || 'confirmed',
			isAllDay: Boolean(master.isAllDay),
			recurrence: master.recurrence,
			signUpMode: master.signUpMode ?? 'off',
			signUpClosureDate: toIsoSafe(master.signUpClosureDate),
			signUpRecurrence: master.signUpRecurrence ?? null,
			signUpLimitEnabled: Boolean(master.signUpLimitEnabled),
			signUpMaxParticipants: master.signUpMaxParticipants ?? null,
			signUpMaxParticipantsOverridden: Boolean(master.signUpMaxParticipantsOverridden),
			signUpOccupancy:
				typeof master.signUpOccupancy === 'number'
					? master.signUpOccupancy
					: computeEventContactsHeadcount(master),
			isPublic: master.isPublic !== false,
			...(Array.isArray(master.locations)
				? {
						locations: extractInstanceLocations(master, options.publicOnly),
						locationIds: extractInstanceLocations(master, options.publicOnly)?.map((l: any) => l.id).filter(Boolean),
					}
				: {}),
			...(Array.isArray(master.resources)
				? { resources: extractInstanceResources(master, options.publicOnly) }
				: {}),
			instances,
		};
	}
}
