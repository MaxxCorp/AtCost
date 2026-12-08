import { form } from '$app/server';
import { db } from '@ac/db';
import { event, eventResource, eventContact, eventContactRole, eventLocation, tag, eventTag, eventPrice, recurringSeries, campaign, syncConfig } from '@ac/db';
import { eq, and, or, ne, isNotNull, inArray, sql } from '@ac/db';
import { announcement } from '@ac/db';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { updateEventSchema } from '#lib/validations/events.js';
import { error } from '@sveltejs/kit';
import { generateEventAssets } from '#lib/server/events/assets.js';
import { commitEventChange } from '#lib/server/events/sync-commit.js';
import { syncService } from '#lib/server/sync/service.js';
import { parseDateTime, toZoned } from '@internationalized/date';
import { createDefaultCampaignContent, getCampaignTargetIds, type CampaignContent } from '@ac/validations';
import { cleanupOrphanedCampaigns, isEmptyCampaignContent } from '#lib/server/campaigns/cleanup.js';
import { hasVirtualInstanceChanged } from '#lib/server/events/exceptions.js';
import { computeOccurrenceSignUpClosureDate } from '#lib/server/events/recurrence.js';
import {
	getStoredEventContactsHeadcount,
	reconcileEventParticipantsCount,
	reconcileEventSignUpCapacityIfUnoverridden
} from '#lib/server/events/participants.js';
import { isSeriesItem } from '#lib/utils/event-series.js';
import {
	extractSignUpFields,
	normalizeSignUpRecurrence,
	parseBoolFlag,
	parsePositiveCapacity,
	parseSignUpClosureDate
} from '#lib/utils/event-signup.js';
import * as m from '#lib/paraglide/messages.js';

class TransactionAbortError extends Error {}

