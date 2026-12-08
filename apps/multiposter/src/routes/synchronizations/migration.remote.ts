import * as v from 'valibot';
import { query, command } from '$app/server';
import { error } from '@sveltejs/kit';
import { db } from '@ac/db';
import {
	syncConfig as syncConfigTable,
	syncOperation as syncOperationTable,
	syncMapping as syncMappingTable,
	event as eventTable,
	announcement as announcementTable,
	campaign as campaignTable,
	emailCampaign as emailCampaignTable
} from '@ac/db';
import { eq, and, or, isNull, isNotNull, sql, inArray, count } from '@ac/db';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { processMigrationBatchSchema } from '#lib/validations/synchronizations.js';
import {
	createDefaultCampaignContent,
	type CampaignContent
} from '@ac/validations';
import { isEmptyCampaignContent, removeItemsFromCampaignContent } from '#lib/server/campaigns/cleanup.js';
import { syncService } from '#lib/server/sync/service.js';

function campaignHasStaleRefs(
	camp: typeof campaignTable.$inferSelect,
	validConfigIds: Set<string>,
	validItemRootIds: Set<string>
): boolean {
	const hasNoDesc = !camp.description || camp.description.trim() === '';
	const isAutoName = typeof camp.name === 'string' && camp.name.startsWith('Campaign for ');
	if (hasNoDesc && isAutoName && isEmptyCampaignContent(camp.content)) {
		return true;
	}

	const content = camp.content as any;
	if (!content || typeof content !== 'object') return false;

	if (content.version === 1) {
		if (content.targets && typeof content.targets === 'object') {
			for (const cfgId of Object.keys(content.targets)) {
				if (!validConfigIds.has(cfgId)) return true;
			}
		}
		if (content.items && typeof content.items === 'object') {
			for (const [itemKey, itemVal] of Object.entries(content.items) as [string, any][]) {
				const rootId = itemKey.split('_inst_')[0];
				if (!validItemRootIds.has(rootId)) return true;
				if (itemVal?.syncs && typeof itemVal.syncs === 'object') {
					for (const cfgId of Object.keys(itemVal.syncs)) {
						if (!validConfigIds.has(cfgId)) return true;
					}
				}
			}
		}
		if (content.externalIds && typeof content.externalIds === 'object') {
			for (const mapping of Object.values(content.externalIds) as any[]) {
				if (mapping?.configId && !validConfigIds.has(mapping.configId)) return true;
				const rootId = typeof mapping?.itemId === 'string' ? mapping.itemId.split('_inst_')[0] : '';
				if (rootId && !validItemRootIds.has(rootId)) return true;
			}
		}
	} else if (Array.isArray(content.syncIds)) {
		for (const cfgId of content.syncIds) {
			if (!validConfigIds.has(cfgId)) return true;
		}
	}

	return false;
}

async function collectCampaignCleanupTargets() {
	const [validEventRows, validAnnRows, validConfigRows, allCampaigns] = await Promise.all([
		db.select({ id: eventTable.id, campaignId: eventTable.campaignId }).from(eventTable),
		db.select({ id: announcementTable.id, campaignId: announcementTable.campaignId }).from(announcementTable),
		db.select({ id: syncConfigTable.id }).from(syncConfigTable),
		db.select().from(campaignTable)
	]);

	const referencedCampaignIds = new Set<string>();
	const validItemRootIds = new Set<string>();
	for (const e of validEventRows) {
		validItemRootIds.add(e.id);
		if (e.campaignId) referencedCampaignIds.add(e.campaignId);
	}
	for (const a of validAnnRows) {
		validItemRootIds.add(a.id);
		if (a.campaignId) referencedCampaignIds.add(a.campaignId);
	}
	const validConfigIds = new Set(validConfigRows.map((c) => c.id));

	const orphanedCampaignIds: string[] = [];
	const staleCampaignIds: string[] = [];

	for (const camp of allCampaigns) {
		const isReferenced = referencedCampaignIds.has(camp.id);
		const hasNoDesc = !camp.description || camp.description.trim() === '';
		const isAutoName = typeof camp.name === 'string' && camp.name.startsWith('Campaign for ');

		if (!isReferenced) {
			const cItems = (camp.content as any)?.version === 1 ? (camp.content as any).items : null;
			const hasDeadItemKey = cItems && typeof cItems === 'object'
				? Object.keys(cItems).some((k) => !validItemRootIds.has(k.split('_inst_')[0]))
				: false;
			if (hasNoDesc && (isAutoName || isEmptyCampaignContent(camp.content) || hasDeadItemKey)) {
				orphanedCampaignIds.push(camp.id);
				continue;
			}
		}

		if (campaignHasStaleRefs(camp, validConfigIds, validItemRootIds)) {
			staleCampaignIds.push(camp.id);
		}
	}

	const [danglingEmailRes] = await db
		.select({ count: count() })
		.from(emailCampaignTable)
		.where(
			or(
				sql`(${emailCampaignTable.eventId} IS NOT NULL AND ${emailCampaignTable.eventId} NOT IN (SELECT ${eventTable.id} FROM ${eventTable}))`,
				sql`(${emailCampaignTable.announcementId} IS NOT NULL AND ${emailCampaignTable.announcementId} NOT IN (SELECT ${announcementTable.id} FROM ${announcementTable}))`
			)
		);
	const danglingEmailCampaigns = Number(danglingEmailRes?.count || 0);

	return {
		orphanedCampaignIds,
		staleCampaignIds,
		danglingEmailCampaigns
	};
}

