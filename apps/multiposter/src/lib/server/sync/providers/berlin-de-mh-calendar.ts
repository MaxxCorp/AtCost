import type {
    SyncProvider,
    SyncConfig,
    ExternalEvent,
    ProviderType,
    SyncDirection
} from '../types';
import { parsePricing } from '../utils/pricing';
import { resolveContactForEventId } from '#lib/server/contact-resolution.js';
import { BERLIN_DE_MH_API_URL, ORG_NAME, ORG_WWW } from '$app/env/private';
import { htmlToPlainText } from '../utils/html';
import { formatProviderDescription } from '../utils/signup';
import {
    planBerlinDeMhDate,
    parseTerminregelIdsFromHtml,
    parseActiveTermineFromHtml,
    formatBerlinDateDE
} from './berlin-de-mh-recurrence';

/**
 * Berlin.de Marzahn-Hellersdorf Calendar sync provider
 * Pushes events to the Berlin.de Kalender admin panel for the MH district.
 *
 * Uses cookie-based session auth and sequential POST requests to fill
 * the multi-page event creation form.
 *
 * Form field names are verified against the live admin panel at
 * https://www.berlin.de/land/kalender/admin/index.php
 */
export class BerlinDeMhCalendarProvider implements SyncProvider {
    readonly type: ProviderType = 'berlin-de-mh-calendar';
    readonly name = 'Berlin.de (Marzahn-Hellersdorf Calendar)';
    readonly supportsWebhooks = false;
    readonly supportedDirections: SyncDirection[] = ['push'];
    readonly supportedEntityTypes: ('event' | 'announcement')[] = ['event'];
    readonly supportsNativeRecurrence = true;
    readonly defaultLanguage = 'de';
    readonly supportsNativeSignUp = false;

    shouldSyncEvent(event: any): boolean {
        if (event.status === 'cancelled') return false;
        if (event.status === 'tentative' || !event.isPublic) return false;

        // Berlin.de restriction: dates in the past or > 365 days in the future are not allowed
        if (event.startDateTime) {
            const hasRecurrence =
                !event.isException &&
                !event.recurringEventId &&
                ((Array.isArray(event.recurrence) && event.recurrence.length > 0 && Boolean(event.recurrence[0])) ||
                    (typeof event.recurrence === 'string' && event.recurrence.trim().length > 0));

            const plan = planBerlinDeMhDate({
                startDateTime: new Date(event.startDateTime),
                endDateTime: event.endDateTime ? new Date(event.endDateTime) : null,
                startTimeZone: event.startTimeZone,
                endTimeZone: event.endTimeZone,
                isAllDay: Boolean(event.isAllDay),
                recurrence: hasRecurrence ? event.recurrence : undefined,
                exdates: Array.isArray(event.exdates) ? event.exdates : undefined,
                exceptionOriginalStartTimes: Array.isArray(event.metadata?.exceptionOriginalStartTimes)
                    ? event.metadata.exceptionOriginalStartTimes
                    : undefined
            });
            return plan.kind !== 'empty';
        }

        return true;
    }

    private config?: SyncConfig;
    private sessionCookie?: string;

    private get baseUrl(): string {
        return BERLIN_DE_MH_API_URL || 'https://www.berlin.de/land/kalender/admin/index.php';
    }

    /**
     * Mapping from our Berlin.de category names to remote category IDs.
     * Remote categories (from the "Fügen Sie eine Kategorie hinzu" dropdown):
     *   1  = Ausstellungen
     *   2  = Feste, Events
     *   3  = Kinder, Jugendliche
     *   4  = Lesungen, Vorträge
     *   5  = Musik, Konzerte
     *   9  = Freizeit, Sport
     *   10 = Bühnen, Filme
     *   116 = Kunst, Kultur
     *   118 = Bildung, Schule
     *
     * Each of our categories maps to 1-3 remote categories (maximising coverage
     * while keeping logical consistency).
     */
    private static readonly CATEGORY_MAPPING: Record<string, string[]> = {
        'Ausstellung': ['1'],
        'Berliner Bühnen': ['10', '116', '42'],
        'Berliner BÃ¼hnen': ['10', '116', '42'],
        'Bildung': ['118'],
        'Feste': ['2'],
        'Freizeit': ['9'],
        'Kinder': ['3'],
        'Kino': ['10'],
        'Klassik': ['5', '116'],
        'Konzerte': ['5'],
        'Literatur': ['4', '116'],
        'Messen': ['120'],
        'Party': ['2'],
        'Rund ums Haus': ['116'],
        'Sport': ['9'],
        'Sonstiges': ['116'],
        // Fallback for any legacy entries
        'Ausstellungen': ['1'],
        'Bälle & Galas': ['2'],
        'Bildung & Vorträge': ['118', '4'],
        'Festivals': ['2', '5'],
        'Jazz & Blues': ['5'],
        'Kabarett & Comedy': ['10', '116'],
        'Kinderveranstaltungen': ['3'],
        'Klassische Konzerte': ['5', '116'],
        'Musical': ['10', '5'],
        'Oper & Tanz': ['10', '116', '5'],
        'Pop, Rock & HipHop': ['5'],
        'Schlager & Volksmusik': ['5'],
        'Show': ['10', '2'],
        'Theater': ['10', '116'],
        'Vermischtes': ['116'],
    };

