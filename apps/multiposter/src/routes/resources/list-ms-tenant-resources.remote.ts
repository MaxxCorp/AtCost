import { query } from '$app/server';
import * as v from 'valibot';

import {
    MICROSOFT_TENANT_ID,
    MICROSOFT_CLIENT_ID,
    MICROSOFT_CLIENT_SECRET
} from '$app/env/private';

import { getAuthenticatedUser } from '#lib/server/authorization.js';
import {
    discoverMsTenantResources,
    type LocalResourceRow
} from '#lib/server/sync/providers/microsoft/tenant-resources.js';
import { db, account, resource, eq, and } from '@ac/db';

const querySchema = v.optional(
    v.object({
        type: v.optional(v.string()),
    }),
    {}
);

export const listMsTenantResources = query(querySchema, async (params) => {
    try {
        const user = getAuthenticatedUser();
        if (!user || !user.id) {
            return { success: false, data: [], error: 'Not authenticated' };
        }

        const requestedType: 'room' | 'equipment' =
            (params?.type || 'room').toLowerCase() === 'equipment' ? 'equipment' : 'room';

        const tenantId = MICROSOFT_TENANT_ID;
        const clientId = MICROSOFT_CLIENT_ID;
        const clientSecret = MICROSOFT_CLIENT_SECRET;

        let accessToken: string | null = null;
        let tokenType: 'app' | 'user' = 'app';

        // 1. Try to acquire App-Only access token via client credentials grant
        if (tenantId && clientId && clientSecret) {
            try {
                const tokenResponse = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        client_id: clientId,
                        client_secret: clientSecret,
                        grant_type: 'client_credentials',
                        scope: 'https://graph.microsoft.com/.default'
                    })
                });

                if (tokenResponse.ok) {
                    const tokenData = await tokenResponse.json();
                    accessToken = tokenData.access_token;
                    tokenType = 'app';
                } else {
                    console.warn('[MS Tenant Sync] App token acquisition failed:', await tokenResponse.text());
                }
            } catch (err) {
                console.warn('[MS Tenant Sync] App token error:', err);
            }
        }

        // 2. Fallback to user's connected Microsoft account token if available
        if (!accessToken) {
            const [userAccount] = await db
                .select()
                .from(account)
                .where(and(
                    eq(account.userId, user.id as string),
                    eq(account.providerId, 'microsoft')
                ))
                .limit(1);

            if (userAccount?.accessToken) {
                accessToken = userAccount.accessToken;
                tokenType = 'user';
            }
        }

        if (!accessToken) {
            return {
                success: true,
                data: [],
                configured: false,
                message: 'Neither Microsoft tenant env variables nor a connected Microsoft user account are available.'
            };
        }

        let userTokenForFindRooms: string | null = tokenType === 'user' ? accessToken : null;
        if (!userTokenForFindRooms && user?.id) {
            const [userAccount] = await db
                .select()
                .from(account)
                .where(and(
                    eq(account.userId, user.id as string),
                    eq(account.providerId, 'microsoft')
                ))
                .limit(1);

            if (userAccount?.accessToken) {
                userTokenForFindRooms = userAccount.accessToken;
            }
        }

        let localResources: LocalResourceRow[] = [];
        try {
            localResources = await db
                .select({
                    name: resource.name,
                    type: resource.type,
                    allocationCalendars: resource.allocationCalendars
                })
                .from(resource);
        } catch (dbErr) {
            console.warn('[MS Tenant Sync] Local DB resource discovery warning:', dbErr);
        }

        const { items, lastErrorStatus, lastErrorText } = await discoverMsTenantResources({
            requestedType,
            accessToken,
            userAccessToken: userTokenForFindRooms,
            localResources
        });

        if (lastErrorStatus && items.length === 0) {
            if (lastErrorStatus === 403) {
                return {
                    success: false,
                    data: [],
                    error: `403 Forbidden from Microsoft Graph API. Permission 'Place.Read.All' or 'User.Read.All' is required in App Registration with Admin Consent granted.`
                };
            }
            return {
                success: false,
                data: [],
                error: `Microsoft Graph API error (${lastErrorStatus}): ${lastErrorText || 'Failed to list tenant resources'}`
            };
        }

        return {
            success: true,
            data: items,
            configured: true
        };
    } catch (err: any) {
        console.error('[MS Tenant Sync] Exception:', err);
        return {
            success: false,
            data: [],
            error: err.message || 'Failed to list tenant resources'
        };
    }
});