/**
 * Check if there is any legacy synchronization data requiring migration.
 */
export const checkMigrationStatus = query(async () => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations');

	const [mappingRes] = await db
		.select({ count: count() })
		.from(syncMappingTable);
	const syncMappings = Number(mappingRes?.count || 0);

	const [unlinkedRes] = await db
		.select({ count: count() })
		.from(eventTable)
		.where(and(isNull(eventTable.campaignId), or(isNotNull(eventTable.recurringEventId), isNotNull(eventTable.seriesId))));
	const unlinkedInstances = Number(unlinkedRes?.count || 0);

	// Check campaigns with legacy content (no version=1 or has syncIds array)
	const [legacyCampRes] = await db
		.select({ count: count() })
		.from(campaignTable)
		.where(
			sql`(${campaignTable.content} IS NOT NULL AND (${campaignTable.content}->>'version' IS NULL OR ${campaignTable.content} ? 'syncIds'))`
		);
	const legacyCampaigns = Number(legacyCampRes?.count || 0);

	const cleanupTargets = await collectCampaignCleanupTargets();
	const orphanedCampaigns = cleanupTargets.orphanedCampaignIds.length;
	const staleCampaignSyncRefs = cleanupTargets.staleCampaignIds.length;
	const danglingEmailCampaigns = cleanupTargets.danglingEmailCampaigns;

	const totalItems =
		syncMappings +
		unlinkedInstances +
		legacyCampaigns +
		orphanedCampaigns +
		staleCampaignSyncRefs +
		danglingEmailCampaigns;
	const hasLegacyData = totalItems > 0;

	return {
		hasLegacyData,
		counts: {
			syncMappings,
			unlinkedInstances,
			legacyCampaigns,
			orphanedCampaigns,
			staleCampaignSyncRefs,
			danglingEmailCampaigns
		},
		totalItems
	};
});

type MigrationTask =
	| { type: 'link_instances'; ids: string[] }
	| { type: 'migrate_campaign'; id: string }
	| { type: 'migrate_mapping'; id: string }
	| { type: 'cleanup_orphaned_campaigns'; ids: string[] }
	| { type: 'scrub_stale_campaigns'; ids: string[] }
	| { type: 'cleanup_email_campaigns' };

/**
 * Start a migration process.
 * Compiles the queue of work and stores it in syncOperationTable for chunked execution.
 */
