import { command, requested } from '$app/server';
import { error } from '@sveltejs/kit';
import { db } from '@ac/db';
import { eq, inArray } from '@ac/db';
import { campaign } from '@ac/db';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { listCampaigns } from '../list.remote';
import { deleteCampaignSchema } from '#lib/validations/campaigns.js';
import { syncService } from '#lib/server/sync/service.js';

/**
 * Command: Delete one or more campaigns
 */

export const deleteCampaigns = command(deleteCampaignSchema, async (campaignIds: string[]) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'campaigns');

	await syncService.unpublishCampaignExternalItems(campaignIds).catch(console.error);

	try {
		await db
			.delete(campaign)
			.where(inArray(campaign.id, campaignIds));
	} catch (thrownError: any) {
		console.error('Error deleting campaigns:', thrownError);
		error(500, 'Error deleting campaigns');
	}

	// Refresh the list
	try { await requested(listCampaigns, 20).refreshAll(); } catch { /* ignore */ }
	void listCampaigns().refresh();
	void listCampaigns({}).refresh();

	return { success: true, count: campaignIds.length };
});
