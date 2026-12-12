import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	HilfsangeboteDeProvider,
	extractF2CoreCode,
	htmlToParagraphPlainText,
	parseSelectOptionsByName,
	parseCheckboxGroupOptions,
	parseEditFormFieldsFromHtml,
	parseOfferListRows,
	computeOfferDatesAndRemarks,
	resolveAnbieterId,
	matchStreetOptionId,
	resolveHilfsangeboteCategories,
	resolveHilfsangeboteLanguages,
	resolveHilfsangeboteAccessibility
} from './hilfsangebote-de';
import type { ExternalEvent, SyncConfig } from '../types';

const SAMPLE_ADD_FORM_HTML = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
<form name="beitritt" action="/ha_admin/angebote_add.php" method="post">
  <select name="id_anbieter">
    <option value="0">-- bitte ausw&auml;hlen --</option>
    <option value="123">Abenteuer-Umweltspielplatz Marzahn Nord</option>
    <option value="188">Mobilit&auml;tshilfedienst im BALL e.V.</option>
  </select>
  <input type="text" name="titel" value="">
  <textarea name="text"></textarea>
  <textarea name="bemerkungen"></textarea>
  <input type="text" name="veranst_ort" value="">
  <select name="strasse">
    <option value="0">--</option>
    <option value="1">Achardstra&szlig;e</option>
    <option value="1257">Marchwitzastra&szlig;e</option>
  </select>
  <input type="text" name="hausnummer" value="">
  <input type="text" name="plz" value="">
  <input type="text" name="ort" value="">
  <textarea name="stadtplanlink">https://www.openstreetmap.org/</textarea>
  <input type="number" name="preis_euro" min="0" max="100" value="">
  <input type="number" name="preis_cent" min="0" max="100" value="">
  <input type="date" name="von_datum" required value="">
  <input type="date" name="bis_datum" required value="">
  <input type="text" name="projektleiter_name" value="">
  <input type="text" name="projektleiter_tel" value="">
  <input type="text" name="projektleiter_email" value="">
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Beratung</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Bewegung</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Bildung</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Freizeit</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Links</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Tipps</label>
  <label class="checkbox"><input type="checkbox" name="sprache[]" checked>&nbsp;Deutsch</label>
  <label class="checkbox"><input type="checkbox" name="sprache[]">&nbsp;Englisch</label>
  <label class="checkbox"><input type="checkbox" name="sprache[]">&nbsp;Ukrainisch</label>
  <label class="checkbox"><input type="checkbox" name="barr[]">&nbsp;Bewegungsst&ouml;rung</label>
  <label class="checkbox"><input type="checkbox" name="barr[]">&nbsp;Blindheit/Sehbehinderung</label>
  <label class="checkbox"><input type="checkbox" name="barr[]">&nbsp;Geh&ouml;rlosigkeit/Schwerh&ouml;rigkeit</label>
  <input type="hidden" name="proof463" value="tok-create-99">
  <input type="submit" name="send" value="Angebot hinzuf&uuml;gen">
</form>
</body>
</html>
`;

const SAMPLE_EDIT_FORM_HTML = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
<form name="angebot_edit" action="/ha_admin/angebote_edit2.php" method="post">
  <select name="id_anbieter">
    <option value="123">Abenteuer-Umweltspielplatz Marzahn Nord</option>
    <option value="188" selected>Mobilit&auml;tshilfedienst im BALL e.V.</option>
  </select>
  <input type="text" name="titel" value="Alltagsbegleitung">
  <textarea name="text">Bestehende Beschreibung</textarea>
  <textarea name="bemerkungen">Jeden Montag</textarea>
  <input type="text" name="veranst_ort" value="Stadtteilzentrum">
  <select name="strasse">
    <option value="0">--</option>
    <option value="1">Achardstra&szlig;e</option>
    <option value="1257" selected>Marchwitzastra&szlig;e</option>
  </select>
  <input type="text" name="hausnummer" value="55">
  <input type="text" name="plz" value="12681">
  <input type="text" name="ort" value="Berlin">
  <textarea name="stadtplanlink">https://www.openstreetmap.org/?mlat=52.53&mlon=13.56#map=17/52.53/13.56</textarea>
  <input type="number" name="preis_euro" value="0">
  <input type="number" name="preis_cent" value="00">
  <input type="date" name="von_datum" value="2026-01-01">
  <input type="date" name="bis_datum" value="2027-06-30">
  <input type="text" name="projektleiter_name" value="Max Mustermann">
  <input type="text" name="projektleiter_tel" value="030 12345">
  <input type="text" name="projektleiter_email" value="max@example.org">
  <label class="checkbox"><input type="checkbox" name="kat[]" checked>&nbsp;Beratung</label>
  <label class="checkbox"><input type="checkbox" name="kat[]">&nbsp;Freizeit</label>
  <label class="checkbox"><input type="checkbox" name="sprache[]" checked>&nbsp;Deutsch</label>
  <label class="checkbox"><input type="checkbox" name="barr[]">&nbsp;Bewegungsst&ouml;rung</label>
  <input type="hidden" name="aid" value="42">
  <input type="hidden" name="proof463" value="tok-edit-77">
  <input type="submit" name="send" value="Angebot &auml;ndern">
</form>
</body>
</html>
`;

