import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { discoverMsTenantResources } from './tenant-resources';

describe('discoverMsTenantResources', () => {
	const mockFetch = vi.fn();

	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal('fetch', mockFetch);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('discovers rooms from Places API, findRooms, and local DB without duplicates', async () => {
		mockFetch.mockImplementation(async (url: string) => {
			if (url === 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room') {
				return new Response(
					JSON.stringify({
						value: [
							{ id: 'room-1', displayName: 'Saal A', emailAddress: 'saal-a@example.org' }
						]
					}),
					{ status: 200 }
				);
			}
			if (url === 'https://graph.microsoft.com/v1.0/me/findRooms') {
				return new Response(
					JSON.stringify({
						value: [
							{ name: 'Saal A', address: 'saal-a@example.org' },
							{ name: 'Raum B', address: 'raum-b@example.org' }
						]
					}),
					{ status: 200 }
				);
			}
			return new Response('Not found', { status: 404 });
		});

		const result = await discoverMsTenantResources({
			requestedType: 'room',
			accessToken: 'app-token',
			userAccessToken: 'user-token',
			localResources: [
				{
					name: 'Local Room C',
					type: 'room',
					allocationCalendars: [{ provider: 'microsoft-calendar', calendarId: 'room-c@example.org' }]
				},
				{
					name: 'Local Beamer',
					type: 'equipment',
					allocationCalendars: [{ provider: 'microsoft-calendar', calendarId: 'beamer@example.org' }]
				}
			]
		});

		expect(result.lastErrorStatus).toBeNull();
		expect(result.items).toEqual([
			{ id: 'room-c@example.org', displayName: 'Local Room C', emailAddress: 'room-c@example.org', type: 'room' },
			{ id: 'raum-b@example.org', displayName: 'Raum B', emailAddress: 'raum-b@example.org', type: 'room' },
			{ id: 'room-1', displayName: 'Saal A', emailAddress: 'saal-a@example.org', type: 'room' }
		]);
	});

	it('filters equipment strictly by mailboxSettings.userPurpose === "equipment" via Graph $batch', async () => {
		mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
			if (url === 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room') {
				return new Response(
					JSON.stringify({
						value: [{ id: 'room-1', displayName: 'Konferenzraum', emailAddress: 'konferenz@example.org' }]
					}),
					{ status: 200 }
				);
			}
			if (url.startsWith('https://graph.microsoft.com/v1.0/users?')) {
				return new Response(
					JSON.stringify({
						value: [
							// Active licensed human user -> skipped before $batch
							{
								id: 'u-alice',
								displayName: 'Alice',
								mail: 'alice@example.org',
								accountEnabled: true,
								assignedLicenses: [{ skuId: 'sku-1' }],
								userType: 'Member'
							},
							// Known room -> skipped before $batch
							{
								id: 'u-room',
								displayName: 'Konferenzraum',
								mail: 'konferenz@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							},
							// Shared mailbox
							{
								id: 'u-shared',
								displayName: 'Veranstaltungen',
								mail: 'veranstaltungen@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							},
							// Equipment mailbox
							{
								id: 'u-equip',
								displayName: 'Beamer 1',
								mail: 'beamer1@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							},
							// Equipment mailbox even if licensed/enabled
							{
								id: 'u-equip-2',
								displayName: 'Lastenrad',
								mail: 'lastenrad@example.org',
								accountEnabled: false,
								assignedLicenses: [{ skuId: 'sku-res' }],
								userType: 'Member'
							}
						]
					}),
					{ status: 200 }
				);
			}
			if (url === 'https://graph.microsoft.com/v1.0/$batch') {
				const body = JSON.parse(String(init?.body || '{}'));
				const requests = body.requests as Array<{ id: string; url: string }>;
				// Verify licensed active human user and known room were excluded before batching
				expect(requests.map((r) => r.url)).toEqual([
					'/users/u-shared/mailboxSettings?$select=userPurpose',
					'/users/u-equip/mailboxSettings?$select=userPurpose',
					'/users/u-equip-2/mailboxSettings?$select=userPurpose'
				]);

				return new Response(
					JSON.stringify({
						responses: [
							{ id: '0', status: 200, body: { userPurpose: 'shared' } },
							{ id: '1', status: 200, body: { userPurpose: 'equipment' } },
							{ id: '2', status: 200, body: { userPurpose: 'equipment' } }
						]
					}),
					{ status: 200 }
				);
			}
			return new Response('Not found', { status: 404 });
		});

		const result = await discoverMsTenantResources({
			requestedType: 'equipment',
			accessToken: 'app-token',
			localResources: [
				{
					name: 'Local Kamera',
					type: 'equipment',
					allocationCalendars: [{ provider: 'microsoft-calendar', calendarId: 'kamera@example.org' }]
				}
			]
		});

		expect(result.lastErrorStatus).toBeNull();
		expect(result.items).toEqual([
			{ id: 'u-equip', displayName: 'Beamer 1', emailAddress: 'beamer1@example.org', type: 'equipment' },
			{ id: 'u-equip-2', displayName: 'Lastenrad', emailAddress: 'lastenrad@example.org', type: 'equipment' },
			{ id: 'kamera@example.org', displayName: 'Local Kamera', emailAddress: 'kamera@example.org', type: 'equipment' }
		]);
	});

	it('chunks more than 20 candidates across multiple Graph $batch calls', async () => {
		const users = Array.from({ length: 25 }, (_, i) => ({
			id: `u-${i}`,
			displayName: `Device ${i}`,
			mail: `device-${i}@example.org`,
			accountEnabled: false,
			assignedLicenses: [],
			userType: 'Member'
		}));

		const batchSizes: number[] = [];

		mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
			if (url === 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room') {
				return new Response(JSON.stringify({ value: [] }), { status: 200 });
			}
			if (url.startsWith('https://graph.microsoft.com/v1.0/users?')) {
				return new Response(JSON.stringify({ value: users }), { status: 200 });
			}
			if (url === 'https://graph.microsoft.com/v1.0/$batch') {
				const body = JSON.parse(String(init?.body || '{}'));
				const requests = body.requests as Array<{ id: string; url: string }>;
				batchSizes.push(requests.length);
				return new Response(
					JSON.stringify({
						responses: requests.map((req) => ({
							id: req.id,
							status: 200,
							body: {
								userPurpose: req.url.includes('u-24') ? 'equipment' : 'shared'
							}
						}))
					}),
					{ status: 200 }
				);
			}
			return new Response('Not found', { status: 404 });
		});

		const result = await discoverMsTenantResources({
			requestedType: 'equipment',
			accessToken: 'app-token'
		});

		expect(batchSizes).toEqual([20, 5]);
		expect(result.items).toEqual([
			{ id: 'u-24', displayName: 'Device 24', emailAddress: 'device-24@example.org', type: 'equipment' }
		]);
	});

	it('falls back to excluding personal, room, and shared mailboxes when MailboxSettings.Read is denied (403)', async () => {
		mockFetch.mockImplementation(async (url: string) => {
			if (url === 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room') {
				return new Response(
					JSON.stringify({
						value: [{ id: 'room-1', displayName: 'Großer Saal', emailAddress: 'saal@example.org' }]
					}),
					{ status: 200 }
				);
			}
			if (url.startsWith('https://graph.microsoft.com/v1.0/users?')) {
				return new Response(
					JSON.stringify({
						value: [
							{
								id: 'u-person',
								displayName: 'Bob Smith',
								mail: 'bob@example.org',
								accountEnabled: true,
								assignedLicenses: [{ skuId: 'sku-1' }],
								userType: 'Member'
							},
							{
								id: 'u-unlicensed-person',
								displayName: 'Temp Staff',
								mail: 'temp@example.org',
								accountEnabled: true,
								assignedLicenses: [],
								userType: 'Member'
							},
							{
								id: 'u-room',
								displayName: 'Großer Saal',
								mail: 'saal@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							},
							{
								id: 'u-shared',
								displayName: 'Info Mailbox',
								mail: 'info@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							},
							{
								id: 'u-equip',
								displayName: 'Soundanlage',
								mail: 'soundanlage@example.org',
								accountEnabled: false,
								assignedLicenses: [],
								userType: 'Member'
							}
						]
					}),
					{ status: 200 }
				);
			}
			if (url === 'https://graph.microsoft.com/v1.0/$batch') {
				return new Response(
					JSON.stringify({
						responses: [
							{ id: '0', status: 403, body: { error: { code: 'Authorization_RequestDenied' } } }
						]
					}),
					{ status: 200 }
				);
			}
			return new Response('Not found', { status: 404 });
		});

		const result = await discoverMsTenantResources({
			requestedType: 'equipment',
			accessToken: 'app-token'
		});

		expect(result.lastErrorStatus).toBeNull();
		expect(result.items).toEqual([
			{ id: 'u-equip', displayName: 'Soundanlage', emailAddress: 'soundanlage@example.org', type: 'equipment' }
		]);
	});

	it('returns error status when /users fails with 403 and no items were found', async () => {
		mockFetch.mockImplementation(async (url: string) => {
			if (url === 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room') {
				return new Response('Forbidden', { status: 403 });
			}
			if (url.startsWith('https://graph.microsoft.com/v1.0/users?')) {
				return new Response('Forbidden', { status: 403 });
			}
			return new Response('Not found', { status: 404 });
		});

		const result = await discoverMsTenantResources({
			requestedType: 'equipment',
			accessToken: 'app-token'
		});

		expect(result.items).toEqual([]);
		expect(result.lastErrorStatus).toBe(403);
	});
});