// Complete rewrite to support recurrence and use helper
export const updateEvent = form(updateEventSchema, async (data) => {
	console.log('--- updateEvent START ---');
	console.log('Raw Data:', JSON.stringify(data, null, 2));
	try {
		console.log('Authenticating user...');
		const user = getAuthenticatedUser();
		ensureAccess(user, 'events');
		console.log('User authenticated:', user.id);

		const isVirtualInstance = data.id.includes('_inst_');
		const [instMasterId, instIso] = isVirtualInstance ? data.id.split('_inst_') : [null, null];

		let oldEvent: any = null;
		if (isVirtualInstance && instMasterId) {
			const [masterEvent] = await db.select().from(event).where(eq(event.id, instMasterId));
			if (!masterEvent) {
				error(404, 'Master event not found');
			}
			oldEvent = masterEvent;
		} else {
			const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id);
			if (!isUuid) {
				error(400, 'Invalid event ID');
			}
			const [found] = await db.select().from(event).where(eq(event.id, data.id));
			if (!found) {
				error(404, 'Event not found');
			}
			oldEvent = found;
		}

		// Handle reminders
		const reminders = data.reminders;

		// Prepare update object
		const updateData: any = {
			updatedAt: new Date(),
			userId: user.id,
		};

		if (data.summary !== undefined) updateData.summary = data.summary;
		if (data.description !== undefined) updateData.description = data.description;
		if (data.internalNotes !== undefined) updateData.internalNotes = data.internalNotes;
		if (data.status !== undefined) updateData.status = data.status;
		if (data.categoryBerlinDotDe !== undefined) updateData.categoryBerlinDotDe = data.categoryBerlinDotDe;
		updateData.ticketPriceUnknown = data.ticketPriceUnknown === 'true' || data.ticketPriceUnknown === true || data.ticketPriceUnknown === 'on';
		if (data.ticketPrice !== undefined) {
			updateData.ticketPrice = updateData.ticketPriceUnknown ? "0" : data.ticketPrice;
		}
		if (data.currency !== undefined) {
			updateData.currency = data.currency || 'EUR';
		}

		if (data.startDate !== undefined) {
			const startTimeZone = data.startTimeZone || 'UTC';
			updateData.startTimeZone = data.startTimeZone || null;
			try {
				if (data.startTime) {
					// Timed event (has time and timezone)
					const dString = `${data.startDate}T${data.startTime}`;
					const calendarDate = parseDateTime(dString);
					const zonedDate = toZoned(calendarDate, startTimeZone);
					updateData.startDateTime = zonedDate.toDate();
				} else if (data.startDate) {
					// All-day event (only date, no time)
					const dString = `${data.startDate}T00:00:00`;
					const calendarDate = parseDateTime(dString);
					const zonedDate = toZoned(calendarDate, startTimeZone);
					updateData.startDateTime = zonedDate.toDate();
				}
				console.log('Parsed Start Date:', updateData.startDateTime);
			} catch (e: any) {
				console.error('Invalid start date/time', data.startDate, data.startTime, e);
			}
		}

		if (data.endDate !== undefined) {
			const endTimeZone = data.endTimeZone || data.startTimeZone || 'UTC';
			updateData.endTimeZone = data.endTimeZone || null;
			if (!data.endDate) {
				error(400, 'End date is required');
			} else {
				try {
					if (data.endTime) {
						const dString = `${data.endDate}T${data.endTime}`;
						const calendarDate = parseDateTime(dString);
						const zonedDate = toZoned(calendarDate, endTimeZone);
						updateData.endDateTime = zonedDate.toDate();
					} else {
						// Use 23:59:59 for end time if not provided (e.g., all day event)
						const dString = `${data.endDate}T23:59:59`;
						const calendarDate = parseDateTime(dString);
						const zonedDate = toZoned(calendarDate, endTimeZone);
						updateData.endDateTime = zonedDate.toDate();
					}
					console.log('Parsed End Date:', updateData.endDateTime);
				} catch (e: any) {
					console.error(`Invalid end date/time provided: ${e.message}`);
					error(400, `Invalid end date/time format: ${e.message}`);
				}
			}
		}

		updateData.isAllDay = data.isAllDay === 'true' || data.isAllDay === true || data.isAllDay === 'on';
		if (data.prepMinutes !== undefined) updateData.prepMinutes = Math.max(0, Number(data.prepMinutes) || 0);
		if (data.teardownMinutes !== undefined) updateData.teardownMinutes = Math.max(0, Number(data.teardownMinutes) || 0);

		if (data.recurrence !== undefined) {
			updateData.recurrence = data.recurrence ? (Array.isArray(data.recurrence) ? data.recurrence : [data.recurrence]) : null;
			if (updateData.recurrence) {
				updateData.recurringEventId = null;
				updateData.isException = false;
			}
		}

		if (data.attendees !== undefined) updateData.attendees = data.attendees || null;
		if (reminders !== undefined) updateData.reminders = reminders || null;

		updateData.isPublic = data.isPublic === 'true' || data.isPublic === true || data.isPublic === 'on';
		updateData.guestsCanInviteOthers = data.guestsCanInviteOthers === 'true' || data.guestsCanInviteOthers === true || data.guestsCanInviteOthers === 'on';
		updateData.guestsCanModify = data.guestsCanModify === 'true' || data.guestsCanModify === true || data.guestsCanModify === 'on';
		updateData.guestsCanSeeOtherGuests = data.guestsCanSeeOtherGuests === 'true' || data.guestsCanSeeOtherGuests === true || data.guestsCanSeeOtherGuests === 'on';
		if (data.heroImage !== undefined) updateData.heroImage = data.heroImage || null;
		if (data.participantsCount !== undefined) updateData.participantsCount = Number(data.participantsCount) || 0;
		const isMasterUpdate = !isVirtualInstance && !oldEvent.recurringEventId && !oldEvent.isException;
		const resolvedSeriesRecurrence = isMasterUpdate
			? (data.recurrence !== undefined ? data.recurrence : oldEvent.recurrence)
			: null;

		if (data.signUpMode !== undefined) {
			const signUpFields = extractSignUpFields({
				...data,
				recurrence: resolvedSeriesRecurrence,
			});
			updateData.signUpMode = signUpFields.signUpMode;
			updateData.signUpLimitEnabled = signUpFields.signUpLimitEnabled;
			updateData.signUpMaxParticipants = signUpFields.signUpMaxParticipants;
			updateData.signUpMaxParticipantsOverridden = signUpFields.signUpMaxParticipantsOverridden;
			if (signUpFields.signUpMode !== 'required') {
				updateData.signUpClosureDate = null;
				updateData.signUpRecurrence = null;
				updateData.signUpContactId = null;
				updateData.signUpContactOverridden = false;
			} else {
				if (data.signUpClosureDate !== undefined) {
					updateData.signUpClosureDate = signUpFields.signUpClosureDate;
				}
				if (data.signUpRecurrence !== undefined || (isMasterUpdate && !oldEvent.signUpRecurrence)) {
					updateData.signUpRecurrence = signUpFields.signUpRecurrence;
				}
				if (data.signUpContactId !== undefined) {
					updateData.signUpContactId = signUpFields.signUpContactId;
				}
				if (data.signUpContactOverridden !== undefined) {
					updateData.signUpContactOverridden = signUpFields.signUpContactOverridden;
				}
			}
		} else {
			if (data.signUpClosureDate !== undefined) {
				updateData.signUpClosureDate = parseSignUpClosureDate(data.signUpClosureDate);
			}
			if (data.signUpRecurrence !== undefined) {
				updateData.signUpRecurrence = normalizeSignUpRecurrence(data.signUpRecurrence);
			} else if (oldEvent.signUpMode === 'required' && isMasterUpdate && !oldEvent.signUpRecurrence) {
				updateData.signUpRecurrence = normalizeSignUpRecurrence(resolvedSeriesRecurrence);
			}
			if (data.signUpContactId !== undefined) {
				const trimmed = typeof data.signUpContactId === 'string' ? data.signUpContactId.trim() : '';
				updateData.signUpContactId = trimmed.length > 0 ? trimmed : null;
			}
			if (data.signUpContactOverridden !== undefined) {
				updateData.signUpContactOverridden = parseBoolFlag(data.signUpContactOverridden);
			}
			if (data.signUpLimitEnabled !== undefined) {
				const enabled = parseBoolFlag(data.signUpLimitEnabled);
				updateData.signUpLimitEnabled = enabled;
				if (!enabled) {
					updateData.signUpMaxParticipants = null;
					updateData.signUpMaxParticipantsOverridden = false;
				}
			}
			if (data.signUpMaxParticipants !== undefined && updateData.signUpLimitEnabled !== false) {
				updateData.signUpMaxParticipants = parsePositiveCapacity(data.signUpMaxParticipants);
			}
			if (data.signUpMaxParticipantsOverridden !== undefined && updateData.signUpLimitEnabled !== false) {
				updateData.signUpMaxParticipantsOverridden = parseBoolFlag(data.signUpMaxParticipantsOverridden);
			}
		}

		console.log('Update payload:', JSON.stringify(updateData, null, 2));

		// Prepare data for association updates
		const locationIds = data.locationIds ? (typeof data.locationIds === 'string' ? JSON.parse(data.locationIds) : data.locationIds) : undefined;
		const resourceIds = data.resourceIds ? (typeof data.resourceIds === 'string' ? JSON.parse(data.resourceIds) : data.resourceIds) : undefined;
		const contactIds = data.contactIds ? (typeof data.contactIds === 'string' ? JSON.parse(data.contactIds) : data.contactIds) : undefined;
		const priceIds = data.priceIds ? (typeof data.priceIds === 'string' ? JSON.parse(data.priceIds) : data.priceIds) : undefined;

		let tagNames: string[] | undefined = undefined;
		if (data.tags !== undefined) {
			tagNames = data.tags ? data.tags.split(',').map((t: string) => t.trim()).filter((t: string) => t.length > 0) : [];
		}

		let oldInstanceIds: string[] = [];

		let effectiveTargetId = data.id;
		const staleVirtualKeysToDelete: string[] = [];

		const txResult = await db.transaction(async (tx) => {
			let targetId = data.id;
			let isNewException = false;

			if (isVirtualInstance && instMasterId && instIso) {
				if (data.seriesMode === 'series') {
					targetId = instMasterId;
				} else {
					const decodedIso = decodeURIComponent(instIso);
					const [existingException] = await tx.select().from(event).where(
						and(
							eq(event.recurringEventId, instMasterId),
							or(
								sql`${event.originalStartTime}->>'dateTime' = ${instIso}`,
								sql`${event.originalStartTime}->>'dateTime' = ${decodedIso}`
							)
						)
					);

					if (existingException) {
						targetId = existingException.id;
					} else {
						const [master] = await tx.select().from(event).where(eq(event.id, instMasterId));
						if (!master) {
							error(404, 'Master event not found');
						}

						// Protection against unnecessary exception creation:
						// If the user opened the instance in edit mode and saved without changing anything,
						// do NOT create a new exception row in the database.
						const targetStart = new Date(decodedIso);
						const duration = (master.startDateTime && master.endDateTime)
							? (new Date(master.endDateTime).getTime() - new Date(master.startDateTime).getTime())
							: 3600000;
						const targetEnd = new Date(targetStart.getTime() + duration);

						let masterLocationIds: string[] | undefined;
						if (locationIds !== undefined) {
							const masterLocs = await tx.select({ id: eventLocation.locationId }).from(eventLocation).where(eq(eventLocation.eventId, instMasterId));
							masterLocationIds = masterLocs.map(l => l.id);
						}

						let masterResourceIds: string[] | undefined;
						if (resourceIds !== undefined) {
							const masterRes = await tx.select({ id: eventResource.resourceId }).from(eventResource).where(eq(eventResource.eventId, instMasterId));
							masterResourceIds = masterRes.map(r => r.id);
						}

						let masterContactIds: string[] | undefined;
						if (contactIds !== undefined) {
							const masterCtc = await tx.select({ id: eventContact.contactId }).from(eventContact).where(eq(eventContact.eventId, instMasterId));
							masterContactIds = masterCtc.map(c => c.id);
						}

						let masterTags: string[] | undefined;
						if (tagNames !== undefined) {
							const masterTagsData = await tx.select({ name: tag.name }).from(eventTag).innerJoin(tag, eq(eventTag.tagId, tag.id)).where(eq(eventTag.eventId, instMasterId));
							masterTags = masterTagsData.map(t => t.name);
						}

						let masterSyncIds: string[] | undefined;
						let submittedSyncIds: string[] | undefined;
						if (data.syncIds !== undefined) {
							const [camp] = master.campaignId ? await tx.select().from(campaign).where(eq(campaign.id, master.campaignId)) : [null];
							masterSyncIds = camp ? getCampaignTargetIds(camp.content) : [];
							submittedSyncIds = Array.isArray(data.syncIds) ? data.syncIds : (typeof data.syncIds === 'string' ? JSON.parse(data.syncIds) : []);
						}

						let masterPriceIds: string[] | undefined;
						if (priceIds !== undefined) {
							const masterPrices = await tx.select({ id: eventPrice.priceId }).from(eventPrice).where(eq(eventPrice.eventId, instMasterId));
							masterPriceIds = masterPrices.map(m => m.id);
						}

						const targetSignUpClosureDate =
							master.signUpMode === 'required'
								? computeOccurrenceSignUpClosureDate({
										masterStart: master.startDateTime,
										masterClosureDate: master.signUpClosureDate,
										signUpRecurrence: master.signUpRecurrence,
										occurrenceStart: targetStart,
										timeZone: master.startTimeZone
									})
								: master.signUpClosureDate;

						const hasChanges = hasVirtualInstanceChanged({
							master,
							submitted: {
								summary: data.summary,
								description: data.description,
								internalNotes: data.internalNotes,
								status: data.status,
								categoryBerlinDotDe: data.categoryBerlinDotDe,
								heroImage: data.heroImage,
								ticketPrice: updateData.ticketPrice,
								ticketPriceUnknown: updateData.ticketPriceUnknown,
								currency: updateData.currency ?? data.currency,
								isAllDay: updateData.isAllDay,
								isPublic: updateData.isPublic,
								guestsCanInviteOthers: updateData.guestsCanInviteOthers,
								guestsCanModify: updateData.guestsCanModify,
								guestsCanSeeOtherGuests: updateData.guestsCanSeeOtherGuests,
								participantsCount: data.participantsCount,
								signUpMode: updateData.signUpMode,
								signUpClosureDate: updateData.signUpClosureDate,
								signUpContactId: updateData.signUpContactId,
								signUpContactOverridden: updateData.signUpContactOverridden,
								signUpLimitEnabled: updateData.signUpLimitEnabled,
								signUpMaxParticipants: updateData.signUpMaxParticipants,
								signUpMaxParticipantsOverridden: updateData.signUpMaxParticipantsOverridden,
								prepMinutes: data.prepMinutes,
								teardownMinutes: data.teardownMinutes,
								reminders
							},
							targetStart,
							targetEnd,
							targetSignUpClosureDate,
							submittedStart: updateData.startDateTime,
							submittedEnd: updateData.endDateTime,
							associations: {
								masterLocationIds,
								submittedLocationIds: locationIds,
								masterResourceIds,
								submittedResourceIds: resourceIds,
								masterContactIds,
								submittedContactIds: contactIds,
								masterTags,
								submittedTags: tagNames,
								masterSyncIds,
								submittedSyncIds,
								masterPriceIds,
								submittedPriceIds: priceIds,
							}
						});

						if (!hasChanges) {
							console.log(`[Update Remote] No changes detected for virtual instance ${data.id}. Skipping exception creation.`);
							return { isUnchanged: true };
						}

						const { id: _, createdAt: _c, updatedAt: _u, ...masterRest } = master;
						const [createdException] = await tx.insert(event).values({
							...masterRest,
							recurringEventId: instMasterId,
							originalStartTime: { dateTime: decodedIso },
							isException: true,
							recurrence: null,
							seriesId: null,
							signUpClosureDate: targetSignUpClosureDate,
							...updateData,
							signUpRecurrence: null,
							userId: user.id
						}).returning();

						targetId = createdException.id;
						isNewException = true;

						// Migrate campaign sync entries from the virtual instance to the new exception
						if (master.campaignId) {
							const [camp] = await tx.select().from(campaign).where(eq(campaign.id, master.campaignId));
							if (camp && (camp.content as any)?.version === 1) {
								const content = camp.content as CampaignContent;
								const candidateVids = [
									data.id,
									instIso ? `${instMasterId}_inst_${instIso}` : '',
									instIso ? `${instMasterId}_inst_${decodeURIComponent(instIso)}` : '',
									instIso ? `${instMasterId}_inst_${new Date(decodeURIComponent(instIso)).toISOString()}` : ''
								].filter(Boolean);

								let migrated = false;
								if (!content.items) content.items = {};
								if (!content.items[targetId]) {
									content.items[targetId] = { entityType: 'event', syncs: {} };
								}

								for (const cVid of candidateVids) {
									if (cVid && content.items[cVid]?.syncs) {
										content.items[targetId].syncs = {
											...content.items[cVid].syncs,
											...content.items[targetId].syncs
										};
										if (content.externalIds) {
											for (const [extId, mapping] of Object.entries(content.externalIds)) {
												if (mapping.itemId === cVid) {
													mapping.itemId = targetId;
												}
											}
										}
										delete content.items[cVid];
										migrated = true;
									}
								}

								if (migrated) {
									await tx.update(campaign).set({ content, updatedAt: new Date() }).where(eq(campaign.id, camp.id));
								}
							}
						}
					}
				}
			} else if (!isVirtualInstance && oldEvent?.recurringEventId && data.seriesMode === 'series') {
				targetId = oldEvent.recurringEventId;
			}

			effectiveTargetId = targetId;

			let targetRecord: any;
			if (isNewException) {
				const [fetched] = await tx.select().from(event).where(eq(event.id, targetId));
				targetRecord = fetched;
			} else {
				const [updated] = await tx
					.update(event)
					.set(updateData)
					.where(eq(event.id, targetId))
					.returning();
				targetRecord = updated;
			}

			if (!targetRecord) {
				error(404, 'Event not found');
			}

			// Handle SyncIds & Campaign update
			console.log(`[Update Remote] Received syncIds:`, data.syncIds);
			if (data.syncIds !== undefined) {
				const syncIds = typeof data.syncIds === 'string' ? JSON.parse(data.syncIds) : data.syncIds;
				console.log(`[Update Remote] Parsed syncIds:`, syncIds);

				const isSeries = Boolean(
					isVirtualInstance ||
					isSeriesItem(targetRecord) ||
					(Array.isArray(targetRecord.recurrence) && targetRecord.recurrence.length > 0 && targetRecord.recurrence[0]) ||
					(typeof targetRecord.recurrence === 'string' && targetRecord.recurrence.trim().length > 0) ||
					targetRecord.seriesId ||
					targetRecord.recurringEventId
				);
				if (isSeries && syncIds.length > 0) {
					const berlinMainConfigs = await tx
						.select({ id: syncConfig.id })
						.from(syncConfig)
						.where(
							and(
								inArray(syncConfig.id, syncIds),
								eq(syncConfig.providerType, 'berlin-de-main-calendar')
							)
						);
					if (berlinMainConfigs.length > 0) {
						throw new TransactionAbortError(m.berlin_de_main_series_sync_not_allowed());
					}
				}

				if (targetRecord.campaignId) {
					const [camp] = await tx.select().from(campaign).where(eq(campaign.id, targetRecord.campaignId));
					const content: CampaignContent = (camp?.content as any)?.version === 1
						? (camp?.content as any)
						: createDefaultCampaignContent(syncIds);

					// Update targets
					content.targets = {};
					for (const id of syncIds) {
						content.targets[id] = { enabled: true };
					}
					if (!content.items) content.items = {};
					if (!content.items[targetRecord.id]) {
						content.items[targetRecord.id] = { entityType: 'event', syncs: {} };
					}

					if (syncIds.length === 0 && isEmptyCampaignContent(content)) {
						const otherEvents = await tx
							.select({ id: event.id })
							.from(event)
							.where(and(eq(event.campaignId, targetRecord.campaignId), ne(event.id, targetRecord.id)));
						const otherAnnouncements = otherEvents.length === 0
							? await tx
								.select({ id: announcement.id })
								.from(announcement)
								.where(eq(announcement.campaignId, targetRecord.campaignId))
							: [];

						if (otherEvents.length === 0 && otherAnnouncements.length === 0) {
							const oldCampId = targetRecord.campaignId;
							await tx.update(event).set({ campaignId: null }).where(eq(event.id, targetRecord.id));
							await tx.delete(campaign).where(eq(campaign.id, oldCampId));
							targetRecord.campaignId = null;
						} else {
							await tx.update(campaign).set({
								content,
								updatedAt: new Date()
							}).where(eq(campaign.id, targetRecord.campaignId));
						}
					} else {
						const autoName = !targetRecord.recurringEventId && camp?.name?.startsWith('Campaign for ')
							? `Campaign for ${targetRecord.summary}`
							: undefined;
						await tx.update(campaign).set({
							content,
							...(autoName && autoName !== camp?.name ? { name: autoName } : {}),
							updatedAt: new Date()
						}).where(eq(campaign.id, targetRecord.campaignId));
					}
				} else if (syncIds.length > 0) {
					const newContent = createDefaultCampaignContent(syncIds);
					newContent.items[targetRecord.id] = { entityType: 'event', syncs: {} };
					const [newCampaign] = await tx.insert(campaign).values({
						userId: user.id,
						name: `Campaign for ${targetRecord.summary}`,
						content: newContent
					}).returning();
					if (newCampaign) {
						await tx.update(event).set({ campaignId: newCampaign.id }).where(eq(event.id, targetRecord.id));
						targetRecord.campaignId = newCampaign.id;
					}
				}

				// If master event, ensure existing recurring instances also share its campaignId (and clean up replaced ones)
				if (targetRecord.campaignId && !targetRecord.recurringEventId) {
					const instanceCondition = or(
						eq(event.recurringEventId, targetRecord.id),
						targetRecord.seriesId ? and(eq(event.seriesId, targetRecord.seriesId), ne(event.id, targetRecord.id)) : undefined
					);
					const prevInstances = await tx
						.select({ campaignId: event.campaignId })
						.from(event)
						.where(and(
							instanceCondition,
							isNotNull(event.campaignId),
							ne(event.campaignId, targetRecord.campaignId)
						));
					const prevCampaignIds = prevInstances.map((p) => p.campaignId).filter((id): id is string => Boolean(id));

					await tx.update(event).set({ campaignId: targetRecord.campaignId }).where(instanceCondition);
					if (prevCampaignIds.length > 0) {
						await cleanupOrphanedCampaigns(prevCampaignIds, tx);
					}
				}
			} else if (data.summary !== undefined && targetRecord.campaignId && !targetRecord.recurringEventId) {
				const [camp] = await tx.select({ id: campaign.id, name: campaign.name }).from(campaign).where(eq(campaign.id, targetRecord.campaignId));
				const expectedName = `Campaign for ${targetRecord.summary}`;
				if (camp?.name?.startsWith('Campaign for ') && camp.name !== expectedName) {
					await tx.update(campaign).set({ name: expectedName, updatedAt: new Date() }).where(eq(campaign.id, camp.id));
				}
			}

			// Add Series tag if recurring
			if (tagNames !== undefined) {
				if (targetRecord.seriesId || (targetRecord.recurrence && (targetRecord.recurrence as string[]).length > 0) || targetRecord.recurringEventId) {
					if (!tagNames.includes('Series')) {
						tagNames.push('Series');
					}
				}
			}

			// Internal helper to update associations
			const linkAssociations = async (targetEventId: string, client: any) => {
				// Locations
				if (locationIds !== undefined) {
					await client.delete(eventLocation).where(eq(eventLocation.eventId, targetEventId));
					if (locationIds.length > 0) {
						await client.insert(eventLocation).values(
							locationIds.map((id: string) => ({ eventId: targetEventId, locationId: id }))
						);
					}
				} else if (isNewException && instMasterId) {
					const masterLocs = await client.select().from(eventLocation).where(eq(eventLocation.eventId, instMasterId));
					if (masterLocs.length > 0) {
						await client.insert(eventLocation).values(
							masterLocs.map((l: any) => ({ eventId: targetEventId, locationId: l.locationId }))
						);
					}
				}

				// Resources
				if (resourceIds !== undefined) {
					await client.delete(eventResource).where(eq(eventResource.eventId, targetEventId));
					if (resourceIds.length > 0) {
						await client.insert(eventResource).values(
							resourceIds.map((id: string) => ({ eventId: targetEventId, resourceId: id }))
						);
					}
				} else if (isNewException && instMasterId) {
					const masterRess = await client.select().from(eventResource).where(eq(eventResource.eventId, instMasterId));
					if (masterRess.length > 0) {
						await client.insert(eventResource).values(
							masterRess.map((r: any) => ({ eventId: targetEventId, resourceId: r.resourceId }))
						);
					}
				}

				// Contacts
				if (contactIds !== undefined) {
					const existingAssocs = await client.select().from(eventContact).where(eq(eventContact.eventId, targetEventId));
					const existingAssocMap = new Map<string, any>(existingAssocs.map((a: any) => [a.contactId, a]));
					await client.delete(eventContact).where(eq(eventContact.eventId, targetEventId));
					if (contactIds.length > 0) {
						await client.insert(eventContact).values(
							contactIds.map((id: string) => {
								const prev = existingAssocMap.get(id);
								return {
									eventId: targetEventId,
									contactId: id,
									...(prev ? {
										participationStatus: prev.participationStatus,
										partySize: prev.partySize,
										notifyOnChanges: prev.notifyOnChanges,
										newsletterSubscribed: prev.newsletterSubscribed
									} : {})
								};
							})
						);
					}
				} else if (isNewException && instMasterId) {
					const masterCtcs = await client.select().from(eventContact).where(eq(eventContact.eventId, instMasterId));
					if (masterCtcs.length > 0) {
						await client.insert(eventContact).values(
							masterCtcs.map((c: any) => ({
								eventId: targetEventId,
								contactId: c.contactId,
								participationStatus: c.participationStatus,
								partySize: c.partySize,
								notifyOnChanges: c.notifyOnChanges,
								newsletterSubscribed: c.newsletterSubscribed
							}))
						);
					}
				}

				// Contact Roles
				if (data.contactRolesJson !== undefined) {
					try {
						const rolesMap: Record<string, string[]> = data.contactRolesJson ? JSON.parse(data.contactRolesJson) : {};
						await client.delete(eventContactRole).where(eq(eventContactRole.eventId, targetEventId));
						const roleEntries: { eventId: string; contactId: string; roleId: string }[] = [];
						for (const [cId, roleIds] of Object.entries(rolesMap)) {
							if (Array.isArray(roleIds)) {
								for (const rId of roleIds) {
									roleEntries.push({ eventId: targetEventId, contactId: cId, roleId: rId });
								}
							}
						}
						if (roleEntries.length > 0) {
							await client.insert(eventContactRole).values(roleEntries);
						}
					} catch (err) {
						console.error('Failed to parse or update contact roles:', err);
					}
				} else if (isNewException && instMasterId) {
					const masterRoles = await client.select().from(eventContactRole).where(eq(eventContactRole.eventId, instMasterId));
					if (masterRoles.length > 0) {
						await client.insert(eventContactRole).values(
							masterRoles.map((r: any) => ({ eventId: targetEventId, contactId: r.contactId, roleId: r.roleId }))
						);
					}
				}

				if (data.contactPartySizesJson !== undefined) {
					try {
						const partySizesMap: Record<string, number> = data.contactPartySizesJson ? JSON.parse(data.contactPartySizesJson) : {};
						for (const [cId, size] of Object.entries(partySizesMap)) {
							const clampedSize = Math.max(1, Math.trunc(Number(size) || 1));
							await client.update(eventContact)
								.set({ partySize: clampedSize })
								.where(and(eq(eventContact.eventId, targetEventId), eq(eventContact.contactId, cId)));
						}
					} catch (err) {
						console.error('Failed to parse or update contact party sizes:', err);
					}
				}

				if (data.contactParticipationStatusesJson !== undefined) {
					try {
						const statusesMap: Record<string, string> = data.contactParticipationStatusesJson ? JSON.parse(data.contactParticipationStatusesJson) : {};
						for (const [cId, status] of Object.entries(statusesMap)) {
							if (typeof status === 'string' && status.trim()) {
								await client.update(eventContact)
									.set({ participationStatus: status.trim() })
									.where(and(eq(eventContact.eventId, targetEventId), eq(eventContact.contactId, cId)));
							}
						}
					} catch (err) {
						console.error('Failed to parse or update contact participation statuses:', err);
					}
				}

				// Tags
				if (tagNames !== undefined) {
					const uniqueTags = [...new Set(tagNames)];
					await client.delete(eventTag).where(eq(eventTag.eventId, targetEventId));
					if (uniqueTags.length > 0) {
						for (const name of uniqueTags) {
							let [existingTag] = await client.select().from(tag).where(eq(tag.name, name));
							if (!existingTag) {
								[existingTag] = await client.insert(tag).values({ name, userId: user.id }).returning();
							}
							if (existingTag) {
								await client.insert(eventTag).values({ eventId: targetEventId, tagId: existingTag.id }).onConflictDoNothing();
							}
						}
					}
				} else if (isNewException && instMasterId) {
					const masterTags = await client.select().from(eventTag).where(eq(eventTag.eventId, instMasterId));
					if (masterTags.length > 0) {
						await client.insert(eventTag).values(
							masterTags.map((t: any) => ({ eventId: targetEventId, tagId: t.tagId }))
						);
					}
				}

				// Prices
				if (priceIds !== undefined) {
					await client.delete(eventPrice).where(eq(eventPrice.eventId, targetEventId));
					if (priceIds.length > 0) {
						await client.insert(eventPrice).values(
							priceIds.map((id: string) => ({ eventId: targetEventId, priceId: id }))
						);
					}
				} else if (isNewException && instMasterId) {
					const masterPrices = await client.select().from(eventPrice).where(eq(eventPrice.eventId, instMasterId));
					if (masterPrices.length > 0) {
						await client.insert(eventPrice).values(
							masterPrices.map((m: any) => ({ eventId: targetEventId, priceId: m.priceId }))
						);
					}
				}
			};

			// Update Associations for Target Event
			const previousContactsHeadcount = data.participantsCount === undefined
				? await getStoredEventContactsHeadcount(tx, isNewException && instMasterId ? instMasterId : targetId)
				: undefined;
			await linkAssociations(targetId, tx);
			await reconcileEventParticipantsCount(tx, targetId, {
				submittedCount: data.participantsCount,
				previousContactsHeadcount,
			});
			await reconcileEventSignUpCapacityIfUnoverridden(tx, targetId);

			const [verifiedCap] = await tx
				.select({
					signUpMode: event.signUpMode,
					signUpLimitEnabled: event.signUpLimitEnabled,
					signUpMaxParticipants: event.signUpMaxParticipants
				})
				.from(event)
				.where(eq(event.id, targetId));
			if (
				verifiedCap &&
				(verifiedCap.signUpMode === 'recommended' || verifiedCap.signUpMode === 'required') &&
				verifiedCap.signUpLimitEnabled &&
				(!verifiedCap.signUpMaxParticipants || verifiedCap.signUpMaxParticipants < 1)
			) {
				throw new Error(m.sign_up_max_participants_required());
			}

			// Clean up legacy series record and collect stale virtual occurrence keys if recurrence was explicitly cleared
			const recurrenceCleared =
				data.recurrence !== undefined &&
				(data.recurrence === null ||
					(Array.isArray(data.recurrence) && data.recurrence.length === 0) ||
					updateData.recurrence === null);
			if (recurrenceCleared) {
				if (targetRecord.seriesId) {
					await tx.delete(recurringSeries).where(eq(recurringSeries.id, targetRecord.seriesId));
					await tx.update(event).set({ seriesId: null }).where(eq(event.id, targetId));
					targetRecord.seriesId = null;
				}
				if (targetRecord.campaignId) {
					const [camp] = await tx.select().from(campaign).where(eq(campaign.id, targetRecord.campaignId));
					const cItems = (camp?.content as any)?.version === 1 ? (camp.content as CampaignContent).items : undefined;
					if (cItems) {
						for (const k of Object.keys(cItems)) {
							if (k.startsWith(`${targetId}_inst_`)) {
								staleVirtualKeysToDelete.push(k);
							}
						}
					}
				}
			} else if (updateData.recurrence && updateData.recurrence[0] && targetRecord.seriesId) {
				// Sync updated recurrence into legacy recurringSeries table
				await tx
					.update(recurringSeries)
					.set({ rrule: updateData.recurrence[0], updatedAt: new Date() })
					.where(eq(recurringSeries.id, targetRecord.seriesId));
			}

			return targetRecord;
		});

		if ((txResult as any)?.isUnchanged) {
			console.log(`[Update Remote] Virtual instance ${data.id} had no changes. Skipping asset/sync/exception creation.`);
			return { success: true };
		}

		const updatedEvent = txResult;

		// Determine origin for asset generation
		let origin: string | undefined;
		try {
			const { getRequestEvent } = await import('$app/server');
			origin = getRequestEvent()?.url.origin;
		} catch (e) { /* ignore */ }

		// Regenerate assets for the updated event
		console.log('Regenerating assets after update...');
		await generateEventAssets(effectiveTargetId, origin);

		console.log('Event updated successfully, refreshing list...');

		try {
			if (staleVirtualKeysToDelete.length > 0) {
				await syncService.deleteEventMappings(user.id, staleVirtualKeysToDelete);
			}
			const syncTargets = [effectiveTargetId];
			if (instMasterId && !syncTargets.includes(instMasterId)) {
				syncTargets.push(instMasterId);
			}
			if (oldEvent?.recurringEventId && !syncTargets.includes(oldEvent.recurringEventId)) {
				syncTargets.push(oldEvent.recurringEventId);
			}
			await syncService.syncItems(user.id, syncTargets, 'event');
		} catch (err) {
			console.error('[Update Remote] Sync error:', err);
		}

		// Invalidate Redis cache FIRST, refresh single-flight queries, then publish realtime change
		await commitEventChange({
			action: 'update',
			ids: [effectiveTargetId, data.id, ...oldInstanceIds],
			masterIds: [instMasterId, oldEvent?.recurringEventId],
			user
		});
		console.log('--- updateEvent DONE ---');
		return { success: true };
	} catch (err: any) {
		if (err instanceof TransactionAbortError) {
			return {
				success: false,
				error: err.message
			};
		}
		console.error('--- updateEvent ERROR ---', err);
		if (err?.status && err?.location) {
			error(500, err.message);
		}
		return {
			success: false,
			error: err?.message || 'An unexpected error occurred'
		};
	}
});
