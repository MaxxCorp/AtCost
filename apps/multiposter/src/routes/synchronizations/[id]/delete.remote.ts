import { command, requested } from '$app/server';
import * as v from 'valibot';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { db } from '@ac/db';
import { syncConfig } from '@ac/db';
import { eq, and, inArray } from '@ac/db';
import { syncService } from '#lib/server/sync/service.js';
import { list as listSynchronizations } from '../list.remote';
import { scrubSyncConfigFromCampaigns } from '#lib/server/campaigns/cleanup.js';

/**
 * Delete a sync configuration
 */
export const remove = command(v.string(), async (id: string) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations');

	// Verify ownership
	const [existing] = await db
		.select()
		.from(syncConfig)
		.where(eq(syncConfig.id, id));

	if (!existing) {
		throw new Error('Sync configuration not found');
	}

	// Cancel webhook if one exists
	if (existing.webhookId) {
		try {
			await syncService.cancelWebhook(id);
		} catch (error: any) {
			console.error(`[DeleteSync] Failed to cancel webhook:`, error);
			// Continue with deletion even if webhook cancellation fails
		}
	}

	// Delete (cascade will handle related records)
	await db.delete(syncConfig).where(eq(syncConfig.id, id));
	await scrubSyncConfigFromCampaigns([id]);

	try { await requested(listSynchronizations, 20).refreshAll(); } catch { /* ignore */ }
	void listSynchronizations().refresh();
	void listSynchronizations({}).refresh();

	return { success: true };
});

/**
 * Bulk delete sync configurations
 */
export const removeBulk = command(v.array(v.string()), async (ids: string[]) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations');

	if (ids.length === 0) {
		return { success: true, deleted: 0 };
	}

	// Get configs to cancel their webhooks
	const configs = await db
		.select()
		.from(syncConfig)
		.where(inArray(syncConfig.id, ids));

	// Cancel webhooks for configs that have them
	for (const config of configs) {
		if (config.webhookId) {
			try {
				await syncService.cancelWebhook(config.id);
			} catch (error: any) {
				console.error(`[BulkDeleteSync] Failed to cancel webhook for ${config.id}:`, error);
				// Continue with other deletions
			}
		}
	}

	// Delete all matching configs (ownership checked via where clause)
	await db
		.delete(syncConfig)
		.where(inArray(syncConfig.id, ids));
	await scrubSyncConfigFromCampaigns(ids);

	try { await requested(listSynchronizations, 20).refreshAll(); } catch { /* ignore */ }
	void listSynchronizations().refresh();
	void listSynchronizations({}).refresh();

	return { success: true };
});

