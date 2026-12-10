import { defineEnvVars } from '@sveltejs/kit/env';

const optionalEnv = (input: string | undefined) =>
	input?.trim().replace(/^["']|["']$/g, '').trim() ?? '';

export const variables = defineEnvVars({
	DATABASE_URL: { schema: optionalEnv },
	PUBLIC_BASE_URL: { public: true, static: true },
	BETTER_AUTH_SECRET: { schema: optionalEnv },
	PKI_MASTER_KEY_SECRET: { schema: optionalEnv },
	BETTER_AUTH_URL: { schema: (input) => input ?? '' },
	GOOGLE_CLIENT_ID: { schema: (input) => input ?? '' },
	GOOGLE_CLIENT_SECRET: { schema: (input) => input ?? '' },
	MICROSOFT_CLIENT_ID: { schema: (input) => input ?? '' },
	MICROSOFT_CLIENT_SECRET: { schema: (input) => input ?? '' },
	MICROSOFT_TENANT_ID: { schema: (input) => input ?? '' },
	REDIS_URL: { schema: (input) => input ?? '' },
	STRIPE_SECRET_KEY: { schema: (input) => input ?? '' },
	STRIPE_WEBHOOK_SECRET: { schema: (input) => input ?? '' }
});
