import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SyncService } from './service';
import { HilfsangeboteDeProvider } from './providers/hilfsangebote-de';
import {
	matchesEventSelectionRules,
	matchesAnnouncementSelectionRules
} from '../../filters/synchronizations';
import { normalizeSyncSettings } from '../../validations/synchronizations';
import type { SyncConfig } from './types';

vi.mock('@ac/db', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@ac/db')>();
	return {
		...actual,
		db: {
			select: vi.fn().mockReturnThis(),
			from: vi.fn().mockReturnThis(),
			where: vi.fn().mockReturnThis(),
			limit: vi.fn().mockReturnThis(),
			leftJoin: vi.fn().mockReturnThis(),
			innerJoin: vi.fn().mockReturnThis(),
			insert: vi.fn().mockReturnThis(),
			values: vi.fn().mockReturnThis(),
			returning: vi.fn().mockReturnThis(),
			update: vi.fn().mockReturnThis(),
			set: vi.fn().mockReturnThis(),
			delete: vi.fn().mockReturnThis(),
			query: { contact: { findMany: vi.fn().mockResolvedValue([]) } }
		}
	};
});

vi.mock('../realtime', () => ({ publishEventChange: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../contacts', () => ({ getEntityContacts: vi.fn().mockResolvedValue([]) }));
vi.mock('#lib/server/cache/index.js', () => ({ invalidateEvent: vi.fn().mockResolvedValue(undefined) }));

describe('Hilfsangebote.de Content Filtering (Series + Angebot Tag + Announcements)', () => {
	let service: SyncService;
	let provider: HilfsangeboteDeProvider;

	beforeEach(() => {
		service = new SyncService();
		provider = new HilfsangeboteDeProvider();
	});

	it('normalizes series_only and content-type toggles cleanly', () => {
		const normalized = normalizeSyncSettings({
			includeSingleEvents: false,
			includeSeriesEvents: true,
			includeAnnouncements: false,
			includedTags: JSON.stringify(['Angebot'])
		});

		expect(normalized.includeSingleEvents).toBe(false);
		expect(normalized.includeSeriesEvents).toBe(true);
		expect(normalized.includeAnnouncements).toBe(false);
		expect(normalized.syncSeriesMode).toBe('series_only');
		expect(normalized.excludeSeries).toBe(false);
		expect(normalized.includedTags).toEqual(['Angebot']);
	});

	it('accepts series tagged "Angebot" and rejects standalone events or untagged series', () => {
		const config: SyncConfig = {
			id: 'cfg-ha',
			userId: 'u1',
			providerId: 'hilfsangebote-de',
			providerType: 'hilfsangebote-de',
			direction: 'push',
			enabled: true,
			settings: {
				includeSingleEvents: false,
				includeSeriesEvents: true,
				syncSeriesMode: 'series_only',
				includedTags: ['tag-angebot-uuid']
			},
			createdAt: new Date(),
			updatedAt: new Date()
		};

		const seriesMaster = {
			id: 'evt-series-1',
			summary: 'Beratungsangebot',
			isPublic: true,
			status: 'confirmed',
			recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
			seriesId: 'series-1'
		};

		const singleEvent = {
			id: 'evt-single-1',
			summary: 'Einmaliges Fest',
			isPublic: true,
			status: 'confirmed',
			recurrence: null,
			seriesId: null
		};

		expect(
			service.shouldSyncEventForConfig(seriesMaster, config, provider, {
				tagIds: ['tag-angebot-uuid'],
				tagNames: ['Angebot']
			})
		).toBe(true);

		// Untagged series must be rejected
		expect(
			service.shouldSyncEventForConfig(seriesMaster, config, provider, {
				tagIds: ['other-tag'],
				tagNames: ['News']
			})
		).toBe(false);

		// Single event even with Angebot tag must be rejected in series_only mode
		expect(
			service.shouldSyncEventForConfig(singleEvent, config, provider, {
				tagIds: ['tag-angebot-uuid'],
				tagNames: ['Angebot']
			})
		).toBe(false);

		// Case-insensitive tag name match works too
		const byNameConfig = {
			...config,
			settings: { ...config.settings, includedTags: ['angebot'] }
		};
		expect(
			service.shouldSyncEventForConfig(seriesMaster, byNameConfig, provider, {
				tagIds: ['tag-angebot-uuid'],
				tagNames: ['Angebot']
			})
		).toBe(true);
	});

	it('filters announcements via shouldSyncAnnouncementForConfig and client rules', () => {
		const config: SyncConfig = {
			id: 'cfg-ha-ann',
			userId: 'u1',
			providerId: 'hilfsangebote-de',
			providerType: 'hilfsangebote-de',
			direction: 'push',
			enabled: true,
			settings: {
				includeAnnouncements: true,
				includedTags: ['Angebot']
			},
			createdAt: new Date(),
			updatedAt: new Date()
		};

		const activeAnn = {
			id: 'ann-1',
			title: 'Neues Hilfsangebot',
			status: 'active',
			isPublic: true,
			tags: [{ id: 't1', name: 'Angebot' }]
		};

		expect(
			service.shouldSyncAnnouncementForConfig(activeAnn, config, provider, {
				tagIds: ['t1'],
				tagNames: ['Angebot']
			})
		).toBe(true);
		expect(matchesAnnouncementSelectionRules(activeAnn, config.settings!)).toBe(true);

		const disabledAnnConfig = {
			...config,
			settings: { includeAnnouncements: false, includedTags: ['Angebot'] }
		};
		expect(
			service.shouldSyncAnnouncementForConfig(activeAnn, disabledAnnConfig, provider, {
				tagIds: ['t1'],
				tagNames: ['Angebot']
			})
		).toBe(false);
		expect(matchesAnnouncementSelectionRules(activeAnn, disabledAnnConfig.settings!)).toBe(false);
	});

	it('matches client preview selection rules consistently with server filtering', () => {
		const settings = {
			includeSingleEvents: false,
			includeSeriesEvents: true,
			syncSeriesMode: 'series_only',
			includedTags: ['Angebot']
		};

		const matchingSeries = {
			id: 's1',
			isPublic: true,
			status: 'confirmed',
			recurrence: ['RRULE:FREQ=WEEKLY'],
			tags: [{ id: 'uuid-1', name: 'angebot' }]
		};
		const singleEvent = {
			id: 'e1',
			isPublic: true,
			status: 'confirmed',
			tags: [{ id: 'uuid-1', name: 'Angebot' }]
		};

		expect(matchesEventSelectionRules(matchingSeries, settings)).toBe(true);
		expect(matchesEventSelectionRules(singleEvent, settings)).toBe(false);
	});
});
