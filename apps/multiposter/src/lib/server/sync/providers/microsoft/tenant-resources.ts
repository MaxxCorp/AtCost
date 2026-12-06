export interface MsTenantResourceItem {
	id: string;
	displayName: string;
	emailAddress: string;
	type: 'room' | 'equipment';
}

export interface LocalResourceRow {
	name: string | null;
	type: string;
	allocationCalendars: unknown;
}

export interface DiscoverMsTenantResourcesOptions {
	requestedType: 'room' | 'equipment';
	accessToken: string;
	userAccessToken?: string | null;
	localResources?: LocalResourceRow[];
}

export interface DiscoverMsTenantResourcesResult {
	items: MsTenantResourceItem[];
	lastErrorStatus: number | null;
	lastErrorText: string | null;
}

interface GraphDirectoryUser {
	id?: string;
	displayName?: string;
	mail?: string;
	userPrincipalName?: string;
	accountEnabled?: boolean;
	assignedLicenses?: unknown[];
	userType?: string;
}

const ROOM_NAME_OR_EMAIL_PATTERN = /\b(raum|room|saal|meeting|konferenz)\b/i;
const BHS_ROOM_PATTERN = /^bhs\.\d/i;
const BHS_GARDEN_PATTERN = /bhs\.garten/i;
const SHARED_EMAIL_LOCAL_PATTERN =
	/(^|[._-])(veranstaltung|veranstaltungen|rechnung|rechnungen|buchung|buchungen|info|kontakt|contact|team|service|support|presse|press|office|buero|empfang|verwaltung|vorstand|shared|share|nachbarschaftshilfe|kalender|calendar|event|events)([._-]|$)/i;
const SHARED_DISPLAY_NAME_PATTERN =
	/\b(veranstaltung|veranstaltungen|rechnung|rechnungen|buchung|buchungen|info|kontakt|team|service|support|presse|office|buero|büro|empfang|verwaltung|vorstand|shared|nachbarschaftshilfe|buchungsseite)\b/i;

const BATCH_CHUNK_SIZE = 20;

function parseAllocationCalendars(raw: unknown): Array<{ provider?: string; calendarId?: string; name?: string }> {
	if (typeof raw === 'string') {
		try {
			const parsed = JSON.parse(raw);
			return Array.isArray(parsed) ? parsed : [];
		} catch {
			return [];
		}
	}
	return Array.isArray(raw) ? raw : [];
}

function addLocalResourcesByType(
	localResources: LocalResourceRow[],
	resourceType: 'room' | 'equipment',
	addItem: (item: MsTenantResourceItem) => void
): void {
	for (const lr of localResources) {
		if (lr.type !== resourceType) continue;
		const cals = parseAllocationCalendars(lr.allocationCalendars);
		for (const cal of cals) {
			if (cal?.provider === 'microsoft-calendar' && cal.calendarId && cal.calendarId.includes('@')) {
				const email = cal.calendarId.trim();
				addItem({
					id: email,
					displayName: lr.name || cal.name || email,
					emailAddress: email,
					type: resourceType
				});
			}
		}
	}
}

async function fetchRoomsFromGraph(
	accessToken: string,
	userAccessToken: string | null | undefined,
	addRoom: (item: MsTenantResourceItem) => void
): Promise<{ lastErrorStatus: number | null; lastErrorText: string | null }> {
	let lastErrorStatus: number | null = null;
	let lastErrorText: string | null = null;

	// Attempt 1: Graph Places API (requires Place.Read.All) with @odata.nextLink pagination
	let nextPlacesUrl: string | null = 'https://graph.microsoft.com/v1.0/places/microsoft.graph.room';
	let placesPages = 0;

	while (nextPlacesUrl && placesPages < 10) {
		placesPages++;
		try {
			const roomsResponse: Response = await fetch(nextPlacesUrl, {
				headers: {
					Authorization: `Bearer ${accessToken}`,
					Accept: 'application/json'
				}
			});

			if (roomsResponse.ok) {
				const resJson: any = await roomsResponse.json();
				if (Array.isArray(resJson.value)) {
					for (const r of resJson.value) {
						addRoom({
							id: r.id || r.emailAddress,
							displayName: r.displayName || r.nickname || r.emailAddress,
							emailAddress: r.emailAddress || '',
							type: 'room'
						});
					}
				}
				nextPlacesUrl = resJson['@odata.nextLink'] || null;
			} else {
				lastErrorStatus = roomsResponse.status;
				lastErrorText = await roomsResponse.text();
				console.warn(`[MS Tenant Sync] Places API returned ${roomsResponse.status}: ${lastErrorText}`);
				break;
			}
		} catch (fetchErr) {
			console.warn('[MS Tenant Sync] Places API fetch error:', fetchErr);
			break;
		}
	}

	// Attempt 2: Supplement with findRooms API (sees newly created rooms before Places indexing propagates)
	if (userAccessToken) {
		try {
			const findRoomsResponse = await fetch('https://graph.microsoft.com/v1.0/me/findRooms', {
				headers: {
					Authorization: `Bearer ${userAccessToken}`,
					Accept: 'application/json'
				}
			});

			if (findRoomsResponse.ok) {
				const findJson: any = await findRoomsResponse.json();
				if (Array.isArray(findJson.value)) {
					for (const r of findJson.value) {
						addRoom({
							id: r.address || r.name,
							displayName: r.name || r.address,
							emailAddress: r.address || '',
							type: 'room'
						});
					}
					lastErrorStatus = null;
					lastErrorText = null;
				}
			} else {
				console.warn(
					`[MS Tenant Sync] findRooms API returned ${findRoomsResponse.status}: ${await findRoomsResponse.text()}`
				);
			}
		} catch (findErr) {
			console.warn('[MS Tenant Sync] findRooms API query error:', findErr);
		}
	}

	return { lastErrorStatus, lastErrorText };
}

