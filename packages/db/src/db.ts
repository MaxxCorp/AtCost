import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

/**
 * Lazy initialization helper for the database connection.
 * This ensures we don't try to connect during build time and 
 * that we pick up the environment variables from the running app.
 */
let _db: ReturnType<typeof drizzle<typeof schema>> | null = null;
let _connectionString: string | null = null;

/**
 * Sets the database connection string explicitly.
 * Prefer `configureDb(...)` from app startup hooks (`ServerInit`).
 */
export function setConnectionString(url: string | null | undefined) {
    const cleanUrl = url ? url.trim().replace(/^["']|["']$/g, '').trim() : '';
    const nextUrl = cleanUrl || null;
    if (_connectionString !== nextUrl) {
        _connectionString = nextUrl;
        _db = null;
    }
}

export function getConfiguredConnectionString(): string {
    const raw = _connectionString || process.env.DATABASE_URL || 'postgres://localhost:5432/atcost';
    return raw.trim().replace(/^["']|["']$/g, '').trim();
}

function getDb() {
    if (!_db) {
        // We use process.env as a fallback here because this is a shared package
        // that might be used outside of SvelteKit (e.g. in scripts).
        const connectionString = getConfiguredConnectionString();
        
        const client = postgres(connectionString, { prepare: false });
        _db = drizzle(client, { schema });

        // Drizzle-ORM overrides postgres.js serializers for date/time types with a no-op: (val) => val.
        // When raw Date objects are passed into custom sql`...` expressions without column mapping,
        // postgres.js extended query protocol attempts to write the raw Date to the network buffer via Buffer.byteLength,
        // causing TypeError [ERR_INVALID_ARG_TYPE]: Received an instance of Date.
        // Safely converting Date instances to ISO strings prevents this.
        for (const type of [1184, 1082, 1083, 1114, 1182, 1185, 1115, 1231]) {
            client.options.serializers[type] = (val: unknown) =>
                (val instanceof Date || Object.prototype.toString.call(val) === '[object Date]')
                    ? (val as Date).toISOString()
                    : val;
        }
    }
    return _db;
}

/**
 * The unified Drizzle database instance for the entire monorepo.
 * Using a Proxy ensures it's initialized lazily on first access.
 */
export const db = new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
    get(target, prop) {
        const database = getDb();
        return database[prop as keyof typeof database];
    }
});
