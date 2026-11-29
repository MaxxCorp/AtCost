import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
	WpAcCalendarProvider,
	buildAcCalendarApiUrl,
	parseRRuleToAcCalendarRecurrence,
	formatLocalIso,
	parseLocalIsoInTimeZone,
	normalizeOccurrenceKeyUtc,
	mapAcCalendarEventToExternal
} from './wp-ac-calendar';
import type { SyncConfig, ExternalEvent } from '../types';

function makeResponse(body: any, ok = true, status = 200, statusText = 'OK') {
	return {
		ok,
		status,
		statusText,
		json: vi.fn().mockResolvedValue(body),
		text: vi.fn().mockResolvedValue(typeof body === 'string' ? body : JSON.stringify(body))
	} as any;
}

describe('WpAcCalendarProvider helpers', () => {
	describe('buildAcCalendarApiUrl', () => {
		it('builds rest_route URL with trailing slash for root WordPress sites', () => {
			const url = buildAcCalendarApiUrl('https://example.com', '/events/batch');
			expect(url).toBe('https://example.com/?rest_route=%2Fac-calendar%2Fv1%2Fevents%2Fbatch');
		});

		it('preserves trailing slash on subdirectory installs to avoid POST 301 redirects', () => {
			const url = buildAcCalendarApiUrl('https://example.com/blog', '/events', new URLSearchParams({ per_page: '10' }));
			expect(url).toBe('https://example.com/blog/?rest_route=%2Fac-calendar%2Fv1%2Fevents&per_page=10');
		});

		it('supports explicit /wp-json/ac-calendar/v1 base URLs', () => {
			const url = buildAcCalendarApiUrl(
				'https://example.com/wp-json/ac-calendar/v1/',
				'/venues',
				new URLSearchParams({ search: 'Hall' })
			);
			expect(url).toBe('https://example.com/wp-json/ac-calendar/v1/venues?search=Hall');
		});
	});

	describe('parseRRuleToAcCalendarRecurrence', () => {
		it('parses DAILY and WEEKLY RRULEs with INTERVAL, BYDAY, COUNT, UNTIL, WKST, and exdates', () => {
			const weekly = parseRRuleToAcCalendarRecurrence(
				'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=12;WKST=SU',
				['2026-12-25T10:00:00Z']
			);
			expect(weekly).toEqual({
				freq: 'WEEKLY',
				interval: 2,
				byweekday: ['MO', 'FR'],
				count: 12,
				wkst: 'SU',
				exdates: ['2026-12-25T10:00:00Z']
			});

			const dailyUntil = parseRRuleToAcCalendarRecurrence('FREQ=DAILY;UNTIL=20261231T235959Z');
			expect(dailyUntil).toEqual({
				freq: 'DAILY',
				interval: 1,
				until: '2026-12-31T23:59:59Z',
				wkst: 'MO'
			});
		});

		it('parses MONTHLY and YEARLY rules with ordinal BYDAY, BYMONTHDAY, BYMONTH, and BYSETPOS', () => {
			const monthly = parseRRuleToAcCalendarRecurrence('RRULE:FREQ=MONTHLY;BYDAY=2TH,-1FR;BYMONTHDAY=15;BYSETPOS=1,-1');
			expect(monthly).toEqual({
				freq: 'MONTHLY',
				interval: 1,
				byweekday: ['2TH', '-1FR'],
				bymonthday: [15],
				bysetpos: [1, -1],
				wkst: 'MO'
			});

			const yearly = parseRRuleToAcCalendarRecurrence('RRULE:FREQ=YEARLY;BYMONTH=3,9;UNTIL=20280901');
			expect(yearly).toEqual({
				freq: 'YEARLY',
				interval: 1,
				bymonth: [3, 9],
				until: '2028-09-01T23:59:59',
				wkst: 'MO'
			});
		});

		it('returns null for empty or invalid RRULE strings', () => {
			expect(parseRRuleToAcCalendarRecurrence('')).toBeNull();
			expect(parseRRuleToAcCalendarRecurrence(null)).toBeNull();
			expect(parseRRuleToAcCalendarRecurrence('RRULE:FREQ=HOURLY')).toBeNull();
		});
	});

	describe('date/time formatting & normalization', () => {
		it('formats local ISO in target timezone and round-trips back to UTC Date', () => {
			const utcDate = new Date('2026-07-15T12:30:00Z'); // Berlin CEST is UTC+2 -> 14:30
			const local = formatLocalIso(utcDate, 'Europe/Berlin');
			expect(local).toBe('2026-07-15T14:30:00');

			const parsed = parseLocalIsoInTimeZone(local, 'Europe/Berlin');
			expect(parsed?.toISOString()).toBe('2026-07-15T12:30:00.000Z');
		});

		it('normalizes occurrence keys to YYYY-MM-DDTHH:mm:ssZ', () => {
			expect(normalizeOccurrenceKeyUtc('2026-11-29T10:00:00.000Z')).toBe('2026-11-29T10:00:00Z');
			expect(normalizeOccurrenceKeyUtc('invalid')).toBeNull();
		});
	});

	describe('mapAcCalendarEventToExternal', () => {
		it('maps event, recurrence, venues, organizer, tags, and external_id for echo prevention', () => {
			const ext = mapAcCalendarEventToExternal({
				id: 42,
				external_id: 'uuid-app-1',
				title: 'Community Choir',
				description: '<p>Sing with us</p>',
				permalink: 'https://example.com/events/community-choir',
				start_datetime: '2026-12-01T18:00:00',
				end_datetime: '2026-12-01T19:30:00',
				timezone: 'Europe/Berlin',
				all_day: false,
				status: 'scheduled',
				price_label: '5 EUR',
				featured_image_url: 'https://cdn.example.com/choir.jpg',
				rrule: 'FREQ=WEEKLY;BYDAY=TU',
				venues: [{ id: 7, name: 'Main Hall', address_line1: 'Hauptstr. 1', city: 'Berlin', postal_code: '12683' }],
				organizers: [{ id: 9, name: 'Jane Doe', email: 'jane@example.org', phone: '12345' }],
				tags: [{ id: 3, name: 'Music' }],
				updated_at: '2026-11-29 09:00:00'
			});

			expect(ext.externalId).toBe('42');
			expect(ext.summary).toBe('Community Choir');
			expect(ext.status).toBe('confirmed');
			expect(ext.isAllDay).toBe(false);
			expect(ext.startDateTime?.toISOString()).toBe('2026-12-01T17:00:00.000Z');
			expect(ext.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU']);
			expect(ext.venue?.name).toBe('Main Hall');
			expect(ext.venues).toHaveLength(1);
			expect(ext.organizer?.email).toBe('jane@example.org');
			expect(ext.tags).toEqual([{ id: '3', name: 'Music' }]);
			expect(ext.image?.url).toBe('https://cdn.example.com/choir.jpg');
			expect(ext.ticketPrice).toBe('5 EUR');
			expect(ext.metadata?.app_event_id).toBe('uuid-app-1');
			expect(ext.updatedAt?.toISOString()).toBe('2026-11-29T09:00:00.000Z');
		});
	});
});

describe('WpAcCalendarProvider', () => {
	let provider: WpAcCalendarProvider;
	const baseConfig: SyncConfig = {
		id: 'cfg-ac-1',
		userId: 'usr-1',
		providerId: 'ac-cal-wp',
		providerType: 'wp-ac-calendar',
		direction: 'bidirectional',
		enabled: true,
		credentials: {
			apiKey: 'ac_live_secret_token'
		},
		settings: {
			baseUrl: 'https://wp.example.com',
			defaultCategory: 'Workshops',
			highlightTag: 'Highlight',
			highlightBadge: 'Featured'
		},
		createdAt: new Date(),
		updatedAt: new Date()
	};

	beforeEach(() => {
		vi.clearAllMocks();
		provider = new WpAcCalendarProvider();
	});

	describe('initialize', () => {
		it('supports API key auth, Basic auth, and pull-only without write credentials', async () => {
			await expect(provider.initialize(baseConfig)).resolves.toBeUndefined();

			await expect(
				provider.initialize({
					...baseConfig,
					credentials: { username: 'admin', applicationPassword: 'pw' }
				})
			).resolves.toBeUndefined();

			await expect(
				provider.initialize({
					...baseConfig,
					direction: 'pull',
					credentials: {}
				})
			).resolves.toBeUndefined();

			await expect(
				provider.initialize({
					...baseConfig,
					direction: 'push',
					credentials: {}
				})
			).rejects.toThrow(/API Key or WordPress Username/);

			await expect(
				provider.initialize({
					...baseConfig,
					settings: {}
				})
			).rejects.toThrow(/baseUrl/);
		});
	});

	describe('validateConnection', () => {
		it('validates write credentials via POST /events/batch with empty events array', async () => {
			await provider.initialize(baseConfig);
			const mockFetch = vi.fn().mockResolvedValue(makeResponse({ created: 0, updated: 0, errors: [], items: [] }));
			global.fetch = mockFetch;

			const ok = await provider.validateConnection();
			expect(ok).toBe(true);
			expect(mockFetch).toHaveBeenCalledTimes(1);
			const [url, init] = mockFetch.mock.calls[0];
			expect(decodeURIComponent(url)).toContain('rest_route=/ac-calendar/v1/events/batch');
			expect(init.method).toBe('POST');
			expect(init.headers['X-AC-API-Key']).toBe('ac_live_secret_token');
			expect(JSON.parse(init.body)).toEqual({ events: [] });
		});

		it('uses Basic Auth when username and applicationPassword are configured', async () => {
			await provider.initialize({
				...baseConfig,
				credentials: { username: 'editor', applicationPassword: 'app pw' }
			});
			const mockFetch = vi.fn().mockResolvedValue(makeResponse({ created: 0, updated: 0, errors: [], items: [] }));
			global.fetch = mockFetch;

			expect(await provider.validateConnection()).toBe(true);
			const [, init] = mockFetch.mock.calls[0];
			expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('editor:app pw').toString('base64')}`);
		});

		it('uses GET /events?per_page=1 for pull-only without write auth and returns false on 401', async () => {
			await provider.initialize({
				...baseConfig,
				direction: 'pull',
				credentials: {}
			});
			const mockFetch = vi.fn().mockResolvedValue(makeResponse({ items: [], meta: { total: 0 } }));
			global.fetch = mockFetch;

			expect(await provider.validateConnection()).toBe(true);
			expect(decodeURIComponent(mockFetch.mock.calls[0][0])).toContain('/ac-calendar/v1/events');

			await provider.initialize(baseConfig);
			global.fetch = vi.fn().mockResolvedValue(makeResponse({ message: 'Forbidden' }, false, 403, 'Forbidden'));
			expect(await provider.validateConnection()).toBe(false);
		});
	});

	describe('pushEvent', () => {
		it('resolves venues, organizer, tags, categories and pushes idempotently via POST /events/batch', async () => {
			await provider.initialize(baseConfig);

			const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
				const decoded = decodeURIComponent(url);
				const method = init?.method || 'GET';

				if (decoded.includes('/venues') && method === 'GET') {
					return makeResponse({ items: [{ id: 11, name: 'Main Hall' }], meta: { total: 1 } });
				}
				if (decoded.includes('/venues') && method === 'POST') {
					return makeResponse({ id: 12, name: 'Annex' }, true, 201);
				}
				if (decoded.includes('/organizers') && method === 'GET') {
					return makeResponse({ items: [], meta: { total: 0 } });
				}
				if (decoded.includes('/organizers') && method === 'POST') {
					return makeResponse({ id: 21, name: 'Jane Doe' }, true, 201);
				}
				if (decoded.includes('/tags') && method === 'GET') {
					return makeResponse([{ id: 31, name: 'Highlight' }]);
				}
				if (decoded.includes('/tags') && method === 'POST') {
					return makeResponse({ id: 32, name: 'Music' }, true, 201);
				}
				if (decoded.includes('/categories') && method === 'GET') {
					return makeResponse([{ id: 41, name: 'Workshops' }]);
				}
				if (decoded.includes('/events/batch') && method === 'POST') {
					return makeResponse({
						created: 1,
						updated: 0,
						errors: [],
						items: [{ id: 501, updated_at: '2026-11-29 10:00:00' }]
					});
				}
				throw new Error(`Unexpected fetch: ${method} ${decoded}`);
			});
			global.fetch = mockFetch as unknown as typeof fetch;

			const event: ExternalEvent = {
				externalId: '',
				providerId: 'wp-ac-calendar',
				summary: 'Jazz Workshop',
				status: 'confirmed',
				description: '<p>Bring an instrument.</p>',
				startDateTime: new Date('2026-12-10T17:00:00Z'),
				startTimeZone: 'Europe/Berlin',
				endDateTime: new Date('2026-12-10T19:00:00Z'),
				endTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TH'],
				venues: [
					{ id: 'loc-1', name: 'Main Hall' },
					{ id: 'loc-2', name: 'Annex', city: 'Berlin' }
				],
				organizer: { name: 'Jane Doe', email: 'jane@example.org' },
				tags: [
					{ id: 't-1', name: 'Highlight' },
					{ id: 't-2', name: 'Music' },
					{ id: 't-3', name: 'InternalOnly', visibility: 'internal' } as any
				],
				image: { url: 'https://cdn.example.com/jazz.jpg' },
				ticketPrice: '10 EUR',
				signUp: {
					mode: 'recommended',
					signUpUrl: 'https://atcost.example.org/events/evt-100/view?signup=true'
				},
				metadata: {
					eventId: 'evt-100',
					app_event_id: 'evt-100',
					exdates: ['2026-12-24T17:00:00Z']
				}
			};

			const res = await provider.pushEvent(event);
			expect(res).toEqual({
				externalId: '501',
				etag: '2026-11-29 10:00:00'
			});

			const batchCall = mockFetch.mock.calls.find(([u]) => decodeURIComponent(u).includes('/events/batch'));
			expect(batchCall).toBeDefined();
			const batchBody = JSON.parse((batchCall![1] as RequestInit).body as string);
			const sent = batchBody.events[0];

			expect(sent.external_id).toBe('evt-100');
			expect(sent.title).toBe('Jazz Workshop');
			expect(sent.start_datetime).toBe('2026-12-10T18:00:00');
			expect(sent.end_datetime).toBe('2026-12-10T20:00:00');
			expect(sent.timezone).toBe('Europe/Berlin');
			expect(sent.venue_ids).toEqual([11, 12]);
			expect(sent.organizers).toEqual([{ id: 21, role: 'Organizer' }]);
			expect(sent.tag_ids).toEqual([31, 32]);
			expect(sent.category_ids).toEqual([41]);
			expect(sent.highlighted).toBe(true);
			expect(sent.highlight_badge).toBe('Featured');
			expect(sent.featured_image_url).toBe('https://cdn.example.com/jazz.jpg');
			expect(sent.ticket_url).toBe('https://atcost.example.org/events/evt-100/view?signup=true');
			expect(sent.price_label).toBe('10 EUR');
			expect(sent.description).toContain('Anmeldung');
			expect(sent.recurrence).toEqual({
				freq: 'WEEKLY',
				interval: 1,
				wkst: 'MO',
				byweekday: ['TH'],
				exdates: ['2026-12-24T17:00:00Z']
			});
		});

		it('falls back to POST /events when no external_id is present and omits unknown prices', async () => {
			await provider.initialize({
				...baseConfig,
				settings: { baseUrl: 'https://wp.example.com' }
			});

			const mockFetch = vi.fn().mockResolvedValue(makeResponse({ id: 77, updated_at: '2026-11-29 11:00:00' }, true, 201));
			global.fetch = mockFetch;

			const res = await provider.pushEvent({
				externalId: '',
				providerId: 'wp-ac-calendar',
				summary: 'All Day Fair',
				isAllDay: true,
				startDateTime: new Date('2026-12-15T00:00:00Z'),
				startTimeZone: 'UTC',
				ticketPrice: 'unbekannt',
				ticketPriceUnknown: true
			});

			expect(res.externalId).toBe('77');
			const [url, init] = mockFetch.mock.calls[0];
			expect(decodeURIComponent(url)).toMatch(/\/ac-calendar\/v1\/events$/);
			const body = JSON.parse(init.body);
			expect(body.all_day).toBe(true);
			expect(body.start_datetime).toBe('2026-12-15T00:00:00');
			expect(body.end_datetime).toBe('2026-12-15T23:59:59');
			expect(body.price_label).toBe('');
		});
	});

	describe('recurrence exceptions', () => {
		it('creates, updates, and deletes occurrence exceptions on /events/:id/exceptions', async () => {
			await provider.initialize(baseConfig);
			const mockFetch = vi.fn().mockResolvedValue(makeResponse({ id: 9, updated_at: '2026-11-29 12:00:00' }));
			global.fetch = mockFetch;

			const pushRes = await provider.pushEvent({
				externalId: '',
				providerId: 'wp-ac-calendar',
				summary: 'Rescheduled Session',
				status: 'confirmed',
				startDateTime: new Date('2026-12-17T18:00:00Z'),
				endDateTime: new Date('2026-12-17T19:00:00Z'),
				startTimeZone: 'UTC',
				metadata: {
					isException: true,
					recurringEventId: 'master-uuid',
					masterExternalId: '501',
					originalStartTime: { dateTime: '2026-12-17T17:00:00.000Z' }
				}
			});

			expect(pushRes.externalId).toBe('exception:501:2026-12-17T17:00:00Z');
			expect(decodeURIComponent(mockFetch.mock.calls[0][0])).toContain('/ac-calendar/v1/events/501/exceptions');
			const postBody = JSON.parse(mockFetch.mock.calls[0][1].body);
			expect(postBody.exception_type).toBe('modified');
			expect(postBody.occurrence_key).toBe('2026-12-17T17:00:00Z');
			expect(postBody.overrides.title).toBe('Rescheduled Session');

			await provider.updateEvent('exception:501:2026-12-17T17:00:00Z', {
				externalId: 'exception:501:2026-12-17T17:00:00Z',
				providerId: 'wp-ac-calendar',
				summary: 'Cancelled Session',
				status: 'cancelled'
			});
			expect(decodeURIComponent(decodeURIComponent(mockFetch.mock.calls[1][0]))).toContain(
				'/ac-calendar/v1/events/501/exceptions/2026-12-17T17:00:00Z'
			);
			expect(mockFetch.mock.calls[1][1].method).toBe('PUT');
			expect(JSON.parse(mockFetch.mock.calls[1][1].body).exception_type).toBe('cancelled');

			await provider.deleteEvent('exception:501:2026-12-17T17:00:00Z');
			expect(decodeURIComponent(decodeURIComponent(mockFetch.mock.calls[2][0]))).toContain(
				'/ac-calendar/v1/events/501/exceptions/2026-12-17T17:00:00Z'
			);
			expect(mockFetch.mock.calls[2][1].method).toBe('DELETE');
		});
	});

	describe('updateEvent and deleteEvent', () => {
		it('calls PUT /events/:id and surfaces 404 errors for SyncService recovery', async () => {
			await provider.initialize({ ...baseConfig, settings: { baseUrl: 'https://wp.example.com' } });

			global.fetch = vi.fn().mockResolvedValue(makeResponse({ id: 501, updated_at: '2026-11-29 13:00:00' }));
			const upd = await provider.updateEvent('501', {
				externalId: '501',
				providerId: 'wp-ac-calendar',
				summary: 'Updated Title',
				startDateTime: new Date('2026-12-10T17:00:00Z'),
				endDateTime: new Date('2026-12-10T18:00:00Z')
			});
			expect(upd.etag).toBe('2026-11-29 13:00:00');

			global.fetch = vi.fn().mockResolvedValue(makeResponse({ message: 'Event not found' }, false, 404, 'Not Found'));
			await expect(
				provider.updateEvent('999', {
					externalId: '999',
					providerId: 'wp-ac-calendar',
					summary: 'Missing'
				})
			).rejects.toThrow(/404/);
		});

		it('handles 404 gracefully on deleteEvent and throws on 500', async () => {
			await provider.initialize(baseConfig);

			global.fetch = vi.fn().mockResolvedValue(makeResponse({ message: 'Not found' }, false, 404, 'Not Found'));
			await expect(provider.deleteEvent('501')).resolves.toBeUndefined();

			global.fetch = vi.fn().mockResolvedValue(makeResponse('Server Error', false, 500, 'Internal Server Error'));
			await expect(provider.deleteEvent('501')).rejects.toThrow(/500/);
		});
	});

	describe('pullEvents', () => {
		it('paginates through GET /events and filters by syncToken', async () => {
			await provider.initialize(baseConfig);

			const mockFetch = vi.fn(async (url: string) => {
				if (new URL(url).searchParams.get('page') === '1') {
					return makeResponse({
						items: [
							{
								id: 1,
								title: 'Old Event',
								start_datetime: '2026-11-01T10:00:00',
								end_datetime: '2026-11-01T11:00:00',
								timezone: 'UTC',
								updated_at: '2026-11-01 10:00:00'
							},
							{
								id: 2,
								title: 'Fresh Event Page 1',
								start_datetime: '2026-12-01T10:00:00',
								end_datetime: '2026-12-01T11:00:00',
								timezone: 'UTC',
								updated_at: '2026-11-28 10:00:00'
							}
						],
						meta: { total: 3, total_pages: 2, page: 1, per_page: 100 }
					});
				}
				return makeResponse({
					items: [
						{
							id: 3,
							external_id: 'app-3',
							title: 'Fresh Event Page 2',
							start_datetime: '2026-12-02T10:00:00',
							end_datetime: '2026-12-02T11:00:00',
							timezone: 'UTC',
							updated_at: '2026-11-29 10:00:00'
						}
					],
					meta: { total: 3, total_pages: 2, page: 2, per_page: 100 }
				});
			});
			global.fetch = mockFetch as unknown as typeof fetch;

			const res = await provider.pullEvents('2026-11-20T00:00:00Z');
			expect(mockFetch).toHaveBeenCalledTimes(2);
			expect(res.events).toHaveLength(2);
			expect(res.events.map((e) => e.summary)).toEqual(['Fresh Event Page 1', 'Fresh Event Page 2']);
			expect(res.events[1].metadata?.app_event_id).toBe('app-3');
			expect(res.nextSyncToken).toBeDefined();
		});
	});
});