const SAMPLE_EDIT_LIST_HTML = `
<div class="row-fluid alert alert-success">
  <div class="span7 offset1">AG ModellflugzeugbauAnbieter: StadtteiltreffTr&auml;ger: AWO</div>
  <div class="span2">inaktiv</div>
  <div class="span2"><a class="btn btn-success" href="angebote_edit2.php?F2=1162ff5chzc313e351">bearbeiten</a></div>
</div>
<div class="row-fluid alert alert-success">
  <div class="span7 offset1">Offener NachbarschaftstreffAnbieter: Mobilit&auml;tshilfedienst im BALL e.V.Tr&auml;ger: BALL e.V.</div>
  <div class="span2">aktiv</div>
  <div class="span2"><a class="btn btn-success" href="angebote_edit2.php?F2=c300dbc7iS111bb0f3">bearbeiten</a></div>
</div>
`;

const SAMPLE_DEL_LIST_HTML = `
<div class="row-fluid alert alert-success">
  <div class="span7 offset1">Offener NachbarschaftstreffAnbieter: Mobilit&auml;tshilfedienst im BALL e.V.</div>
  <div class="span2">aktiv</div>
  <div class="span2"><a class="btn btn-danger" href="angebote_del2.php?F2=9911aa22iS3344bb55">l&ouml;schen</a></div>
</div>
`;

function makeConfig(overrides: Partial<SyncConfig> = {}): SyncConfig {
	return {
		id: 'sync-ha-1',
		userId: 'user-1',
		providerId: 'hilfsangebote-de',
		providerType: 'hilfsangebote-de',
		direction: 'push',
		enabled: true,
		credentials: {
			username: 'adminha',
			password: 'secret-password'
		},
		settings: {
			baseUrl: 'https://www.hilfsangebote.de/ha_admin',
			anbieterId: '188',
			offerValidityMonths: 12
		},
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides
	};
}

