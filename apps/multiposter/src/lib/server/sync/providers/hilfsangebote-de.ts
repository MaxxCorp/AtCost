import type {
	ExternalEvent,
	ProviderType,
	SyncConfig,
	SyncDirection,
	SyncProvider
} from '../types';
import { formatProviderDescription } from '../utils/signup';
import { parsePricing } from '../utils/pricing';
import { decodeHtmlEntities } from './kultur-ring';
import { formatRecurrenceText } from '#lib/utils/format-recurrence.js';
import { expandRecurrence } from '#lib/server/events/recurrence.js';

export interface HilfsangeboteOption {
	id: string;
	name: string;
}

export interface HilfsangeboteCheckboxOption {
	label: string;
	value: string;
	hasExplicitValue: boolean;
	checked: boolean;
}

export interface HilfsangeboteOfferListEntry {
	f2: string;
	coreCode: string;
	text: string;
	status: string;
}

export interface HilfsangeboteFormFields {
	aid?: string;
	proof463?: string;
	id_anbieter: string;
	titel: string;
	text: string;
	bemerkungen: string;
	veranst_ort: string;
	strasse: string;
	hausnummer: string;
	plz: string;
	ort: string;
	stadtplanlink: string;
	preis_euro: string;
	preis_cent: string;
	von_datum: string;
	bis_datum: string;
	projektleiter_name: string;
	projektleiter_tel: string;
	projektleiter_email: string;
	selectedCategories: string[];
	selectedLanguages: string[];
	selectedAccessibility: string[];
}

export const HILFSANGEBOTE_CATEGORIES = [
	'Beratung',
	'Bewegung',
	'Bildung',
	'Freizeit',
	'Links',
	'Tipps'
] as const;

export const HILFSANGEBOTE_LANGUAGES = [
	'Deutsch',
	'Englisch',
	'Persisch',
	'Polnisch',
	'Russisch',
	'Ukrainisch',
	'Vietnamesisch'
] as const;

export const HILFSANGEBOTE_ACCESSIBILITY = [
	'Bewegungsstörung',
	'Blindheit/Sehbehinderung',
	'Gehörlosigkeit/Schwerhörigkeit'
] as const;

const CATEGORY_MATCH_RULES: Array<{ category: (typeof HILFSANGEBOTE_CATEGORIES)[number]; match: RegExp }> = [
	{ category: 'Beratung', match: /\b(beratung|hilfe|sozial|unterstützung|pflege|gesundheit|schuldner|mieter|recht|betreuung|alltagsbegleitung|mobilitätshilfe|seelsorge|krisen)\b/i },
	{ category: 'Bewegung', match: /\b(bewegung|sport|gymnastik|yoga|tanz|tanzen|wandern|spazier|fitness|fahrrad|radtour|schwimm|lauf|qi\s*gong|tai\s*chi)\b/i },
	{ category: 'Bildung', match: /\b(bildung|kurs|workshop|seminar|vortrag|schule|lernen|sprache|deutschkurs|computer|digital|smartphone|lesen|lesung|nachhilfe|diskussion|ausbildung)\b/i },
	{ category: 'Freizeit', match: /\b(freizeit|treff|caf[eé]|spiel|spielen|bastel|musik|chor|theater|ausflug|fest|feier|kultur|garten|kochen|backen|kreativ|handarbeit|kino|ausstellung|senioren)\b/i },
	{ category: 'Links', match: /\b(link|links|portal|online-angebot|webverzeichnis)\b/i },
	{ category: 'Tipps', match: /\b(tipp|tipps|hinweis|ankündigung|news|aktuell|empfehlung|information)\b/i }
];

const LANGUAGE_MATCH_RULES: Array<{ language: (typeof HILFSANGEBOTE_LANGUAGES)[number]; match: RegExp }> = [
	{ language: 'Deutsch', match: /\b(deutsch|german)\b/i },
	{ language: 'Englisch', match: /\b(englisch|english)\b/i },
	{ language: 'Persisch', match: /\b(persisch|farsi|persian)\b/i },
	{ language: 'Polnisch', match: /\b(polnisch|polish|polski)\b/i },
	{ language: 'Russisch', match: /\b(russisch|russian|русский)\b/i },
	{ language: 'Ukrainisch', match: /\b(ukrainisch|ukrainian|українська)\b/i },
	{ language: 'Vietnamesisch', match: /\b(vietnamesisch|vietnamese|tiếng việt)\b/i }
];

