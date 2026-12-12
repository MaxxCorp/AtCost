import { command } from '$app/server';
import { getAuthenticatedUser, ensureAccess } from '#lib/server/authorization.js';
import { testMicrosoftTargetSchema, testWpAcCalendarTargetSchema, testHilfsangeboteTargetSchema } from '#lib/validations/synchronizations.js';
import { MicrosoftGraphClient } from '#lib/server/sync/providers/microsoft/index.js';
import { WpAcCalendarProvider } from '#lib/server/sync/providers/wp-ac-calendar.js';
import { HilfsangeboteDeProvider } from '#lib/server/sync/providers/hilfsangebote-de.js';

/**
 * Command: Test target access and connection to Microsoft 365
 */
export const testMicrosoftTarget = command(testMicrosoftTargetSchema, async (input) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations', 'use');

	const client = new MicrosoftGraphClient();
	await client.initialize({
		userId: user?.id,
		authMode: input.authMode,
		mailboxEmail: input.mailboxEmail,
		calendarId: input.calendarId,
		folderId: input.folderId
	});

	if (input.type === 'calendar') {
		return await client.testCalendarTarget(input.mailboxEmail, input.calendarId);
	}

	if (input.type === 'contacts') {
		return await client.testContactsTarget(input.mailboxEmail, input.folderId);
	}

	if (input.type === 'resources') {
		return await client.testResourcesTarget();
	}

	return {
		success: false,
		target: 'Unknown',
		authModeUsed: 'user' as const,
		mailbox: input.mailboxEmail || 'primary',
		message: `Unsupported target type: ${input.type}`
	};
});

/**
 * Command: Test connection and credentials against a WordPress AC Calendar plugin site
 */
export const testWpAcCalendarTarget = command(testWpAcCalendarTargetSchema, async (input) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations', 'use');

	try {
		const provider = new WpAcCalendarProvider();
		await provider.initialize({
			id: 'test-wp-ac-calendar',
			userId: user.id,
			providerId: 'wp-ac-calendar',
			providerType: 'wp-ac-calendar',
			direction: input.direction || 'push',
			enabled: true,
			credentials: {
				apiKey: input.apiKey || undefined,
				username: input.username || undefined,
				applicationPassword: input.applicationPassword || undefined
			},
			settings: {
				baseUrl: input.baseUrl
			},
			createdAt: new Date(),
			updatedAt: new Date()
		});

		const ok = await provider.validateConnection();
		if (ok) {
			return {
				success: true,
				message: 'Connected to WP AC Calendar successfully.'
			};
		}

		return {
			success: false,
			message: 'Could not authenticate or reach the AC Calendar REST API at this URL.'
		};
	} catch (error: any) {
		return {
			success: false,
			message: error?.message || 'Connection test failed.'
		};
	}
});

/**
 * Command: Test HTTP Basic Auth credentials and load available Anbieter options from hilfsangebote.de
 */
export const testHilfsangeboteTarget = command(testHilfsangeboteTargetSchema, async (input) => {
	const user = getAuthenticatedUser();
	ensureAccess(user, 'synchronizations', 'use');

	try {
		const provider = new HilfsangeboteDeProvider();
		await provider.initialize({
			id: 'test-hilfsangebote-de',
			userId: user.id,
			providerId: 'hilfsangebote-de',
			providerType: 'hilfsangebote-de',
			direction: 'push',
			enabled: true,
			credentials: {
				username: input.username,
				password: input.password
			},
			settings: {
				baseUrl: input.baseUrl?.trim() || 'https://www.hilfsangebote.de/ha_admin'
			},
			createdAt: new Date(),
			updatedAt: new Date()
		});

		const anbieterOptions = await provider.listAnbieter();
		if (anbieterOptions.length > 0) {
			return {
				success: true,
				message: `Connected to hilfsangebote.de (${anbieterOptions.length} providers loaded).`,
				anbieterOptions
			};
		}

		const ok = await provider.validateConnection();
		return {
			success: ok,
			message: ok ? 'Connected to hilfsangebote.de.' : 'Could not authenticate or load the offer form at this URL.',
			anbieterOptions: []
		};
	} catch (error: any) {
		return {
			success: false,
			message: error?.message || 'Connection test failed.',
			anbieterOptions: []
		};
	}
});