describe('Hilfsangebote.de helpers & parsing', () => {
	it('extracts stable core code from rotating F2 tokens', () => {
		expect(extractF2CoreCode('125af108iS77d830e1')).toBe('iS');
		expect(extractF2CoreCode('a173a430hz8d81fbb8')).toBe('hz');
		expect(extractF2CoreCode('c300dbc7hz111bb0f3')).toBe('hz');
		expect(extractF2CoreCode('angebote_edit2.php?F2=aa30dd6c3Vaba2a36e')).toBe('3V');
	});

	it('converts HTML descriptions to paragraph-preserving plain text', () => {
		const html = '<p>Willkommen zum <strong>Treff</strong>!</p><p>Wir bieten:<br>- Kaffee<br>- Beratung</p>';
		expect(htmlToParagraphPlainText(html)).toBe(
			'Willkommen zum Treff!\n\nWir bieten:\n- Kaffee\n- Beratung'
		);
	});

	it('parses select options, checkboxes without explicit value, and edit form fields', () => {
		const anbieter = parseSelectOptionsByName(SAMPLE_ADD_FORM_HTML, 'id_anbieter');
		expect(anbieter).toEqual([
			{ id: '123', name: 'Abenteuer-Umweltspielplatz Marzahn Nord' },
			{ id: '188', name: 'Mobilitätshilfedienst im BALL e.V.' }
		]);

		const kats = parseCheckboxGroupOptions(SAMPLE_ADD_FORM_HTML, 'kat[]');
		expect(kats.map((k) => k.label)).toEqual([
			'Beratung',
			'Bewegung',
			'Bildung',
			'Freizeit',
			'Links',
			'Tipps'
		]);
		expect(kats[0].hasExplicitValue).toBe(false);
		expect(kats[0].value).toBe('on');

		const editFields = parseEditFormFieldsFromHtml(SAMPLE_EDIT_FORM_HTML);
		expect(editFields.aid).toBe('42');
		expect(editFields.proof463).toBe('tok-edit-77');
		expect(editFields.id_anbieter).toBe('188');
		expect(editFields.strasse).toBe('1257');
		expect(editFields.selectedCategories).toEqual(['Beratung']);
		expect(editFields.selectedLanguages).toEqual(['Deutsch']);
	});

	it('parses list rows for edit and delete tables', () => {
		const editRows = parseOfferListRows(SAMPLE_EDIT_LIST_HTML, 'angebote_edit2.php');
		expect(editRows).toHaveLength(2);
		expect(editRows[1].f2).toBe('c300dbc7iS111bb0f3');
		expect(editRows[1].coreCode).toBe('iS');
		expect(editRows[1].status).toBe('aktiv');

		const delRows = parseOfferListRows(SAMPLE_DEL_LIST_HTML, 'angebote_del2.php');
		expect(delRows).toHaveLength(1);
		expect(delRows[0].coreCode).toBe('iS');
	});

	it('matches German street names accurately', () => {
		const streets = parseSelectOptionsByName(SAMPLE_ADD_FORM_HTML, 'strasse');
		expect(matchStreetOptionId('Marchwitzastr.', streets)).toBe('1257');
		expect(matchStreetOptionId('Achardstrasse', streets)).toBe('1');
		expect(matchStreetOptionId('Unbekannte Allee', streets)).toBeNull();
	});

	it('computes dates and remarks for Event Series, Single Events, and Announcements', () => {
		const now = new Date('2026-06-01T10:00:00.000Z');

		// 1. Open-ended Event Series
		const seriesEvent: ExternalEvent = {
			externalId: 'evt-series',
			providerId: 'hilfsangebote-de',
			summary: 'Nachbarschaftsberatung',
			startDateTime: new Date('2026-05-04T08:00:00.000Z'), // 10:00 Berlin
			endDateTime: new Date('2026-05-04T10:00:00.000Z'), // 12:00 Berlin
			recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
			ticketPrice: '0',
			metadata: { entityType: 'event' }
		};
		const seriesCalc = computeOfferDatesAndRemarks(seriesEvent, { offerValidityMonths: 12, now });
		expect(seriesCalc.vonDatum).toBe('2026-05-04');
		expect(seriesCalc.bisDatum).toBe('2027-06-01');
		expect(seriesCalc.bemerkungen).toContain('Jede Woche');
		expect(seriesCalc.bemerkungen).toContain('Montag');
		expect(seriesCalc.bemerkungen).toContain('10:00 – 12:00 Uhr');
		expect(seriesCalc.preisEuro).toBe('0');
		expect(seriesCalc.preisCent).toBe('00');

		// 2. Single All-Day Event with exclusive midnight end
		const singleEvent: ExternalEvent = {
			externalId: 'evt-single',
			providerId: 'hilfsangebote-de',
			summary: 'Sommerfest',
			isAllDay: true,
			startDateTime: new Date('2026-07-10T00:00:00.000Z'),
			endDateTime: new Date('2026-07-11T00:00:00.000Z'),
			ticketPrice: '3,50 €',
			metadata: { entityType: 'event' }
		};
		const singleCalc = computeOfferDatesAndRemarks(singleEvent, { now });
		expect(singleCalc.vonDatum).toBe('2026-07-10');
		expect(singleCalc.bisDatum).toBe('2026-07-10');
		expect(singleCalc.preisEuro).toBe('3');
		expect(singleCalc.preisCent).toBe('50');

		// 3. Announcement
		const announcement: ExternalEvent = {
			externalId: 'ann-1',
			providerId: 'hilfsangebote-de',
			summary: 'Neue Sprechzeiten',
			startDateTime: new Date('2026-06-01T10:00:00.000Z'),
			metadata: { entityType: 'announcement' }
		};
		const annCalc = computeOfferDatesAndRemarks(announcement, { offerValidityMonths: 6, now });
		expect(annCalc.vonDatum).toBe('2026-06-01');
		expect(annCalc.bisDatum).toBe('2026-12-01');
	});

	it('maps categories, languages, accessibility, and Anbieter intelligently', () => {
		const evt: ExternalEvent = {
			externalId: 'e1',
			providerId: 'hilfsangebote-de',
			summary: 'Bewegung für Senioren',
			tags: [
				{ id: '1', name: 'Angebot' },
				{ id: '2', name: 'Bewegung' },
				{ id: '3', name: 'Ukrainisch' }
			],
			venue: {
				name: 'Mobilitätshilfedienst im BALL e.V.',
				inclusivitySupport: 'Rollstuhlgerechter Zugang und Aufzug'
			}
		};

		expect(resolveHilfsangeboteCategories(evt)).toEqual(['Bewegung']);
		expect(resolveHilfsangeboteLanguages(evt)).toEqual(['Ukrainisch']);
		expect(resolveHilfsangeboteAccessibility(evt)).toEqual(['Bewegungsstörung']);
		expect(
			resolveAnbieterId(evt, parseSelectOptionsByName(SAMPLE_ADD_FORM_HTML, 'id_anbieter', true))
		).toBe('188');
	});
});

