import * as v from 'valibot';
import { db, event, recurringSeries, eventContact, eventLocation, eventResource, resource, eventTag, contact, location, tag, locationContact, eq, ne, notInArray, inArray, and, or, not, ilike, sql, exists, isNull, isNotNull, gt, gte, lte, alias } from '@ac/db';
import { getOptionalUser, hasAccess } from '#lib/server/authorization.js';
import { eventPaginationSchema as PaginationSchema, parseFilterValue, type PaginatedResult } from '@ac/validations';
import { getEventRooms } from '#lib/utils/format-rooms.js';
import { computeEventContactsHeadcount } from '#lib/utils/event-signup.js';
import { extractContactDetails, resolveEventContactSync, isEmployeeContact, sortContactsByPriority } from '#lib/server/contact-resolution.js';
import { cached, getNamespaceVersion, CACHE_NAMESPACES, cacheKeys, hashParams } from '#lib/server/cache/index.js';
import { populateSeriesInstances } from '#lib/server/events/instances.js';
import { findMatchingSeriesOccurrenceStart } from '#lib/server/events/date-filter.js';
import { sanitizePublicEvent } from '#lib/server/public-sanitization.js';

export async function queryEventsList(input: v.InferInput<typeof PaginationSchema>): Promise<PaginatedResult<any>> {
	const user = getOptionalUser();
	const isAuthorized = Boolean(
		user && (
			hasAccess(user, 'events') ||
			hasAccess(user, 'kiosks') ||
			hasAccess(user, 'synchronizations', 'use') ||
			hasAccess(user, 'campaigns')
		)
	);

	const version = await getNamespaceVersion(CACHE_NAMESPACES.EVENTS);
	const key = cacheKeys.eventsList(isAuthorized ? 'auth' : 'public', version, hashParams(input));

	return cached(key, 300, async () => {
	const { page = 1, limit = 50, search = '', locationId, tagId, contactId, sortField = 'updatedAt', sortOrder = 'desc', excludeTentative, excludeCancelled, excludeNonPublic, excludePast, excludeSeries, onlySeries, includeSeriesEntries, excludedEventIds, includedEventIds, excludedTags, includedTags, startDate, endDate } = input || {};
	const offset = (page - 1) * limit;

	let baseQuery = db.select({ id: event.id }).from(event).$dynamic();
	const conditions: any[] = [];
	if (!includeSeriesEntries) {
		conditions.push(isNull(event.recurringEventId));
	}

	if (!isAuthorized) {
		conditions.push(
			eq(event.isPublic, true),
			sql`NOT EXISTS (
				SELECT 1 FROM ${event} master_evt
				WHERE (
					master_evt.id = ${event.recurringEventId}
					OR (
						${event.seriesId} IS NOT NULL
						AND master_evt.series_id = ${event.seriesId}
						AND master_evt.recurring_event_id IS NULL
						AND master_evt.id != ${event.id}
					)
				)
				AND master_evt.is_public = false
			)`
		);
	}

	// Search filter: Summary, Description, Location Names, Contact Names
	if (search) {
		const searchPattern = `%${search}%`;
		conditions.push(or(
			ilike(event.summary, searchPattern),
			ilike(event.description, searchPattern),
			!isAuthorized
				? sql`EXISTS (
					SELECT 1 FROM ${eventLocation} el
					JOIN ${location} l ON el.location_id = l.id
					WHERE el.event_id = ${event.id} AND l.is_public = true AND l.name ILIKE ${searchPattern}
				)`
				: sql`EXISTS (
					SELECT 1 FROM ${eventLocation} el
					JOIN ${location} l ON el.location_id = l.id
					WHERE el.event_id = ${event.id} AND l.name ILIKE ${searchPattern}
				)`,
			!isAuthorized
				? sql`EXISTS (
					SELECT 1 FROM ${eventContact} ec
					JOIN ${contact} c ON ec.contact_id = c.id
					WHERE ec.event_id = ${event.id} AND c.is_public = true AND (c.display_name ILIKE ${searchPattern} OR c.given_name ILIKE ${searchPattern} OR c.family_name ILIKE ${searchPattern})
				)`
				: sql`EXISTS (
					SELECT 1 FROM ${eventContact} ec
					JOIN ${contact} c ON ec.contact_id = c.id
					WHERE ec.event_id = ${event.id} AND (c.display_name ILIKE ${searchPattern} OR c.given_name ILIKE ${searchPattern} OR c.family_name ILIKE ${searchPattern})
				)`
		));
	}

	// Location filter (include / exclude)
	if (locationId) {
		const { include, exclude } = parseFilterValue(locationId);
		if (include.length > 0) {
			conditions.push(
				or(
					exists(
						db.select({ id: sql`1` })
						  .from(eventLocation)
						  .where(and(eq(eventLocation.eventId, event.id), inArray(eventLocation.locationId, include)))
					),
					exists(
						db.select({ id: sql`1` })
						  .from(eventResource)
						  .innerJoin(resource, eq(eventResource.resourceId, resource.id))
						  .where(and(eq(eventResource.eventId, event.id), inArray(resource.locationId, include)))
					)
				)
			);
		}
		if (exclude.length > 0) {
			conditions.push(
				and(
					not(exists(
						db.select({ id: sql`1` })
						  .from(eventLocation)
						  .where(and(eq(eventLocation.eventId, event.id), inArray(eventLocation.locationId, exclude)))
					)),
					not(exists(
						db.select({ id: sql`1` })
						  .from(eventResource)
						  .innerJoin(resource, eq(eventResource.resourceId, resource.id))
						  .where(and(eq(eventResource.eventId, event.id), inArray(resource.locationId, exclude)))
					))
				)
			);
		}
	}

	// Tag filter (include / exclude)
	if (tagId) {
		const { include, exclude } = parseFilterValue(tagId);
		if (include.length > 0) {
			conditions.push(
				exists(
					db.select({ id: sql`1` })
					  .from(eventTag)
					  .where(and(eq(eventTag.eventId, event.id), inArray(eventTag.tagId, include)))
				)
			);
		}
		if (exclude.length > 0) {
			conditions.push(
				not(exists(
					db.select({ id: sql`1` })
					  .from(eventTag)
					  .where(and(eq(eventTag.eventId, event.id), inArray(eventTag.tagId, exclude)))
				))
			);
		}
	}

	// Contact filter (include / exclude)
	if (contactId) {
		const { include, exclude } = parseFilterValue(contactId);
		if (include.length > 0) {
			conditions.push(
				exists(
					db.select({ id: sql`1` })
					  .from(eventContact)
					  .where(and(eq(eventContact.eventId, event.id), inArray(eventContact.contactId, include)))
				)
			);
		}
		if (exclude.length > 0) {
			conditions.push(
				not(exists(
					db.select({ id: sql`1` })
					  .from(eventContact)
					  .where(and(eq(eventContact.eventId, event.id), inArray(eventContact.contactId, exclude)))
				))
			);
		}
	}

	// Advanced Kiosk filters
	const conditionalFilters = [];
	
	if (excludeTentative) {
		conditionalFilters.push(ne(event.status, 'tentative'));
	}
	
	if (excludeCancelled) {
		conditionalFilters.push(
			ne(event.status, 'cancelled'),
			sql`NOT EXISTS (
				SELECT 1 FROM ${event} master_evt
				WHERE (
					master_evt.id = ${event.recurringEventId}
					OR (
						${event.seriesId} IS NOT NULL
						AND master_evt.series_id = ${event.seriesId}
						AND master_evt.recurring_event_id IS NULL
						AND master_evt.id != ${event.id}
					)
				)
				AND master_evt.status = 'cancelled'
			)`
		);
	}
	
	if (excludeNonPublic) {
		conditionalFilters.push(
			eq(event.isPublic, true),
			sql`NOT EXISTS (
				SELECT 1 FROM ${event} master_evt
				WHERE (
					master_evt.id = ${event.recurringEventId}
					OR (
						${event.seriesId} IS NOT NULL
						AND master_evt.series_id = ${event.seriesId}
						AND master_evt.recurring_event_id IS NULL
						AND master_evt.id != ${event.id}
					)
				)
				AND master_evt.is_public = false
			)`
		);
	}

	if (excludeSeries) {
		conditionalFilters.push(
			and(
				isNull(event.seriesId),
				or(
					isNull(event.recurrence),
					sql`${event.recurrence} = '[]'::jsonb`
				)
			)
		);
	}

	if (onlySeries) {
		conditionalFilters.push(
			or(
				isNotNull(event.seriesId),
				and(
					isNotNull(event.recurrence),
					sql`${event.recurrence} != '[]'::jsonb`
				)
			)
		);
	}

	if (excludePast) {
		const cutoff = new Date();
		cutoff.setHours(0, 0, 0, 0);

		const instanceEvent = alias(event, 'instance_event');

		conditionalFilters.push(
			or(
				gte(event.startDateTime, cutoff),
				gte(event.endDateTime, cutoff),
				isNotNull(event.recurrence),
				isNotNull(event.seriesId),
				exists(
					db.select({ id: sql`1` })
					  .from(instanceEvent)
					  .where(
						  and(
							  eq(instanceEvent.recurringEventId, event.id),
							  !isAuthorized ? eq(instanceEvent.isPublic, true) : sql`true`,
							  or(
								  gte(instanceEvent.startDateTime, cutoff),
								  gte(instanceEvent.endDateTime, cutoff)
							  )
						  )
					  )
				)
			)
		);
	}
	
	const parsedStart = startDate ? new Date(startDate) : null;
	const validStartD = parsedStart && !isNaN(parsedStart.getTime()) ? parsedStart : null;
	const parsedEnd = endDate ? new Date(endDate) : null;
	const validEndD = parsedEnd && !isNaN(parsedEnd.getTime()) ? parsedEnd : null;

	if (validStartD) {
		const instanceEventStart = alias(event, 'instance_event_start');
		const startOrConditions: any[] = [
			gte(event.startDateTime, validStartD),
			and(gt(event.endDateTime, validStartD), gt(event.endDateTime, event.startDateTime)),
			isNotNull(event.seriesId),
			and(
				isNotNull(event.recurrence),
				sql`${event.recurrence} != '[]'::jsonb`
			),
		];
		if (!includeSeriesEntries) {
			startOrConditions.push(
				exists(
					db.select({ id: sql`1` })
						.from(instanceEventStart)
						.where(
							and(
								eq(instanceEventStart.recurringEventId, event.id),
								!isAuthorized ? eq(instanceEventStart.isPublic, true) : sql`true`,
								or(
									gte(instanceEventStart.startDateTime, validStartD),
									and(
										gt(instanceEventStart.endDateTime, validStartD),
										gt(instanceEventStart.endDateTime, instanceEventStart.startDateTime),
									),
								),
							)
						)
				)
			);
		}
		conditionalFilters.push(or(...startOrConditions));
	}

	if (validEndD) {
		if (!includeSeriesEntries) {
			const instanceEventEnd = alias(event, 'instance_event_end');
			conditionalFilters.push(
				or(
					lte(event.startDateTime, validEndD),
					exists(
						db.select({ id: sql`1` })
							.from(instanceEventEnd)
							.where(
								and(
									eq(instanceEventEnd.recurringEventId, event.id),
									!isAuthorized ? eq(instanceEventEnd.isPublic, true) : sql`true`,
									lte(instanceEventEnd.startDateTime, validEndD),
								)
							)
					)
				)
			);
		} else {
			conditionalFilters.push(lte(event.startDateTime, validEndD));
		}
	}
	
	if (excludedTags && excludedTags.length > 0) {
		conditionalFilters.push(
			sql`NOT EXISTS (
				SELECT 1 FROM ${eventTag} et
				JOIN ${tag} t ON et.tag_id = t.id
				WHERE et.event_id = ${event.id} AND (
					t.name IN (${sql.join(excludedTags.map(t => sql`${t}`), sql`, `)})
					OR t.id::text IN (${sql.join(excludedTags.map(t => sql`${t}`), sql`, `)})
				)
			)`
		);
	}
	
	if (includedTags && includedTags.length > 0) {
		conditionalFilters.push(
			sql`EXISTS (
				SELECT 1 FROM ${eventTag} et
				JOIN ${tag} t ON et.tag_id = t.id
				WHERE et.event_id = ${event.id} AND (
					t.name IN (${sql.join(includedTags.map(t => sql`${t}`), sql`, `)})
					OR t.id::text IN (${sql.join(includedTags.map(t => sql`${t}`), sql`, `)})
				)
			)`
		);
	}

	if (excludedEventIds && excludedEventIds.length > 0) {
		conditionalFilters.push(notInArray(event.id, excludedEventIds));
	}

	if (includedEventIds && includedEventIds.length > 0) {
		const explicitInclusion = includeSeriesEntries
			? or(inArray(event.id, includedEventIds), inArray(event.recurringEventId, includedEventIds))
			: inArray(event.id, includedEventIds);
		if (conditionalFilters.length > 0 || conditions.length > (!isAuthorized ? 3 : (includeSeriesEntries ? 0 : 1))) {
			const standardFilters = and(...conditions, ...conditionalFilters);
			conditions.length = 0;
			conditions.push(or(standardFilters, explicitInclusion));
			
			// Re-apply access restriction if needed so unauthorized users can only ever see public events
			if (!isAuthorized) {
				conditions.push(
					eq(event.isPublic, true),
					sql`NOT EXISTS (
						SELECT 1 FROM ${event} master_evt
						WHERE (
							master_evt.id = ${event.recurringEventId}
							OR (
								${event.seriesId} IS NOT NULL
								AND master_evt.series_id = ${event.seriesId}
								AND master_evt.recurring_event_id IS NULL
								AND master_evt.id != ${event.id}
							)
						)
						AND master_evt.is_public = false
					)`
				);
			}
			if (!includeSeriesEntries) {
				conditions.push(isNull(event.recurringEventId));
			}
		} else {
			conditions.push(explicitInclusion);
		}
	} else {
		conditions.push(...conditionalFilters);
	}

	if (conditions.length > 0) {
		baseQuery = baseQuery.where(and(...conditions as any)) as any;
	}

	// Sorting
	let orderField: any = event.updatedAt;
	if (sortField === 'startDateTime') orderField = event.startDateTime;
	else if (sortField === 'createdAt') orderField = event.createdAt;

	const orderExpression = sortOrder === 'desc' ? sql`${orderField} desc nulls last` : sql`${orderField} asc nulls last`;

	const useDateFilteredPagination = !includeSeriesEntries && Boolean(validStartD || validEndD);
	let total = 0;
	let ids: string[] = [];
	const matchedStartMap = new Map<string, number | null>();

	let effectiveFilterStart: Date | null = validStartD;
	if (excludePast) {
		const cutoff = new Date();
		cutoff.setHours(0, 0, 0, 0);
		effectiveFilterStart =
			validStartD && validStartD.getTime() > cutoff.getTime() ? validStartD : cutoff;
	}

	if (useDateFilteredPagination) {
		let candidateQuery = db
			.select({
				id: event.id,
				startDateTime: event.startDateTime,
				endDateTime: event.endDateTime,
				recurrence: event.recurrence,
				exdates: event.exdates,
				startTimeZone: event.startTimeZone,
				seriesId: event.seriesId,
				status: event.status,
				isPublic: event.isPublic,
			})
			.from(event)
			.$dynamic();

		if (conditions.length > 0) {
			candidateQuery = candidateQuery.where(and(...conditions as any)) as any;
		}

		const candidates = await candidateQuery.orderBy(orderExpression);

		if (candidates.length > 0) {
			const candidateIds = candidates.map((c) => c.id);
			const seriesIds = Array.from(
				new Set(candidates.map((c) => c.seriesId).filter((id): id is string => Boolean(id)))
			);

			const seriesRruleMap = new Map<string, string>();
			if (seriesIds.length > 0) {
				const seriesRecords = await db
					.select({ id: recurringSeries.id, rrule: recurringSeries.rrule })
					.from(recurringSeries)
					.where(inArray(recurringSeries.id, seriesIds));
				for (const s of seriesRecords) {
					if (s.rrule) seriesRruleMap.set(s.id, s.rrule);
				}
			}

			const instancesByMasterMap = new Map<string, any[]>();
			const childInstances = await db
				.select({
					id: event.id,
					recurringEventId: event.recurringEventId,
					startDateTime: event.startDateTime,
					endDateTime: event.endDateTime,
					originalStartTime: event.originalStartTime,
					status: event.status,
					isPublic: event.isPublic,
				})
				.from(event)
				.where(inArray(event.recurringEventId, candidateIds));

			for (const inst of childInstances) {
				if (inst.recurringEventId) {
					const list = instancesByMasterMap.get(inst.recurringEventId) || [];
					list.push(inst);
					instancesByMasterMap.set(inst.recurringEventId, list);
				}
			}

			const explicitIncludedSet = new Set(isAuthorized ? (includedEventIds || []) : []);
			const matchingCandidates: Array<{ id: string; firstMatchStartMs: number | null }> = [];

			for (const c of candidates) {
				const rec: any = c.recurrence;
				let rruleStr: string | null = null;
				if (rec && Array.isArray(rec) && rec[0]) {
					rruleStr = rec[0];
				} else if (typeof rec === 'string' && rec.trim().length > 0) {
					rruleStr = rec.trim();
				} else if (c.seriesId) {
					rruleStr = seriesRruleMap.get(c.seriesId) || null;
				}

				const dbInstances = instancesByMasterMap.get(c.id) || [];
				const matchRes = findMatchingSeriesOccurrenceStart(c, rruleStr, dbInstances, {
					rangeStart: effectiveFilterStart,
					rangeEnd: validEndD,
					excludePast: Boolean(excludePast),
					excludeCancelled: Boolean(excludeCancelled),
					excludeTentative: Boolean(excludeTentative),
					excludeNonPublic: Boolean(excludeNonPublic),
					publicOnly: !isAuthorized,
				});

				if (matchRes.matches || explicitIncludedSet.has(c.id)) {
					const resolvedStartMs =
						matchRes.firstMatchStartMs ??
						(c.startDateTime ? new Date(c.startDateTime).getTime() : null);
					matchingCandidates.push({
						id: c.id,
						firstMatchStartMs: resolvedStartMs,
					});
					matchedStartMap.set(c.id, resolvedStartMs);
				}
			}

			if (sortField === 'startDateTime') {
				matchingCandidates.sort((a, b) => {
					const tA = a.firstMatchStartMs;
					const tB = b.firstMatchStartMs;
					if (tA === null && tB === null) return 0;
					if (tA === null) return 1;
					if (tB === null) return -1;
					return sortOrder === 'desc' ? tB - tA : tA - tB;
				});
			}

			total = matchingCandidates.length;
			ids = matchingCandidates.slice(offset, offset + limit).map((c) => c.id);
		}
	} else {
		// Total count
		const countResult = await db.execute(sql`SELECT count(*) FROM (${baseQuery}) AS subquery`);
		total = Number(countResult[0]?.count || 0);

		// Pagination
		const paginatedIdsResult = await baseQuery
			.orderBy(orderExpression)
			.limit(limit)
			.offset(offset);

		ids = paginatedIdsResult.map(r => r.id);
	}

	if (ids.length === 0) {
		return { data: [], total };
	}

	// Fetch full data for the paginated IDs
	const rawResults = await db.query.event.findMany({
		where: includeSeriesEntries
			? inArray(event.id, ids)
			: or(
				inArray(event.id, ids),
				!isAuthorized
					? and(inArray(event.recurringEventId, ids), eq(event.isPublic, true))
					: inArray(event.recurringEventId, ids)
			),
		with: {
			contacts: {
				with: {
					contact: {
						with: {
							emails: true,
							phones: true,
							tags: {
								with: {
									tag: true
								}
							}
						}
					}
				}
			},
			locations: {
				with: {
					location: true
				}
			},
			resources: {
				with: {
					resource: {
						with: {
							location: true
						}
					}
				}
			},
			tags: {
				with: {
					tag: true
				}
			},
			contactRoles: {
				with: {
					role: true
				}
			},
			signUpContact: {
				with: {
					emails: true,
					phones: true,
					tags: { with: { tag: true } }
				}
			},
			campaign: true,
			user: true
		},
		orderBy: [orderExpression]
	});

	// If includeSeriesEntries and date window is specified, also check for any recurring series masters that have instances in this window
	if (includeSeriesEntries && startDate && endDate && !excludeSeries) {
		const startD = new Date(startDate);
		const endD = new Date(endDate);

		const masterConditions: any[] = [
			isNull(event.recurringEventId),
			or(
				isNotNull(event.seriesId),
				and(isNotNull(event.recurrence), sql`${event.recurrence} != '[]'::jsonb`)
			),
			lte(event.startDateTime, endD),
			!isAuthorized ? eq(event.isPublic, true) : sql`true`
		];

		const masterFilterConditions: any[] = [];
		if (excludeTentative) masterFilterConditions.push(ne(event.status, 'tentative'));
		if (excludeCancelled) masterFilterConditions.push(ne(event.status, 'cancelled'));
		if (excludeNonPublic) masterFilterConditions.push(eq(event.isPublic, true));

		if (locationId) {
			const { include, exclude } = parseFilterValue(locationId);
			if (include.length > 0) {
				masterFilterConditions.push(
					or(
						exists(
							db.select({ id: sql`1` })
							  .from(eventLocation)
							  .where(and(eq(eventLocation.eventId, event.id), inArray(eventLocation.locationId, include)))
						),
						exists(
							db.select({ id: sql`1` })
							  .from(eventResource)
							  .innerJoin(resource, eq(eventResource.resourceId, resource.id))
							  .where(and(eq(eventResource.eventId, event.id), inArray(resource.locationId, include)))
						)
					)
				);
			}
			if (exclude.length > 0) {
				masterFilterConditions.push(
					and(
						not(exists(
							db.select({ id: sql`1` })
							  .from(eventLocation)
							  .where(and(eq(eventLocation.eventId, event.id), inArray(eventLocation.locationId, exclude)))
						)),
						not(exists(
							db.select({ id: sql`1` })
							  .from(eventResource)
							  .innerJoin(resource, eq(eventResource.resourceId, resource.id))
							  .where(and(eq(eventResource.eventId, event.id), inArray(resource.locationId, exclude)))
						))
					)
				);
			}
		}

		if (tagId) {
			const { include, exclude } = parseFilterValue(tagId);
			if (include.length > 0) {
				masterFilterConditions.push(
					exists(
						db.select({ id: sql`1` })
						  .from(eventTag)
						  .where(and(eq(eventTag.eventId, event.id), inArray(eventTag.tagId, include)))
					)
				);
			}
			if (exclude.length > 0) {
				masterFilterConditions.push(
					not(exists(
						db.select({ id: sql`1` })
						  .from(eventTag)
						  .where(and(eq(eventTag.eventId, event.id), inArray(eventTag.tagId, exclude)))
					))
				);
			}
		}

		if (contactId) {
			const { include, exclude } = parseFilterValue(contactId);
			if (include.length > 0) {
				masterFilterConditions.push(
					exists(
						db.select({ id: sql`1` })
						  .from(eventContact)
						  .where(and(eq(eventContact.eventId, event.id), inArray(eventContact.contactId, include)))
					)
				);
			}
			if (exclude.length > 0) {
				masterFilterConditions.push(
					not(exists(
						db.select({ id: sql`1` })
						  .from(eventContact)
						  .where(and(eq(eventContact.eventId, event.id), inArray(eventContact.contactId, exclude)))
					))
				);
			}
		}

		if (excludedTags && excludedTags.length > 0) {
			masterFilterConditions.push(
				sql`NOT EXISTS (
					SELECT 1 FROM ${eventTag} et
					JOIN ${tag} t ON et.tag_id = t.id
					WHERE et.event_id = ${event.id} AND (
						t.name IN (${sql.join(excludedTags.map(t => sql`${t}`), sql`, `)})
						OR t.id::text IN (${sql.join(excludedTags.map(t => sql`${t}`), sql`, `)})
					)
				)`
			);
		}

		if (includedTags && includedTags.length > 0) {
			masterFilterConditions.push(
				sql`EXISTS (
					SELECT 1 FROM ${eventTag} et
					JOIN ${tag} t ON et.tag_id = t.id
					WHERE et.event_id = ${event.id} AND (
						t.name IN (${sql.join(includedTags.map(t => sql`${t}`), sql`, `)})
						OR t.id::text IN (${sql.join(includedTags.map(t => sql`${t}`), sql`, `)})
					)
				)`
			);
		}

		if (excludedEventIds && excludedEventIds.length > 0) {
			masterFilterConditions.push(notInArray(event.id, excludedEventIds));
		}

		if (isAuthorized && includedEventIds && includedEventIds.length > 0 && masterFilterConditions.length > 0) {
			masterConditions.push(
				or(
					and(...masterFilterConditions),
					inArray(event.id, includedEventIds)
				)
			);
		} else {
			masterConditions.push(...masterFilterConditions);
		}

		const masters = await db.query.event.findMany({
			where: and(...masterConditions as any),
			with: {
				contacts: {
					with: {
						contact: {
							with: {
								emails: true,
								phones: true,
								tags: { with: { tag: true } }
							}
						}
					}
				},
				locations: { with: { location: true } },
				resources: { with: { resource: { with: { location: true } } } },
				contactRoles: { with: { role: true } },
				signUpContact: {
					with: {
						emails: true,
						phones: true,
						tags: { with: { tag: true } }
					}
				},
				tags: { with: { tag: true } },
				campaign: true,
				user: true
			}
		});

		if (masters.length > 0) {
			const masterIds = masters.map(m => m.id);
			const masterSeriesIds = masters.map(m => m.seriesId).filter((id): id is string => Boolean(id));

			const seriesToMasterMap = new Map<string, typeof masters[0]>();
			const idToMasterMap = new Map<string, typeof masters[0]>();
			for (const m of masters) {
				idToMasterMap.set(m.id, m);
				if (m.seriesId) seriesToMasterMap.set(m.seriesId, m);
			}

			// Query all existing instances from the DB for these masters
			const existingDbInstances = await db.query.event.findMany({
				where: or(
					inArray(event.recurringEventId, masterIds),
					masterSeriesIds.length > 0 ? inArray(event.seriesId, masterSeriesIds) : sql`false`
				),
				columns: {
					id: true,
					recurringEventId: true,
					seriesId: true,
					startDateTime: true,
					originalStartTime: true,
					status: true,
					isPublic: true
				}
			});

			const existingKeys = new Set<string>();

			// 1. Add all items currently in rawResults
			for (const r of rawResults) {
				const masterId = r.recurringEventId || r.id;
				if (r.startDateTime) {
					const time = new Date(r.startDateTime).getTime();
					existingKeys.add(`${masterId}_${time}`);
					if (r.seriesId) existingKeys.add(`${r.seriesId}_${time}`);
				}
			}

			// 2. Also register all existing DB instances (including cancelled/tentative/non-public)
			// This guarantees recurrence expansion NEVER synthesizes a virtual instance for a slot
			// that already exists in the database (e.g., cancelled or privatized instances).
			for (const dbInst of existingDbInstances) {
				const m = (dbInst.recurringEventId ? idToMasterMap.get(dbInst.recurringEventId) : null)
					|| (dbInst.seriesId ? seriesToMasterMap.get(dbInst.seriesId) : null);
				if (!m) continue;

				if (dbInst.startDateTime) {
					const time = new Date(dbInst.startDateTime).getTime();
					existingKeys.add(`${m.id}_${time}`);
					if (m.seriesId) existingKeys.add(`${m.seriesId}_${time}`);
					if (dbInst.seriesId) existingKeys.add(`${dbInst.seriesId}_${time}`);
				}
				if (dbInst.originalStartTime && typeof dbInst.originalStartTime === 'object' && 'dateTime' in dbInst.originalStartTime) {
					const origTime = new Date((dbInst.originalStartTime as any).dateTime).getTime();
					if (!isNaN(origTime)) {
						existingKeys.add(`${m.id}_${origTime}`);
						if (m.seriesId) existingKeys.add(`${m.seriesId}_${origTime}`);
						if (dbInst.seriesId) existingKeys.add(`${dbInst.seriesId}_${origTime}`);
					}
				}
			}

			const seriesIdToRruleMap = new Map<string, string>();
			if (masterSeriesIds.length > 0) {
				const seriesRecords = await db
					.select({ id: recurringSeries.id, rrule: recurringSeries.rrule })
					.from(recurringSeries)
					.where(inArray(recurringSeries.id, masterSeriesIds));
				for (const s of seriesRecords) {
					if (s.rrule) seriesIdToRruleMap.set(s.id, s.rrule);
				}
			}

			for (const master of masters) {
				const rec: any = master.recurrence;
				let rruleStr: string | null = null;
				if (rec && Array.isArray(rec) && rec[0]) {
					rruleStr = rec[0];
				} else if (typeof rec === 'string' && rec.trim().length > 0) {
					rruleStr = rec.trim();
				} else if (master.seriesId) {
					rruleStr = seriesIdToRruleMap.get(master.seriesId) || null;
				}

				if (!rruleStr || !master.startDateTime) continue;

				if (!master.recurrence || (Array.isArray(master.recurrence) && master.recurrence.length === 0)) {
					master.recurrence = [rruleStr];
				}

				const masterTime = new Date(master.startDateTime).getTime();
				if (masterTime >= startD.getTime() && masterTime <= endD.getTime()) {
					const key = `${master.id}_${masterTime}`;
					const seriesKey = master.seriesId ? `${master.seriesId}_${masterTime}` : null;
					if (!existingKeys.has(key) && (!seriesKey || !existingKeys.has(seriesKey))) {
						rawResults.push(master);
						existingKeys.add(key);
						if (seriesKey) existingKeys.add(seriesKey);
					}
				}

				const { expandRecurrenceRange, createSignUpClosureResolver } = await import('#lib/server/events/recurrence.js');
				const masterExdates = Array.isArray(master.exdates) ? (master.exdates as string[]) : [];
				const resolveClosureDate =
					master.signUpMode === 'required'
						? createSignUpClosureResolver({
								masterStart: master.startDateTime,
								masterClosureDate: master.signUpClosureDate,
								signUpRecurrence: master.signUpRecurrence,
								timeZone: master.startTimeZone
							})
						: () => master.signUpClosureDate;

				const instances = expandRecurrenceRange(
					rruleStr,
					new Date(master.startDateTime),
					master.endDateTime ? new Date(master.endDateTime) : null,
					startD,
					endD,
					master.startTimeZone,
					masterExdates,
					false
				);

				for (const inst of instances) {
					const instTime = inst.date.getTime();
					const key = `${master.id}_${instTime}`;
					const seriesKey = master.seriesId ? `${master.seriesId}_${instTime}` : null;
					if (!existingKeys.has(key) && (!seriesKey || !existingKeys.has(seriesKey))) {
						rawResults.push({
							...master,
							id: `${master.id}_inst_${inst.date.toISOString()}`,
							recurringEventId: master.id,
							startDateTime: inst.date,
							endDateTime: inst.end || master.endDateTime,
							signUpClosureDate: resolveClosureDate(inst.date)
						} as any);
						existingKeys.add(key);
						if (seriesKey) existingKeys.add(seriesKey);
					}
				}
			}

			// Ensure materialized DB exception instances in rawResults also inherit their master's recurrence rule
			for (const r of rawResults) {
				if (!r.recurrence || (Array.isArray(r.recurrence) && r.recurrence.length === 0)) {
					const m = (r.recurringEventId ? idToMasterMap.get(r.recurringEventId) : null)
						|| (r.seriesId ? seriesToMasterMap.get(r.seriesId) : null);
					if (m?.recurrence && Array.isArray(m.recurrence) && m.recurrence.length > 0) {
						r.recurrence = m.recurrence;
					} else if (r.seriesId && seriesIdToRruleMap.has(r.seriesId)) {
						r.recurrence = [seriesIdToRruleMap.get(r.seriesId)!];
					}
				}
			}
		}
	}

	// Collect location IDs for events that might need location contact fallback
	const neededLocationIds = new Set<string>();
	for (const e of rawResults) {
		if (!e.contacts || e.contacts.length === 0) {
			for (const l of e.locations || []) {
				if (!isAuthorized && l.location && !l.location.isPublic) continue;
				if (l.location?.id) neededLocationIds.add(l.location.id);
			}
			for (const r of e.resources || []) {
				const res = r.resource as any;
				if (!isAuthorized && res?.location && !res.location.isPublic) continue;
				const locId = res?.locationId;
				if (locId) neededLocationIds.add(locId);
			}
		}
	}

	const locationContactsMap = new Map<string, any[]>();
	if (neededLocationIds.size > 0) {
		const locContactsData = await db.query.locationContact.findMany({
			where: inArray(locationContact.locationId, Array.from(neededLocationIds)),
			with: {
				contact: {
					with: {
						emails: true,
						phones: true,
						tags: {
							with: {
								tag: true
							}
						}
					}
				}
			}
		});
		for (const lc of locContactsData) {
			const list = locationContactsMap.get(lc.locationId) || [];
			list.push(lc);
			locationContactsMap.set(lc.locationId, list);
		}
	}

	const includedEventIdSet = new Set(includedEventIds || []);
	const isExplicitlyIncluded = (e: any) =>
		isAuthorized &&
		(includedEventIdSet.has(e.id) || Boolean(e.recurringEventId && includedEventIdSet.has(e.recurringEventId)));

	let results = rawResults;
	if (includeSeriesEntries && (startDate || endDate)) {
		const startD = startDate ? new Date(startDate) : null;
		const endD = endDate ? new Date(endDate) : null;
		results = results.filter((e: any) => {
			const isSeriesMaster = !e.recurringEventId && Boolean(
				e.seriesId || (Array.isArray(e.recurrence) && e.recurrence.length > 0)
			);
			if (!isSeriesMaster && isExplicitlyIncluded(e)) {
				return true;
			}
			const s = e.startDateTime ? new Date(e.startDateTime) : null;
			const end = e.endDateTime ? new Date(e.endDateTime) : null;
			if (startD && s && s < startD && (!end || end < startD)) return false;
			if (endD && s && s > endD) return false;
			return true;
		});
	}

	if (excludeCancelled) {
		results = results.filter((e: any) => e.status !== 'cancelled');
	}
	if (excludeTentative) {
		results = results.filter((e: any) => e.status !== 'tentative');
	}
	if (!isAuthorized) {
		results = results.filter((e: any) => e.isPublic === true);
	} else if (excludeNonPublic) {
		results = results.filter((e: any) => e.isPublic === true || isExplicitlyIncluded(e));
	}

	if (locationId) {
		const { include, exclude } = parseFilterValue(locationId);
		if (include.length > 0 || exclude.length > 0) {
			results = results.filter((e: any) => {
				if (isExplicitlyIncluded(e)) return true;
				const eventLocIds = new Set<string>();
				for (const l of (e.locations || [])) {
					const loc = l?.location || l;
					if (!isAuthorized && loc && !loc.isPublic) continue;
					const id = l?.id || l?.locationId || loc?.id;
					if (id) eventLocIds.add(id);
				}
				for (const r of (e.resources || [])) {
					const res = r?.resource || r;
					if (!isAuthorized && res?.location && !res.location.isPublic) continue;
					const id = r?.locationId || res?.locationId || res?.location?.id;
					if (id) eventLocIds.add(id);
				}

				if (exclude.length > 0 && exclude.some(ex => eventLocIds.has(ex))) {
					return false;
				}
				if (include.length > 0) {
					return include.some(inc => eventLocIds.has(inc));
				}
				return true;
			});
		}
	}

	if (excludePast) {
		const cutoff = new Date();
		cutoff.setHours(0, 0, 0, 0);

		const instancesByMaster = new Map<string, any[]>();
		for (const item of results) {
			if (item.recurringEventId) {
				const list = instancesByMaster.get(item.recurringEventId) || [];
				list.push(item);
				instancesByMaster.set(item.recurringEventId, list);
			}
		}

		results = results.filter((e: any) => {
			const start = e.startDateTime ? new Date(e.startDateTime) : null;
			const end = e.endDateTime ? new Date(e.endDateTime) : null;
			const isSelfFuture = (start ? start >= cutoff : false) || (end ? end >= cutoff : false);

			if (!e.recurringEventId) {
				if (isSelfFuture || e.recurrence || e.seriesId) return true;
				const instances = instancesByMaster.get(e.id) || [];
				return instances.some((inst: any) => {
					const iStart = inst.startDateTime ? new Date(inst.startDateTime) : null;
					const iEnd = inst.endDateTime ? new Date(inst.endDateTime) : null;
					return (iStart ? iStart >= cutoff : false) || (iEnd ? iEnd >= cutoff : false);
				});
			} else {
				return isSelfFuture;
			}
		});
	}

	const mapRawEvent = (e: any) => {
		const evtLocations = (e.locations?.map((l: any) => l.location).filter(Boolean) || []).map((loc: any) => ({
			...loc,
			locationContacts: locationContactsMap.get(loc.id) || []
		}));
		const evtResources = e.resources?.map((r: any) => r.resource).filter(Boolean) || [];
		const rooms = getEventRooms({ locations: evtLocations, resources: evtResources });

		const allLocIds = new Set<string>();
		for (const l of evtLocations) {
			if (l?.id) allLocIds.add(l.id);
		}
		for (const r of evtResources) {
			if (r?.locationId) allLocIds.add(r.locationId);
		}

		const resWithLocContacts = evtResources.map((res: any) => {
			if (res.locationId && locationContactsMap.has(res.locationId)) {
				return {
					...res,
					location: {
						...(res.location || {}),
						id: res.locationId,
						locationContacts: locationContactsMap.get(res.locationId) || []
					}
				};
			}
			return res;
		});

		const eventContactRolesMap = new Map<string, { id: string; name: string; color: string }[]>();
		for (const cr of (e.contactRoles || [])) {
			const list = eventContactRolesMap.get(cr.contactId) || [];
			if (cr.role) {
				list.push({ id: cr.role.id, name: cr.role.name, color: cr.role.color });
			}
			eventContactRolesMap.set(cr.contactId, list);
		}

		const eventContactsWithRoles = (e.contacts || []).map((c: any) => {
			const cObj = c.contact || c;
			return {
				...cObj,
				roles: eventContactRolesMap.get(cObj.id) || [],
				participationStatus: c.participationStatus || 'needsAction',
				partySize: c.partySize ?? 1,
				notifyOnChanges: Boolean(c.notifyOnChanges || cObj.notifyOnChanges)
			};
		});

		const sortedContacts = sortContactsByPriority(eventContactsWithRoles);
		const signUpOccupancy = computeEventContactsHeadcount({ contacts: sortedContacts });

		const resolvedContact = resolveEventContactSync({
			...e,
			contacts: sortedContacts,
			locations: evtLocations,
			resources: resWithLocContacts
		}, {
			filterWorkOnly: !isAuthorized,
			publicOnly: !isAuthorized,
			includeNonPublic: isAuthorized,
			fallbackToLocation: true,
			fallbackToFirst: true
		});

		const resolvedSignUpContact = e.signUpMode === 'required' && e.signUpContact
			? extractContactDetails(e.signUpContact, {
				filterWorkOnly: !isAuthorized,
				publicOnly: !isAuthorized,
				includeNonPublic: isAuthorized
			})
			: null;

		const isSeries = Boolean(
			e.seriesId ||
			e.recurringEventId ||
			(e.recurrence && (e.recurrence as any[]).length > 0)
		);

		return {
			...e,
			currency: e.currency || 'EUR',
			contacts: sortedContacts,
			isSeries,
			qrCodePath: e.id.includes('_inst_') ? `/api/events/${e.id}/qr.png` : (e.qrCodePath?.includes('/api/') ? e.qrCodePath : `/api/events/${e.id}/qr.png`),
			iCalPath: e.id.includes('_inst_') ? `/api/events/${e.id}/event.ics` : (e.iCalPath?.includes('/api/') ? e.iCalPath : `/api/events/${e.id}/event.ics`),
			startDateTime: e.startDateTime ? (e.startDateTime instanceof Date ? e.startDateTime.toISOString() : new Date(e.startDateTime).toISOString()) : null,
			endDateTime: e.endDateTime ? (e.endDateTime instanceof Date ? e.endDateTime.toISOString() : new Date(e.endDateTime).toISOString()) : null,
			signUpClosureDate: e.signUpClosureDate ? (e.signUpClosureDate instanceof Date ? e.signUpClosureDate.toISOString() : new Date(e.signUpClosureDate).toISOString()) : null,
			signUpRecurrence: e.signUpRecurrence ?? null,
			signUpLimitEnabled: Boolean(e.signUpLimitEnabled),
			signUpMaxParticipants: e.signUpMaxParticipants ?? null,
			signUpMaxParticipantsOverridden: Boolean(e.signUpMaxParticipantsOverridden),
			signUpOccupancy,
			createdAt: e.createdAt ? (e.createdAt instanceof Date ? e.createdAt.toISOString() : new Date(e.createdAt).toISOString()) : null,
			updatedAt: e.updatedAt ? (e.updatedAt instanceof Date ? e.updatedAt.toISOString() : new Date(e.updatedAt).toISOString()) : null,
			locations: evtLocations,
			resources: resWithLocContacts,
			rooms,
			locationIds: Array.from(allLocIds),
			resourceIds: evtResources.map((r: any) => r.id),
			tags: (e.tags?.map((t: any) => t.tag || t).filter(Boolean) || []).filter((tagItem: any) => isAuthorized || tagItem?.visibility === 'external'),
			resolvedContact,
			resolvedSignUpContact,
		};
	};

	let data = results.map(mapRawEvent);

	let hydratedInstancesById: Map<string, any> | undefined;
	if (!includeSeriesEntries) {
		hydratedInstancesById = new Map<string, any>();
		for (const rawItem of rawResults) {
			if (!rawItem.recurringEventId) continue;
			const mapped = mapRawEvent(rawItem);
			const safeMapped = isAuthorized ? mapped : sanitizePublicEvent(mapped);
			if (safeMapped) {
				hydratedInstancesById.set(rawItem.id, safeMapped);
			}
		}
	}

	await populateSeriesInstances(
		data,
		100,
		useDateFilteredPagination
			? { publicOnly: !isAuthorized, rangeStart: effectiveFilterStart, rangeEnd: validEndD, hydratedInstancesById }
			: { publicOnly: !isAuthorized, hydratedInstancesById }
	);

	if (!isAuthorized) {
		data = data
			.map((item: any) => sanitizePublicEvent(item))
			.filter((item: any): item is NonNullable<typeof item> => item !== null);
	}

	if (sortField === 'startDateTime' || includeSeriesEntries) {
		data.sort((a: any, b: any) => {
			const timeA =
				(useDateFilteredPagination && matchedStartMap.has(a.id) ? matchedStartMap.get(a.id) : null) ??
				(a.startDateTime ? new Date(a.startDateTime).getTime() : null);
			const timeB =
				(useDateFilteredPagination && matchedStartMap.has(b.id) ? matchedStartMap.get(b.id) : null) ??
				(b.startDateTime ? new Date(b.startDateTime).getTime() : null);
			if (timeA === null && timeB === null) return 0;
			if (timeA === null) return 1;
			if (timeB === null) return -1;
			return sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
		});
	} else if (sortField === 'createdAt') {
		data.sort((a: any, b: any) => {
			const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
			const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
			return sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
		});
	} else if (sortField === 'updatedAt') {
		data.sort((a: any, b: any) => {
			const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
			const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
			return sortOrder === 'desc' ? timeB - timeA : timeA - timeB;
		});
	} else {
		const idIndexMap = new Map(ids.map((id, idx) => [id, idx]));
		data.sort((a: any, b: any) => {
			const idxA = idIndexMap.get(a.id) ?? idIndexMap.get(a.recurringEventId) ?? 9999;
			const idxB = idIndexMap.get(b.id) ?? idIndexMap.get(b.recurringEventId) ?? 9999;
			return idxA - idxB;
		});
	}

	return { data, total: includeSeriesEntries ? data.length : total };
	});
}
