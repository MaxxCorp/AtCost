import { command, requested } from '$app/server';
import { db } from '@ac/db';
import { event, recurringSeries, emailCampaign } from '@ac/db';
import { eq, or, inArray } from '@ac/db';
import { listEvents } from '../list.remote';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import * as v from 'valibot';
import { publishEventChange } from '#lib/server/realtime.js';
import { syncService } from '#lib/server/sync/service.js';
import { getStorageProvider } from '#lib/server/blob-storage/index.js';
import { invalidateEvent } from '#lib/server/cache/index.js';
import { cleanupOrphanedCampaigns } from '#lib/server/campaigns/cleanup.js';

/**
 * Command: Delete an entire recurring series.
 * Accepts any event ID from the series and deletes:
 * 1. All events with the same seriesId
 * 2. The recurring_series record itself
 * 
 * For backward compatibility, also deletes events linked via recurringEventId.
 */
export const deleteSeries = command(
    v.string(), // Single event ID from the series
    async (eventId: string) => {
        console.log('--- deleteSeries START ---');
        console.log('Event ID:', eventId);

        const user = getAuthenticatedUser();
        ensureAccess(user, 'events');

        const realEventId = eventId.includes('_inst_') ? eventId.split('_inst_')[0] : eventId;

        // Find the event to get its series info
        const [targetEvent] = await db
            .select()
            .from(event)
            .where(eq(event.id, realEventId));

        if (!targetEvent) {
            throw new Error('Event not found');
        }

        const deletedEventIds: string[] = [];
        const candidateCampaignIds = new Set<string>();
        const storage = getStorageProvider();

        // Strategy 1: Delete by seriesId (new schema)
        if (targetEvent.seriesId) {
            // Get all events in this series for notification and asset cleanup
            const seriesEvents = await db
                .select({
                    id: event.id,
                    campaignId: event.campaignId,
                    qrCodePath: event.qrCodePath,
                    iCalPath: event.iCalPath
                })
                .from(event)
                .where(eq(event.seriesId, targetEvent.seriesId));

            deletedEventIds.push(...seriesEvents.map(e => e.id));
            for (const e of seriesEvents) {
                if (e.campaignId) candidateCampaignIds.add(e.campaignId);
            }

            // Trigger sync deletion before local events are gone
            await syncService.deleteEventMappings(user.id, deletedEventIds);
            if (deletedEventIds.length > 0) {
                await db.update(emailCampaign).set({ eventId: null }).where(inArray(emailCampaign.eventId, deletedEventIds));
            }

            // Delete all events in the series
            await db.delete(event).where(eq(event.seriesId, targetEvent.seriesId));

            // Delete the series record
            await db.delete(recurringSeries).where(eq(recurringSeries.id, targetEvent.seriesId));

            // Clean up assets
            for (const e of seriesEvents) {
                if (e.qrCodePath && e.qrCodePath.startsWith('http')) await storage.delete(e.qrCodePath);
                if (e.iCalPath && e.iCalPath.startsWith('http')) await storage.delete(e.iCalPath);
            }

            console.log(`Deleted ${seriesEvents.length} events and series record ${targetEvent.seriesId}`);
        }

        // Strategy 2: Delete by recurringEventId (legacy schema)
        // Find the master event ID - either this event IS the master, or it points to one
        const masterId = targetEvent.recurringEventId || targetEvent.id;

        // Get all events linked to this master
        const legacyEvents = await db
            .select({
                id: event.id,
                campaignId: event.campaignId,
                qrCodePath: event.qrCodePath,
                iCalPath: event.iCalPath
            })
            .from(event)
            .where(or(
                eq(event.id, masterId),
                eq(event.recurringEventId, masterId)
            ));

        const legacyIds = legacyEvents
            .map(e => e.id)
            .filter(id => !deletedEventIds.includes(id));

        if (legacyIds.length > 0) {
            for (const e of legacyEvents) {
                if (e.campaignId) candidateCampaignIds.add(e.campaignId);
            }
            // Trigger sync deletion
            await syncService.deleteEventMappings(user.id, legacyIds);
            await db.update(emailCampaign).set({ eventId: null }).where(inArray(emailCampaign.eventId, legacyIds));

            deletedEventIds.push(...legacyIds);

            // Clean up legacy assets
            const legacyToClean = legacyEvents.filter(e => legacyIds.includes(e.id));
            for (const e of legacyToClean) {
                if (e.qrCodePath && e.qrCodePath.startsWith('http')) await storage.delete(e.qrCodePath);
                if (e.iCalPath && e.iCalPath.startsWith('http')) await storage.delete(e.iCalPath);
            }

            // Delete master and all instances
            await db.delete(event).where(or(
                eq(event.id, masterId),
                eq(event.recurringEventId, masterId)
            ));

            console.log(`Deleted ${legacyIds.length} events via legacy recurringEventId`);
        }

        await cleanupOrphanedCampaigns(candidateCampaignIds);
        // Publish deletion events
        if (deletedEventIds.length > 0) {
            await publishEventChange('delete', deletedEventIds);
            await invalidateEvent(deletedEventIds);
        }

        try { await requested(listEvents, 20).refreshAll(); } catch { /* ignore */ }
        void listEvents().refresh();
        void listEvents({}).refresh();

        console.log('--- deleteSeries DONE ---');
        return { success: true, deletedCount: deletedEventIds.length };
    }
);

