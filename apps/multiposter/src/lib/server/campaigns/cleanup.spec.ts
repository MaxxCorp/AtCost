import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockDb, selectQueue, mockEventTable, mockAnnouncementTable, mockCampaignTable } = vi.hoisted(() => {
	const selectQueue: any[][] = [];
	const mockEventTable = { id: 'event.id', campaignId: 'event.campaignId' };
	const mockAnnouncementTable = { id: 'announcement.id', campaignId: 'announcement.campaignId' };
	const mockCampaignTable = { id: 'campaign.id' };

	const makeWhere = () =>
		vi.fn(() => {
			return Promise.resolve(selectQueue.shift() ?? []);
		});

	const mockDb: any = {
		select: vi.fn(() => ({
			from: vi.fn(() => {
				const result: any = Promise.resolve(selectQueue[0] ?? []);
				// Support both `.from(campaign)` (direct await) and `.from(table).where(...)`
				return Object.assign(
					{
						where: makeWhere()
					},
					{
						then: (resolve: any, reject: any) =>
							Promise.resolve(selectQueue.shift() ?? []).then(resolve, reject)
					}
				);
			})
		})),
		update: vi.fn(() => ({
			set: vi.fn(() => ({
				where: vi.fn().mockResolvedValue([])
			}))
		})),
		delete: vi.fn(() => ({
			where: vi.fn().mockResolvedValue([])
		}))
	};

	return { mockDb, selectQueue, mockEventTable, mockAnnouncementTable, mockCampaignTable };
});

vi.mock('@ac/db', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@ac/db')>();
	return {
		...actual,
		db: mockDb,
		event: mockEventTable,
		announcement: mockAnnouncementTable,
		campaign: mockCampaignTable
	};
});

import {
	isEmptyCampaignContent,
	cleanupOrphanedCampaigns,
	removeItemsFromCampaignContent,
	migrateVirtualItemInCampaign,
	scrubSyncConfigFromCampaigns
} from './cleanup';
import type { CampaignContent } from '@ac/validations';