export const startMigration = command(async () => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations');

	// Find any anchor sync config ID for the operation record
	const [anyConfig] = await db
		.select({ id: syncConfigTable.id })
		.from(syncConfigTable)
		.limit(1);

	if (!anyConfig) {
		error(400, 'Cannot run migration: No sync configurations exist in the database.');
	}

	const queue: MigrationTask[] = [];

	// 1. Unlinked instances
	const unlinkedInstances = await db
		.select({ id: eventTable.id })
		.from(eventTable)
		.where(and(isNull(eventTable.campaignId), or(isNotNull(eventTable.recurringEventId), isNotNull(eventTable.seriesId))));

	if (unlinkedInstances.length > 0) {
		const ids = unlinkedInstances.map((i) => i.id);
		// Group in chunks of 50
		for (let i = 0; i < ids.length; i += 50) {
			queue.push({ type: 'link_instances', ids: ids.slice(i, i + 50) });
		}
	}

	// 2. Legacy campaigns
	const legacyCampaigns = await db
		.select({ id: campaignTable.id })
		.from(campaignTable)
		.where(
			sql`(${campaignTable.content} IS NOT NULL AND (${campaignTable.content}->>'version' IS NULL OR ${campaignTable.content} ? 'syncIds'))`
		);

	for (const camp of legacyCampaigns) {
		queue.push({ type: 'migrate_campaign', id: camp.id });
	}

	// 3. Sync mappings (all rows from syncMappingTable)
	const mappings = await db
		.select({ id: syncMappingTable.id })
		.from(syncMappingTable);
	for (const m of mappings) {
		queue.push({ type: 'migrate_mapping', id: m.id });
	}

	// 4. Retroactive campaign & email_campaign leftover cleanup
	const cleanupTargets = await collectCampaignCleanupTargets();
	for (let i = 0; i < cleanupTargets.orphanedCampaignIds.length; i += 25) {
		queue.push({
			type: 'cleanup_orphaned_campaigns',
			ids: cleanupTargets.orphanedCampaignIds.slice(i, i + 25)
		});
	}
	for (let i = 0; i < cleanupTargets.staleCampaignIds.length; i += 25) {
		queue.push({
			type: 'scrub_stale_campaigns',
			ids: cleanupTargets.staleCampaignIds.slice(i, i + 25)
		});
	}
	if (cleanupTargets.danglingEmailCampaigns > 0) {
		queue.push({ type: 'cleanup_email_campaigns' });
	}

	if (queue.length === 0) {
		return { operationId: '', total: 0, done: true };
	}

	const [op] = await db
		.insert(syncOperationTable)
		.values({
			syncConfigId: anyConfig.id,
			operation: 'campaign_migration',
			status: 'pending',
			startedAt: new Date(),
			results: {
				total: queue.length,
				processed: 0,
				errors: [],
				queue
			}
		})
		.returning({ id: syncOperationTable.id });

	return {
		operationId: op.id,
		total: queue.length,
		done: false
	};
});

/**
 * Process a batch of migration tasks within serverless timeout limits.
 */
