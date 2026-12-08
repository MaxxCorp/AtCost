import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('$app/env/private', () => ({
	BERLIN_DE_MH_API_URL: 'https://www.berlin.de/land/kalender/admin/index.php',
	ORG_NAME: 'Test Org',
	ORG_WWW: 'https://example.org'
}));

vi.mock('#lib/server/contact-resolution.js', () => ({
	resolveContactForEventId: vi.fn().mockResolvedValue({
		name: 'Jane Doe',
		phone: '030 123456',
		email: 'jane@example.org'
	})
}));

import { BerlinDeMhCalendarProvider } from './berlin-de-mh-calendar';
import type { ExternalEvent, SyncConfig } from '../types';

function makeResponse(
	body: string,
	options: { status?: number; headers?: Record<string, string | string[]> } = {}
): Response {
	const status = options.status ?? 200;
	const headers = new Headers();
	if (options.headers) {
		for (const [k, v] of Object.entries(options.headers)) {
			if (Array.isArray(v)) {
				for (const item of v) headers.append(k, item);
			} else {
				headers.set(k, v);
			}
		}
	}
	if (!headers.has('content-type')) {
		headers.set('content-type', 'text/html; charset=utf-8');
	}
	const res = new Response(status >= 300 && status < 400 ? null : body, { status, headers });
	return res;
}