describe('campaigns/cleanup', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	describe('isEmptyCampaignContent', () => {
		it('returns true for null/undefined or v1 content with no targets and no externalIds', () => {
			expect(isEmptyCampaignContent(null)).toBe(true);
			expect(isEmptyCampaignContent(undefined)).toBe(true);
			expect(
				isEmptyCampaignContent({
					version: 1,
					targets: {},
					items: { 'evt-1': { entityType: 'event', syncs: {} } },
					externalIds: {}
				})
			).toBe(true);
			expect(
				isEmptyCampaignContent({
					version: 1,
					targets: { 'cfg-1': { enabled: false } },
					items: {},
					externalIds: {}
				})
			).toBe(true);
		});

		it('returns false when targets are enabled or externalIds exist', () => {
			expect(
				isEmptyCampaignContent({
					version: 1,
					targets: { 'cfg-1': { enabled: true } },
					items: {},
					externalIds: {}
				})
			).toBe(false);
			expect(
				isEmptyCampaignContent({
					version: 1,
					targets: {},
					items: {},
					externalIds: { 'ext-1': { itemId: 'evt-1', configId: 'cfg-1' } }
				})
			).toBe(false);
			expect(
				isEmptyCampaignContent({
					version: 1,
					targets: {},
					items: {
						'evt-1': {
							entityType: 'event',
							syncs: { 'cfg-1': { status: 'synced', externalId: 'ext-1' } }
						}
					},
					externalIds: {}
				})
			).toBe(false);
		});

		it('handles legacy syncIds structure', () => {
			expect(isEmptyCampaignContent({ syncIds: [] })).toBe(true);
			expect(isEmptyCampaignContent({ syncIds: ['cfg-1'] })).toBe(false);
		});
	});

	describe('cleanupOrphanedCampaigns', () => {
		it('deletes unreferenced campaigns, deduplicates IDs, and preserves referenced ones', async () => {
			selectQueue.push(
				[], // camp-orphan -> events
				[], // camp-orphan -> announcements
				[{ id: 'evt-1' }], // camp-used-event -> events
				[], // camp-used-ann -> events
				[{ id: 'ann-1' }] // camp-used-ann -> announcements
			);

			const deleted = await cleanupOrphanedCampaigns(
				['camp-orphan', 'camp-orphan', null, undefined, 'camp-used-event', 'camp-used-ann'],
				mockDb
			);

			expect(deleted).toEqual(['camp-orphan']);
			expect(mockDb.delete).toHaveBeenCalledTimes(1);
			expect(mockDb.delete).toHaveBeenCalledWith(mockCampaignTable);
		});
	});

	describe('removeItemsFromCampaignContent', () => {
		it('removes item keys and any externalIds referencing those items', () => {
			const content: CampaignContent = {
				version: 1,
				targets: { 'cfg-1': { enabled: true } },
				items: {
					'evt-1': {
						entityType: 'event',
						syncs: { 'cfg-1': { status: 'synced', externalId: 'ext-1' } }
					},
					'evt-2': {
						entityType: 'event',
						syncs: { 'cfg-1': { status: 'synced', externalId: 'ext-2' } }
					}
				},
				externalIds: {
					'ext-1': { itemId: 'evt-1', configId: 'cfg-1' },
					'ext-dangling': { itemId: 'evt-1', configId: 'cfg-2' },
					'ext-2': { itemId: 'evt-2', configId: 'cfg-1' }
				}
			};

			const modified = removeItemsFromCampaignContent(content, new Set(['evt-1']));
			expect(modified).toBe(true);
			expect(content.items['evt-1']).toBeUndefined();
			expect(content.items['evt-2']).toBeDefined();
			expect(content.externalIds['ext-1']).toBeUndefined();
			expect(content.externalIds['ext-dangling']).toBeUndefined();
			expect(content.externalIds['ext-2']).toEqual({ itemId: 'evt-2', configId: 'cfg-1' });
		});
	});

	describe('migrateVirtualItemInCampaign', () => {
		it('migrates virtual instance syncs and externalIds to exceptionId', async () => {
			const campRow: { id: string; content: CampaignContent } = {
				id: 'camp-1',
				content: {
					version: 1,
					targets: { 'cfg-1': { enabled: true } },
					items: {
						'master-1_inst_2026-10-01T10:00:00.000Z': {
							entityType: 'event',
							syncs: { 'cfg-1': { status: 'synced', externalId: 'wp-99' } }
						}
					},
					externalIds: {
						'wp-99': { itemId: 'master-1_inst_2026-10-01T10:00:00.000Z', configId: 'cfg-1' }
					}
				}
			};
			selectQueue.push([campRow]);

			const migrated = await migrateVirtualItemInCampaign(
				mockDb,
				'camp-1',
				['master-1_inst_2026-10-01T10:00:00.000Z'],
				'exc-1'
			);

			expect(migrated).toBe(true);
			expect(campRow.content.items['master-1_inst_2026-10-01T10:00:00.000Z']).toBeUndefined();
			expect(campRow.content.items['exc-1'].syncs['cfg-1'].externalId).toBe('wp-99');
			expect(campRow.content.externalIds['wp-99'].itemId).toBe('exc-1');
			expect(mockDb.update).toHaveBeenCalledTimes(1);
		});
	});

	describe('scrubSyncConfigFromCampaigns', () => {
		it('strips deleted sync config and deletes empty auto-generated/entity-backed campaigns while preserving manual/non-empty ones', async () => {
			const autoEntityCamp = {
				id: 'camp-auto',
				name: 'Campaign for Workshop',
				description: null,
				content: {
					version: 1,
					targets: { 'cfg-del': { enabled: true } },
					items: {
						'evt-1': {
							entityType: 'event',
							syncs: { 'cfg-del': { status: 'synced', externalId: 'ext-1' } }
						}
					},
					externalIds: {
						'ext-1': { itemId: 'evt-1', configId: 'cfg-del' }
					}
				}
			};
			const sharedCamp = {
				id: 'camp-shared',
				name: 'Campaign for Series',
				description: null,
				content: {
					version: 1,
					targets: { 'cfg-del': { enabled: true }, 'cfg-keep': { enabled: true } },
					items: {
						'evt-2': {
							entityType: 'event',
							syncs: {
								'cfg-del': { status: 'synced', externalId: 'ext-2' },
								'cfg-keep': { status: 'synced', externalId: 'ext-keep' }
							}
						}
					},
					externalIds: {
						'ext-2': { itemId: 'evt-2', configId: 'cfg-del' },
						'ext-keep': { itemId: 'evt-2', configId: 'cfg-keep' }
					}
				}
			};
			const manualCamp = {
				id: 'camp-manual',
				name: 'Spring Newsletter',
				description: 'Curated manual campaign',
				content: {
					version: 1,
					targets: { 'cfg-del': { enabled: true } },
					items: {},
					externalIds: {}
				}
			};

			selectQueue.push(
				[autoEntityCamp, sharedCamp, manualCamp], // initial select().from(campaign)
				[{ id: 'evt-1' }], // referencing events for camp-auto
				[], // referencing events for camp-manual
				[] // referencing announcements for camp-manual
			);

			const res = await scrubSyncConfigFromCampaigns(['cfg-del'], mockDb);

			expect(res).toEqual({ updated: 2, deleted: 1 });
			expect(mockDb.delete).toHaveBeenCalledTimes(1);
			expect(mockDb.update).toHaveBeenCalledTimes(2);
			expect(sharedCamp.content.targets['cfg-del']).toBeUndefined();
			expect(sharedCamp.content.targets['cfg-keep']).toEqual({ enabled: true });
			expect(sharedCamp.content.items['evt-2'].syncs['cfg-del']).toBeUndefined();
			expect(sharedCamp.content.items['evt-2'].syncs['cfg-keep']).toBeDefined();
			expect(sharedCamp.content.externalIds['ext-2']).toBeUndefined();
			expect(sharedCamp.content.externalIds['ext-keep']).toBeDefined();
		});
	});
});