const ACCESSIBILITY_MATCH_RULES: Array<{ item: (typeof HILFSANGEBOTE_ACCESSIBILITY)[number]; match: RegExp }> = [
	{ item: 'Bewegungsstörung', match: /\b(rollstuhl|barrierefrei|aufzug|fahrstuhl|rampe|gehbehinder|bewegungsstörung|mobilität|stufenlos)\b/i },
	{ item: 'Blindheit/Sehbehinderung', match: /\b(blind|sehbehinder|braille|taktil|großdruck|vorlese)\b/i },
	{ item: 'Gehörlosigkeit/Schwerhörigkeit', match: /\b(gehörlos|schwerhörig|gebärden|induktionsschleife|hörbehinder|untertitel)\b/i }
];

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractF2CoreCode(externalId: string): string {
	let cleaned = externalId.trim();
	const f2Match = cleaned.match(/[?&]F2=([^&#]+)/i) || cleaned.match(/^F2=(.+)$/i);
	if (f2Match) {
		cleaned = decodeURIComponent(f2Match[1]).trim();
	}
	const tokenMatch = cleaned.match(/^[0-9a-f]{8}(.+)[0-9a-f]{8}$/i);
	return tokenMatch ? tokenMatch[1] : cleaned;
}

export function htmlToParagraphPlainText(html: string): string {
	if (!html) return '';
	let text = html;
	text = text.replace(/\r\n/g, '\n');
	text = text.replace(/<br\s*\/?>/gi, '\n');
	text = text.replace(/<li[^>]*>/gi, '\n• ');
	text = text.replace(/<\/(p|div|h[1-6]|blockquote|tr)>/gi, '\n\n');
	text = text.replace(/<\/(li|ul|ol)>/gi, '\n');
	text = text.replace(/<[^>]+>/g, '');
	text = decodeHtmlEntities(text);
	text = text
		.split('\n')
		.map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
		.join('\n');
	text = text.replace(/\n{3,}/g, '\n\n').trim();
	return text;
}

export function formatIsoDateBerlin(date: Date): string {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: 'Europe/Berlin',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(date);

	const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
	const month = parts.find((p) => p.type === 'month')?.value ?? '01';
	const day = parts.find((p) => p.type === 'day')?.value ?? '01';
	return `${year}-${month}-${day}`;
}

export function formatGermanDateBerlin(date: Date): string {
	const iso = formatIsoDateBerlin(date);
	const [y, m, d] = iso.split('-');
	return `${d}.${m}.${y}`;
}

export function formatTimeBerlin(date: Date): string {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: 'Europe/Berlin',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).formatToParts(date);

	let hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
	if (hour === '24') hour = '00';
	const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
	return `${hour}:${minute}`;
}

export function addCalendarMonths(baseDate: Date, months: number): Date {
	const iso = formatIsoDateBerlin(baseDate);
	const [y, m, d] = iso.split('-').map(Number);
	const targetMonthIndex = m - 1 + months;
	const targetYear = y + Math.floor(targetMonthIndex / 12);
	const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
	const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
	const clampedDay = Math.min(d, lastDayOfTargetMonth);
	return new Date(Date.UTC(targetYear, normalizedMonth, clampedDay, 12, 0, 0));
}

export function parseSelectOptionsByName(
	html: string,
	selectName: string,
	includeZero = false
): HilfsangeboteOption[] {
	const escaped = escapeRegex(selectName);
	const selectRegex = new RegExp(
		`<select[^>]*name=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/select>`,
		'i'
	);
	const match = html.match(selectRegex);
	if (!match) return [];

	const options: HilfsangeboteOption[] = [];
	const optionRegex = /<option[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi;
	for (const m of match[1].matchAll(optionRegex)) {
		const id = decodeHtmlEntities(m[1]).trim();
		const name = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
		if (!includeZero && (id === '' || id === '0')) continue;
		options.push({ id, name: name || id });
	}
	return options;
}

export function parseSelectedOptionByName(html: string, selectName: string): string {
	const escaped = escapeRegex(selectName);
	const selectRegex = new RegExp(
		`<select[^>]*name=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/select>`,
		'i'
	);
	const match = html.match(selectRegex);
	if (!match) return '';
	const selectedMatch =
		match[1].match(/<option[^>]*value=["']([^"']*)["'][^>]*\bselected\b[^>]*>/i) ||
		match[1].match(/<option[^>]*\bselected\b[^>]*value=["']([^"']*)["'][^>]*>/i);
	return selectedMatch ? decodeHtmlEntities(selectedMatch[1]).trim() : '';
}

function getAttrValue(tagHtml: string, attrName: string): string | null {
	const escaped = escapeRegex(attrName);
	const doubleQuoted = tagHtml.match(new RegExp(`\\b${escaped}\\s*=\\s*"([^"]*)"`, 'i'));
	if (doubleQuoted) return decodeHtmlEntities(doubleQuoted[1]);
	const singleQuoted = tagHtml.match(new RegExp(`\\b${escaped}\\s*=\\s*'([^']*)'`, 'i'));
	if (singleQuoted) return decodeHtmlEntities(singleQuoted[1]);
	return null;
}

export function parseHiddenInputs(html: string): Record<string, string> {
	const result: Record<string, string> = {};
	const inputRegex = /<input\b[^>]*>/gi;
	for (const match of html.matchAll(inputRegex)) {
		const tag = match[0];
		const type = getAttrValue(tag, 'type')?.toLowerCase();
		if (type !== 'hidden') continue;
		const name = getAttrValue(tag, 'name');
		if (!name) continue;
		const value = getAttrValue(tag, 'value') ?? '';
		result[name] = value;
	}
	return result;
}

export function getTextInputValue(html: string, fieldName: string): string {
	const escaped = escapeRegex(fieldName);
	const inputRegex = new RegExp(`<input\\b[^>]*name=["']${escaped}["'][^>]*>`, 'i');
	const m = html.match(inputRegex);
	if (!m) return '';
	return getAttrValue(m[0], 'value') ?? '';
}

export function getTextareaValue(html: string, fieldName: string): string {
	const escaped = escapeRegex(fieldName);
	const regex = new RegExp(`<textarea\\b[^>]*name=["']${escaped}["'][^>]*>([\\s\\S]*?)<\\/textarea>`, 'i');
	const m = html.match(regex);
	return m ? decodeHtmlEntities(m[1]) : '';
}

export function parseCheckboxGroupOptions(html: string, fieldName: string): HilfsangeboteCheckboxOption[] {
	const escaped = escapeRegex(fieldName);
	const options: HilfsangeboteCheckboxOption[] = [];
	const labelRegex = /<label\b[^>]*>([\s\S]*?)<\/label>/gi;
	const targetInputRegex = new RegExp(`<input\\b[^>]*name=["']${escaped}["'][^>]*>`, 'i');

	for (const match of html.matchAll(labelRegex)) {
		const inner = match[1];
		const inputMatch = inner.match(targetInputRegex);
		if (!inputMatch) continue;
		const inputTag = inputMatch[0];
		const rawVal = getAttrValue(inputTag, 'value');
		const hasExplicitValue = rawVal !== null && rawVal.trim().length > 0;
		const checked = /\bchecked\b/i.test(inputTag);
		const labelText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
			.replace(/\u00a0/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		options.push({
			label: labelText,
			value: hasExplicitValue ? rawVal!.trim() : 'on',
			hasExplicitValue,
			checked
		});
	}

	return options;
}

export function parseEditFormFieldsFromHtml(html: string): HilfsangeboteFormFields {
	const hidden = parseHiddenInputs(html);
	const katOpts = parseCheckboxGroupOptions(html, 'kat[]');
	const spracheOpts = parseCheckboxGroupOptions(html, 'sprache[]');
	const barrOpts = parseCheckboxGroupOptions(html, 'barr[]');

	return {
		aid: hidden.aid || undefined,
		proof463: hidden.proof463 || undefined,
		id_anbieter: parseSelectedOptionByName(html, 'id_anbieter'),
		titel: getTextInputValue(html, 'titel'),
		text: getTextareaValue(html, 'text'),
		bemerkungen: getTextareaValue(html, 'bemerkungen'),
		veranst_ort: getTextInputValue(html, 'veranst_ort'),
		strasse: parseSelectedOptionByName(html, 'strasse'),
		hausnummer: getTextInputValue(html, 'hausnummer'),
		plz: getTextInputValue(html, 'plz'),
		ort: getTextInputValue(html, 'ort'),
		stadtplanlink: getTextareaValue(html, 'stadtplanlink'),
		preis_euro: getTextInputValue(html, 'preis_euro'),
		preis_cent: getTextInputValue(html, 'preis_cent'),
		von_datum: getTextInputValue(html, 'von_datum'),
		bis_datum: getTextInputValue(html, 'bis_datum'),
		projektleiter_name: getTextInputValue(html, 'projektleiter_name'),
		projektleiter_tel: getTextInputValue(html, 'projektleiter_tel'),
		projektleiter_email: getTextInputValue(html, 'projektleiter_email'),
		selectedCategories: katOpts.filter((o) => o.checked).map((o) => o.label),
		selectedLanguages: spracheOpts.filter((o) => o.checked).map((o) => o.label),
		selectedAccessibility: barrOpts.filter((o) => o.checked).map((o) => o.label)
	};
}

export function parseOfferListRows(
	html: string,
	linkTarget: 'angebote_edit2.php' | 'angebote_del2.php' = 'angebote_edit2.php'
): HilfsangeboteOfferListEntry[] {
	const entries: HilfsangeboteOfferListEntry[] = [];
	const escapedTarget = escapeRegex(linkTarget);
	const rowRegex = /<div\b[^>]*class=["'][^"']*\brow-fluid\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?=<div\b[^>]*class=["'][^"']*\brow-fluid\b|<\/div>|<\/form>|$)/gi;
	const linkRegex = new RegExp(`href=["'][^"']*${escapedTarget}\\?F2=([^"'&#]+)["']`, 'i');

	// Match each alert row block containing span7 + span2 + span2
	const blockRegex = new RegExp(
		`<div\\b[^>]*class=["'][^"']*alert[^"']*["'][^>]*>([\\s\\S]*?href=["'][^"']*${escapedTarget}\\?F2=([^"'&#]+)["'][\\s\\S]*?)<\\/div>\\s*<\\/div>`,
		'gi'
	);

	for (const m of html.matchAll(blockRegex)) {
		const blockHtml = m[1];
		const f2 = decodeURIComponent(m[2]).trim();
		const plainText = decodeHtmlEntities(blockHtml.replace(/<[^>]+>/g, ' '))
			.replace(/\s+/g, ' ')
			.trim();
		const statusMatch = plainText.match(/\b(aktiv|inaktiv)\b/i);
		entries.push({
			f2,
			coreCode: extractF2CoreCode(f2),
			text: plainText,
			status: statusMatch ? statusMatch[1].toLowerCase() : ''
		});
	}

	if (entries.length === 0) {
		// Fallback: scan for links directly if DOM nesting differs
		const directLinkRegex = new RegExp(
			`href=["'][^"']*${escapedTarget}\\?F2=([^"'&#]+)["']`,
			'gi'
		);
		for (const m of html.matchAll(directLinkRegex)) {
			const f2 = decodeURIComponent(m[1]).trim();
			const idx = m.index ?? 0;
			const contextStart = Math.max(0, idx - 500);
			const snippet = decodeHtmlEntities(
				html.slice(contextStart, idx).replace(/<[^>]+>/g, ' ')
			)
				.replace(/\s+/g, ' ')
				.trim();
			const statusMatch = snippet.match(/\b(aktiv|inaktiv)\b/i);
			entries.push({
				f2,
				coreCode: extractF2CoreCode(f2),
				text: snippet,
				status: statusMatch ? statusMatch[1].toLowerCase() : ''
			});
		}
	}

	void rowRegex;
	void linkRegex;
	return entries;
}

export function normalizeStreetName(name: string): string {
	return name
		.toLowerCase()
		.trim()
		.replace(/straße\b/g, 'strasse')
		.replace(/str\.?\b/g, 'strasse')
		.replace(/[-\s]+/g, ' ')
		.trim();
}

export function extractStreetAndHouseNumber(venue?: ExternalEvent['venue']): {
	street: string;
	houseNumber: string;
} {
	if (!venue) return { street: '', houseNumber: '' };
	if (venue.street?.trim()) {
		return {
			street: venue.street.trim(),
			houseNumber: (venue.houseNumber || '').trim()
		};
	}

	const address = venue.address?.trim() || '';
	if (!address) return { street: '', houseNumber: '' };

	const match = address.match(/^(.+?)\s+(\d+\s*[a-zA-Z]?(?:\s*[-/]\s*\d+[a-zA-Z]?)?)$/);
	if (match) {
		return {
			street: match[1].trim(),
			houseNumber: match[2].trim()
		};
	}

	return { street: address, houseNumber: (venue.houseNumber || '').trim() };
}

export function matchStreetOptionId(
	streetName: string,
	options: HilfsangeboteOption[]
): string | null {
	if (!streetName.trim() || options.length === 0) return null;
	const target = normalizeStreetName(streetName);
	if (!target) return null;

	const exact = options.find((o) => o.id !== '0' && normalizeStreetName(o.name) === target);
	if (exact) return exact.id;

	const partial = options.find((o) => {
		if (o.id === '0') return false;
		const norm = normalizeStreetName(o.name);
		return norm.length >= 4 && (target.includes(norm) || norm.includes(target));
	});
	return partial ? partial.id : null;
}

export function resolveAnbieterId(
	event: ExternalEvent,
	options: HilfsangeboteOption[],
	configuredId?: string,
	configuredName?: string,
	existingId?: string
): string {
	const trimmedId = configuredId?.trim();
	if (trimmedId && trimmedId !== '0') {
		if (options.length === 0 || options.some((o) => o.id === trimmedId)) {
			return trimmedId;
		}
	}

	const candidates = [
		configuredName,
		event.organizer?.name,
		event.venue?.name,
		event.location
	]
		.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
		.map((v) => v.trim().toLowerCase());

	for (const candidate of candidates) {
		const exact = options.find((o) => o.id !== '0' && o.name.toLowerCase() === candidate);
		if (exact) return exact.id;
	}

	for (const candidate of candidates) {
		const partial = options.find((o) => {
			if (o.id === '0') return false;
			const optName = o.name.toLowerCase();
			return optName.length >= 4 && (candidate.includes(optName) || optName.includes(candidate));
		});
		if (partial) return partial.id;
	}

	if (existingId && existingId !== '0') {
		return existingId;
	}

	const nonZero = options.filter((o) => o.id !== '0');
	if (nonZero.length === 1) {
		return nonZero[0].id;
	}

	return '0';
}

function normalizeStringArraySetting(val: unknown): string[] {
	if (!val) return [];
	if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
	if (typeof val === 'string' && val.trim()) {
		try {
			const parsed = JSON.parse(val);
			if (Array.isArray(parsed)) return parsed.map((x) => String(x).trim()).filter(Boolean);
		} catch {
			// comma-separated fallback
		}
		return val.split(',').map((s) => s.trim()).filter(Boolean);
	}
	return [];
}

export function resolveHilfsangeboteCategories(
	event: ExternalEvent,
	configuredCategories?: unknown,
	isAnnouncement = false
): string[] {
	const matched = new Set<string>();
	const validMap = new Map<string, string>(
		HILFSANGEBOTE_CATEGORIES.map((c) => [c.toLowerCase(), c])
	);

	for (const cfg of normalizeStringArraySetting(configuredCategories)) {
		const found = validMap.get(cfg.toLowerCase());
		if (found) matched.add(found);
	}

	const explicitMeta = normalizeStringArraySetting(event.metadata?.hilfsangeboteCategories);
	for (const m of explicitMeta) {
		const found = validMap.get(m.toLowerCase());
		if (found) matched.add(found);
	}

	const textSources: string[] = [];
	if (Array.isArray(event.tags)) {
		for (const t of event.tags) {
			const name = typeof t === 'string' ? t : t?.name;
			if (!name) continue;
			const direct = validMap.get(name.trim().toLowerCase());
			if (direct) matched.add(direct);
			textSources.push(name);
		}
	}
	if (event.metadata?.categoryBerlinDotDe) {
		textSources.push(String(event.metadata.categoryBerlinDotDe));
	}
	if (event.summary) textSources.push(event.summary);

	if (matched.size === 0) {
		const combined = textSources.join(' ');
		for (const rule of CATEGORY_MATCH_RULES) {
			if (rule.match.test(combined)) {
				matched.add(rule.category);
			}
		}
	}

	if (matched.size === 0) {
		matched.add(isAnnouncement ? 'Tipps' : 'Freizeit');
	}

	return Array.from(matched);
}

export function resolveHilfsangeboteLanguages(
	event: ExternalEvent,
	configuredLanguages?: unknown
): string[] {
	const matched = new Set<string>();
	const validMap = new Map<string, string>(
		HILFSANGEBOTE_LANGUAGES.map((l) => [l.toLowerCase(), l])
	);

	for (const cfg of normalizeStringArraySetting(configuredLanguages)) {
		const found = validMap.get(cfg.toLowerCase());
		if (found) matched.add(found);
	}

	if (Array.isArray(event.tags)) {
		for (const t of event.tags) {
			const name = typeof t === 'string' ? t : t?.name;
			if (!name) continue;
			const direct = validMap.get(name.trim().toLowerCase());
			if (direct) matched.add(direct);
			for (const rule of LANGUAGE_MATCH_RULES) {
				if (rule.match.test(name)) {
					matched.add(rule.language);
				}
			}
		}
	}

	if (matched.size === 0) {
		matched.add('Deutsch');
	}

	return Array.from(matched);
}

export function resolveHilfsangeboteAccessibility(
	event: ExternalEvent,
	configuredAccessibility?: unknown
): string[] {
	const matched = new Set<string>();
	const validMap = new Map<string, string>(
		HILFSANGEBOTE_ACCESSIBILITY.map((a) => [a.toLowerCase(), a])
	);

	for (const cfg of normalizeStringArraySetting(configuredAccessibility)) {
		const found = validMap.get(cfg.toLowerCase());
		if (found) matched.add(found);
	}

	const textSources: string[] = [];
	if (event.venue?.inclusivitySupport) textSources.push(event.venue.inclusivitySupport);
	if (Array.isArray(event.venues)) {
		for (const v of event.venues) {
			if (v.inclusivitySupport) textSources.push(v.inclusivitySupport);
		}
	}
	if (Array.isArray(event.tags)) {
		for (const t of event.tags) {
			const name = typeof t === 'string' ? t : t?.name;
			if (!name) continue;
			const direct = validMap.get(name.trim().toLowerCase());
			if (direct) matched.add(direct);
			textSources.push(name);
		}
	}

	const combined = textSources.join(' ');
	if (combined) {
		for (const rule of ACCESSIBILITY_MATCH_RULES) {
			if (rule.match.test(combined)) {
				matched.add(rule.item);
			}
		}
	}

	return Array.from(matched);
}

export function computeOfferDatesAndRemarks(
	event: ExternalEvent,
	options: {
		offerValidityMonths?: number;
		defaultRemark?: string;
		now?: Date;
	} = {}
): {
	vonDatum: string;
	bisDatum: string;
	bemerkungen: string;
	preisEuro: string;
	preisCent: string;
} {
	const now = options.now ?? new Date();
	const validityMonths = Math.max(1, Math.min(60, Number(options.offerValidityMonths) || 12));
	const isAnnouncement = event.metadata?.entityType === 'announcement';
	const rrule = !isAnnouncement && Array.isArray(event.recurrence) && event.recurrence.length > 0
		? event.recurrence[0]
		: null;
	const hasRecurrence = Boolean(rrule);

	const startDate = event.startDateTime ? new Date(event.startDateTime) : now;
	const rawEndDate = event.endDateTime ? new Date(event.endDateTime) : startDate;
	const isUtcMidnight =
		Boolean(event.isAllDay) &&
		startDate.getUTCHours() === 0 &&
		startDate.getUTCMinutes() === 0 &&
		(!event.endDateTime || (rawEndDate.getUTCHours() === 0 && rawEndDate.getUTCMinutes() === 0));

	let inclusiveEndDate = rawEndDate;
	if (event.isAllDay && event.endDateTime && rawEndDate.getTime() > startDate.getTime()) {
		if (isUtcMidnight || formatTimeBerlin(rawEndDate) === '00:00') {
			inclusiveEndDate = new Date(rawEndDate.getTime() - 1);
		}
	}

	const vonDatum = !isAnnouncement && isUtcMidnight
		? startDate.toISOString().slice(0, 10)
		: formatIsoDateBerlin(startDate);
	let bisDatum: string;

	if (isAnnouncement) {
		const anchor = startDate.getTime() > now.getTime() ? startDate : now;
		bisDatum = formatIsoDateBerlin(addCalendarMonths(anchor, validityMonths));
	} else if (hasRecurrence && rrule) {
		const untilMatch = rrule.match(/UNTIL=(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/i);
		if (untilMatch) {
			if (untilMatch[7]) {
				const untilDate = new Date(
					Date.UTC(
						Number(untilMatch[1]),
						Number(untilMatch[2]) - 1,
						Number(untilMatch[3]),
						Number(untilMatch[4] || '23'),
						Number(untilMatch[5] || '59'),
						Number(untilMatch[6] || '59')
					)
				);
				bisDatum = formatIsoDateBerlin(untilDate);
			} else {
				bisDatum = `${untilMatch[1]}-${untilMatch[2]}-${untilMatch[3]}`;
			}
		} else if (/COUNT=\d+/i.test(rrule)) {
			const exdates = Array.isArray(event.metadata?.exdates)
				? (event.metadata!.exdates as string[])
				: undefined;
			const instances = expandRecurrence(
				rrule,
				startDate,
				event.endDateTime ? rawEndDate : null,
				500,
				false,
				event.startTimeZone,
				exdates
			);
			const last = instances.length > 0 ? instances[instances.length - 1] : null;
			const lastEnd = last ? (last.end ?? last.date) : inclusiveEndDate;
			bisDatum = isUtcMidnight ? lastEnd.toISOString().slice(0, 10) : formatIsoDateBerlin(lastEnd);
		} else {
			const anchor = startDate.getTime() > now.getTime() ? startDate : now;
			bisDatum = formatIsoDateBerlin(addCalendarMonths(anchor, validityMonths));
		}
	} else {
		bisDatum = isUtcMidnight
			? inclusiveEndDate.toISOString().slice(0, 10)
			: formatIsoDateBerlin(inclusiveEndDate);
	}

	if (bisDatum < vonDatum) {
		bisDatum = vonDatum;
	}

	const remarkParts: string[] = [];

	if (hasRecurrence && rrule) {
		let recText = formatRecurrenceText(rrule, {
			locale: 'de',
			includeEnd: false,
			dtstart: startDate
		});
		if (recText) {
			recText = recText.charAt(0).toUpperCase() + recText.slice(1);
			if (!event.isAllDay && event.startDateTime) {
				const startTime = formatTimeBerlin(startDate);
				const endTime = event.endDateTime ? formatTimeBerlin(rawEndDate) : '';
				const timeStr = endTime && endTime !== startTime
					? `${startTime} – ${endTime} Uhr`
					: `ab ${startTime} Uhr`;
				remarkParts.push(`${recText}, ${timeStr}`);
			} else {
				remarkParts.push(recText);
			}
		}
	} else if (!isAnnouncement && event.startDateTime) {
		const formatIsoToDe = (iso: string) => {
			const [y, m, d] = iso.split('-');
			return `${d}.${m}.${y}`;
		};
		const startFmt = isUtcMidnight ? formatIsoToDe(vonDatum) : formatGermanDateBerlin(startDate);
		const endFmt = isUtcMidnight ? formatIsoToDe(bisDatum) : formatGermanDateBerlin(inclusiveEndDate);
		if (event.isAllDay) {
			remarkParts.push(
				endFmt !== startFmt
					? `Termin: ${startFmt} – ${endFmt}`
					: `Termin: ${startFmt}`
			);
		} else {
			const startTime = formatTimeBerlin(startDate);
			const endTime = event.endDateTime ? formatTimeBerlin(rawEndDate) : '';
			if (endFmt !== startFmt) {
				const timeSuffix = endTime ? ` (${startTime} – ${endTime} Uhr)` : ` (ab ${startTime} Uhr)`;
				remarkParts.push(`Termin: ${startFmt} – ${endFmt}${timeSuffix}`);
			} else {
				const timeStr = endTime && endTime !== startTime
					? `${startTime} – ${endTime} Uhr`
					: `ab ${startTime} Uhr`;
				remarkParts.push(`Termin: ${startFmt}, ${timeStr}`);
			}
		}
	}

	let preisEuro = '0';
	let preisCent = '00';
	if (event.ticketPriceUnknown && !event.ticketPrice) {
		preisEuro = '';
		preisCent = '';
	} else {
		const pricing = parsePricing(event.ticketPrice);
		if (!pricing.isFree) {
			const numeric = Number.parseFloat(pricing.priceValue.replace(',', '.'));
			if (Number.isFinite(numeric) && numeric > 0) {
				if (numeric > 100) {
					preisEuro = '100';
					preisCent = '00';
					remarkParts.push(`Kosten: ${event.ticketPrice!.trim()}`);
				} else {
					const euros = Math.floor(numeric);
					const cents = Math.round((numeric - euros) * 100);
					preisEuro = String(euros);
					preisCent = String(cents).padStart(2, '0');
				}
			}
		} else if (event.ticketPrice?.trim() && /spende/i.test(event.ticketPrice)) {
			remarkParts.push(`Kosten: ${event.ticketPrice.trim()}`);
		}
	}

	if (options.defaultRemark?.trim()) {
		remarkParts.push(options.defaultRemark.trim());
	}

	return {
		vonDatum,
		bisDatum,
		bemerkungen: remarkParts.join('\n'),
		preisEuro,
		preisCent
	};
}

/**
 * Synchronization provider for hilfsangebote.de (`/ha_admin/`).
 *
 * Publishes events, event series (as single ongoing offers), and announcements
 * as offers/services via HTTP Basic Authenticated PHP admin forms.
 */
export class HilfsangeboteDeProvider implements SyncProvider {
	readonly type: ProviderType = 'hilfsangebote-de';
	readonly name = 'Hilfsangebote.de';
	readonly supportedDirections: SyncDirection[] = ['push'];
	readonly supportedEntityTypes: ('event' | 'announcement')[] = ['event', 'announcement'];
	readonly supportsWebhooks = false;
	readonly supportsNativeRecurrence = true;
	readonly defaultLanguage = 'de';
	readonly supportsNativeSignUp = false;

	private config?: SyncConfig;
	private baseUrl = 'https://www.hilfsangebote.de/ha_admin';
	private sessionCookies = new Map<string, string>();

	async initialize(config: SyncConfig): Promise<void> {
		this.config = config;
		this.baseUrl = (config.settings?.baseUrl || 'https://www.hilfsangebote.de/ha_admin').replace(/\/+$/, '');
		this.sessionCookies.clear();
	}

	async validateConnection(): Promise<boolean> {
		try {
			const html = await this.fetchAddFormHtml();
			return /<select[^>]*name=["']id_anbieter["']/i.test(html) || /name=["']beitritt["']/i.test(html);
		} catch (error) {
			console.error('[HilfsangeboteDeProvider] validateConnection failed:', error);
			return false;
		}
	}

	async listAnbieter(): Promise<HilfsangeboteOption[]> {
		const html = await this.fetchAddFormHtml();
		return parseSelectOptionsByName(html, 'id_anbieter', false);
	}

	shouldSyncEvent(event: any): boolean {
		if (!event) return false;
		if (event.status === 'cancelled' || event.status === 'tentative') return false;
		if (event.isPublic === false || event.metadata?.isPublic === false) return false;
		if (
			event.recurringEventId ||
			event.isException ||
			event.metadata?.recurringEventId ||
			event.metadata?.isException
		) {
			return false;
		}
		return true;
	}

	async pullEvents(): Promise<{ events: ExternalEvent[]; nextSyncToken?: string }> {
		throw new Error('Hilfsangebote.de provider does not support pulling events (unidirectional push only)');
	}

	async pushEvent(event: ExternalEvent): Promise<{ externalId: string; etag?: string }> {
		if (!this.config) throw new Error('Provider not initialized');

		const formHtml = await this.fetchAddFormHtml();
		const params = this.buildOfferFormParams(event, formHtml);
		const expectedTitle = params.get('titel') || '';

		const existingRows = await this.searchEditList(expectedTitle).catch(() => []);
		const existingCoreCodes = new Set(existingRows.map((r) => r.coreCode));

		const addUrl = `${this.baseUrl}/angebote_add.php`;
		const { finalUrl, bodyText } = await this.postForm(addUrl, params, `${addUrl}?m=4`);

		const directF2 = this.extractF2FromResponse(finalUrl, bodyText);
		if (directF2) {
			return { externalId: directF2 };
		}

		const afterRows = await this.searchEditList(expectedTitle);
		const matched = this.matchCreatedOffer(afterRows, existingCoreCodes, expectedTitle);
		if (matched) {
			return { externalId: matched.f2 };
		}

		const fullRows = await this.listAllEditOffers();
		const fallbackMatched = this.matchCreatedOffer(fullRows, existingCoreCodes, expectedTitle);
		if (fallbackMatched) {
			return { externalId: fallbackMatched.f2 };
		}

		throw new Error('Hilfsangebote.de: offer submitted but created record F2 ID could not be determined');
	}

	async updateEvent(externalId: string, event: ExternalEvent): Promise<{ etag?: string }> {
		if (!this.config) throw new Error('Provider not initialized');

		const { f2, html } = await this.loadEditFormForExternalId(externalId);
		const existingFields = parseEditFormFieldsFromHtml(html);
		const params = this.buildOfferFormParams(event, html, existingFields, f2);

		const editUrl = `${this.baseUrl}/angebote_edit2.php`;
		const { bodyText } = await this.postForm(editUrl, params, `${editUrl}?F2=${encodeURIComponent(f2)}`);

		if (/HTTP\s*401|Authorization Required/i.test(bodyText)) {
			throw new Error(`Hilfsangebote.de: authorization failed while updating offer ${f2}`);
		}

		return {};
	}

	async deleteEvent(externalId: string): Promise<void> {
		if (!this.config) throw new Error('Provider not initialized');
		const coreCode = extractF2CoreCode(externalId);
		if (!coreCode) return;

		const delListRows = await this.listAllDeleteOffers();
		const targetRow = delListRows.find((r) => r.coreCode === coreCode || r.f2 === externalId);
		if (!targetRow) {
			console.warn(`[HilfsangeboteDeProvider] Offer ${externalId} not found in delete list; skipping.`);
			return;
		}

		const delUrl = `${this.baseUrl}/angebote_del2.php?F2=${encodeURIComponent(targetRow.f2)}`;
		const res = await this.authedFetch(delUrl);
		if (!res.ok) {
			throw new Error(`Hilfsangebote.de: failed to delete offer ${targetRow.f2} (status ${res.status})`);
		}

		const html = await res.text();
		const confirmFormMatch = html.match(/<form\b([^>]*)>([\s\S]*?)<\/form>/i);
		if (confirmFormMatch && /angebote_del2\.php/i.test(confirmFormMatch[1])) {
			const actionAttr = getAttrValue(confirmFormMatch[1], 'action') || 'angebote_del2.php';
			const formInner = confirmFormMatch[2];
			const confirmParams = new URLSearchParams();
			for (const [k, v] of Object.entries(parseHiddenInputs(formInner))) {
				confirmParams.set(k, v);
			}
			const submitMatch = formInner.match(/<input\b[^>]*type=["']submit["'][^>]*>/i);
			if (submitMatch) {
				const submitName = getAttrValue(submitMatch[0], 'name');
				const submitValue = getAttrValue(submitMatch[0], 'value') ?? 'löschen';
				if (submitName) {
					confirmParams.set(submitName, submitValue);
				}
			}
			const postUrl = new URL(actionAttr, delUrl).toString();
			await this.postForm(postUrl, confirmParams, delUrl);
		}
	}

	async processWebhook(_payload: any): Promise<{
		changes: Array<{ externalId: string; changeType: 'created' | 'updated' | 'deleted' }>;
	}> {
		return { changes: [] };
	}

	public buildOfferFormParams(
		event: ExternalEvent,
		formHtml: string,
		existing?: HilfsangeboteFormFields,
		editF2?: string
	): URLSearchParams {
		const isAnnouncement = event.metadata?.entityType === 'announcement';
		const settings = this.config?.settings || {};

		const anbieterOptions = parseSelectOptionsByName(formHtml, 'id_anbieter', true);
		const strasseOptions = parseSelectOptionsByName(formHtml, 'strasse', true);
		const hidden = parseHiddenInputs(formHtml);

		const anbieterId = resolveAnbieterId(
			event,
			anbieterOptions,
			settings.anbieterId,
			settings.anbieterName || settings.company,
			existing?.id_anbieter
		);

		const titel = (event.summary || '').replace(/\s+/g, ' ').trim() || 'Angebot';
		const formattedDescription = formatProviderDescription(event, {
			supportsHtml: false,
			defaultLanguage: this.defaultLanguage,
			configLanguage: settings.preferredLanguage,
			skipSignUpPrompt: this.supportsNativeSignUp
		});
		const plainText = formattedDescription ? htmlToParagraphPlainText(formattedDescription) : '';

		const { vonDatum, bisDatum, bemerkungen, preisEuro, preisCent } = computeOfferDatesAndRemarks(event, {
			offerValidityMonths: settings.offerValidityMonths,
			defaultRemark: settings.defaultRemark
		});

		const venue = event.venue;
		const { street, houseNumber } = extractStreetAndHouseNumber(venue);
		const matchedStreetId = matchStreetOptionId(street, strasseOptions);

		let veranstOrt = venue?.name?.trim() || event.location?.trim() || '';
		if (street && !matchedStreetId) {
			const streetFull = `${street}${houseNumber ? ` ${houseNumber}` : ''}`.trim();
			if (streetFull && !veranstOrt.toLowerCase().includes(street.toLowerCase())) {
				veranstOrt = veranstOrt ? `${veranstOrt}, ${streetFull}` : streetFull;
			}
		}

		const stadtplanlink =
			typeof venue?.latitude === 'number' && typeof venue?.longitude === 'number'
				? `https://www.openstreetmap.org/?mlat=${venue.latitude}&mlon=${venue.longitude}#map=17/${venue.latitude}/${venue.longitude}`
				: existing?.stadtplanlink || 'https://www.openstreetmap.org/';

		const contactName =
			event.organizer?.name?.trim() ||
			event.signUp?.contact?.name?.trim() ||
			settings.defaultContactName?.trim() ||
			'';
		const contactPhone =
			event.organizer?.phone?.trim() ||
			event.signUp?.contact?.phone?.trim() ||
			settings.defaultContactPhone?.trim() ||
			'';
		const contactEmail =
			event.organizer?.email?.trim() ||
			event.signUp?.contact?.email?.trim() ||
			settings.defaultContactEmail?.trim() ||
			'';

		const targetCategories = resolveHilfsangeboteCategories(
			event,
			settings.hilfsangeboteCategories,
			isAnnouncement
		);
		const targetLanguages = resolveHilfsangeboteLanguages(
			event,
			settings.hilfsangeboteLanguages
		);
		const targetAccessibility = resolveHilfsangeboteAccessibility(
			event,
			settings.hilfsangeboteAccessibility
		);

		const params = new URLSearchParams();
		if (editF2 && hidden.aid) {
			params.set('aid', hidden.aid);
		}
		if (hidden.proof463 !== undefined) {
			params.set('proof463', hidden.proof463);
		}

		params.set('id_anbieter', anbieterId);
		params.set('titel', titel);
		params.set('text', plainText);
		params.set('bemerkungen', bemerkungen);
		params.set('veranst_ort', veranstOrt);
		params.set('strasse', matchedStreetId ?? '0');
		params.set('hausnummer', houseNumber);
		params.set('plz', venue?.zip?.trim() || '');
		params.set('ort', venue?.city?.trim() || (venue?.zip ? 'Berlin' : ''));
		params.set('stadtplanlink', stadtplanlink);
		params.set('preis_euro', preisEuro);
		params.set('preis_cent', preisCent);
		params.set('von_datum', vonDatum);
		params.set('bis_datum', bisDatum);
		params.set('projektleiter_name', contactName);
		params.set('projektleiter_tel', contactPhone);
		params.set('projektleiter_email', contactEmail);

		this.appendCheckboxSelections(params, formHtml, 'kat[]', targetCategories);
		this.appendCheckboxSelections(params, formHtml, 'sprache[]', targetLanguages);
		this.appendCheckboxSelections(params, formHtml, 'barr[]', targetAccessibility);

		params.set('send', editF2 ? 'Angebot ändern' : 'Angebot hinzufügen');
		return params;
	}

	private appendCheckboxSelections(
		params: URLSearchParams,
		formHtml: string,
		fieldName: string,
		desiredLabels: string[]
	): void {
		if (desiredLabels.length === 0) return;
		const desiredLower = new Set(desiredLabels.map((l) => l.trim().toLowerCase()));
		const options = parseCheckboxGroupOptions(formHtml, fieldName);

		if (options.length === 0) {
			for (const label of desiredLabels) {
				params.append(fieldName, label);
			}
			return;
		}

		for (const opt of options) {
			if (desiredLower.has(opt.label.toLowerCase())) {
				params.append(fieldName, opt.hasExplicitValue ? opt.value : 'on');
			}
		}
	}

	private extractF2FromResponse(finalUrl: string, html: string): string | null {
		const urlMatch = finalUrl.match(/[?&]F2=([^&#]+)/i);
		if (urlMatch) return decodeURIComponent(urlMatch[1]).trim();

		const linkMatch = html.match(/angebote_edit2\.php\?F2=([^"'&#]+)/i);
		if (linkMatch) return decodeURIComponent(linkMatch[1]).trim();

		return null;
	}

	private matchCreatedOffer(
		rows: HilfsangeboteOfferListEntry[],
		previousCoreCodes: Set<string>,
		expectedTitle: string
	): HilfsangeboteOfferListEntry | null {
		const normTitle = expectedTitle.trim().toLowerCase();
		const titleMatches = rows.filter((r) => r.text.toLowerCase().includes(normTitle));
		const newTitleMatches = titleMatches.filter((r) => !previousCoreCodes.has(r.coreCode));
		if (newTitleMatches.length > 0) {
			return newTitleMatches[newTitleMatches.length - 1];
		}
		if (titleMatches.length > 0) {
			return titleMatches[titleMatches.length - 1];
		}
		const anyNew = rows.filter((r) => !previousCoreCodes.has(r.coreCode));
		return anyNew.length === 1 ? anyNew[0] : null;
	}

	private async loadEditFormForExternalId(externalId: string): Promise<{ f2: string; html: string }> {
		const directUrl = `${this.baseUrl}/angebote_edit2.php?F2=${encodeURIComponent(externalId)}`;
		const directRes = await this.authedFetch(directUrl);
		if (directRes.ok) {
			const html = await directRes.text();
			const hidden = parseHiddenInputs(html);
			if (hidden.aid && /name=["']angebot_edit["']/i.test(html)) {
				return { f2: externalId, html };
			}
		}

		const coreCode = extractF2CoreCode(externalId);
		const rows = await this.listAllEditOffers();
		const matched = rows.find((r) => r.coreCode === coreCode || r.f2 === externalId);
		if (!matched) {
			throw new Error(`404: Hilfsangebote.de offer not found (${externalId})`);
		}

		const freshUrl = `${this.baseUrl}/angebote_edit2.php?F2=${encodeURIComponent(matched.f2)}`;
		const freshRes = await this.authedFetch(freshUrl);
		if (!freshRes.ok) {
			throw new Error(`Hilfsangebote.de: failed to load offer ${matched.f2} (status ${freshRes.status})`);
		}
		const freshHtml = await freshRes.text();
		const freshHidden = parseHiddenInputs(freshHtml);
		if (!freshHidden.aid) {
			throw new Error(`404: Hilfsangebote.de offer ${matched.f2} missing aid field`);
		}

		return { f2: matched.f2, html: freshHtml };
	}

	private async fetchAddFormHtml(): Promise<string> {
		const url = `${this.baseUrl}/angebote_add.php?m=4`;
		const res = await this.authedFetch(url);
		if (!res.ok) {
			throw new Error(`Hilfsangebote.de: failed to fetch create form (status ${res.status})`);
		}
		return await res.text();
	}

	private async searchEditList(titleFilter: string): Promise<HilfsangeboteOfferListEntry[]> {
		const url = `${this.baseUrl}/angebote_edit.php`;
		const params = new URLSearchParams();
		params.set('string_filter', titleFilter);
		params.set('string_anbieter', '');
		params.set('string_traeger', '');
		params.set('send', 'finden');
		const { bodyText } = await this.postForm(url, params, `${url}?m=4`);
		return parseOfferListRows(bodyText, 'angebote_edit2.php');
	}

	private async listAllEditOffers(): Promise<HilfsangeboteOfferListEntry[]> {
		const url = `${this.baseUrl}/angebote_edit.php?m=4`;
		const res = await this.authedFetch(url);
		if (!res.ok) {
			throw new Error(`Hilfsangebote.de: failed to load offers list (status ${res.status})`);
		}
		const html = await res.text();
		return parseOfferListRows(html, 'angebote_edit2.php');
	}

	private async listAllDeleteOffers(): Promise<HilfsangeboteOfferListEntry[]> {
		const url = `${this.baseUrl}/angebote_del.php?m=4`;
		const res = await this.authedFetch(url);
		if (!res.ok) {
			throw new Error(`Hilfsangebote.de: failed to load delete offers list (status ${res.status})`);
		}
		const html = await res.text();
		return parseOfferListRows(html, 'angebote_del2.php');
	}

	private getBasicAuthHeader(): string {
		const username = this.config?.credentials?.username || this.config?.settings?.username;
		const password = this.config?.credentials?.password || this.config?.settings?.password;
		if (!username || !password) {
			throw new Error('Hilfsangebote.de: username and password credentials are required');
		}
		const encoded = Buffer.from(`${username}:${password}`, 'utf-8').toString('base64');
		return `Basic ${encoded}`;
	}

	private captureCookies(response: Response): void {
		const setCookies = typeof (response.headers as any).getSetCookie === 'function'
			? ((response.headers as any).getSetCookie() as string[])
			: response.headers.get('set-cookie')
				? [response.headers.get('set-cookie') as string]
				: [];

		for (const raw of setCookies) {
			if (!raw) continue;
			const firstPart = raw.split(';')[0];
			const eqIndex = firstPart.indexOf('=');
			if (eqIndex > 0) {
				const name = firstPart.slice(0, eqIndex).trim();
				const val = firstPart.slice(eqIndex + 1).trim();
				this.sessionCookies.set(name, val);
			}
		}
	}

	private getCookieHeader(): string {
		return Array.from(this.sessionCookies.entries())
			.map(([k, v]) => `${k}=${v}`)
			.join('; ');
	}

	private async rawAuthedFetch(url: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		headers.set('Authorization', this.getBasicAuthHeader());
		if (!headers.has('User-Agent')) {
			headers.set('User-Agent', 'Mozilla/5.0');
		}
		const cookie = this.getCookieHeader();
		if (cookie) {
			headers.set('Cookie', cookie);
		}

		const response = await fetch(url, {
			...init,
			headers,
			redirect: 'manual'
		});
		this.captureCookies(response);
		return response;
	}

	private async authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
		let response = await this.rawAuthedFetch(url, init);
		let hops = 0;

		while (response.status >= 300 && response.status < 400 && hops < 5) {
			const location = response.headers.get('location');
			if (!location) break;
			const nextUrl = new URL(location, url).toString();
			response = await this.rawAuthedFetch(nextUrl, { method: 'GET' });
			hops++;
		}

		if (response.status === 401) {
			throw new Error('Hilfsangebote.de: HTTP 401 Unauthorized (check username/password)');
		}

		return response;
	}

	private async postForm(
		url: string,
		params: URLSearchParams,
		referer: string
	): Promise<{ finalUrl: string; bodyText: string }> {
		const response = await this.rawAuthedFetch(url, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
				Referer: referer
			},
			body: params.toString()
		});

		if (response.status === 401) {
			throw new Error('Hilfsangebote.de: HTTP 401 Unauthorized during form submission');
		}

		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.get('location');
			if (location) {
				const nextUrl = new URL(location, url).toString();
				const followed = await this.authedFetch(nextUrl);
				const bodyText = await followed.text();
				return { finalUrl: nextUrl, bodyText };
			}
		}

		if (!response.ok) {
			throw new Error(`Hilfsangebote.de: form submission failed with status ${response.status}`);
		}

		const bodyText = await response.text();
		return { finalUrl: url, bodyText };
	}
}