export const processMigrationBatch = command(
	processMigrationBatchSchema,
	async (input) => {
		const user = getAuthenticatedUser();
		ensureAccess(user, 'synchronizations');

		const [op] = await db
			.select()
			.from(syncOperationTable)
			.where(eq(syncOperationTable.id, input.operationId));

		if (!op) {
			error(404, 'Migration operation not found');
		}

		const results = (op.results as any) || {};
		const queue: MigrationTask[] = results.queue || [];
		const total = Number(results.total || queue.length);
		let processed = Number(results.processed || 0);
		const errors: any[] = results.errors || [];

		if (op.status === 'completed' || processed >= total) {
			return { done: true, processed: total, total, errors };
		}

		const batchSize = input.batchSize || 25;
		const batch = queue.slice(processed, processed + batchSize);

		for (const task of batch) {
			try {
				if (task.type === 'link_instances') {
					// Link instance to master event campaign
					const instances = await db
						.select({
							id: eventTable.id,
							recurringEventId: eventTable.recurringEventId,
							seriesId: eventTable.seriesId
						})
						.from(eventTable)
						.where(inArray(eventTable.id, task.ids));

					for (const inst of instances) {
						let master: any = null;
						if (inst.recurringEventId) {
							[master] = await db
								.select({ id: eventTable.id, campaignId: eventTable.campaignId, userId: eventTable.userId, summary: eventTable.summary })
								.from(eventTable)
								.where(eq(eventTable.id, inst.recurringEventId));
						} else if (inst.seriesId) {
							[master] = await db
								.select({ id: eventTable.id, campaignId: eventTable.campaignId, userId: eventTable.userId, summary: eventTable.summary })
								.from(eventTable)
								.where(and(eq(eventTable.seriesId, inst.seriesId), isNull(eventTable.recurringEventId)));
						}

						if (master) {
							let masterCampaignId = master.campaignId;
							if (!masterCampaignId) {
								const [newCamp] = await db
									.insert(campaignTable)
									.values({
										userId: master.userId,
										name: `Campaign for ${master.summary}`,
										content: createDefaultCampaignContent()
									})
									.returning();
								masterCampaignId = newCamp.id;
								await db
									.update(eventTable)
									.set({ campaignId: masterCampaignId })
									.where(eq(eventTable.id, master.id));
							}
							await db
								.update(eventTable)
								.set({ campaignId: masterCampaignId })
								.where(eq(eventTable.id, inst.id));

							// Ensure instance is in campaign content items
							const [camp] = await db.select().from(campaignTable).where(eq(campaignTable.id, masterCampaignId));
							if (camp) {
								const cContent: CampaignContent = (camp.content as any)?.version === 1
									? (camp.content as any)
									: createDefaultCampaignContent();
								if (!cContent.items) cContent.items = {};
								if (!cContent.items[inst.id]) {
									cContent.items[inst.id] = { entityType: 'event', syncs: {} };
									await db.update(campaignTable).set({ content: cContent, updatedAt: new Date() }).where(eq(campaignTable.id, masterCampaignId));
								}
							}
						}
					}
				} else if (task.type === 'migrate_campaign') {
					const [camp] = await db
						.select()
						.from(campaignTable)
						.where(eq(campaignTable.id, task.id));

					if (camp) {
						const rawContent: any = camp.content || {};
						if (rawContent.version !== 1) {
							const legacySyncIds: string[] = Array.isArray(rawContent.syncIds)
								? rawContent.syncIds
								: [];
							const newContent: CampaignContent = createDefaultCampaignContent(legacySyncIds);

							await db
								.update(campaignTable)
								.set({
									content: newContent,
									updatedAt: new Date()
								})
								.where(eq(campaignTable.id, camp.id));
						}
					}
				} else if (task.type === 'migrate_mapping') {
					const [mapping] = await db
						.select()
						.from(syncMappingTable)
						.where(eq(syncMappingTable.id, task.id));

					if (mapping) {
						const itemId = mapping.eventId || mapping.announcementId;
						const entityType: 'event' | 'announcement' = mapping.eventId ? 'event' : 'announcement';

						if (itemId) {
							const table = entityType === 'event' ? eventTable : announcementTable;
							const [entityRow] = await db
								.select({ id: table.id, campaignId: table.campaignId, userId: table.userId })
								.from(table)
								.where(eq(table.id, itemId));

							if (entityRow) {
								let campId = entityRow.campaignId;
								let currentContent: CampaignContent;

								if (!campId) {
									currentContent = createDefaultCampaignContent([mapping.syncConfigId]);
									const [newCamp] = await db
										.insert(campaignTable)
										.values({
											userId: entityRow.userId,
											name: `Campaign for ${entityType} ${itemId}`,
											content: currentContent
										})
										.returning();
									campId = newCamp.id;
									await db
										.update(table)
										.set({ campaignId: campId } as any)
										.where(eq(table.id, itemId));
								} else {
									const [camp] = await db
										.select()
										.from(campaignTable)
										.where(eq(campaignTable.id, campId));

									const rawContent = (camp?.content as any) || {};
									if (rawContent.version === 1) {
										currentContent = rawContent;
									} else {
										const legacySyncIds = Array.isArray(rawContent.syncIds) ? rawContent.syncIds : [];
										currentContent = createDefaultCampaignContent(legacySyncIds);
									}
								}

								// Populate sync execution state
								currentContent.targets[mapping.syncConfigId] = { enabled: true };
								if (!currentContent.items) currentContent.items = {};
								if (!currentContent.items[itemId]) {
									currentContent.items[itemId] = { entityType, syncs: {} };
								}
								currentContent.items[itemId].syncs[mapping.syncConfigId] = {
									status: 'synced',
									externalId: mapping.externalId,
									etag: mapping.etag ?? undefined,
									lastSyncedAt: mapping.lastSyncedAt
										? mapping.lastSyncedAt.toISOString()
										: new Date().toISOString(),
									metadata: (mapping.metadata as any) ?? undefined
								};

								if (!currentContent.externalIds) currentContent.externalIds = {};
								currentContent.externalIds[mapping.externalId] = {
									itemId,
									configId: mapping.syncConfigId
								};

								await db
									.update(campaignTable)
									.set({ content: currentContent, updatedAt: new Date() })
									.where(eq(campaignTable.id, campId));
							}
						}

						// Delete migrated sync mapping
						await db.delete(syncMappingTable).where(eq(syncMappingTable.id, mapping.id));
					}
				} else if (task.type === 'cleanup_orphaned_campaigns') {
					const safeIds: string[] = [];
					for (const campId of task.ids) {
						const [evRef] = await db.select({ id: eventTable.id }).from(eventTable).where(eq(eventTable.campaignId, campId)).limit(1);
						if (evRef) continue;
						const [annRef] = await db.select({ id: announcementTable.id }).from(announcementTable).where(eq(announcementTable.campaignId, campId)).limit(1);
						if (annRef) continue;
						safeIds.push(campId);
					}
					if (safeIds.length > 0) {
						await syncService.unpublishCampaignExternalItems(safeIds).catch(console.error);
						await db.delete(campaignTable).where(inArray(campaignTable.id, safeIds));
					}
				} else if (task.type === 'scrub_stale_campaigns') {
					const [validEventRows, validAnnRows, validConfigRows, campaigns] = await Promise.all([
						db.select({ id: eventTable.id }).from(eventTable),
						db.select({ id: announcementTable.id }).from(announcementTable),
						db.select({ id: syncConfigTable.id }).from(syncConfigTable),
						db.select().from(campaignTable).where(inArray(campaignTable.id, task.ids))
					]);

					const validItemRootIds = new Set<string>([
						...validEventRows.map((e) => e.id),
						...validAnnRows.map((a) => a.id)
					]);
					const validConfigIds = new Set<string>(validConfigRows.map((c) => c.id));

					for (const camp of campaigns) {
						const content = camp.content as any;
						let modified = false;

						if (content && typeof content === 'object') {
							if (content.version === 1) {
								const v1 = content as CampaignContent;
								if (v1.targets) {
									for (const cfgId of Object.keys(v1.targets)) {
										if (!validConfigIds.has(cfgId)) {
											delete v1.targets[cfgId];
											modified = true;
										}
									}
								}
								const deadItemKeys = new Set<string>();
								if (v1.items) {
									for (const [itemKey, itemVal] of Object.entries(v1.items)) {
										const rootId = itemKey.split('_inst_')[0];
										if (!validItemRootIds.has(rootId)) {
											deadItemKeys.add(itemKey);
											continue;
										}
										if (itemVal?.syncs) {
											for (const cfgId of Object.keys(itemVal.syncs)) {
												if (!validConfigIds.has(cfgId)) {
													delete itemVal.syncs[cfgId];
													modified = true;
												}
											}
											if (Object.keys(itemVal.syncs).length === 0) {
												delete v1.items[itemKey];
												modified = true;
											}
										}
									}
									if (removeItemsFromCampaignContent(v1, deadItemKeys)) {
										modified = true;
									}
								}
								if (v1.externalIds) {
									for (const [extId, mapping] of Object.entries(v1.externalIds)) {
										const rootId = typeof mapping?.itemId === 'string' ? mapping.itemId.split('_inst_')[0] : '';
										if ((mapping?.configId && !validConfigIds.has(mapping.configId)) || (rootId && !validItemRootIds.has(rootId))) {
											delete v1.externalIds[extId];
											modified = true;
										}
									}
								}
							} else if (Array.isArray(content.syncIds)) {
								const filtered = content.syncIds.filter((id: string) => validConfigIds.has(id));
								if (filtered.length !== content.syncIds.length) {
									content.syncIds = filtered;
									modified = true;
								}
							}
						}

						const hasNoDesc = !camp.description || camp.description.trim() === '';
						const isAutoName = typeof camp.name === 'string' && camp.name.startsWith('Campaign for ');
						if (isEmptyCampaignContent(content) && hasNoDesc && isAutoName) {
							await db.delete(campaignTable).where(eq(campaignTable.id, camp.id));
						} else if (modified) {
							await db
								.update(campaignTable)
								.set({ content, updatedAt: new Date() })
								.where(eq(campaignTable.id, camp.id));
						}
					}
				} else if (task.type === 'cleanup_email_campaigns') {
					await db
						.update(emailCampaignTable)
						.set({ eventId: null })
						.where(
							and(
								isNotNull(emailCampaignTable.eventId),
								sql`${emailCampaignTable.eventId} NOT IN (SELECT ${eventTable.id} FROM ${eventTable})`
							)
						);
					await db
						.update(emailCampaignTable)
						.set({ announcementId: null })
						.where(
							and(
								isNotNull(emailCampaignTable.announcementId),
								sql`${emailCampaignTable.announcementId} NOT IN (SELECT ${announcementTable.id} FROM ${announcementTable})`
							)
						);
				}
			} catch (err: any) {
				console.error(`[Migration] Error processing task:`, task, err);
				errors.push({ task, error: err?.message || String(err) });
			}
		}

		processed += batch.length;
		const done = processed >= total;

		if (done) {
			await db
				.update(syncOperationTable)
				.set({
					status: errors.length > 0 && processed === 0 ? 'failed' : 'completed',
					completedAt: new Date(),
					results: { total, processed, errors, queue: [] }
				})
				.where(eq(syncOperationTable.id, input.operationId));
		} else {
			await db
				.update(syncOperationTable)
				.set({
					results: { total, processed, errors, queue }
				})
				.where(eq(syncOperationTable.id, input.operationId));
		}

		return { done, processed, total, errors };
	}
);
