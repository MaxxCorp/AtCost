import { setConnectionString } from "./db.js";
import { setTenantMasterSecret } from "./crypto-ledger.js";

export interface DbConfig {
    connectionString?: string | null;
    tenantMasterSecret?: string | null;
}

/**
 * Configures `@ac/db` runtime settings from the host application
 * (for example, inside SvelteKit's `ServerInit` `init()` hook using `$app/env/private`).
 */
export function configureDb(config: DbConfig): void {
    if (config.connectionString !== undefined) {
        setConnectionString(config.connectionString);
    }
    if (config.tenantMasterSecret !== undefined) {
        setTenantMasterSecret(config.tenantMasterSecret);
    }
}
