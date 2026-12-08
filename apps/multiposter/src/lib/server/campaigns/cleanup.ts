import { db, event, announcement, campaign, eq } from '@ac/db';
import { getCampaignTargetIds, type CampaignContent } from '@ac/validations';

/**
 * Returns true if the campaign content has no active targets and no tracked external IDs.
 */
export function isEmptyCampaignContent(content: unknown): boolean {
	if (!content || typeof content !== 'object') return true;
	const c = content as Record<string, any>;

	if (getCampaignTargetIds(c).length > 0) {
		return false;
	}

	if (c.version === 1) {
		if (c.externalIds && typeof c.externalIds === 'object' && Object.keys(c.externalIds).length > 0) {
			return false;
		}
		if (c.items && typeof c.items === 'object') {
			for (const item of Object.values(c.items) as any[]) {
				if (item?.syncs && typeof item.syncs === 'object') {
					for (const syncState of Object.values(item.syncs) as any[]) {
						if (syncState?.externalId) {
							return false;
						}
					}
				}
			}
		}
		return true;
	}

	// Legacy content (non-v1): check if anything meaningful remains besides empty syncIds
	const keys = Object.keys(c);
	if (keys.length === 0) return true;
	for (const k of keys) {
		if (k === 'syncIds') {
			if (Array.isArray(c.syncIds) && c.syncIds.length > 0) return false;
		} else if (c[k] !== undefined && c[k] !== null) {
			if (typeof c[k] !== 'object' || Object.keys(c[k]).length > 0) {
				return false;
			}
		}
	}
	return true;
}

/**
 * Deletes campaign rows that are no longer referenced by any event or announcement.
 * Keeps the per-ID query order (select event -> select announcement -> delete campaign).
 */
export async function cleanupOrphanedCampaigns(
	campaignIds: Iterable<string | null | undefined>,
	dbClient: typeof db | any = db
): Promise<string[]> {
	const uniqueIds = Array.from(
		new Set(
			Array.from(campaignIds).filter(
				(id): id is string => typeof id === 'string' && id.trim().length > 0
			)
		)
	);

	const deletedIds: string[] = [];
	for (const campId of uniqueIds) {
		const remainingEvents = await dbClient
			.select({ id: event.id })
			.from(event)
			.where(eq(event.campaignId, campId));
		if (remainingEvents.length > 0) continue;

		const remainingAnnouncements = await dbClient
			.select({ id: announcement.id })
			.from(announcement)
			.where(eq(announcement.campaignId, campId));
		if (remainingAnnouncements.length > 0) continue;

		await dbClient.delete(campaign).where(eq(campaign.id, campId));
		deletedIds.push(campId);
	}

	return deletedIds;
}

/**
 * Pure helper mutating a v1 CampaignContent object in-place to remove itemKeys
 * from `items` and any matching entries in `externalIds`.
 */
export function removeItemsFromCampaignContent(
	content: CampaignContent,
	itemKeys: Set<string>
): boolean {
	if (!content || content.version !== 1 || itemKeys.size === 0) return false;

	let modified = false;
	const externalIdsToRemove = new Set<string>();

	if (content.items) {
		for (const key of itemKeys) {
			const item = content.items[key];
			if (item) {
				if (item.syncs) {
					for (const syncState of Object.values(item.syncs)) {
						if (syncState?.externalId) {
							externalIdsToRemove.add(syncState.externalId);
						}
					}
				}
				delete content.items[key];
				modified = true;
			}
		}
	}

	if (content.externalIds) {
		for (const [extId, mapping] of Object.entries(content.externalIds)) {
			if (externalIdsToRemove.has(extId) || (mapping && itemKeys.has(mapping.itemId))) {
				delete content.externalIds[extId];
				modified = true;
			}
		}
	}

	return modified;
}

/**
 * Migrates campaign sync entries and externalIds from candidate virtual instance keys
 * to a newly materialized exception row ID.
 */
