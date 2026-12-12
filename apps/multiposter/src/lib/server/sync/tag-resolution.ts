import { db, tag as tagTable, sql } from '@ac/db';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ensures any non-UUID tag names in `includedTags` or `excludedTags` exist in the `tag` table
 * (looking up case-insensitively first and creating an internal tag if missing) and resolves
 * them to canonical tag UUIDs.
 */
export async function resolveAndEnsureSyncTagFilters(
	settings: Record<string, any> | null | undefined,
	userId: string
): Promise<{ createdNewTag: boolean }> {
	if (!settings || typeof settings !== 'object') {
		return { createdNewTag: false };
	}

	let createdNewTag = false;

	for (const key of ['includedTags', 'excludedTags'] as const) {
		const raw = settings[key];
		if (!Array.isArray(raw) || raw.length === 0) continue;

		const resolved: string[] = [];
		for (const entry of raw) {
			const trimmed = String(entry || '').trim();
			if (!trimmed) continue;

			if (UUID_REGEX.test(trimmed)) {
				if (!resolved.includes(trimmed)) resolved.push(trimmed);
				continue;
			}

			const existing = await db
				.select({ id: tagTable.id })
				.from(tagTable)
				.where(sql`lower(${tagTable.name}) = lower(${trimmed})`)
				.limit(1);

			if (existing[0]?.id) {
				if (!resolved.includes(existing[0].id)) resolved.push(existing[0].id);
			} else {
				const [inserted] = await db
					.insert(tagTable)
					.values({
						userId,
						name: trimmed,
						visibility: 'internal'
					})
					.returning({ id: tagTable.id });
				if (inserted?.id) {
					createdNewTag = true;
					if (!resolved.includes(inserted.id)) resolved.push(inserted.id);
				} else if (!resolved.includes(trimmed)) {
					resolved.push(trimmed);
				}
			}
		}

		settings[key] = resolved;
	}

	return { createdNewTag };
}