    async initialize(config: SyncConfig): Promise<void> {
        this.config = config;
    }

    async validateConnection(): Promise<boolean> {
        try {
            await this.login();
            return true;
        } catch {
            return false;
        }
    }

    async pullEvents(): Promise<{ events: ExternalEvent[]; nextSyncToken?: string }> {
        throw new Error('Berlin.de MH Calendar provider only supports push operations');
    }

    async pushEvent(event: ExternalEvent): Promise<{ externalId: string; etag?: string }> {
        if (!this.config) throw new Error('Provider not initialized');

        // Step 1: Login and get session
        await this.ensureLoggedIn();

        // If this is a materialized recurrence exception, detach its original date from the master event
        await this.detachExceptionFromMaster(event);

        // Step 2: Create a new event
        const editId = await this.createEvent();

        try {
            // Step 3: Fill out each page in sequence with short delays to avoid server race conditions
            await this.submitStatus(editId, event);
            await this.delay(500);
            await this.submitText(editId, event);
            await this.delay(500);
            await this.submitDetailsDistrict(editId);
            await this.delay(500);
            await this.submitDetailsCategories(editId, event);
            await this.delay(500);
            await this.submitDetailsOrganizer(editId, event);
            await this.delay(500);
            await this.submitDetailsVenue(editId, event);
            await this.delay(500);
            await this.submitDate(editId, event);
            await this.delay(500);
            await this.submitWeb(editId, event);
            await this.delay(500);
            await this.submitImage(editId, event);

            return {
                externalId: editId,
                etag: new Date().toISOString()
            };
        } catch (error) {
            console.error(`[Berlin.de MH Calendar] Error pushing event, deleting draft ${editId}:`, error);
            try {
                await this.deleteEvent(editId);
            } catch (cleanupError) {
                console.error(`[Berlin.de MH Calendar] Failed to delete draft ${editId} during error cleanup:`, cleanupError);
            }
            throw error;
        }
    }

    async updateEvent(externalId: string, event: ExternalEvent): Promise<{ etag?: string }> {
        if (!this.config) throw new Error('Provider not initialized');

        // Extract numeric editId from externalId (strip legacy prefix if present)
        const editId = externalId.replace(/^berlin-de-mh-/, '');

        await this.ensureLoggedIn();

        // If this is a materialized recurrence exception, ensure its original date is detached from the master event
        await this.detachExceptionFromMaster(event);

        // Re-submit all tabs with the existing editId
        await this.submitStatus(editId, event);
        await this.delay(500);
        await this.submitText(editId, event);
        await this.delay(500);
        await this.submitDetailsDistrict(editId);
        await this.delay(500);
        await this.submitDetailsCategories(editId, event);
        await this.delay(500);
        await this.submitDetailsOrganizer(editId, event);
        await this.delay(500);
        await this.submitDetailsVenue(editId, event);
        await this.delay(500);
        await this.submitDate(editId, event);
        await this.delay(500);
        await this.submitWeb(editId, event);
        await this.delay(500);
        await this.submitImage(editId, event);

        return { etag: new Date().toISOString() };
    }

    async deleteEvent(externalId: string): Promise<void> {
        if (!this.config) throw new Error('Provider not initialized');

        const editId = externalId.replace(/^berlin-de-mh-/, '');

        await this.ensureLoggedIn();

        const deleteUrl = `${this.baseUrl}?modul=veranstaltungen&action=delete&deleteid=${editId}`;
        const response = await this.authedFetch(deleteUrl);

        if (!response.ok && response.status !== 302) {
            console.warn(`Berlin.de MH Calendar: delete request returned status ${response.status} for editid ${editId}`);
        }
    }

    // ----------------------------------------------------------------
    // Private helpers – session management
    // ----------------------------------------------------------------

    private getCredentials(): { username: string; password: string } {
        const username = this.config?.credentials?.username;
        const password = this.config?.credentials?.password;
        if (!username || !password) {
            throw new Error('Berlin.de MH Calendar: credentials (username, password) are required in sync config');
        }
        return { username, password };
    }

    private get userAgent(): string {
        return 'Mozilla/5.0';
    }