export async function migrateVirtualItemInCampaign(
	dbClient: typeof db | any,
	campaignId: string,
	virtualCandidateIds: string[],
	exceptionId: string
): Promise<boolean> {
	const [camp] = await dbClient
		.select()
		.from(campaign)
		.where(eq(campaign.id, campaignId));

	if (!camp || (camp.content as any)?.version !== 1) return false;

	const content = camp.content as CampaignContent;
	const candidateVids = Array.from(new Set(virtualCandidateIds.filter(Boolean)));
	let migrated = false;

	if (!content.items) content.items = {};
	if (!content.items[exceptionId]) {
		content.items[exceptionId] = { entityType: 'event', syncs: {} };
	}

	for (const cVid of candidateVids) {
		if (cVid === exceptionId) continue;
		if (content.items[cVid]?.syncs) {
			content.items[exceptionId].syncs = {
				...content.items[cVid].syncs,
				...content.items[exceptionId].syncs
			};
			if (content.externalIds) {
				for (const mapping of Object.values(content.externalIds)) {
					if (mapping && mapping.itemId === cVid) {
						mapping.itemId = exceptionId;
					}
				}
			}
			delete content.items[cVid];
			migrated = true;
		} else if (content.externalIds) {
			for (const mapping of Object.values(content.externalIds)) {
				if (mapping && mapping.itemId === cVid) {
					mapping.itemId = exceptionId;
					migrated = true;
				}
			}
		}
	}

	if (migrated) {
		await dbClient
			.update(campaign)
			.set({ content, updatedAt: new Date() })
			.where(eq(campaign.id, camp.id));
	}

	return migrated;
}

/**
 * Removes deleted syncConfig IDs from all campaign.content JSONB payloads.
 * Deletes campaigns that become empty if they are entity-backed or auto-generated.
 */
export async function scrubSyncConfigFromCampaigns(
	syncConfigIds: string[],
	dbClient: typeof db | any = db
): Promise<{ updated: number; deleted: number }> {
	const targetConfigIds = new Set(syncConfigIds.filter(Boolean));
	if (targetConfigIds.size === 0) {
		return { updated: 0, deleted: 0 };
	}

	const allCampaigns = await dbClient.select().from(campaign);
	let updated = 0;
	let deleted = 0;

	for (const camp of allCampaigns) {
		if (!camp.content || typeof camp.content !== 'object') continue;
		const content = camp.content as any;
		let modified = false;

		if (content.version === 1) {
			if (content.targets && typeof content.targets === 'object') {
				for (const cfgId of targetConfigIds) {
					if (cfgId in content.targets) {
						delete content.targets[cfgId];
						modified = true;
					}
				}
			}
			if (content.items && typeof content.items === 'object') {
				for (const [itemKey, itemVal] of Object.entries(content.items) as [string, any][]) {
					if (itemVal?.syncs && typeof itemVal.syncs === 'object') {
						for (const cfgId of targetConfigIds) {
							if (cfgId in itemVal.syncs) {
								delete itemVal.syncs[cfgId];
								modified = true;
							}
						}
						if (Object.keys(itemVal.syncs).length === 0) {
							delete content.items[itemKey];
							modified = true;
						}
					}
				}
			}
			if (content.externalIds && typeof content.externalIds === 'object') {
				for (const [extId, mapping] of Object.entries(content.externalIds) as [string, any][]) {
					if (mapping?.configId && targetConfigIds.has(mapping.configId)) {
						delete content.externalIds[extId];
						modified = true;
					}
				}
			}
		} else if (Array.isArray(content.syncIds)) {
			const filtered = content.syncIds.filter((id: string) => !targetConfigIds.has(id));
			if (filtered.length !== content.syncIds.length) {
				content.syncIds = filtered;
				modified = true;
			}
		}

		if (!modified) continue;

		if (isEmptyCampaignContent(content)) {
			const referencingEvents = await dbClient
				.select({ id: event.id })
				.from(event)
				.where(eq(event.campaignId, camp.id));
			const referencingAnnouncements = referencingEvents.length === 0
				? await dbClient
					.select({ id: announcement.id })
					.from(announcement)
					.where(eq(announcement.campaignId, camp.id))
				: [];

			const isEntityBacked = referencingEvents.length > 0 || referencingAnnouncements.length > 0;
			const isAutoGenerated =
				(!camp.description || camp.description.trim() === '') &&
				typeof camp.name === 'string' &&
				camp.name.startsWith('Campaign for ');

			if (isEntityBacked || isAutoGenerated) {
				await dbClient.delete(campaign).where(eq(campaign.id, camp.id));
				deleted++;
				continue;
			}
		}

		await dbClient
			.update(campaign)
			.set({ content, updatedAt: new Date() })
			.where(eq(campaign.id, camp.id));
		updated++;
	}

	return { updated, deleted };
}