describe('BerlinDeMhCalendarProvider', () => {
	let provider: BerlinDeMhCalendarProvider;
	const baseConfig: SyncConfig = {
		id: 'cfg-mh-1',
		userId: 'user-1',
		providerId: 'berlin-de-mh-calendar',
		providerType: 'berlin-de-mh-calendar',
		direction: 'push',
		enabled: true,
		credentials: { username: 'SchlossB', password: 'secret' },
		createdAt: new Date(),
		updatedAt: new Date()
	};

	let recordedRequests: Array<{ url: string; method: string; body: string }>;

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-08T10:00:00+01:00'));
		recordedRequests = [];
		provider = new BerlinDeMhCalendarProvider();
		await provider.initialize(baseConfig);
		vi.spyOn(provider as any, 'delay').mockResolvedValue(undefined);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function setupFetchMock(handler?: (url: string, method: string, body: string) => Response | Promise<Response>) {
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input.toString();
			const method = init?.method ?? 'GET';
			const body = typeof init?.body === 'string' ? init.body : '';
			recordedRequests.push({ url, method, body });

			if (handler) {
				return handler(url, method, body);
			}

			if (url.includes('access=login')) {
				return makeResponse('OK logged in', {
					headers: { 'set-cookie': 'bo_landkalender=sess123; path=/' }
				});
			}
			if (url.includes('action=new')) {
				return makeResponse('OK: Neue Veranstaltung Nr. 300999 wurde angelegt.');
			}
			return makeResponse('OK');
		});
		vi.stubGlobal('fetch', fetchMock);
		return fetchMock;
	}

	describe('shouldSyncEvent', () => {
		it('marks supportsNativeRecurrence = true and allows recurring series masters with upcoming occurrences', () => {
			expect(provider.supportsNativeRecurrence).toBe(true);

			expect(
				provider.shouldSyncEvent({
					id: 'master-1',
					isPublic: true,
					status: 'confirmed',
					startDateTime: new Date('2026-12-10T10:00:00+01:00'),
					endDateTime: new Date('2026-12-10T11:00:00+01:00'),
					startTimeZone: 'Europe/Berlin',
					recurrence: ['RRULE:FREQ=WEEKLY']
				})
			).toBe(true);

			// Past-started ongoing series should still sync!
			expect(
				provider.shouldSyncEvent({
					id: 'master-past-start',
					isPublic: true,
					status: 'confirmed',
					startDateTime: new Date('2026-10-01T10:00:00+01:00'),
					endDateTime: new Date('2026-10-01T11:00:00+01:00'),
					startTimeZone: 'Europe/Berlin',
					recurrence: ['RRULE:FREQ=WEEKLY']
				})
			).toBe(true);

			// Ended series should NOT sync
			expect(
				provider.shouldSyncEvent({
					id: 'master-ended',
					isPublic: true,
					status: 'confirmed',
					startDateTime: new Date('2026-10-01T10:00:00+01:00'),
					endDateTime: new Date('2026-10-01T11:00:00+01:00'),
					startTimeZone: 'Europe/Berlin',
					recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3']
				})
			).toBe(false);

			// Series starting > 365 days in the future should NOT sync
			expect(
				provider.shouldSyncEvent({
					id: 'master-far-future',
					isPublic: true,
					status: 'confirmed',
					startDateTime: new Date('2028-01-10T10:00:00+01:00'),
					endDateTime: new Date('2028-01-10T11:00:00+01:00'),
					startTimeZone: 'Europe/Berlin',
					recurrence: ['RRULE:FREQ=WEEKLY']
				})
			).toBe(false);
		});
	});

	describe('pushEvent date & recurrence submissions', () => {
		const baseExternal: ExternalEvent = {
			externalId: '',
			providerId: 'berlin-de-mh-calendar',
			summary: 'Test Event',
			description: 'Event description',
			status: 'confirmed',
			startDateTime: new Date('2026-12-14T14:00:00+01:00'),
			endDateTime: new Date('2026-12-14T16:00:00+01:00'),
			startTimeZone: 'Europe/Berlin',
			endTimeZone: 'Europe/Berlin',
			metadata: {
				eventId: 'evt-1',
				categoryBerlinDotDe: 'Bildung'
			}
		};

		it('pushes a single non-recurring event using Mode 1 (neuer_termin=1)', async () => {
			setupFetchMock();
			const res = await provider.pushEvent(baseExternal);
			expect(res.externalId).toBe('300999');

			const datePosts = recordedRequests.filter((r) => r.method === 'POST' && r.url.includes('edit_action=date'));
			expect(datePosts.map((p) => Object.fromEntries(new URLSearchParams(p.body)))).toEqual([
				{ update_terminmodus: '1' },
				{
					neuer_termin: '1',
					datetag_von: '14.12.2026',
					uhrzeit_von: '14:00',
					uhrzeit_bis_nutzen: '1',
					uhrzeit_bis: '16:00'
				}
			]);
		});

		it('pushes an unbounded weekly series using Mode 3, populates daterefende, triggers process_rules, and removes exdates', async () => {
			setupFetchMock((url) => {
				if (url.includes('access=login')) {
					return makeResponse('OK', { headers: { 'set-cookie': 'bo_landkalender=sess123; path=/' } });
				}
				if (url.includes('action=new')) {
					return makeResponse('OK: Neue Veranstaltung Nr. 300999 wurde angelegt.');
				}
				if (url.includes('process_rules')) {
					return makeResponse(`
						OK: Termine erstellt.
						<tr><td>14.12.2026 (Mo) 14:00 bis 16:00 Uhr</td><td><a href="?remove_termin=501">Termin entfernen</a></td></tr>
						<tr><td>21.12.2026 (Mo) 14:00 bis 16:00 Uhr</td><td><a href="?remove_termin=502">Termin entfernen</a></td></tr>
						<tr><td>28.12.2026 (Mo) 14:00 bis 16:00 Uhr</td><td><a href="?remove_termin=503">Termin entfernen</a></td></tr>
					`);
				}
				return makeResponse('OK');
			});

			const res = await provider.pushEvent({
				...baseExternal,
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
				metadata: {
					...baseExternal.metadata,
					exdates: ['2026-12-21T14:00:00+01:00']
				}
			});
			expect(res.externalId).toBe('300999');

			const datePosts = recordedRequests.filter((r) => r.method === 'POST' && r.url.includes('edit_action=date'));
			expect(datePosts).toHaveLength(3);
			expect(Object.fromEntries(new URLSearchParams(datePosts[0].body))).toEqual({ update_terminmodus: '3' });
			expect(Object.fromEntries(new URLSearchParams(datePosts[1].body))).toEqual({
				neue_terminregel: '1',
				terminregel: '2',
				daterefdatum: '14.12.2026',
				daterefende: '07.12.2027',
				uhrzeit_von: '14:00',
				uhrzeit_bis_nutzen: '1',
				uhrzeit_bis: '16:00'
			});
			expect(datePosts[2].url).toContain('&process_rules');
			expect(datePosts[2].body).toBe('');

			// Exdate removal GET for 21.12.2026 (terminId=502)
			const removeGets = recordedRequests.filter((r) => r.url.includes('remove_termin='));
			expect(removeGets.map((r) => r.url)).toEqual([
				expect.stringContaining('remove_termin=502')
			]);
		});

		it('pushes a bounded multi-weekday weekly series using Mode 4 (weekly_special) and process_rules', async () => {
			setupFetchMock();
			await provider.pushEvent({
				...baseExternal,
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270115T235959Z']
			});

			const datePosts = recordedRequests.filter((r) => r.method === 'POST' && r.url.includes('edit_action=date'));
			expect(datePosts).toHaveLength(3);
			expect(Object.fromEntries(new URLSearchParams(datePosts[0].body))).toEqual({ update_terminmodus: '4' });
			expect(Object.fromEntries(new URLSearchParams(datePosts[1].body))).toEqual({
				neue_terminregel: '1',
				daterefdatum: '14.12.2026',
				daterefende: '15.01.2027',
				'terminregel_spezial[2]': '1',
				'uhrzeit_von_spezial[2]': '14:00',
				uhrzeit_bis_nutzen_spezial_2: '1',
				'uhrzeit_bis_spezial[2]': '16:00',
				'terminregel_spezial[4]': '1',
				'uhrzeit_von_spezial[4]': '14:00',
				uhrzeit_bis_nutzen_spezial_4: '1',
				'uhrzeit_bis_spezial[4]': '16:00',
				'terminregel_spezial[6]': '1',
				'uhrzeit_von_spezial[6]': '14:00',
				uhrzeit_bis_nutzen_spezial_6: '1',
				'uhrzeit_bis_spezial[6]': '16:00'
			});
			expect(datePosts[2].url).toContain('&process_rules');
		});

		it('pushes non-native monthly-by-day series using individual Mode 1 dates on one editId', async () => {
			setupFetchMock();
			await provider.pushEvent({
				...baseExternal,
				startDateTime: new Date('2026-12-15T14:00:00+01:00'),
				endDateTime: new Date('2026-12-15T16:00:00+01:00'),
				recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3']
			});

			const datePosts = recordedRequests.filter((r) => r.method === 'POST' && r.url.includes('edit_action=date'));
			expect(datePosts.map((p) => Object.fromEntries(new URLSearchParams(p.body)))).toEqual([
				{ update_terminmodus: '1' },
				{ neuer_termin: '1', datetag_von: '15.12.2026', uhrzeit_von: '14:00', uhrzeit_bis_nutzen: '1', uhrzeit_bis: '16:00' },
				{ neuer_termin: '1', datetag_von: '15.01.2027', uhrzeit_von: '14:00', uhrzeit_bis_nutzen: '1', uhrzeit_bis: '16:00' },
				{ neuer_termin: '1', datetag_von: '15.02.2027', uhrzeit_von: '14:00', uhrzeit_bis_nutzen: '1', uhrzeit_bis: '16:00' }
			]);
		});
	});

	describe('updateEvent, materialized exceptions, and rate-limit retries', () => {
		it('clears both remove_termin_all=1 and existing remove_terminregel IDs on updateEvent', async () => {
			setupFetchMock((url) => {
				if (url.includes('access=login')) {
					return makeResponse('OK', { headers: { 'set-cookie': 'bo_landkalender=sess123; path=/' } });
				}
				if (url.includes('remove_termin_all=1')) {
					return makeResponse(`
						OK: Alle Termine entfernt.
						<a href="?remove_terminregel=11">Terminregel entfernen</a>
						<a href="?remove_terminregel=12">Terminregel entfernen</a>
					`);
				}
				return makeResponse('OK');
			});

			await provider.updateEvent('300888', {
				externalId: '300888',
				providerId: 'berlin-de-mh-calendar',
				summary: 'Updated Series',
				description: 'Updated description',
				startDateTime: new Date('2026-12-14T10:00:00+01:00'),
				endDateTime: new Date('2026-12-14T11:00:00+01:00'),
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2']
			});

			const clearGets = recordedRequests.filter(
				(r) => r.url.includes('remove_termin_all=1') || r.url.includes('remove_terminregel=')
			);
			expect(clearGets.map((r) => r.url)).toEqual([
				expect.stringContaining('editid=300888&edit_action=date&remove_termin_all=1'),
				expect.stringContaining('editid=300888&edit_action=date&remove_terminregel=11'),
				expect.stringContaining('editid=300888&edit_action=date&remove_terminregel=12')
			]);
		});

		it('detaches original occurrence from master event when pushing a materialized exception', async () => {
			setupFetchMock((url) => {
				if (url.includes('access=login')) {
					return makeResponse('OK', { headers: { 'set-cookie': 'bo_landkalender=sess123; path=/' } });
				}
				if (url.includes('editid=300777&edit_action=date') && !url.includes('remove_termin')) {
					return makeResponse(`
						<tr><td>21.12.2026 (Mo) 10:00 Uhr</td><td><a href="?remove_termin=8801">Termin entfernen</a></td></tr>
						<tr><td>28.12.2026 (Mo) 10:00 Uhr</td><td><a href="?remove_termin=8802">Termin entfernen</a></td></tr>
					`);
				}
				if (url.includes('action=new')) {
					return makeResponse('OK: Neue Veranstaltung Nr. 300999 wurde angelegt.');
				}
				return makeResponse('OK');
			});

			const res = await provider.pushEvent({
				externalId: '',
				providerId: 'berlin-de-mh-calendar',
				summary: 'Special Holiday Edition',
				description: 'Moved to Tuesday',
				startDateTime: new Date('2026-12-22T15:00:00+01:00'),
				endDateTime: new Date('2026-12-22T17:00:00+01:00'),
				startTimeZone: 'Europe/Berlin',
				metadata: {
					isException: true,
					recurringEventId: 'master-uuid',
					masterExternalId: '300777',
					originalStartTime: { dateTime: '2026-12-21T10:00:00+01:00' }
				}
			});

			expect(res.externalId).toBe('300999');
			const detachCalls = recordedRequests.filter(
				(r) => r.url.includes('editid=300777') && r.url.includes('remove_termin=8801')
			);
			expect(detachCalls).toHaveLength(1);
		});

		it('retries authedFetch on HTTP 425 / 429 rate-limit responses', async () => {
			let overviewAttempts = 0;
			setupFetchMock((url) => {
				if (url.includes('access=login')) {
					return makeResponse('OK', { headers: { 'set-cookie': 'bo_landkalender=sess123; path=/' } });
				}
				if (url.includes('action=new')) {
					return makeResponse('OK: Neue Veranstaltung Nr. 300999 wurde angelegt.');
				}
				if (url.includes('edit_action=overview')) {
					overviewAttempts++;
					if (overviewAttempts === 1) return makeResponse('Einen Augenblick bitte', { status: 425 });
					if (overviewAttempts === 2) return makeResponse('Too Many Requests', { status: 429 });
				}
				return makeResponse('OK');
			});

			const res = await provider.pushEvent({
				externalId: '',
				providerId: 'berlin-de-mh-calendar',
				summary: 'Retry Event',
				description: 'Retry description',
				startDateTime: new Date('2026-12-14T14:00:00+01:00'),
				endDateTime: new Date('2026-12-14T15:00:00+01:00'),
				startTimeZone: 'Europe/Berlin'
			});

			expect(res.externalId).toBe('300999');
			expect(overviewAttempts).toBe(3);
		});
	});
});
