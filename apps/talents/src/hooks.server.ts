import { sequence, type Handle, type ServerInit } from '@sveltejs/kit/hooks';
import { DATABASE_URL, BETTER_AUTH_SECRET, PKI_MASTER_KEY_SECRET } from '$app/env/private';
import { configureDb } from '@ac/db';
import { auth } from "#lib/server/auth.js";
import { svelteKitHandler } from "better-auth/svelte-kit";
import { building, dev } from '$app/env';
import { paraglideMiddleware } from '#lib/paraglide/server.js';

export const init: ServerInit = () => {
    configureDb({
        connectionString: DATABASE_URL || undefined,
        tenantMasterSecret: PKI_MASTER_KEY_SECRET || BETTER_AUTH_SECRET || undefined,
    });
};

const handleBetterAuth: Handle = async ({ event, resolve }) => {
    const result = await auth.api.getSession({ headers: event.request.headers });
    event.locals.session = result?.session ?? null;
    event.locals.user = result?.user ?? null;
    
    return svelteKitHandler({ event, resolve, auth, building });
};

const handleMockAuth: Handle = async ({ event, resolve }) => {
    // SECURITY: NEVER RUN IN PRODUCTION
    if (!dev) return resolve(event);

    // Inject mock user for debugging if not authenticated
    const isRemoteFunction = event.url.pathname.startsWith('/_app/remote');
    const isStaticAsset = !isRemoteFunction && (
        (event.url.pathname.includes('.') && !event.url.pathname.includes('/_app/')) ||
        (event.url.pathname.startsWith('/_') && !event.url.pathname.startsWith('/_app/remote')) ||
        event.url.pathname.startsWith('/favicon')
    );
    
    if (!isStaticAsset && !event.locals.user) {
        (event.locals as any).user = {
            id: 'mock-user',
            email: 'admin@example.com',
            emailVerified: true,
            name: 'Mock Admin',
            createdAt: new Date(),
            updatedAt: new Date(),
            roles: ['admin', 'hr_manager', 'top_management']
        };
        (event.locals as any).session = {
            id: 'mock-session',
            userId: 'mock-user',
            expiresAt: new Date(Date.now() + 1000 * 60 * 60),
            token: 'mock-token',
            createdAt: new Date(),
            updatedAt: new Date()
        };
    }

    return resolve(event);
};

const handleParaglide: Handle = ({ event, resolve }) => paraglideMiddleware(event.request, ({ locale }) => {
    return resolve(event, {
        transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', locale)
    });
});

export const handle: Handle = dev
    ? sequence(handleBetterAuth, handleMockAuth, handleParaglide)
    : sequence(handleBetterAuth, handleParaglide);