describe('HilfsangeboteDeProvider integration flow (mocked fetch)', () => {
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		vi.restoreAllMocks();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it('rejects cancelled, tentative, non-public, and series-exception events in shouldSyncEvent', async () => {
		const provider = new HilfsangeboteDeProvider();
		await provider.initialize(makeConfig());

		expect(provider.supportsNativeRecurrence).toBe(true);
		expect(provider.supportedEntityTypes).toEqual(['event', 'announcement']);
		expect(provider.shouldSyncEvent({ status: 'confirmed', isPublic: true })).toBe(true);
		expect(provider.shouldSyncEvent({ status: 'cancelled', isPublic: true })).toBe(false);
		expect(provider.shouldSyncEvent({ status: 'tentative', isPublic: true })).toBe(false);
		expect(provider.shouldSyncEvent({ status: 'confirmed', isPublic: false })).toBe(false);
		expect(provider.shouldSyncEvent({ status: 'confirmed', isPublic: true, isException: true })).toBe(false);
		expect(provider.shouldSyncEvent({ status: 'confirmed', isPublic: true, recurringEventId: 'master-1' })).toBe(false);
	});

	it('validates HTTP Basic Auth credentials against angebote_add.php', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(
			new Response(SAMPLE_ADD_FORM_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } })
		);
		globalThis.fetch = fetchMock as any;

		const provider = new HilfsangeboteDeProvider();
		await provider.initialize(makeConfig());
		const ok = await provider.validateConnection();

		expect(ok).toBe(true);
		const [, init] = fetchMock.mock.calls[0];
		const headers = new Headers(init.headers);
		expect(headers.get('Authorization')).toBe(
			`Basic ${Buffer.from('adminha:secret-password', 'utf-8').toString('base64')}`
		);
	});

	it('pushes a new offer and discovers its F2 external ID from the edit list', async () => {
		const fetchMock = vi
			// 1. GET angebote_add.php?m=4
			.fn()
			.mockResolvedValueOnce(new Response(SAMPLE_ADD_FORM_HTML, { status: 200 }))
			// 2. POST angebote_edit.php snapshot before submit
			.mockResolvedValueOnce(new Response('<div></div>', { status: 200 }))
			// 3. POST angebote_add.php
			.mockResolvedValueOnce(new Response('<div>Angebot eingetragen</div>', { status: 200 }))
			// 4. POST angebote_edit.php search after submit
			.mockResolvedValueOnce(new Response(SAMPLE_EDIT_LIST_HTML, { status: 200 }));

		globalThis.fetch = fetchMock as any;

		const provider = new HilfsangeboteDeProvider();
		await provider.initialize(makeConfig());

		const res = await provider.pushEvent({
			externalId: '',
			providerId: 'hilfsangebote-de',
			summary: 'Offener Nachbarschaftstreff',
			description: '<p>Kommen Sie vorbei!</p>',
			startDateTime: new Date('2026-05-04T09:00:00.000Z'),
			endDateTime: new Date('2026-05-04T11:00:00.000Z'),
			recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
			tags: [{ id: 't1', name: 'Angebot' }],
			venue: {
				name: 'Stadtteilzentrum',
				street: 'Marchwitzastraße',
				houseNumber: '55',
				zip: '12681',
				city: 'Berlin',
				latitude: 52.53,
				longitude: 13.56
			},
			organizer: {
				name: 'Max Mustermann',
				phone: '030 12345',
				email: 'max@example.org'
			}
		});

		expect(res.externalId).toBe('c300dbc7iS111bb0f3');

		// Check submitted form parameters
		const postCall = fetchMock.mock.calls[2];
		expect(postCall[0]).toBe('https://www.hilfsangebote.de/ha_admin/angebote_add.php');
		const submittedParams = new URLSearchParams(postCall[1].body);
		expect(submittedParams.get('proof463')).toBe('tok-create-99');
		expect(submittedParams.get('id_anbieter')).toBe('188');
		expect(submittedParams.get('strasse')).toBe('1257');
		expect(submittedParams.get('hausnummer')).toBe('55');
		expect(submittedParams.get('plz')).toBe('12681');
		expect(submittedParams.get('ort')).toBe('Berlin');
		expect(submittedParams.get('send')).toBe('Angebot hinzufügen');
	});

	it('updates an existing offer even when stored F2 token rotated', async () => {
		const fetchMock = vi
			// 1. Direct GET with stale F2 fails/lacks form
			.fn()
			.mockResolvedValueOnce(new Response('<div>Not found</div>', { status: 200 }))
			// 2. Fallback GET angebote_edit.php?m=4 to resolve fresh F2 by coreCode "iS"
			.mockResolvedValueOnce(new Response(SAMPLE_EDIT_LIST_HTML, { status: 200 }))
			// 3. GET angebote_edit2.php?F2=c300dbc7iS111bb0f3
			.mockResolvedValueOnce(new Response(SAMPLE_EDIT_FORM_HTML, { status: 200 }))
			// 4. POST angebote_edit2.php
			.mockResolvedValueOnce(new Response('<div>Geändert</div>', { status: 200 }));

		globalThis.fetch = fetchMock as any;

		const provider = new HilfsangeboteDeProvider();
		await provider.initialize(makeConfig());

		await provider.updateEvent('125af108iS77d830e1', {
			externalId: '125af108iS77d830e1',
			providerId: 'hilfsangebote-de',
			summary: 'Aktualisiertes Angebot',
			description: '<p>Neu</p>',
			startDateTime: new Date('2026-05-04T09:00:00.000Z'),
			metadata: { entityType: 'announcement' }
		});

		const postCall = fetchMock.mock.calls[3];
		expect(postCall[0]).toBe('https://www.hilfsangebote.de/ha_admin/angebote_edit2.php');
		const body = new URLSearchParams(postCall[1].body);
		expect(body.get('aid')).toBe('42');
		expect(body.get('proof463')).toBe('tok-edit-77');
		expect(body.get('titel')).toBe('Aktualisiertes Angebot');
		expect(body.get('send')).toBe('Angebot ändern');
	});

	it('deletes an offer via angebote_del.php coreCode lookup and handles confirmation form', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(SAMPLE_DEL_LIST_HTML, { status: 200 }))
			.mockResolvedValueOnce(
				new Response(
					`<form action="angebote_del2.php" method="post">
						<input type="hidden" name="aid" value="42">
						<input type="hidden" name="proof463" value="del-tok-1">
						<input type="submit" name="send" value="löschen">
					</form>`,
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(new Response('<div>Gelöscht</div>', { status: 200 }));

		globalThis.fetch = fetchMock as any;

		const provider = new HilfsangeboteDeProvider();
		await provider.initialize(makeConfig());

		await provider.deleteEvent('125af108iS77d830e1');

		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(fetchMock.mock.calls[1][0]).toBe(
			'https://www.hilfsangebote.de/ha_admin/angebote_del2.php?F2=9911aa22iS3344bb55'
		);
		const confirmParams = new URLSearchParams(fetchMock.mock.calls[2][1].body);
		expect(confirmParams.get('aid')).toBe('42');
		expect(confirmParams.get('proof463')).toBe('del-tok-1');
	});
});
