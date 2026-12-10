import { redirect } from '@sveltejs/kit';
import { sequence, type Handle, type ServerInit } from '@sveltejs/kit/hooks';
import { DATABASE_URL, BETTER_AUTH_SECRET, PKI_MASTER_KEY_SECRET } from '$app/env/private';
import { configureDb } from '@ac/db';
import { auth } from "#lib/server/auth.js";
import { isOperator } from "#lib/authorization.js";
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
    try {
        const result = await auth.api.getSession({ headers: event.request.headers });
        event.locals.session = result?.session ?? null;
        event.locals.user = result?.user ?? null;
    } catch {
        event.locals.session = null;
        event.locals.user = null;
    }

    return svelteKitHandler({ event, resolve, auth, building });
};

const handleMockAuth: Handle = async ({ event, resolve }) => {
    if (!dev) return resolve(event);

    const isRemoteFunction = event.url.pathname.startsWith('/_app/remote');
    const isStaticAsset = !isRemoteFunction && (
        (event.url.pathname.includes('.') && !event.url.pathname.includes('/_app/')) ||
        (event.url.pathname.startsWith('/_') && !event.url.pathname.startsWith('/_app/remote')) ||
        event.url.pathname.startsWith('/favicon')
    );

    if (!isStaticAsset && !event.locals.user) {
        const persona = event.cookies.get('ac_goals_dev_persona') || 'operator';
        if (persona === 'guest') {
            return resolve(event);
        }

        if (persona === 'community') {
            (event.locals as any).user = {
                id: 'community-user-1',
                email: 'member@community.org',
                emailVerified: true,
                name: 'Elena Weber (Community Member)',
                createdAt: new Date(),
                updatedAt: new Date(),
                roles: ['user'],
                claims: {}
            };
        } else {
            (event.locals as any).user = {
                id: 'mock-operator',
                email: 'operator@atcost.org',
                emailVerified: true,
                name: 'Operator Admin',
                createdAt: new Date(),
                updatedAt: new Date(),
                roles: ['admin', 'operator'],
                claims: { goals: true, locations: true, tags: true, users: true }
            };
        }

        (event.locals as any).session = {
            id: `mock-session-${persona}`,
            userId: (event.locals as any).user.id,
            expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
            token: `mock-token-${persona}`,
            createdAt: new Date(),
            updatedAt: new Date()
        };
    }

    return resolve(event);
};

const handleRouteGuard: Handle = async ({ event, resolve }) => {
    if (building) return resolve(event);

    const pathname = event.url.pathname;
    if (pathname.startsWith('/_app/') || pathname.startsWith('/api/')) {
        return resolve(event);
    }

    const operatorRoots = ['/locations', '/tags', '/goals/approvals', '/contacts', '/users'];
    const isOperatorRoute = operatorRoots.some(
        (root) => pathname === root || pathname.startsWith(`${root}/`)
    );

    if (isOperatorRoute) {
        if (!event.locals.user) {
            const fromUrl = event.url.pathname + event.url.search;
            throw redirect(303, `/login?redirectTo=${encodeURIComponent(fromUrl)}`);
        }
        if (!isOperator(event.locals.user as any)) {
            throw redirect(303, '/goals');
        }
        return resolve(event);
    }

    const isAuthRequiredRoute =
        pathname === '/goals/new' ||
        pathname.startsWith('/goals/new/') ||
        /^\/goals\/[^/]+\/edit(\/|$)/.test(pathname);

    if (isAuthRequiredRoute && !event.locals.user) {
        const fromUrl = event.url.pathname + event.url.search;
        throw redirect(303, `/login?redirectTo=${encodeURIComponent(fromUrl)}`);
    }

    return resolve(event);
};

const handleParaglide: Handle = ({ event, resolve }) => paraglideMiddleware(event.request, ({ locale }) => {
    return resolve(event, {
        transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', locale)
    });
});

export const handle: Handle = dev
    ? sequence(handleBetterAuth, handleMockAuth, handleRouteGuard, handleParaglide)
    : sequence(handleBetterAuth, handleRouteGuard, handleParaglide);