    private updateCookieJar(setCookies: string[]): void {
        if (!setCookies || setCookies.length === 0) return;

        const cookieMap = new Map<string, string>();

        // Parse existing cookies
        if (this.sessionCookie) {
            this.sessionCookie.split(';').forEach((c) => {
                const parts = c.split('=');
                if (parts.length >= 2) {
                    const key = parts[0].trim();
                    const value = parts.slice(1).join('=').trim();
                    if (key) cookieMap.set(key, value);
                }
            });
        }

        // Add/update from Set-Cookie
        for (const sc of setCookies) {
            const kv = sc.split(';')[0];
            const parts = kv.split('=');
            if (parts.length >= 2) {
                const key = parts[0].trim();
                const value = parts.slice(1).join('=').trim();
                if (key) cookieMap.set(key, value);
            }
        }

        // Re-join
        this.sessionCookie = Array.from(cookieMap.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
    }

    private async login(): Promise<void> {
        const { username, password } = this.getCredentials();
        const loginUrl = `${this.baseUrl}?access=login`;

        // Step 1: GET to initialize session (anonymous)
        const getResponse = await fetch(loginUrl, {
            headers: { 'User-Agent': this.userAgent },
            redirect: 'manual'
        });
        this.updateCookieJar(getResponse.headers.getSetCookie?.() ?? []);

        // Step 2: POST to authenticate
        const body = new URLSearchParams({
            loginusername: username,
            loginpassword: password,
            loginusergroup: '0'
        });

        const postResponse = await fetch(loginUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': this.userAgent,
                'Referer': loginUrl,
                'Cookie': this.sessionCookie || ''
            },
            body: body.toString(),
            redirect: 'manual'
        });

        // Collect cookies from login post (the authenticated session usually starts here)
        this.updateCookieJar(postResponse.headers.getSetCookie?.() ?? []);

        // Step 3: Verify the login result immediately
        const postStatus = postResponse.status;
        const postHtml = await postResponse.text();

        console.log(`[Berlin.de Login] POST Status: ${postStatus}`);
        console.log(`[Berlin.de Login] POST Header Location: ${postResponse.headers.get('location')}`);
        console.log(`[Berlin.de Login] POST HTML: ${postHtml}`);

        if (postStatus === 403) {
            console.error(`[Berlin.de Login] WAF Blocked POST: ${postHtml.substring(0, 300)}`);
            throw new Error(`Berlin.de MH Calendar: WAF Blocked login POST (403 Forbidden). Response: ${postHtml.substring(0, 100)}`);
        }

        if (postHtml.includes('name=loginusername') || postHtml.includes('class=head>Login</th>')) {
            console.error(`[Berlin.de Login] Returned login page on POST: ${postHtml.substring(0, 300)}`);
            throw new Error('Berlin.de MH Calendar: Login failed. Incorrect credentials or blocked by server (returned login form).');
        }

        // 302 Found might still happen on some environments
        if ([301, 302, 303, 307, 308].includes(postStatus)) {
            const location = postResponse.headers.get('location');
            if (location) {
                const redirectUrl = location.startsWith('http')
                    ? location
                    : new URL(location, this.baseUrl).toString();

                // If we are redirected back to login, it failed
                if (redirectUrl.includes('access=login')) {
                    throw new Error('Berlin.de MH Calendar: Login failed (redirected back to login page)');
                }

                const landingResponse = await fetch(redirectUrl, {
                    headers: {
                        'User-Agent': this.userAgent,
                        'Cookie': this.sessionCookie || ''
                    },
                    redirect: 'manual'
                });
                this.updateCookieJar(landingResponse.headers.getSetCookie?.() ?? []);
            }
        }

        if (!this.sessionCookie || !this.sessionCookie.includes('bo_landkalender')) {
            // Check fallback for older environments
            const raw = postResponse.headers.get('set-cookie');
            if (raw) {
                this.updateCookieJar([raw]);
            }
        }

