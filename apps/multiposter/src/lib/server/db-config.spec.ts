import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';

const mockPrivateEnv = vi.hoisted(() => ({
	DATABASE_URL: 'postgres://user:pass@localhost:5432/multiposter',
	BETTER_AUTH_SECRET: 'better-auth-secret-from-sveltekit-env',
	PKI_MASTER_KEY_SECRET: '',
	PLAYWRIGHT_TEST: '',
}));

vi.mock('$app/env/private', () => mockPrivateEnv);
vi.mock('$app/env', () => ({ building: false, dev: false }));
vi.mock('#lib/server/auth.js', () => ({ auth: {} }));
vi.mock('better-auth/svelte-kit', () => ({
	svelteKitHandler: vi.fn(),
}));
vi.mock('@sveltejs/kit/env', () => ({
	defineEnvVars: <T>(vars: T) => vars,
}));

import {
	configureDb,
	getConfiguredConnectionString,
	getTenantMasterSecret,
	wrapPrivateKeyPem,
	unwrapPrivateKeyPem,
	computeBlindIndex,
} from '../../../../../packages/db/src/index.js';
import { variables as multiposterEnv } from '../../env';
import { variables as talentsEnv } from '../../../../talents/src/env';
import { variables as goalsEnv } from '../../../../goals/src/env';
import { init as multiposterInit } from '../../hooks.server';

describe('@ac/db configuration & SvelteKit ServerInit integration', () => {
	let origDbUrl: string | undefined;
	let origPkiSecret: string | undefined;
	let origAuthSecret: string | undefined;
	let origGenericAuthSecret: string | undefined;

	beforeEach(() => {
		origDbUrl = process.env.DATABASE_URL;
		origPkiSecret = process.env.PKI_MASTER_KEY_SECRET;
		origAuthSecret = process.env.BETTER_AUTH_SECRET;
		origGenericAuthSecret = process.env.AUTH_SECRET;

		delete process.env.DATABASE_URL;
		delete process.env.PKI_MASTER_KEY_SECRET;
		delete process.env.BETTER_AUTH_SECRET;
		delete process.env.AUTH_SECRET;

		configureDb({ connectionString: null, tenantMasterSecret: null });
		mockPrivateEnv.DATABASE_URL = 'postgres://user:pass@localhost:5432/multiposter';
		mockPrivateEnv.BETTER_AUTH_SECRET = 'better-auth-secret-from-sveltekit-env';
		mockPrivateEnv.PKI_MASTER_KEY_SECRET = '';
	});

	afterEach(() => {
		configureDb({ connectionString: null, tenantMasterSecret: null });
		if (origDbUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = origDbUrl;

		if (origPkiSecret === undefined) delete process.env.PKI_MASTER_KEY_SECRET;
		else process.env.PKI_MASTER_KEY_SECRET = origPkiSecret;

		if (origAuthSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
		else process.env.BETTER_AUTH_SECRET = origAuthSecret;

		if (origGenericAuthSecret === undefined) delete process.env.AUTH_SECRET;
		else process.env.AUTH_SECRET = origGenericAuthSecret;
	});

	it('wraps and unwraps RSA private keys using configureDb without mutating process.env', () => {
		const { privateKey } = generateKeyPairSync('rsa', {
			modulusLength: 2048,
			publicKeyEncoding: { type: 'spki', format: 'pem' },
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
		});

		configureDb({ tenantMasterSecret: '"sveltekit-runtime-secret"' });
		expect(process.env.BETTER_AUTH_SECRET).toBeUndefined();
		expect(process.env.PKI_MASTER_KEY_SECRET).toBeUndefined();

		const wrapped = wrapPrivateKeyPem(privateKey, 'org_master:org', 'm365-entra-oidc');

		// Clearing the configured secret forces fallback to the default seed, reproducing the GCM auth failure
		configureDb({ tenantMasterSecret: null });
		expect(() => unwrapPrivateKeyPem(wrapped, 'org_master:org')).toThrow(
			/Unsupported state or unable to authenticate data/
		);

		// Re-configuring restores decryption cleanly
		configureDb({ tenantMasterSecret: 'sveltekit-runtime-secret' });
		expect(unwrapPrivateKeyPem(wrapped, 'org_master:org')).toBe(privateKey);
	});

	it('falls back to process.env for non-SvelteKit scripts and respects configureDb precedence', () => {
		process.env.DATABASE_URL = ' "postgres://cli:secret@localhost:5432/cli_db" ';
		process.env.BETTER_AUTH_SECRET = 'cli-secret';

		expect(getConfiguredConnectionString()).toBe('postgres://cli:secret@localhost:5432/cli_db');
		expect(getTenantMasterSecret()).toBe('cli-secret');

		const cliDigest = computeBlindIndex('email', 'Alice@Example.com');

		configureDb({
			connectionString: '"postgres://app:secret@localhost:5432/app_db"',
			tenantMasterSecret: 'app-override-secret',
		});

		expect(getConfiguredConnectionString()).toBe('postgres://app:secret@localhost:5432/app_db');
		expect(getTenantMasterSecret()).toBe('app-override-secret');
		expect(process.env.DATABASE_URL).toBe(' "postgres://cli:secret@localhost:5432/cli_db" ');
		expect(process.env.BETTER_AUTH_SECRET).toBe('cli-secret');
		expect(computeBlindIndex('email', 'Alice@Example.com')).not.toBe(cliDigest);
	});

	it('normalizes DATABASE_URL, BETTER_AUTH_SECRET, and optional PKI_MASTER_KEY_SECRET in all app env.ts schemas', () => {
		for (const envVars of [multiposterEnv, talentsEnv, goalsEnv]) {
			const dbSchema = envVars.DATABASE_URL.schema as unknown as (input: string | undefined) => string;
			const authSchema = envVars.BETTER_AUTH_SECRET.schema as unknown as (input: string | undefined) => string;
			const pkiSchema = envVars.PKI_MASTER_KEY_SECRET.schema as unknown as (input: string | undefined) => string;

			expect(dbSchema(' "postgres://db" ')).toBe('postgres://db');
			expect(dbSchema(undefined)).toBe('');
			expect(authSchema('"auth-secret"')).toBe('auth-secret');
			expect(authSchema(undefined)).toBe('');
			expect(pkiSchema(' "pki-secret" ')).toBe('pki-secret');
			expect(pkiSchema(undefined)).toBe('');
		}
	});

	it('hooks.server.ts init() configures @ac/db with PKI_MASTER_KEY_SECRET precedence over BETTER_AUTH_SECRET', async () => {
		await multiposterInit();
		expect(getConfiguredConnectionString()).toBe('postgres://user:pass@localhost:5432/multiposter');
		expect(getTenantMasterSecret()).toBe('better-auth-secret-from-sveltekit-env');
		expect(process.env.BETTER_AUTH_SECRET).toBeUndefined();

		mockPrivateEnv.PKI_MASTER_KEY_SECRET = 'dedicated-pki-master-key';
		await multiposterInit();
		expect(getTenantMasterSecret()).toBe('dedicated-pki-master-key');
		expect(process.env.PKI_MASTER_KEY_SECRET).toBeUndefined();
	});
});
