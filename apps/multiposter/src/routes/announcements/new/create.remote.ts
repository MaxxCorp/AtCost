import { form, requested } from '$app/server';
import { db } from '@ac/db';
import { announcement, announcementTag, announcementContact, announcementContactRole, tag, announcementLocation, campaign, syncConfig } from '@ac/db';
import { createAnnouncementSchema } from '#lib/validations/announcements.js';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { publishAnnouncementChange } from '#lib/server/realtime.js';
import { listAnnouncements } from '../list.remote';
import { syncService } from '#lib/server/sync/service.js';
import { createDefaultCampaignContent, type CampaignContent } from '@ac/validations';
import { eq, and, sql } from '@ac/db';
import { invalidateAnnouncement } from '#lib/server/cache/index.js';


/**
 * Command: Create a new announcement
 */
export const createAnnouncement = form(createAnnouncementSchema, async (input) => {
    try {
        const user = getAuthenticatedUser();
        ensureAccess(user, 'announcements');

        let announcementId: string = '';
        const now = new Date();

        // Parse IDs
        let tagIds: string[] = [];
        if (typeof input.tagIds === 'string') {
            try { tagIds = JSON.parse(input.tagIds); } catch (e) { }
        } else if (Array.isArray(input.tagIds)) {
            tagIds = input.tagIds;
        }

        // Parse tagNames (new approach)
        let tagNames: string[] = [];
        if (typeof input.tagNames === 'string') {
            try { tagNames = JSON.parse(input.tagNames); } catch (e) { }
        }

        let contactIds: string[] = [];
        if (input.contactIds) {
            contactIds = typeof input.contactIds === 'string' ? JSON.parse(input.contactIds) : input.contactIds;
        }

        // Handle isPublic boolean/string conversion
        const isPublic = input.isPublic === true || input.isPublic === 'true';

        // Handle SyncIds & Campaign
        let syncIds: string[] = [];
        if (input.syncIds) {
            syncIds = typeof input.syncIds === 'string' ? JSON.parse(input.syncIds) : input.syncIds;
        }

        // Auto-include default shared sync targets if syncIds was not explicitly provided
        if (input.syncIds === undefined || input.syncIds === null) {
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
                    if (
                        c.providerType !== 'email' &&
                        c.providerType !== 'instagram' &&
                        c.providerType !== 'hilfsangebote-de'
                    ) {
                        return false;
                    }
                    const s = c.settings as Record<string, any> | null;
                    if (s?.includeAnnouncements === false || s?.includeAnnouncements === 'false') {
                        return false;
                    }
                    return true;
                })
                .map(c => c.id);
        }

        await db.transaction(async (tx) => {
            let newCampaignId: string | null = null;
            let initialCampaignContent: CampaignContent | null = null;
            if (syncIds.length > 0) {
                initialCampaignContent = createDefaultCampaignContent(syncIds);
                const [newCampaign] = await tx.insert(campaign).values({
                    userId: user.id,
                    name: `Campaign for ${input.title}`,
                    content: initialCampaignContent
                }).returning();
                newCampaignId = newCampaign?.id ?? null;
            }

            // Insert Announcement
            const [newAnnouncement] = await tx.insert(announcement).values({
                userId: user.id,
                campaignId: newCampaignId,
                title: input.title,
                content: input.content,
                isPublic: isPublic,
                createdAt: now,
                updatedAt: now,
            }).returning({ id: announcement.id });

            announcementId = newAnnouncement.id;
            if (newCampaignId && initialCampaignContent) {
                initialCampaignContent.items[announcementId] = { entityType: 'announcement', syncs: {} };
                await tx.update(campaign).set({ content: initialCampaignContent }).where(eq(campaign.id, newCampaignId));
            }

            // Insert Tags
            const finalTagIds = new Set<string>(tagIds);

            // Process tag names (find or create)
            if (tagNames.length > 0) {
                for (const tagName of tagNames) {
                    const existingTag = await tx.query.tag.findFirst({
                        where: (t, { eq }) => eq(t.name, tagName)
                    });

                    if (existingTag) {
                        finalTagIds.add(existingTag.id);
                    } else {
                        const [newTag] = await tx.insert(tag).values({
                            name: tagName,
                            userId: user.id
                        }).returning({ id: tag.id });
                        finalTagIds.add(newTag.id);
                    }
                }
            }

            if (finalTagIds.size > 0) {
                await tx.insert(announcementTag).values(
                    [...finalTagIds].map(tagId => ({
                        announcementId: announcementId,
                        tagId: tagId
                    }))
                );
            }

            // Insert Contacts
            if (contactIds.length > 0) {
                await tx.insert(announcementContact).values(
                    contactIds.map(contactId => ({
                        announcementId: announcementId,
                        contactId: contactId
                    }))
                );
            }

            // Insert Contact Roles
            if (input.contactRolesJson) {
                try {
                    const rolesMap: Record<string, string[]> = JSON.parse(input.contactRolesJson);
                    const roleEntries: { announcementId: string; contactId: string; roleId: string }[] = [];
                    for (const [cId, roleIds] of Object.entries(rolesMap)) {
                        if (Array.isArray(roleIds)) {
                            for (const rId of roleIds) {
                                roleEntries.push({ announcementId, contactId: cId, roleId: rId });
                            }
                        }
                    }
                    if (roleEntries.length > 0) {
                        await tx.insert(announcementContactRole).values(roleEntries);
                    }
                } catch (err) {
                    console.error('Failed to parse or insert announcement contact roles:', err);
                }
            }

            // Insert Locations
            let locationIds: string[] = [];
            if (input.locationIds) {
                locationIds = typeof input.locationIds === 'string' ? JSON.parse(input.locationIds) : input.locationIds;
            }

            if (locationIds.length > 0) {
                await tx.insert(announcementLocation).values(
                    locationIds.map(locationId => ({
                        announcementId: announcementId,
                        locationId: locationId
                    }))
                );
            }
        });

        // Notify listeners
        await publishAnnouncementChange('create', [announcementId]);

        await invalidateAnnouncement(announcementId);
        // Refresh list cache if applicable
        try { await requested(listAnnouncements, 20).refreshAll(); } catch { /* ignore */ }
        void listAnnouncements().refresh();
        void listAnnouncements({}).refresh();

        // Trigger background sync to external providers
        await syncService.triggerPushSync(user.id, announcementId, 'announcement');

        return {
            success: true,
            id: announcementId
        };
    } catch (error: any) {
        if (error?.status && error?.location) {
            throw error;
        }

        return {
            success: false,
            error: error?.message || 'An unexpected error occurred'
        };
    }
});