        if (!this.sessionCookie) {
            throw new Error('Berlin.de MH Calendar: login failed – no session cookie received');
        }
    }

    private async ensureLoggedIn(): Promise<void> {
        // If we have a cookie, we assume it's valid for the current run
        // We could do a "canary" GET here if needed, but for a single sync run it should be fine.
        if (this.sessionCookie && this.sessionCookie.includes('bo_landkalender')) {
            return;
        }
        await this.login();
    }

    /**
     * Make an authenticated request, following redirects manually to preserve cookies,
     * retrying on 425/429 rate-limit responses, and re-logging in once on session expiry.
     */
    private async authedFetch(
        url: string,
        options: RequestInit = {},
        rateLimitAttempt = 0,
        retriedAuth = false
    ): Promise<Response> {
        if (!this.sessionCookie) throw new Error('Not logged in');

        const headers = new Headers(options.headers);
        headers.set('Cookie', this.sessionCookie);
        if (!headers.has('User-Agent')) {
            headers.set('User-Agent', this.userAgent);
        }

        const response = await fetch(url, {
            ...options,
            headers,
            redirect: 'manual'
        });

        // Update cookie jar from response if cookies are set
        this.updateCookieJar(response.headers.getSetCookie?.() ?? []);

        // Handle Berlin.de rate-limiting (425 "Einen Augenblick bitte" / 429 Too Many Requests)
        if ((response.status === 425 || response.status === 429) && rateLimitAttempt < 3) {
            const retryAfterHeader = response.headers.get('retry-after');
            const parsedSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
            const backoffMs = !isNaN(parsedSeconds) && parsedSeconds > 0
                ? Math.min(15000, parsedSeconds * 1000)
                : 1000 * Math.pow(2, rateLimitAttempt);
            await this.delay(backoffMs);
            return this.authedFetch(url, options, rateLimitAttempt + 1, retriedAuth);
        }

        // If redirect, follow it with our cookie jar
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (location) {
                if (location.includes('access=login') && !url.includes('access=login')) {
                    if (!retriedAuth) {
                        await this.login();
                        return this.authedFetch(url, options, 0, true);
                    }
                    throw new Error('Berlin.de MH Calendar: Session expired or login required (redirected to login page during request)');
                }

                const redirectUrl = location.startsWith('http')
                    ? location
                    : new URL(location, url).toString();
                return this.authedFetch(redirectUrl, { method: 'GET' }, rateLimitAttempt, retriedAuth);
            }
        }

        // Check if server returned 200 OK with the login page instead of redirecting
        if (
            response.ok &&
            !retriedAuth &&
            !url.includes('access=login') &&
            typeof response.clone === 'function' &&
            (response.headers.get('content-type')?.includes('text/html') ?? true)
        ) {
            try {
                const bodyPreview = await response.clone().text();
                if (bodyPreview.includes('name=loginusername') || bodyPreview.includes('class=head>Login</th>')) {
                    await this.login();
                    return this.authedFetch(url, options, 0, true);
                }
            } catch {
                // Ignore clone errors for non-text responses
            }
        }

        return response;
    }

    /**
     * POST x-www-form-urlencoded data to an authenticated URL
     */
    private async postForm(url: string, data: Record<string, string>): Promise<Response> {
        return this.authedFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(data).toString()
        });
    }

    // ----------------------------------------------------------------
    // Private helpers – multi-page form flow
    // ----------------------------------------------------------------

    /**
     * Navigate to action=new. The response body contains a banner like:
     *   "OK: Neue Veranstaltung Nr. 275506 wurde angelegt."
     * We parse the number from that banner as the editid.
     */
    private async createEvent(): Promise<string> {
        const response = await this.authedFetch(
            `${this.baseUrl}?modul=veranstaltungen&action=new`
        );

        const html = await response.text();

        // Check if we accidentally got the login page
        if (html.includes('name=loginusername') || html.includes('access=login') || html.includes('class=head>Login</th>')) {
            throw new Error('Berlin.de MH Calendar: Failed to create event – Session expired or unauthorized (received login page instead of event form)');
        }

        // Parse editid from the success banner in the response body
        const bannerMatch = html.match(/OK:.*?Neue\s+Veranstaltung\s+Nr\.\s*(\d+)\s+wurde\s+angelegt/i);
        if (bannerMatch) {
            return bannerMatch[1];
        }

        // Fallback: try URL parameter
        const urlMatch = (response.url || '').match(/editid=(\d+)/);
        if (urlMatch) {
            return urlMatch[1];
        }

        // Fallback: search html for editid in any link
        const linkMatch = html.match(/editid=(\d+)/);
        if (linkMatch) {
            return linkMatch[1];
        }

        throw new Error('Berlin.de MH Calendar: failed to create event – no editid found in response');
    }

    /** Build the URL for a specific edit tab */
    private editUrl(editId: string, editAction: string): string {
        return `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=${editAction}`;
    }

    // ----------------------------------------------------------------
    // Tab submissions
    // ----------------------------------------------------------------

    /**
     * Status tab: set draft mode and free/paid status
     */
    private async submitStatus(editId: string, event: ExternalEvent): Promise<void> {
        const isFree = this.isEventFree(event);

        await this.postForm(this.editUrl(editId, 'overview'), {
            update_draft: '0',       // 0 = published (not draft)
            update_gratis: isFree ? '1' : '0'
        });
    }

    /**
     * Titel & Beschreibung tab: set title and description
     * Field names: update_name (title, min 3 chars), update_beschreibung (description, min 3 chars)
     */
    private async submitText(editId: string, event: ExternalEvent): Promise<void> {
        const rawTitle = (event.summary || '').trim();
        const title = rawTitle.length >= 3 ? rawTitle : (rawTitle || 'Veranstaltung').padEnd(3, '.');

        // Convert HTML description to readable plain text
        const rawDescription =
            formatProviderDescription(event, {
                supportsHtml: false,
                defaultLanguage: this.defaultLanguage,
                configLanguage: this.config?.settings?.preferredLanguage,
                skipSignUpPrompt: this.supportsNativeSignUp,
                fallbackDescription: title
            }) || title;
        const trimmedDesc = htmlToPlainText(rawDescription).trim();
        const plainDescription = trimmedDesc.length >= 3 ? trimmedDesc : title;

        await this.postForm(this.editUrl(editId, 'text'), {
            update_name: title,
            update_beschreibung: plainDescription
        });
    }

    /**
     * Details tab - Part 1: set district to Marzahn-Hellersdorf
     */
    private async submitDetailsDistrict(editId: string): Promise<void> {
        await this.postForm(this.editUrl(editId, 'details'), {
            update_bezirk: '4' // Marzahn-Hellersdorf
        });
    }

    /**
     * Details tab - Part 2: add categories (up to 3)
     * Each category is added by POSTing update_kategorie with the category ID
     */
    private async submitDetailsCategories(editId: string, event: ExternalEvent): Promise<void> {
        const ourCategory = event.metadata?.categoryBerlinDotDe as string | undefined;
        if (!ourCategory) return;

        const remoteIds = BerlinDeMhCalendarProvider.CATEGORY_MAPPING[ourCategory];
        if (!remoteIds || remoteIds.length === 0) return;

        const editUrl = this.editUrl(editId, 'details');

        // Clear existing categories on the event first
        try {
            const detailsRes = await this.authedFetch(editUrl);
            const detailsHtml = await detailsRes.text();
            const existingKats = [...detailsHtml.matchAll(/remkat=(\d+)/gi)].map((m) => m[1]);
            for (const katId of existingKats) {
                await this.authedFetch(`${editUrl}&remkat=${katId}`);
                await this.delay(200);
            }
        } catch (err) {
            console.warn('[Berlin.de MH Calendar] Failed to clear existing categories:', err);
        }

        // Add each category ID (up to 3) one at a time
        const categoriesToAdd = remoteIds.slice(0, 3);
        for (const categoryId of categoriesToAdd) {
            await this.postForm(editUrl, {
                update_kategorie: categoryId
            });
            await this.delay(300);
        }
    }

    /**
     * Details tab - Part 3: search and select organizer, then fill contact fields
     * Flow:
     *   1. Navigate to subaction=veranstalter
     *   2. POST search_name with ORG_NAME
     *   3. Parse result links to find matching set_veranstalter ID
     *   4. Navigate to set_veranstalter={ID} to select
     *   5. Fill update_va_ap (contact person) and update_va_telefon (phone)
     *   6. Save the veranstalter block
     */
    private async submitDetailsOrganizer(editId: string, event: ExternalEvent): Promise<void> {
        const orgName = ORG_NAME;
        if (!orgName) return;

        const resetUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&set_veranstalter=0`;
        await this.authedFetch(resetUrl);
        await this.delay(300);

        // Resolve the contact for this event
        const contact = await resolveContactForEventId(event.metadata?.eventId, true);

        // Step 1+2: Search for organizer
        const contactName = contact?.name;
        const searchString = contactName ? `${orgName} ${contactName}` : orgName;
        console.log(`[Berlin.de MH Calendar] Searching for organizer: ${searchString}`);

        const searchUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&subaction=veranstalter`;
        const searchResponse = await this.postForm(searchUrl, {
            search_name: searchString,
            subaction: 'veranstalter'
        });
        await this.delay(300);

        const searchHtml = await searchResponse.text();

        // Step 3: Parse the result links to find set_veranstalter={ID}
        const veranstalterLinks = [...searchHtml.matchAll(/set_veranstalter=(\d+)[^>]*>([^<]+)<\/a>/g)];
        let selectedId: string | undefined;

        // 1. Check for exact match with searchString
        for (const match of veranstalterLinks) {
            const linkText = match[2].trim();
            if (linkText === searchString) {
                selectedId = match[1];
                break;
            }
        }

        // 2. Check for exact match with orgName
        if (!selectedId) {
            for (const match of veranstalterLinks) {
                const linkText = match[2].trim();
                if (linkText === orgName) {
                    selectedId = match[1];
                    break;
                }
            }
        }

        // 3. Check for inclusion match
        if (!selectedId) {
            for (const match of veranstalterLinks) {
                const linkText = match[2].trim();
                if (linkText.includes(searchString) || linkText.includes(orgName)) {
                    selectedId = match[1];
                    break;
                }
            }
        }

        // Fallback: use first result
        if (!selectedId && veranstalterLinks.length > 0) {
            selectedId = veranstalterLinks[0][1];
        }

        if (!selectedId) {
            console.warn('Berlin.de MH Calendar: no matching Veranstalter found for', orgName);
            return;
        }

        const selectUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&set_veranstalter=${selectedId}`;
        await this.authedFetch(selectUrl);
        await this.delay(300);

        // Step 5+6: Fill contact fields and save
        const data: Record<string, string> = {};

        if (contact?.name) {
            data.update_va_ap = contact.name.slice(0, 200);
        }
        if (contact?.phone) {
            data.update_va_telefon = contact.phone.slice(0, 40);
        }

        if (Object.keys(data).length > 0) {
            await this.postForm(this.editUrl(editId, 'details'), data);
        }
    }

    /**
     * Details tab - Part 4: search and select venue, then fill phone
     * Flow:
     *   1. Navigate to subaction=veranstaltungsort
     *   2. POST search_name with ORG_NAME
     *   3. Parse result links to find matching set_veranstaltungsort ID
     *      (match ORG_NAME + " " + location name)
     *   4. Navigate to set_veranstaltungsort={ID} to select
     *   5. Fill update_vo_telefon (phone)
     *   6. Save the veranstaltungsort block
     */
    private async submitDetailsVenue(editId: string, event: ExternalEvent): Promise<void> {
        const orgName = ORG_NAME;
        if (!orgName) return;

        const resetUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&set_veranstaltungsort=0`;
        await this.authedFetch(resetUrl);
        await this.delay(300);

        // Resolve the venue/location for this event
        const venue = event.venue;
        const venueName = venue?.name || event.location;

        // Step 1+2: Search for venue
        const searchString = venueName ? `${orgName} ${venueName}` : orgName;
        console.log(`[Berlin.de MH Calendar] Searching for venue: ${searchString}`);

        const searchUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&subaction=veranstaltungsort`;
        const searchResponse = await this.postForm(searchUrl, {
            search_name: searchString,
            subaction: 'veranstaltungsort'
        });
        await this.delay(300);

        const searchHtml = await searchResponse.text();

        // Step 3: Parse the result links to find set_veranstaltungsort={ID}
        const venueLinks = [...searchHtml.matchAll(/set_veranstaltungsort=(\d+)[^>]*>([^<]+)<\/a>/g)];
        let selectedId: string | undefined;

        // 1. Check for exact match with searchString
        for (const match of venueLinks) {
            const linkText = match[2].trim();
            if (linkText === searchString) {
                selectedId = match[1];
                break;
            }
        }

        // 2. Check for exact match with orgName
        if (!selectedId) {
            for (const match of venueLinks) {
                const linkText = match[2].trim();
                if (linkText === orgName) {
                    selectedId = match[1];
                    break;
                }
            }
        }

        // 3. Check for inclusion match
        if (!selectedId) {
            for (const match of venueLinks) {
                const linkText = match[2].trim();
                if (linkText.includes(searchString) || linkText.includes(orgName)) {
                    selectedId = match[1];
                    break;
                }
            }
        }

        // Fallback: use first result
        if (!selectedId && venueLinks.length > 0) {
            selectedId = venueLinks[0][1];
        }

        if (!selectedId) {
            console.warn('Berlin.de MH Calendar: no matching Veranstaltungsort found for', searchString);
            return;
        }

        const selectUrl = `${this.baseUrl}?modul=veranstaltungen&action=edit&editid=${editId}&edit_action=details&set_veranstaltungsort=${selectedId}`;
        await this.authedFetch(selectUrl);
        await this.delay(300);

        // Step 5+6: Fill phone and save
        const data: Record<string, string> = {};

        if (venue?.phone) {
            data.update_vo_telefon = venue.phone.slice(0, 40);
        }

        if (Object.keys(data).length > 0) {
            await this.postForm(this.editUrl(editId, 'details'), data);
        }
    }

    /**
     * Termine tab: supports single events, bounded/unbounded recurring rules,
     * multi-weekday weekly rules, exdates/exceptions, and individual-date fallback.
     *
     * All dates/times are evaluated and formatted in Europe/Berlin timezone.
     */
    private async submitDate(editId: string, event: ExternalEvent): Promise<void> {
        if (!event.startDateTime) return;

        const hasRecurrence =
            !event.metadata?.isException &&
            !event.metadata?.recurringEventId &&
            Array.isArray(event.recurrence) &&
            event.recurrence.length > 0;

        const plan = planBerlinDeMhDate({
            startDateTime: event.startDateTime,
            endDateTime: event.endDateTime ?? null,
            startTimeZone: event.startTimeZone,
            endTimeZone: event.endTimeZone,
            isAllDay: Boolean(event.isAllDay),
            recurrence: hasRecurrence ? event.recurrence : undefined,
            exdates: Array.isArray(event.metadata?.exdates) ? event.metadata.exdates : undefined,
            exceptionOriginalStartTimes: Array.isArray(event.metadata?.exceptionOriginalStartTimes)
                ? event.metadata.exceptionOriginalStartTimes
                : undefined
        });

        if (plan.kind === 'empty') {
            throw new Error(`Berlin.de restriction: ${plan.reason}`);
        }

        const dateUrl = this.editUrl(editId, 'date');

        // Clear all existing active Termine and inspect HTML for existing Terminregeln
        const clearRes = await this.authedFetch(`${dateUrl}&remove_termin_all=1`);
        const clearHtml = await clearRes.text();
        await this.delay(300);

        const existingRuleIds = parseTerminregelIdsFromHtml(clearHtml);
        for (const ruleId of existingRuleIds) {
            await this.authedFetch(`${dateUrl}&remove_terminregel=${ruleId}`);
            await this.delay(250);
        }

        const assertNoDateErrors = (html: string) => {
            if (
                html.includes('Es sind Fehler aufgetreten') ||
                html.includes('in der Vergangenheit endet') ||
                html.includes('Es wurden keine gültigen Termine ausgewählt') ||
                (html.includes('Vergangenheit') && html.includes('gelöscht')) ||
                (html.includes('365 Tage') && html.includes('Zukunft'))
            ) {
                throw new Error(
                    'Berlin.de restriction: Es wurden keine gültigen Termine ausgewählt. Termine in der Vergangenheit oder mehr als 365 Tage in der Zukunft sind nicht zulässig.'
                );
            }
        };

        if (plan.kind === 'single') {
            await this.postForm(dateUrl, { update_terminmodus: '1' });
            await this.delay(300);

            const dateData: Record<string, string> = {
                neuer_termin: '1',
                datetag_von: plan.date,
                uhrzeit_von: plan.startTime
            };
            if (plan.endTime) {
                dateData.uhrzeit_bis_nutzen = '1';
                dateData.uhrzeit_bis = plan.endTime;
            }

            const response = await this.postForm(dateUrl, dateData);
            const html = await response.text();
            assertNoDateErrors(html);
            return;
        }

        if (plan.kind === 'individual_dates') {
            if (plan.truncated) {
                console.warn(`[Berlin.de MH Calendar] Individual-date fallback truncated at ${plan.dates.length} dates for event ${editId}`);
            }
            await this.postForm(dateUrl, { update_terminmodus: '1' });
            await this.delay(300);

            let lastHtml = '';
            for (const d of plan.dates) {
                const dateData: Record<string, string> = {
                    neuer_termin: '1',
                    datetag_von: d.date,
                    uhrzeit_von: d.startTime
                };
                if (d.endTime) {
                    dateData.uhrzeit_bis_nutzen = '1';
                    dateData.uhrzeit_bis = d.endTime;
                }
                const response = await this.postForm(dateUrl, dateData);
                lastHtml = await response.text();
                await this.delay(300);
            }
            if (lastHtml) {
                assertNoDateErrors(lastHtml);
            }
            return;
        }

        if (plan.kind === 'rules') {
            await this.postForm(dateUrl, { update_terminmodus: plan.terminmodus });
            await this.delay(300);

            for (const rule of plan.rules) {
                const ruleData: Record<string, string> = {
                    neue_terminregel: '1',
                    terminregel: rule.terminregel,
                    daterefdatum: rule.daterefdatum,
                    daterefende: rule.daterefende,
                    uhrzeit_von: rule.startTime
                };
                if (rule.endTime) {
                    ruleData.uhrzeit_bis_nutzen = '1';
                    ruleData.uhrzeit_bis = rule.endTime;
                }
                await this.postForm(dateUrl, ruleData);
                await this.delay(300);
            }

            const processRes = await this.authedFetch(`${dateUrl}&process_rules`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: ''
            });
            const processHtml = await processRes.text();
            assertNoDateErrors(processHtml);

            if (plan.excludeDatesDE.length > 0) {
                await this.removeMatchingActiveTermine(editId, processHtml, plan.excludeDatesDE);
            }
            return;
        }

        if (plan.kind === 'weekly_special') {
            await this.postForm(dateUrl, { update_terminmodus: '4' });
            await this.delay(300);

            const specialData: Record<string, string> = {
                neue_terminregel: '1',
                daterefdatum: plan.daterefdatum,
                daterefende: plan.daterefende
            };
            for (const dayIdx of plan.weekdays) {
                specialData[`terminregel_spezial[${dayIdx}]`] = '1';
                specialData[`uhrzeit_von_spezial[${dayIdx}]`] = plan.startTime;
                if (plan.endTime) {
                    specialData[`uhrzeit_bis_nutzen_spezial_${dayIdx}`] = '1';
                    specialData[`uhrzeit_bis_spezial[${dayIdx}]`] = plan.endTime;
                }
            }

            await this.postForm(dateUrl, specialData);
            await this.delay(300);

            const processRes = await this.authedFetch(`${dateUrl}&process_rules`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: ''
            });
            const processHtml = await processRes.text();
            assertNoDateErrors(processHtml);

            if (plan.excludeDatesDE.length > 0) {
                await this.removeMatchingActiveTermine(editId, processHtml, plan.excludeDatesDE);
            }
        }
    }

    /**
     * Removes materialized occurrences matching `excludeDatesDE` (DD.MM.YYYY) from Aktive Termine.
     */
    private async removeMatchingActiveTermine(
        editId: string,
        dateTabHtml: string,
        excludeDatesDE: string[]
    ): Promise<void> {
        const excludeSet = new Set(excludeDatesDE);
        const activeTermine = parseActiveTermineFromHtml(dateTabHtml);
        const dateUrl = this.editUrl(editId, 'date');

        for (const item of activeTermine) {
            if (excludeSet.has(item.dateDE)) {
                await this.authedFetch(`${dateUrl}&remove_termin=${item.terminId}`);
                await this.delay(250);
            }
        }
    }

    /**
     * When pushing/updating a materialized recurrence exception, remove its original occurrence
     * date from the master event's Aktive Termine on Berlin.de so it does not appear twice.
     */
    private async detachExceptionFromMaster(event: ExternalEvent): Promise<void> {
        const meta = event.metadata;
        if (!meta?.isException || !meta?.masterExternalId || !meta?.originalStartTime?.dateTime) {
            return;
        }
        try {
            const masterEditId = String(meta.masterExternalId).replace(/^berlin-de-mh-/, '');
            const origDate = new Date(meta.originalStartTime.dateTime);
            if (!masterEditId || isNaN(origDate.getTime())) return;

            const origDateDE = formatBerlinDateDE(origDate);
            const res = await this.authedFetch(this.editUrl(masterEditId, 'date'));
            const html = await res.text();
            await this.removeMatchingActiveTermine(masterEditId, html, [origDateDE]);
        } catch (err) {
            console.warn('[Berlin.de MH Calendar] Failed to detach exception date from master event:', err);
        }
    }

    /**
     * Web tab: set contact email and homepage URL
     * Field names: update_email, update_homepage
     */
    private async submitWeb(editId: string, event: ExternalEvent): Promise<void> {
        const data: Record<string, string> = {};

        // Resolve contact email (work email)
        const contact = await resolveContactForEventId(event.metadata?.eventId, true);
        if (contact?.email) {
            data.update_email = contact.email;
        }

        // Homepage from ORG_WWW env variable
        const orgWww = ORG_WWW;
        if (orgWww) {
            data.update_homepage = orgWww;
        }

        if (Object.keys(data).length > 0) {
            await this.postForm(this.editUrl(editId, 'web'), data);
        }
    }

    /**
     * Bild tab: upload the hero image if available, cropped to 4:3 ratio
     * Field names:
     *   userfile          – the image file
     *   update_dateitext  – alt text ("Logo")
     *   update_dateicopy  – copyright ("CC BY 4.0")
     */
    private async submitImage(editId: string, event: ExternalEvent): Promise<void> {
        if (!event.image?.url) return;

        try {
            // Download the image
            const imageResponse = await fetch(event.image.url);
            if (!imageResponse.ok) return;

            const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());

            // Crop to 4:3 ratio around center using sharp
            let processedBuffer: Buffer;
            try {
                const sharp = (await import('sharp')).default;
                const metadata = await sharp(imageBuffer).metadata();

                if (metadata.width && metadata.height) {
                    // Calculate 4:3 crop dimensions, maximizing width
                    const targetWidth = metadata.width;
                    const targetHeight = Math.round(targetWidth * 3 / 4);

                    if (targetHeight <= metadata.height) {
                        // Crop height (center crop)
                        const top = Math.round((metadata.height - targetHeight) / 2);
                        processedBuffer = await sharp(imageBuffer)
                            .extract({ left: 0, top, width: targetWidth, height: targetHeight })
                            .jpeg({ quality: 85 })
                            .toBuffer();
                    } else {
                        // Image is wider than 4:3, crop width instead
                        const newWidth = Math.round(metadata.height * 4 / 3);
                        const left = Math.round((metadata.width - newWidth) / 2);
                        processedBuffer = await sharp(imageBuffer)
                            .extract({ left, top: 0, width: newWidth, height: metadata.height })
                            .jpeg({ quality: 85 })
                            .toBuffer();
                    }
                } else {
                    processedBuffer = imageBuffer;
                }
            } catch (sharpError) {
                console.warn('Berlin.de MH Calendar: sharp processing failed, using original image:', sharpError);
                processedBuffer = imageBuffer;
            }

            // Determine filename from URL or use default
            const urlPath = new URL(event.image.url).pathname;
            let filename = urlPath.split('/').pop() || 'event-image.jpg';
            // Ensure .jpg extension for processed images
            if (!filename.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
                filename = 'event-image.jpg';
            }

            // Build multipart form data
            const formData = new FormData();
            const imageBlob = new Blob([new Uint8Array(processedBuffer)], { type: 'image/jpeg' });
            formData.append('userfile', imageBlob, filename);
            formData.append('update_dateitext', 'Logo');
            formData.append('update_dateicopy', 'CC BY 4.0');

            await this.authedFetch(this.editUrl(editId, 'image'), {
                method: 'POST',
                body: formData
                // No Content-Type header – fetch sets it with boundary for FormData
            });
        } catch (error) {
            // Image upload failure shouldn't block the rest of the sync
            console.warn(`Berlin.de MH Calendar: image upload failed:`, error);
        }
    }

    // ----------------------------------------------------------------
    // Helpers
    // ----------------------------------------------------------------

    private async delay(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    /**
     * Determines if the event is free.
     * Free if: no price, empty price, price is "0", or price text contains "gratis" or "frei"/"free"
     */
    private isEventFree(event: ExternalEvent): boolean {
        const price = event.ticketPrice ?? event.metadata?.ticketPrice;
        const { isFree } = parsePricing(price);
        return isFree;
    }
}
