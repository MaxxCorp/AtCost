import * as m from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import { formatRecurrenceText } from './format-recurrence.js';
import {
	computeEventContactsHeadcount,
	formatKioskSignUpCompact,
	formatSignUpClosureTimeText,
	isEventSignUpClosed,
	isSignUpClosed,
	isSignUpOccupancyReached,
	normalizeSignUpRecurrence,
	resolveEffectiveSignUpMaxParticipants
} from './event-signup.js';

type KioskSignUpEventInput =
	| {
			signUpMode?: string | null;
			signUpClosureDate?: string | Date | null;
			signUpRecurrence?: string[] | string | null;
			signUpLimitEnabled?: boolean | string | null;
			signUpMaxParticipants?: number | string | null;
			signUpOccupancy?: number | null;
			contacts?: any[];
			participationStatuses?: Record<string, string>;
			seriesMaster?: {
				id?: string;
				signUpRecurrence?: string[] | string | null;
				signUpLimitEnabled?: boolean | string | null;
				signUpMaxParticipants?: number | string | null;
			} | null;
			isCompressedSeries?: boolean;
			seriesDates?: unknown[];
			seriesInstances?: Array<{
				id?: string;
				signUpClosureDate?: string | Date | null;
				signUpLimitEnabled?: boolean | string | null;
				signUpMaxParticipants?: number | string | null;
				signUpOccupancy?: number | null;
			}>;
			instanceCount?: number;
			qrCodeDataUrl?: string | null;
			qrCodePath?: string | null;
			resolvedSignUpContact?: {
				name?: string | null;
				phone?: string | null;
				email?: string | null;
			} | null;
	  }
	| null
	| undefined;

/**
 * Checks whether sign-up for a kiosk event (including compressed recurring series) is closed
 * either because all deadlines passed or capacity is full.
 */
export function isKioskEventSignUpClosed(event: KioskSignUpEventInput): boolean {
	if (!event) return false;
	const mode = event.signUpMode;
	if (mode !== 'required' && mode !== 'recommended') return false;

	const isMultiOccurrenceSeries = Boolean(
		event.isCompressedSeries &&
			((event.seriesDates?.length ?? 0) > 1 ||
				(event.seriesInstances?.length ?? 0) > 1 ||
				(event.instanceCount ?? 0) > 1)
	);

	if (isMultiOccurrenceSeries && event.seriesInstances && event.seriesInstances.length > 0) {
		return event.seriesInstances.every((inst) =>
			isEventSignUpClosed({
				signUpMode: mode,
				signUpClosureDate: inst?.signUpClosureDate ?? event.signUpClosureDate,
				signUpLimitEnabled:
					inst?.signUpLimitEnabled ??
					event.signUpLimitEnabled ??
					event.seriesMaster?.signUpLimitEnabled,
				signUpMaxParticipants:
					inst?.signUpMaxParticipants ??
					event.signUpMaxParticipants ??
					event.seriesMaster?.signUpMaxParticipants,
				signUpOccupancy: inst?.signUpOccupancy ?? 0
			})
		);
	}

	return isEventSignUpClosed(event);
}

/**
 * Formats an event's sign-up closure date / capacity status (or recurring deadline for compressed series)
 * and alternative contact into a concise inline string for kiosk displays.
 */
export function getKioskSignUpText(
	event: KioskSignUpEventInput,
	options?: {
		showQrCode?: boolean;
	}
): string {
	const locale = getLocale();
	const recurrenceRules = normalizeSignUpRecurrence(
		event?.signUpRecurrence ?? event?.seriesMaster?.signUpRecurrence
	);
	const isMultiOccurrenceSeries = Boolean(
		event?.isCompressedSeries &&
			((event.seriesDates?.length ?? 0) > 1 ||
				(event.seriesInstances?.length ?? 0) > 1 ||
				(event.instanceCount ?? 0) > 1)
	);

	let recurringDeadlineLabel: string | undefined;
	let allOccurrencesClosed: boolean | undefined;
	let allOccurrencesFull: boolean | undefined;

	if (isMultiOccurrenceSeries && recurrenceRules) {
		const recText = formatRecurrenceText(recurrenceRules, {
			short: true,
			includeEnd: false,
			locale,
			dtstart: event?.signUpClosureDate ?? undefined
		});
		if (recText) {
			const timeText = formatSignUpClosureTimeText(
				event?.signUpClosureDate,
				locale,
				undefined,
				true
			);
			recurringDeadlineLabel = timeText ? `${recText} ${timeText}` : recText;
			if (event?.seriesInstances && event.seriesInstances.length > 0) {
				allOccurrencesClosed = event.seriesInstances.every(
					(inst) =>
						inst?.signUpClosureDate != null &&
						isSignUpClosed(event.signUpMode, inst.signUpClosureDate)
				);
			}
		}
	}

	if (isMultiOccurrenceSeries && event?.seriesInstances && event.seriesInstances.length > 0) {
		allOccurrencesFull = event.seriesInstances.every((inst) => {
			const max = resolveEffectiveSignUpMaxParticipants({
				signUpMode: event.signUpMode,
				signUpLimitEnabled:
					inst?.signUpLimitEnabled ??
					event.signUpLimitEnabled ??
					event.seriesMaster?.signUpLimitEnabled,
				signUpMaxParticipants:
					inst?.signUpMaxParticipants ??
					event.signUpMaxParticipants ??
					event.seriesMaster?.signUpMaxParticipants
			});
			if (max === null) return false;
			return isSignUpOccupancyReached(inst?.signUpOccupancy ?? 0, max);
		});
		if (!recurringDeadlineLabel && allOccurrencesFull) {
			const occ = computeEventContactsHeadcount(event);
			const max = resolveEffectiveSignUpMaxParticipants(event);
			return max !== null ? m.kiosk_sign_up_full({ current: occ, max }) : m.kiosk_sign_up_closed();
		}
	}

	const showQrCode =
		options?.showQrCode ?? Boolean(event?.qrCodeDataUrl || event?.qrCodePath);

	return formatKioskSignUpCompact(
		event,
		{
			req: m.kiosk_sign_up_req(),
			by: (date) => m.kiosk_sign_up_by({ date }),
			orContact: (contact) => m.kiosk_sign_up_or_contact({ contact }),
			closed: m.kiosk_sign_up_closed(),
			full: (current, max) => m.kiosk_sign_up_full({ current, max }),
			reqPlain: m.kiosk_sign_up_req_plain(),
			reqContact: (contact) => m.kiosk_sign_up_req_contact({ contact }),
			byPlain: (date) => m.kiosk_sign_up_by_plain({ date }),
			viaContact: (contact) => m.kiosk_sign_up_via_contact({ contact })
		},
		locale,
		undefined,
		{
			showQrCode,
			...(recurringDeadlineLabel ? { recurringDeadlineLabel, allOccurrencesClosed } : {}),
			...(allOccurrencesFull !== undefined ? { allOccurrencesFull } : {})
		}
	);
}