function isLicensedActiveHumanUser(u: GraphDirectoryUser): boolean {
	return u.accountEnabled === true && Array.isArray(u.assignedLicenses) && u.assignedLicenses.length > 0;
}

function isResourceMailboxProfile(u: GraphDirectoryUser): boolean {
	return u.accountEnabled === false && (!Array.isArray(u.assignedLicenses) || u.assignedLicenses.length === 0);
}

function looksLikeRoomOrSharedMailbox(email: string, displayName: string): boolean {
	const isRoom =
		BHS_ROOM_PATTERN.test(email) ||
		BHS_ROOM_PATTERN.test(displayName) ||
		BHS_GARDEN_PATTERN.test(email) ||
		ROOM_NAME_OR_EMAIL_PATTERN.test(displayName) ||
		ROOM_NAME_OR_EMAIL_PATTERN.test(email);

	if (isRoom) return true;

	return (
		SHARED_EMAIL_LOCAL_PATTERN.test(email) ||
		SHARED_DISPLAY_NAME_PATTERN.test(displayName)
	);
}

async function resolveEquipmentViaMailboxSettings(
	accessToken: string,
	candidates: Array<{ user: GraphDirectoryUser; email: string; displayName: string; id: string }>
): Promise<{
	authorized: boolean;
	equipmentItems: MsTenantResourceItem[];
}> {
	const equipmentItems: MsTenantResourceItem[] = [];
	let sawSuccess = false;
	let sawAuthDenied = false;

	for (let offset = 0; offset < candidates.length; offset += BATCH_CHUNK_SIZE) {
		const chunk = candidates.slice(offset, offset + BATCH_CHUNK_SIZE);
		const batchPayload = {
			requests: chunk.map((candidate, idx) => ({
				id: String(idx),
				method: 'GET',
				url: `/users/${encodeURIComponent(candidate.id)}/mailboxSettings?$select=userPurpose`
			}))
		};

		try {
			const batchResponse = await fetch('https://graph.microsoft.com/v1.0/$batch', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${accessToken}`,
					'Content-Type': 'application/json',
					Accept: 'application/json'
				},
				body: JSON.stringify(batchPayload)
			});

			if (batchResponse.status === 401 || batchResponse.status === 403) {
				sawAuthDenied = true;
				break;
			}

			if (!batchResponse.ok) {
				console.warn(
					`[MS Tenant Sync] Batch mailboxSettings returned ${batchResponse.status}: ${await batchResponse.text()}`
				);
				sawAuthDenied = true;
				break;
			}

			const batchJson: any = await batchResponse.json();
			const responses: any[] = Array.isArray(batchJson?.responses) ? batchJson.responses : [];

			for (const res of responses) {
				const idx = Number(res?.id);
				const candidate = Number.isInteger(idx) ? chunk[idx] : undefined;
				if (!candidate) continue;

				if (res.status === 200 && res.body) {
					sawSuccess = true;
					const purpose = String(res.body.userPurpose || '').toLowerCase();
					if (purpose === 'equipment') {
						equipmentItems.push({
							id: candidate.id,
							displayName: candidate.displayName,
							emailAddress: candidate.email,
							type: 'equipment'
						});
					}
				} else if (res.status === 401 || res.status === 403) {
					sawAuthDenied = true;
				}
			}

			// If every request in the first batch was denied, stop querying further batches
			if (sawAuthDenied && !sawSuccess) {
				break;
			}
		} catch (batchErr) {
			console.warn('[MS Tenant Sync] Batch mailboxSettings error:', batchErr);
			sawAuthDenied = true;
			break;
		}
	}

	const authorized = sawSuccess || !sawAuthDenied;
	return { authorized, equipmentItems };
}

/**
 * Discovers Microsoft 365 tenant booking calendars filtered by resource type ('room' or 'equipment').
 * For 'equipment', uses Exchange `mailboxSettings.userPurpose === 'equipment'` via Graph `$batch`
 * when authorized (`MailboxSettings.Read`), and falls back to filtering out personal users,
 * known rooms, and shared mailbox heuristics otherwise.
 */
export async function discoverMsTenantResources(
	options: DiscoverMsTenantResourcesOptions
): Promise<DiscoverMsTenantResourcesResult> {
	const { requestedType, accessToken, userAccessToken, localResources = [] } = options;
	const itemsMap = new Map<string, MsTenantResourceItem>();
	let lastErrorStatus: number | null = null;
	let lastErrorText: string | null = null;

	const addItem = (item: MsTenantResourceItem) => {
		const key = (item.emailAddress || item.id).toLowerCase().trim();
		if (key && !itemsMap.has(key)) {
			itemsMap.set(key, item);
		}
	};

	if (requestedType === 'room') {
		const roomErr = await fetchRoomsFromGraph(accessToken, userAccessToken, addItem);
		lastErrorStatus = roomErr.lastErrorStatus;
		lastErrorText = roomErr.lastErrorText;
		addLocalResourcesByType(localResources, 'room', addItem);
	} else {
		// Collect known room emails (best-effort) so rooms never appear in the equipment list
		const knownRoomEmails = new Set<string>();
		const collectRoomEmail = (item: MsTenantResourceItem) => {
			const email = (item.emailAddress || '').toLowerCase().trim();
			if (email) knownRoomEmails.add(email);
		};
		await fetchRoomsFromGraph(accessToken, userAccessToken, collectRoomEmail);
		addLocalResourcesByType(localResources, 'room', collectRoomEmail);

		// Fetch Member users with accountEnabled and assignedLicenses so we can exclude personal accounts
		const directoryUsers: GraphDirectoryUser[] = [];
		let nextEquipUrl: string | null =
			"https://graph.microsoft.com/v1.0/users?$filter=userType eq 'Member'&$top=100&$select=id,displayName,mail,userPrincipalName,accountEnabled,assignedLicenses,userType";
		let equipPages = 0;

		while (nextEquipUrl && equipPages < 5) {
			equipPages++;
			try {
				const equipResponse: Response = await fetch(nextEquipUrl, {
					headers: {
						Authorization: `Bearer ${accessToken}`,
						Accept: 'application/json'
					}
				});

				if (equipResponse.ok) {
					const resJson: any = await equipResponse.json();
					if (Array.isArray(resJson.value)) {
						directoryUsers.push(...resJson.value);
					}
					nextEquipUrl = resJson['@odata.nextLink'] || null;
				} else {
					lastErrorStatus = equipResponse.status;
					lastErrorText = await equipResponse.text();
					console.warn(
						`[MS Tenant Sync] Users API for equipment returned ${equipResponse.status}: ${lastErrorText}`
					);
					break;
				}
			} catch (equipErr) {
				console.warn('[MS Tenant Sync] Users API equipment error:', equipErr);
				break;
			}
		}

		// Narrow to non-room candidates, excluding active licensed human accounts
		const candidates = directoryUsers
			.map((u) => {
				const email = (u.mail || u.userPrincipalName || '').trim();
				const displayName = (u.displayName || email || '').trim();
				const id = (u.id || email).trim();
				return { user: u, email, displayName, id };
			})
			.filter((c) => {
				if (!c.email || !c.email.includes('@')) return false;
				if (knownRoomEmails.has(c.email.toLowerCase())) return false;
				if (isLicensedActiveHumanUser(c.user)) return false;
				return true;
			});

		if (candidates.length > 0) {
			const { authorized, equipmentItems } = await resolveEquipmentViaMailboxSettings(
				accessToken,
				candidates
			);

			if (authorized) {
				for (const item of equipmentItems) {
					addItem(item);
				}
			} else {
				// Fallback when MailboxSettings.Read is unavailable: keep disabled/unlicensed resource
				// accounts that do not match room or shared-mailbox naming patterns.
				for (const c of candidates) {
					if (!isResourceMailboxProfile(c.user)) continue;
					if (looksLikeRoomOrSharedMailbox(c.email, c.displayName)) continue;
					addItem({
						id: c.id,
						displayName: c.displayName,
						emailAddress: c.email,
						type: 'equipment'
					});
				}
			}
		}

		addLocalResourcesByType(localResources, 'equipment', addItem);
	}

	const items = Array.from(itemsMap.values()).sort((a, b) =>
		a.displayName.localeCompare(b.displayName)
	);

	return { items, lastErrorStatus, lastErrorText };
}
