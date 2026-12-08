import { form, requested } from '$app/server';
import { db } from '@ac/db';
import { announcement, announcementTag, announcementContact, announcementContactRole, tag, announcementLocation, campaign, event } from '@ac/db';
import { updateAnnouncementSchema } from '#lib/validations/announcements.js';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { publishAnnouncementChange } from '#lib/server/realtime.js';
import { listAnnouncements } from '../list.remote';
import { readAnnouncement } from './read.remote';
import { eq, and, ne } from '@ac/db';
import { syncService } from '#lib/server/sync/service.js';
import { type Announcement, createDefaultCampaignContent, type CampaignContent } from '@ac/validations';
import { invalidateAnnouncement } from '#lib/server/cache/index.js';
import { isEmptyCampaignContent } from '#lib/server/campaigns/cleanup.js';



/**
 * Command: Update an existing announcement
 */
export const updateAnnouncement = form(updateAnnouncementSchema, async (input) => {
    try {
        const user = getAuthenticatedUser();
        ensureAccess(user, 'announcements');

        const announcementId = input.id;
        const now = new Date();

        // Parse IDs
        let tagIds: string[] | undefined;
        if (typeof input.tagIds === 'string') {
            try { tagIds = JSON.parse(input.tagIds); } catch (e) { }
        } else if (Array.isArray(input.tagIds)) {
            tagIds = input.tagIds;
        }

        let contactIds: string[] | undefined;
        if (input.contactIds !== undefined) {
            contactIds = typeof input.contactIds === 'string' ? JSON.parse(input.contactIds) : input.contactIds;
        }

        // Parse tagNames (new approach)
        let tagNames: string[] | undefined;
        if (input.tagNames !== undefined && typeof input.tagNames === 'string') {
            try { tagNames = JSON.parse(input.tagNames); } catch (e) { }
        }

        // Handle isPublic boolean/string conversion if present
        const isPublic = input.isPublic === undefined
            ? undefined
            : (input.isPublic === true || input.isPublic === 'true');

        const transactionResult = await db.transaction(async (tx) => {
            // Update Announcement
            const [updatedAnnouncement] = await tx.update(announcement)
                .set({
                    title: input.title,
                    content: input.content,
                    ...(isPublic !== undefined ? { isPublic } : {}),
                    updatedAt: now,
                })
                .where(eq(announcement.id, announcementId))
                .returning();

            // Handle SyncIds & Campaign update
            if (input.syncIds !== undefined) {
                const syncIds = typeof input.syncIds === 'string' ? JSON.parse(input.syncIds) : input.syncIds;
                if (updatedAnnouncement?.campaignId) {
                    const [camp] = await tx.select().from(campaign).where(eq(campaign.id, updatedAnnouncement.campaignId));
                    const content: CampaignContent = (camp?.content as any)?.version === 1
                        ? (camp?.content as any)
                        : createDefaultCampaignContent(syncIds);

                    content.targets = {};
                    for (const id of syncIds) {
                        content.targets[id] = { enabled: true };
                    }
                    if (!content.items) content.items = {};
                    if (!content.items[announcementId]) {
                        content.items[announcementId] = { entityType: 'announcement', syncs: {} };
                    }

                    if (syncIds.length === 0 && isEmptyCampaignContent(content)) {
                        const otherAnnouncements = await tx
                            .select({ id: announcement.id })
                            .from(announcement)
                            .where(and(eq(announcement.campaignId, updatedAnnouncement.campaignId), ne(announcement.id, announcementId)));
                        const otherEvents = otherAnnouncements.length === 0
                            ? await tx
                                .select({ id: event.id })
                                .from(event)
                                .where(eq(event.campaignId, updatedAnnouncement.campaignId))
                            : [];

                        if (otherAnnouncements.length === 0 && otherEvents.length === 0) {
                            const oldCampId = updatedAnnouncement.campaignId;
                            await tx.update(announcement).set({ campaignId: null }).where(eq(announcement.id, announcementId));
                            await tx.delete(campaign).where(eq(campaign.id, oldCampId));
                        } else {
                            await tx.update(campaign).set({
                                content,
                                updatedAt: new Date()
                            }).where(eq(campaign.id, updatedAnnouncement.campaignId));
                        }
                    } else {
                        const autoName = input.title && camp?.name?.startsWith('Campaign for ')
                            ? `Campaign for ${input.title}`
                            : undefined;
                        await tx.update(campaign).set({
                            content,
                            ...(autoName && autoName !== camp?.name ? { name: autoName } : {}),
                            updatedAt: new Date()
                        }).where(eq(campaign.id, updatedAnnouncement.campaignId));
                    }
                } else if (updatedAnnouncement && syncIds.length > 0) {
                    const newContent = createDefaultCampaignContent(syncIds);
                    newContent.items[announcementId] = { entityType: 'announcement', syncs: {} };
                    const [newCampaign] = await tx.insert(campaign).values({
                        userId: user.id,
                        name: `Campaign for ${input.title || 'Announcement'}`,
                        content: newContent
                    }).returning();
                    if (newCampaign) {
                        await tx.update(announcement).set({ campaignId: newCampaign.id }).where(eq(announcement.id, announcementId));
                    }
                }
            } else if (updatedAnnouncement?.campaignId && input.title) {
                const [camp] = await tx.select({ id: campaign.id, name: campaign.name }).from(campaign).where(eq(campaign.id, updatedAnnouncement.campaignId));
                const expectedName = `Campaign for ${input.title}`;
                if (camp?.name?.startsWith('Campaign for ') && camp.name !== expectedName) {
                    await tx.update(campaign).set({ name: expectedName, updatedAt: new Date() }).where(eq(campaign.id, camp.id));
                }
            }

            // Update Tags if provided (either via IDs or Names)
            const finalTags: { id: string, name: string }[] = [];
            if (tagIds !== undefined || tagNames !== undefined) {
                // Delete existing
                await tx.delete(announcementTag).where(eq(announcementTag.announcementId, announcementId));

                const finalTagIdSet = new Set<string>(tagIds || []);

                // Process tag names (find or create)
                if (tagNames && tagNames.length > 0) {
                    for (const tagName of tagNames) {
                        const existingTag = await tx.query.tag.findFirst({
                            where: (t, { eq }) => eq(t.name, tagName)
                        });

                        if (existingTag) {
                            finalTagIdSet.add(existingTag.id);
                            finalTags.push({ id: existingTag.id, name: tagName });
                        } else {
                            const [newTag] = await tx.insert(tag).values({
                                name: tagName,
                                userId: user.id
                            }).returning({ id: tag.id });
                            finalTagIdSet.add(newTag.id);
                            finalTags.push({ id: newTag.id, name: tagName });
                        }
                    }
                }

                // If tagIds were provided directly, we might need their names for hydration

                // Insert new
                if (finalTagIdSet.size > 0) {
                    await tx.insert(announcementTag).values(
                        [...finalTagIdSet].map(tagId => ({
                            announcementId: announcementId,
                            tagId: tagId
                        }))
                    );
                }
            }

            // Update Contacts if provided
            if (contactIds !== undefined) {
                // Delete existing
                await tx.delete(announcementContact).where(eq(announcementContact.announcementId, announcementId));
                // Insert new
                if (contactIds.length > 0) {
                    await tx.insert(announcementContact).values(
                        contactIds.map(contactId => ({
                            announcementId: announcementId,
                            contactId: contactId
                        }))
                    );
                }
            }

            // Update Contact Roles if provided
            if (input.contactRolesJson !== undefined) {
                await tx.delete(announcementContactRole).where(eq(announcementContactRole.announcementId, announcementId));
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
                        console.error('Failed to parse or update announcement contact roles:', err);
                    }
                }
            }

            // Update Locations if provided
            if (input.locationIds !== undefined) {
                let locationIds: string[] = [];
                if (input.locationIds) {
                    locationIds = typeof input.locationIds === 'string' ? JSON.parse(input.locationIds) : input.locationIds;
                }

                // Delete existing
                await tx.delete(announcementLocation).where(eq(announcementLocation.announcementId, announcementId));
                // Insert new
                if (locationIds.length > 0) {
                    await tx.insert(announcementLocation).values(
                        locationIds.map(locationId => ({
                            announcementId: announcementId,
                            locationId: locationId
                        }))
                    );
                }
            }

            return { updatedAnnouncement, finalTags };
        });

        const { updatedAnnouncement, finalTags } = transactionResult as any;

        // Notify listeners
        await publishAnnouncementChange('update', [announcementId], {
            id: user.id,
            name: user.name || user.email,
            email: user.email
        });

        // Refresh caches
        await invalidateAnnouncement(announcementId);
        try { await requested(readAnnouncement, 20).refreshAll(); } catch { /* ignore */ }
        void readAnnouncement(announcementId).refresh();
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
