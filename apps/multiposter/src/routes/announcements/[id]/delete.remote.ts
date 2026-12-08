import { command, requested } from '$app/server';
import { db } from '@ac/db';
import { announcement, emailCampaign } from '@ac/db';
import { inArray } from '@ac/db';
import { listAnnouncements } from '../list.remote';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { publishAnnouncementChange } from '#lib/server/realtime.js';
import * as v from 'valibot';
import { invalidateAnnouncement } from '#lib/server/cache/index.js';
import { syncService } from '#lib/server/sync/service.js';
import { cleanupOrphanedCampaigns } from '#lib/server/campaigns/cleanup.js';

/**
 * Command for bulk deleting announcements
 */
export const deleteAnnouncements = command(v.array(v.string()), async (ids: string[]) => {
    console.log('DELETING ANNOUNCEMENTS:', ids);
    const user = getAuthenticatedUser();
    ensureAccess(user, 'announcements');

    if (ids.length === 0) return { success: true };

    const existingAnnouncements = await db
        .select({ id: announcement.id, campaignId: announcement.campaignId })
        .from(announcement)
        .where(inArray(announcement.id, ids));
    const candidateCampaignIds = existingAnnouncements
        .map((a) => a.campaignId)
        .filter((id): id is string => Boolean(id));

    await syncService.deleteAnnouncementMappings(user.id, ids).catch(console.error);

    await db.transaction(async (tx) => {
        await tx.update(emailCampaign).set({ announcementId: null }).where(inArray(emailCampaign.announcementId, ids));
        await tx.delete(announcement).where(inArray(announcement.id, ids));
        await cleanupOrphanedCampaigns(candidateCampaignIds, tx);
    });

    // Notify listeners for each deleted announcement
    // Notify listeners
    await publishAnnouncementChange('delete', ids);

    await invalidateAnnouncement(ids);
    try { await requested(listAnnouncements, 20).refreshAll(); } catch { /* ignore */ }
    void listAnnouncements().refresh();
    void listAnnouncements({}).refresh();
    return { success: true };
});

