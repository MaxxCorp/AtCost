import { form } from '$app/server';
import { error } from "@sveltejs/kit";
import { db } from '@ac/db';
import { event, eventResource, eventContact, eventContactRole, eventLocation, tag, eventTag, eventPrice, recurringSeries, campaign, syncConfig } from '@ac/db';
import { eq, and, or, sql, inArray } from '@ac/db';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { createEventSchema } from '#lib/validations/events.js';
import { generateEventAssets } from '#lib/server/events/assets.js';
import { commitEventChange } from '#lib/server/events/sync-commit.js';
import { syncService } from '#lib/server/sync/service.js';
import { parseDateTime, toZoned } from '@internationalized/date';
import { createDefaultCampaignContent, type CampaignContent } from '@ac/validations';
import { reconcileEventParticipantsCount, reconcileEventSignUpCapacityIfUnoverridden } from '#lib/server/events/participants.js';
import { extractSignUpFields } from '#lib/utils/event-signup.js';
import * as m from '#lib/paraglide/messages.js';

class CapacityValidationError extends Error {}

export const createEvent = form(createEventSchema, async (data) => {
	console.log('--- createEvent START ---');
	console.log('Raw Data:', JSON.stringify(data, null, 2));
	try {
		console.log('Authenticating user...');
		const user = getAuthenticatedUser();
		ensureAccess(user, 'events');
		console.log('User authenticated:', user.id);

		// Handle reminders
		const reminders = data.reminders;

		// Convert and type-safety check start/end dates
		if (!data.startDate) {
			console.error('Missing start date');
			error(400, 'Start date is required');
		}

		let start: Date;
		const startTimeZone = data.startTimeZone || 'UTC';

		try {
			if (data.startTime) {
				// Timed event (has time and timezone)
				const dString = `${data.startDate}T${data.startTime}`;
				const calendarDate = parseDateTime(dString);
				const zonedDate = toZoned(calendarDate, startTimeZone);
				start = zonedDate.toDate();
			} else {
				// All-day event (only date, no time)
				const dString = `${data.startDate}T00:00:00`;
				const calendarDate = parseDateTime(dString);
				const zonedDate = toZoned(calendarDate, startTimeZone);
				start = zonedDate.toDate();
			}
			console.log('Parsed Start Date:', start);
		} catch (e: any) {
			console.error('Invalid start date/time', data.startDate, data.startTime, e);
			error(400, `Invalid start date/time format: ${e.message}`);
		}

		// End date
		let end: Date;
		if (!data.endDate) {
			console.error('Missing end date');
			error(400, 'End date is required');
		}

		const endTimeZone = data.endTimeZone || startTimeZone;
		try {
			if (data.endTime) {
				const dString = `${data.endDate}T${data.endTime}`;
				const calendarDate = parseDateTime(dString);
				const zonedDate = toZoned(calendarDate, endTimeZone);
				end = zonedDate.toDate();
			} else {
				// Use 23:59:59 for end time if not provided (e.g., all day event)
				const dString = `${data.endDate}T23:59:59`;
				const calendarDate = parseDateTime(dString);
				const zonedDate = toZoned(calendarDate, endTimeZone);
				end = zonedDate.toDate();
			}
			console.log('Parsed End Date:', end);
		} catch (e: any) {
			console.error(`Invalid end date/time provided: ${e.message}`);
			error(400, `Invalid end date/time format: ${e.message}`);
		}

		// Handle Recurrence
		let recurrenceRule: string | null = null;
		if (data.recurrence) {
			if (Array.isArray(data.recurrence) && data.recurrence.length > 0) {
				recurrenceRule = data.recurrence[0];
			} else if (typeof data.recurrence === 'string') {
				recurrenceRule = data.recurrence;
			}
		}

		// Handle Tags
		let tagNames: string[] = [];
		if (data.tags) {
			tagNames = data.tags.split(',').map(t => t.trim()).filter(t => t.length > 0);
		}
		if (recurrenceRule && !tagNames.includes('Series')) {
			tagNames.push('Series');
		}
		// Deduplicate tags
		tagNames = [...new Set(tagNames)];

		const eventId = crypto.randomUUID();
		console.log('Generated Event ID:', eventId);

        // Handle SyncIds & Campaign
        let syncIds: string[] = [];
        if (data.syncIds) {
            syncIds = typeof data.syncIds === 'string' ? JSON.parse(data.syncIds) : data.syncIds;
        }

        // Auto-include default shared sync targets if syncIds was not explicitly provided
        if (data.syncIds === undefined || data.syncIds === null) {
            const defaultConfigs = await db
                .select({
                    id: syncConfig.id,
                    providerType: syncConfig.providerType,
                    settings: syncConfig.settings
                })
                .from(syncConfig)
                .where(
                    and(
                        eq(syncConfig.enabled, true),
                        sql`(${syncConfig.settings}->>'isDefault' = 'true')`
                    )
                );
            syncIds = defaultConfigs
                .filter((c) => {
                    if (c.providerType === 'microsoft-contacts' || c.providerType === 'microsoft-resources') {
                        return false;
                    }
                    const s = c.settings as Record<string, any> | null;
                    if (!recurrenceRule) {
                        if (
                            s?.includeSingleEvents === false ||
                            s?.includeSingleEvents === 'false' ||
                            s?.syncSeriesMode === 'series_only'
                        ) {
                            return false;
                        }
                        return true;
                    }
                    if (c.providerType === 'berlin-de-main-calendar') return false;
                    if (
                        s?.excludeSeries === true ||
                        s?.excludeSeries === 'true' ||
                        s?.syncSeriesMode === 'exclude' ||
                        s?.includeSeriesEvents === false ||
                        s?.includeSeriesEvents === 'false'
                    ) {
                        return false;
                    }
                    return true;
                })
                .map(c => c.id);
        }

        if (recurrenceRule && syncIds.length > 0) {
            const berlinMainConfigs = await db
                .select({ id: syncConfig.id })
                .from(syncConfig)
                .where(
                    and(
                        inArray(syncConfig.id, syncIds),
                        eq(syncConfig.providerType, 'berlin-de-main-calendar')
                    )
                );
            if (berlinMainConfigs.length > 0) {
                return {
                    success: false,
                    error: m.berlin_de_main_series_sync_not_allowed()
                };
            }
        }

        const participantsCount = data.participantsCount !== undefined ? Number(data.participantsCount) || 0 : 0;
        const prepMinutes = data.prepMinutes !== undefined ? Math.max(0, Number(data.prepMinutes) || 0) : 0;
        const teardownMinutes = data.teardownMinutes !== undefined ? Math.max(0, Number(data.teardownMinutes) || 0) : 0;
        const isUnknownPrice = data.ticketPriceUnknown !== undefined
            ? (data.ticketPriceUnknown === 'true' || data.ticketPriceUnknown === true || data.ticketPriceUnknown === 'on')
            : true;

        // Helper to link associations
        const linkAssociations = async (targetEventId: string, client: any) => {
            // Locations
            const locationIds = typeof data.locationIds === 'string' ? JSON.parse(data.locationIds) : data.locationIds;
            if (locationIds && Array.isArray(locationIds) && locationIds.length > 0) {
                const associations = (locationIds as string[]).map((locationId: string) => ({
                    eventId: targetEventId,
                    locationId,
                }));
                await client.insert(eventLocation).values(associations);
            }

            // Resources
            const resourceIds = typeof data.resourceIds === 'string' ? JSON.parse(data.resourceIds) : data.resourceIds;
            if (resourceIds && Array.isArray(resourceIds) && resourceIds.length > 0) {
                const associations = (resourceIds as string[]).map((resourceId: string) => ({
                    eventId: targetEventId,
                    resourceId,
                }));
                await client.insert(eventResource).values(associations);
            }

            // Contacts
            const contactIds = typeof data.contactIds === 'string' ? JSON.parse(data.contactIds) : data.contactIds;
            let partySizesMap: Record<string, number> = {};
            if (data.contactPartySizesJson) {
                try {
                    partySizesMap = JSON.parse(data.contactPartySizesJson);
                } catch { /* ignore */ }
            }
            let statusesMap: Record<string, string> = {};
            if (data.contactParticipationStatusesJson) {
                try {
                    statusesMap = JSON.parse(data.contactParticipationStatusesJson);
                } catch { /* ignore */ }
            }
            if (contactIds && Array.isArray(contactIds) && contactIds.length > 0) {
                const associations = (contactIds as string[]).map((contactId: string) => ({
                    eventId: targetEventId,
                    contactId,
                    partySize: Math.max(1, Math.trunc(Number(partySizesMap[contactId]) || 1)),
                    ...(statusesMap[contactId] ? { participationStatus: String(statusesMap[contactId]) } : {}),
                }));
                await client.insert(eventContact).values(associations);
            }

            // Contact Roles
            if (data.contactRolesJson) {
                try {
                    const rolesMap: Record<string, string[]> = JSON.parse(data.contactRolesJson);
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
                    console.error('Failed to parse or insert contact roles:', err);
                }
            }

            // Tags
            if (tagNames.length > 0) {
                for (const name of tagNames) {
                    let [existingTag] = await client.select().from(tag).where(eq(tag.name, name));
                    if (!existingTag) {
                        [existingTag] = await client.insert(tag).values({ name, userId: user.id }).returning();
                    }
                    if (existingTag) {
                        await client.insert(eventTag).values({ eventId: targetEventId, tagId: existingTag.id }).onConflictDoNothing();
                    }
                }
            }

            // Prices
            const rawPriceIds = data.priceIds;
            let priceIds = [];
            if (typeof rawPriceIds === 'string') {
                try { priceIds = JSON.parse(rawPriceIds); } catch { priceIds = []; }
            } else if (Array.isArray(rawPriceIds)) {
                priceIds = rawPriceIds;
            }
            if (priceIds.length > 0) {
                const associations = (priceIds as string[]).map((priceId: string) => ({
                    eventId: targetEventId,
                    priceId,
                }));
                await client.insert(eventPrice).values(associations);
            }
        };

        const newEvent = await db.transaction(async (tx) => {
            let newCampaignId: string | null = null;
            if (syncIds.length > 0) {
                const initialCampaignContent: CampaignContent = createDefaultCampaignContent(syncIds);
                initialCampaignContent.items[eventId] = { entityType: 'event', syncs: {} };

                const [newCampaign] = await tx.insert(campaign).values({
                    userId: user.id,
                    name: `Campaign for ${data.summary}`,
                    content: initialCampaignContent
                } as any).returning();
                newCampaignId = newCampaign?.id ?? null;
            }

            // Insert Master Event
            console.log('Inserting event into DB...');
            const [insertedEvent] = await tx.insert(event).values({
                id: eventId,
                userId: user.id,
                campaignId: newCampaignId,
                summary: data.summary,
                description: data.description || null,
                internalNotes: data.internalNotes || null,
                categoryBerlinDotDe: data.categoryBerlinDotDe || null,
                ticketPriceUnknown: isUnknownPrice,
                ticketPrice: isUnknownPrice ? "0" : (data.ticketPrice || null),
                currency: data.currency || 'EUR',
                isAllDay: data.isAllDay === 'true' || data.isAllDay === true || data.isAllDay === 'on',
                prepMinutes,
                teardownMinutes,
                status: data.status || 'confirmed',
                startDateTime: start,
                startTimeZone: data.startTimeZone || null,
                endDateTime: end,
                endTimeZone: data.endTimeZone || null,
                seriesId: null,
                recurringEventId: null,
                isException: false,
                recurrence: recurrenceRule ? [recurrenceRule] : null,
                exdates: [],
                attendees: (data.attendees as any) || null,
                participantsCount,
                ...extractSignUpFields(data),
                reminders: reminders as any,
                isPublic: data.isPublic === 'true' || data.isPublic === true || data.isPublic === 'on',
                heroImage: data.heroImage || null,
                guestsCanInviteOthers: data.guestsCanInviteOthers === 'true' || data.guestsCanInviteOthers === true || data.guestsCanInviteOthers === 'on',
                guestsCanModify: data.guestsCanModify === 'true' || data.guestsCanModify === true || data.guestsCanModify === 'on',
                guestsCanSeeOtherGuests: data.guestsCanSeeOtherGuests === 'true' || data.guestsCanSeeOtherGuests === true || data.guestsCanSeeOtherGuests === 'on',
            } as any).returning();

            if (!insertedEvent) {
                throw new Error('Failed to create event');
            }

            // Link associations for master event
            await linkAssociations(insertedEvent.id, tx);
            await reconcileEventParticipantsCount(tx, insertedEvent.id, { submittedCount: participantsCount });
            await reconcileEventSignUpCapacityIfUnoverridden(tx, insertedEvent.id);

            const [verifiedCap] = await tx
                .select({
                    signUpMode: event.signUpMode,
                    signUpLimitEnabled: event.signUpLimitEnabled,
                    signUpMaxParticipants: event.signUpMaxParticipants
                })
                .from(event)
                .where(eq(event.id, insertedEvent.id));
            if (
                verifiedCap &&
                (verifiedCap.signUpMode === 'recommended' || verifiedCap.signUpMode === 'required') &&
                verifiedCap.signUpLimitEnabled &&
                (!verifiedCap.signUpMaxParticipants || verifiedCap.signUpMaxParticipants < 1)
            ) {
                throw new CapacityValidationError(m.sign_up_max_participants_required());
            }

            return insertedEvent;
        });

		// Determine origin for asset generation
		let origin: string | undefined;
		try {
			const { getRequestEvent } = await import('$app/server');
			origin = getRequestEvent()?.url.origin;
		} catch (e) { /* ignore */ }

		console.log('Generating assets for master event via create.remote...');
		await generateEventAssets(newEvent.id, origin);

		console.log('Event created successfully, triggering sync and refreshing list...');

		try {
			await syncService.syncItems(user.id, [newEvent.id], 'event');
		} catch (err) {
			console.error('[Create Remote] Sync error:', err);
		}

		await commitEventChange({
			action: 'create',
			ids: [newEvent.id],
			user
		});
		console.log('--- createEvent DONE ---');
		return { success: true };
	} catch (err: any) {
		if (err instanceof CapacityValidationError) {
			return {
				success: false,
				error: err.message
			};
		}
		console.error('--- createEvent ERROR ---', err);
		if (err?.status && err?.location) {
			error(500, err.message);
		}
		return {
			success: false,
			error: err?.message || 'An unexpected error occurred'
		};
	}
});
