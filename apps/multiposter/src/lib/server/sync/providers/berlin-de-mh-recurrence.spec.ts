import { describe, it, expect } from 'vitest';
import {
	planBerlinDeMhDate,
	parseTerminregelIdsFromHtml,
	parseActiveTermineFromHtml,
	formatBerlinDateDE,
	formatBerlinTime
} from './berlin-de-mh-recurrence';

const NOW = new Date('2026-12-08T10:00:00+01:00'); // Tuesday, Dec 8, 2026 in Europe/Berlin

describe('Berlin.de MH Recurrence Planner', () => {
	describe('non-recurring single events', () => {
		it('plans a timed future single event in Europe/Berlin timezone', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-15T14:00:00+01:00',
				endDateTime: '2026-12-15T16:30:00+01:00',
				now: NOW
			});
			expect(plan).toEqual({
				kind: 'single',
				terminmodus: '1',
				date: '15.12.2026',
				startTime: '14:00',
				endTime: '16:30'
			});
		});

		it('handles midnight 00:00 cleanly without 24:00 quirk', () => {
			const date = new Date('2026-12-15T00:00:00+01:00');
			expect(formatBerlinDateDE(date)).toBe('15.12.2026');
			expect(formatBerlinTime(date)).toBe('00:00');
		});

		it('plans an all-day event today without end time', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-08T00:00:00+01:00',
				endDateTime: '2026-12-09T00:00:00+01:00',
				isAllDay: true,
				now: NOW
			});
			expect(plan).toEqual({
				kind: 'single',
				terminmodus: '1',
				date: '08.12.2026',
				startTime: '00:00'
			});
		});

		it('returns empty for past single event and >365 day single event', () => {
			const past = planBerlinDeMhDate({
				startDateTime: '2026-12-01T10:00:00+01:00',
				endDateTime: '2026-12-01T12:00:00+01:00',
				now: NOW
			});
			expect(past.kind).toBe('empty');

			const tooFar = planBerlinDeMhDate({
				startDateTime: '2027-12-09T10:00:00+01:00',
				endDateTime: '2027-12-09T12:00:00+01:00',
				now: NOW
			});
			expect(tooFar.kind).toBe('empty');
		});
	});

	describe('DAILY rules', () => {
		it('maps unbounded DAILY to Mode 3 terminregel 1 with non-empty daterefende = today + 364d', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-10T10:00:00+01:00',
				endDateTime: '2026-12-10T12:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY'],
				now: NOW
			});
			expect(plan).toEqual({
				kind: 'rules',
				terminmodus: '3',
				rules: [
					{
						terminregel: '1',
						daterefdatum: '10.12.2026',
						daterefende: '07.12.2027',
						startTime: '10:00',
						endTime: '12:00'
					}
				],
				excludeDatesDE: []
			});
		});

		it('maps bounded DAILY with BYDAY=MO..FR to Mode 2 terminregel 58 and SAT/SUN to 59', () => {
			const weekdays = planBerlinDeMhDate({
				startDateTime: '2026-12-10T09:00:00+01:00',
				endDateTime: '2026-12-10T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20261220T235959Z'],
				now: NOW
			});
			expect(weekdays).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{
						terminregel: '58',
						daterefdatum: '10.12.2026',
						daterefende: '18.12.2026',
						startTime: '09:00',
						endTime: '10:00'
					}
				],
				excludeDatesDE: []
			});

			const weekend = planBerlinDeMhDate({
				startDateTime: '2026-12-12T11:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY;BYDAY=SA,SU;COUNT=4'],
				now: NOW
			});
			expect(weekend).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{
						terminregel: '59',
						daterefdatum: '12.12.2026',
						daterefende: '20.12.2026',
						startTime: '11:00'
					}
				],
				excludeDatesDE: []
			});
		});

		it('normalizes DAILY;INTERVAL=14 to biweekly WEEKLY rule and falls back for DAILY;INTERVAL=3 capped at 52', () => {
			const every14 = planBerlinDeMhDate({
				startDateTime: '2026-12-14T15:00:00+01:00', // Monday
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY;INTERVAL=14'],
				now: NOW
			});
			expect(every14).toEqual({
				kind: 'rules',
				terminmodus: '3',
				rules: [
					{
						terminregel: '9', // Jeden 2. Montag
						daterefdatum: '14.12.2026',
						daterefende: '07.12.2027',
						startTime: '15:00'
					}
				],
				excludeDatesDE: []
			});

			const every3 = planBerlinDeMhDate({
				startDateTime: '2026-12-09T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY;INTERVAL=3'],
				now: NOW
			});
			expect(every3.kind).toBe('individual_dates');
			if (every3.kind === 'individual_dates') {
				expect(every3.dates).toHaveLength(52);
				expect(every3.truncated).toBe(true);
				expect(every3.dates[0].date).toBe('09.12.2026');
			}
		});
	});

	describe('WEEKLY rules', () => {
		it('maps single-weekday WEEKLY to terminregel 2..8', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-11T18:00:00+01:00', // Friday
				endDateTime: '2026-12-11T19:30:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=FR;COUNT=5'],
				now: NOW
			});
			expect(plan).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{
						terminregel: '6',
						daterefdatum: '11.12.2026',
						daterefende: '08.01.2027',
						startTime: '18:00',
						endTime: '19:30'
					}
				],
				excludeDatesDE: []
			});
		});

		it('maps bounded multi-weekday WEEKLY to Mode 4 weekly_special and unbounded to stacked Mode 3 rules', () => {
			const bounded = planBerlinDeMhDate({
				startDateTime: '2026-12-14T17:00:00+01:00',
				endDateTime: '2026-12-14T18:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270115T235959Z'],
				now: NOW
			});
			expect(bounded).toEqual({
				kind: 'weekly_special',
				terminmodus: '4',
				weekdays: [2, 4, 6],
				daterefdatum: '14.12.2026',
				daterefende: '15.01.2027',
				startTime: '17:00',
				endTime: '18:00',
				excludeDatesDE: []
			});

			const unbounded = planBerlinDeMhDate({
				startDateTime: '2026-12-14T17:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'],
				now: NOW
			});
			expect(unbounded).toEqual({
				kind: 'rules',
				terminmodus: '3',
				rules: [
					{ terminregel: '2', daterefdatum: '14.12.2026', daterefende: '07.12.2027', startTime: '17:00' },
					{ terminregel: '4', daterefdatum: '14.12.2026', daterefende: '07.12.2027', startTime: '17:00' },
					{ terminregel: '6', daterefdatum: '14.12.2026', daterefende: '07.12.2027', startTime: '17:00' }
				],
				excludeDatesDE: []
			});
		});

		it('phase-anchors past-started biweekly/triweekly/quadweekly series to exact upcoming occurrence date', () => {
			// Started Monday 2026-11-23 every 2 weeks -> occurrences: Nov 23, Dec 7 (yesterday!), Dec 21, Jan 4...
			const pastStartedBiweekly = planBerlinDeMhDate({
				startDateTime: '2026-11-23T14:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'],
				now: NOW // 2026-12-08
			});
			expect(pastStartedBiweekly).toEqual({
				kind: 'rules',
				terminmodus: '3',
				rules: [
					{
						terminregel: '9', // Jeden 2. Montag
						daterefdatum: '21.12.2026', // Must anchor to 21.12, NOT 08.12 or 14.12!
						daterefende: '07.12.2027',
						startTime: '14:00'
					}
				],
				excludeDatesDE: []
			});

			// Interval 4 on Sunday (base = 9 + 6*7 = 51; + 2 = 53 = Jeden 4. Sonntag)
			const quadWeeklySunday = planBerlinDeMhDate({
				startDateTime: '2026-12-13T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=4;BYDAY=SU;COUNT=3'],
				now: NOW
			});
			expect(quadWeeklySunday).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{
						terminregel: '53',
						daterefdatum: '13.12.2026',
						daterefende: '07.02.2027',
						startTime: '10:00'
					}
				],
				excludeDatesDE: []
			});
		});

		it('falls back to individual_dates for WEEKLY;INTERVAL=5', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-10T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;INTERVAL=5;COUNT=4'],
				now: NOW
			});
			expect(plan.kind).toBe('individual_dates');
			if (plan.kind === 'individual_dates') {
				expect(plan.dates.map((d) => d.date)).toEqual([
					'10.12.2026',
					'14.01.2027',
					'18.02.2027',
					'25.03.2027'
				]);
			}
		});
	});

	describe('MONTHLY and YEARLY rules', () => {
		it('maps MONTHLY by nth weekday (1..4) via BYSETPOS or ordinal BYDAY to native terminregel IDs (including 39..57)', () => {
			const firstAndThirdMon = planBerlinDeMhDate({
				startDateTime: '2026-12-21T16:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYSETPOS=1,3;BYDAY=MO'],
				now: NOW
			});
			expect(firstAndThirdMon).toEqual({
				kind: 'rules',
				terminmodus: '3',
				rules: [
					{ terminregel: '12', daterefdatum: '21.12.2026', daterefende: '07.12.2027', startTime: '16:00' },
					{ terminregel: '14', daterefdatum: '21.12.2026', daterefende: '07.12.2027', startTime: '16:00' }
				],
				excludeDatesDE: []
			});

			const fourthSun = planBerlinDeMhDate({
				startDateTime: '2026-12-27T11:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYDAY=4SU;COUNT=3'],
				now: NOW
			});
			expect(fourthSun).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{ terminregel: '57', daterefdatum: '27.12.2026', daterefende: '28.02.2027', startTime: '11:00' }
				],
				excludeDatesDE: []
			});
		});

		it('falls back to individual_dates for MONTHLY -1, multi-weekday BYSETPOS, BYMONTHDAY, INTERVAL=2, and YEARLY', () => {
			const lastFriday = planBerlinDeMhDate({
				startDateTime: '2026-12-25T18:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=FR;COUNT=3'],
				now: NOW
			});
			expect(lastFriday.kind).toBe('individual_dates');

			const firstWeekday = planBerlinDeMhDate({
				startDateTime: '2027-01-01T09:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO,TU,WE,TH,FR;COUNT=3'],
				now: NOW
			});
			expect(firstWeekday.kind).toBe('individual_dates');

			const byMonthDay = planBerlinDeMhDate({
				startDateTime: '2026-12-15T12:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3'],
				now: NOW
			});
			expect(byMonthDay.kind).toBe('individual_dates');

			const bimonthly = planBerlinDeMhDate({
				startDateTime: '2026-12-21T16:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;INTERVAL=2;BYSETPOS=1;BYDAY=MO;COUNT=3'],
				now: NOW
			});
			expect(bimonthly.kind).toBe('individual_dates');

			const yearly = planBerlinDeMhDate({
				startDateTime: '2026-12-20T15:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=20'],
				now: NOW
			});
			expect(yearly.kind).toBe('individual_dates');
			if (yearly.kind === 'individual_dates') {
				expect(yearly.dates.map((d) => d.date)).toEqual(['20.12.2026']);
			}
		});
	});

	describe('EXDATEs, materialized exception slots, clamping, and empty bounds', () => {
		it('collects exdates and exceptionOriginalStartTimes in excludeDatesDE and excludes them from fallback', () => {
			const nativeWithEx = planBerlinDeMhDate({
				startDateTime: '2026-12-14T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4'],
				exdates: ['2026-12-28T10:00:00+01:00'],
				exceptionOriginalStartTimes: ['2026-12-21T10:00:00+01:00'],
				now: NOW
			});
			expect(nativeWithEx.kind).toBe('rules');
			if (nativeWithEx.kind === 'rules') {
				expect(nativeWithEx.excludeDatesDE).toEqual(['21.12.2026', '28.12.2026']);
			}

			const fallbackWithEx = planBerlinDeMhDate({
				startDateTime: '2026-12-15T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=MONTHLY;BYMONTHDAY=15;COUNT=3'],
				exdates: ['2027-01-15T10:00:00+01:00'],
				now: NOW
			});
			expect(fallbackWithEx.kind).toBe('individual_dates');
			if (fallbackWithEx.kind === 'individual_dates') {
				expect(fallbackWithEx.dates.map((d) => d.date)).toEqual(['15.12.2026', '15.02.2027']);
			}
		});

		it('clamps UNTIL > 365 days and returns empty if all occurrences are in the past or excluded', () => {
			const clamped = planBerlinDeMhDate({
				startDateTime: '2026-12-14T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20291231T235959Z'],
				now: NOW
			});
			expect(clamped.kind).toBe('rules');
			if (clamped.kind === 'rules') {
				expect(clamped.terminmodus).toBe('2');
				expect(clamped.rules[0].daterefende).toBe('06.12.2027'); // Last Monday <= 07.12.2027
			}

			const endedSeries = planBerlinDeMhDate({
				startDateTime: '2026-10-01T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3'],
				now: NOW
			});
			expect(endedSeries.kind).toBe('empty');

			const allExcluded = planBerlinDeMhDate({
				startDateTime: '2026-12-14T10:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=WEEKLY;COUNT=1'],
				exdates: ['2026-12-14T10:00:00+01:00'],
				now: NOW
			});
			expect(allExcluded.kind).toBe('empty');
		});

		it('adds today to excludeDatesDE if an occurrence earlier today already ended', () => {
			const plan = planBerlinDeMhDate({
				startDateTime: '2026-12-08T08:00:00+01:00',
				endDateTime: '2026-12-08T09:00:00+01:00',
				startTimeZone: 'Europe/Berlin',
				recurrence: ['RRULE:FREQ=DAILY;COUNT=3'],
				now: NOW // 10:00 -> 08:00-09:00 today already ended
			});
			expect(plan).toEqual({
				kind: 'rules',
				terminmodus: '2',
				rules: [
					{
						terminregel: '1',
						daterefdatum: '09.12.2026',
						daterefende: '10.12.2026',
						startTime: '08:00',
						endTime: '09:00'
					}
				],
				excludeDatesDE: ['08.12.2026']
			});
		});
	});

	describe('HTML parsing helpers', () => {
		it('parses remove_terminregel IDs cleanly', () => {
			const html = `
				<ul>
					<li>Jeden Montag [<a href="index.php?modul=veranstaltungen&action=edit&editid=1&edit_action=date&remove_terminregel=42">Terminregel entfernen</a>]</li>
					<li>Jeden Freitag [<a href="index.php?modul=veranstaltungen&action=edit&editid=1&edit_action=date&remove_terminregel=43">Terminregel entfernen</a>]</li>
				</ul>
			`;
			expect(parseTerminregelIdsFromHtml(html)).toEqual(['42', '43']);
		});

		it('parses Aktive Termine rows into (dateDE, terminId) pairs', () => {
			const html = `
				<table>
					<tr><td>14.12.2026 (Mo) 10:00 bis 11:00 Uhr</td><td><a href="index.php?modul=veranstaltungen&action=edit&editid=1&edit_action=date&remove_termin=9001">Termin entfernen</a></td></tr>
					<tr><td>21.12.2026 (Mo) 10:00 bis 11:00 Uhr</td><td><a href="index.php?modul=veranstaltungen&action=edit&editid=1&edit_action=date&remove_termin=9002">Termin entfernen</a></td></tr>
				</table>
			`;
			expect(parseActiveTermineFromHtml(html)).toEqual([
				{ dateDE: '14.12.2026', terminId: '9001' },
				{ dateDE: '21.12.2026', terminId: '9002' }
			]);
		});
	});
});
