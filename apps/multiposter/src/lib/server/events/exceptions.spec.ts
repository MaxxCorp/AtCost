import { describe, it, expect } from 'vitest';
import { hasVirtualInstanceChanged, type VirtualInstanceDiffInput } from './exceptions';

describe('hasVirtualInstanceChanged', () => {
	const baseMaster = {
		summary: 'Weekly Team Standup',
		description: 'Regular sync meeting',
		internalNotes: 'Internal room notes',
		status: 'CONFIRMED',
		categoryBerlinDotDe: 'Business',
		heroImage: 'https://example.com/banner.jpg',
		ticketPrice: '10.00',
		ticketPriceUnknown: false,
		isAllDay: false,
		isPublic: true,
		guestsCanInviteOthers: false,
		guestsCanModify: false,
		guestsCanSeeOtherGuests: true,
		participantsCount: 5,
		startDateTime: new Date('2026-10-01T10:00:00Z'),
		endDateTime: new Date('2026-10-01T11:00:00Z'),
		reminders: [{ method: 'popup', minutes: 10 }]
	};

	const baseTargetStart = new Date('2026-10-08T10:00:00Z');
	const baseTargetEnd = new Date('2026-10-08T11:00:00Z');

	const baseAssociations = {
		masterLocationIds: ['loc-1', 'loc-2'],
		submittedLocationIds: ['loc-1', 'loc-2'],
		masterResourceIds: ['res-1'],
		submittedResourceIds: ['res-1'],
		masterContactIds: ['ctc-1'],
		submittedContactIds: ['ctc-1'],
		masterTags: ['Meeting', 'Series'],
		submittedTags: ['Meeting'],
		masterSyncIds: ['sync-1'],
		submittedSyncIds: ['sync-1']
	};

	it('returns false when no fields or associations have changed', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: 'Weekly Team Standup',
				description: 'Regular sync meeting',
				internalNotes: 'Internal room notes',
				status: 'CONFIRMED',
				categoryBerlinDotDe: 'Business',
				heroImage: 'https://example.com/banner.jpg',
				ticketPrice: '10.00',
				ticketPriceUnknown: false,
				isAllDay: false,
				isPublic: true,
				guestsCanInviteOthers: false,
				guestsCanModify: false,
				guestsCanSeeOtherGuests: true,
				participantsCount: 5,
				reminders: [{ method: 'popup', minutes: 10 }]
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: new Date('2026-10-08T10:00:00Z'),
			submittedEnd: new Date('2026-10-08T11:00:00Z'),
			associations: baseAssociations
		};

		expect(hasVirtualInstanceChanged(input)).toBe(false);
	});

	it('returns true when summary is modified', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: 'Special Retrospective Meeting'
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(input)).toBe(true);
	});

	it('returns true when start time is shifted', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: baseMaster.summary
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: new Date('2026-10-08T10:30:00Z'),
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(input)).toBe(true);
	});

	it('returns true when ticket price is modified', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: baseMaster.summary,
				ticketPrice: '15.00'
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(input)).toBe(true);
	});

	it('returns true when locations are modified', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: baseMaster.summary
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd,
			associations: {
				...baseAssociations,
				submittedLocationIds: ['loc-1', 'loc-3']
			}
		};

		expect(hasVirtualInstanceChanged(input)).toBe(true);
	});

	it('returns true when reminders are modified', () => {
		const input: VirtualInstanceDiffInput = {
			master: baseMaster,
			submitted: {
				summary: baseMaster.summary,
				reminders: [{ method: 'email', minutes: 60 }]
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(input)).toBe(true);
	});

	it('ignores whitespace differences when checking text fields', () => {
		const input: VirtualInstanceDiffInput = {
			master: {
				...baseMaster,
				description: 'Regular sync meeting'
			},
			submitted: {
				summary: baseMaster.summary,
				description: '  Regular sync meeting  '
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(input)).toBe(false);
	});

	it('returns true when signUpMode, closure date, or signUpContact changes', () => {
		const unchanged: VirtualInstanceDiffInput = {
			master: {
				...baseMaster,
				signUpMode: 'required',
				signUpClosureDate: new Date('2026-11-20T23:59:00.000Z'),
				signUpContactId: 'c-1',
				signUpContactOverridden: false
			} as any,
			submitted: {
				summary: baseMaster.summary,
				signUpMode: 'required',
				signUpClosureDate: '2026-11-20T23:59:00.000Z',
				signUpContactId: 'c-1',
				signUpContactOverridden: 'false'
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};
		expect(hasVirtualInstanceChanged(unchanged)).toBe(false);

		expect(
			hasVirtualInstanceChanged({
				...unchanged,
				submitted: { ...unchanged.submitted, signUpClosureDate: '2026-11-20T18:30:00.000Z' }
			})
		).toBe(true);

		expect(
			hasVirtualInstanceChanged({
				...unchanged,
				submitted: { ...unchanged.submitted, signUpContactId: 'c-2', signUpContactOverridden: 'true' }
			})
		).toBe(true);

		// When master has signUpRecurrence, targetSignUpClosureDate is compared instead of master.signUpClosureDate
		expect(
			hasVirtualInstanceChanged({
				...unchanged,
				targetSignUpClosureDate: new Date('2026-11-27T11:00:00.000Z'),
				submitted: { ...unchanged.submitted, signUpClosureDate: '2026-11-27T11:00:00.000Z' }
			})
		).toBe(false);

		expect(
			hasVirtualInstanceChanged({
				...unchanged,
				targetSignUpClosureDate: new Date('2026-11-27T11:00:00.000Z'),
				submitted: { ...unchanged.submitted, signUpClosureDate: '2026-11-27T15:00:00.000Z' }
			})
		).toBe(true);
	});

	it('tracks signUpLimitEnabled, signUpMaxParticipants, and signUpMaxParticipantsOverridden changes', () => {
		const unchangedCap = {
			master: {
				summary: baseMaster.summary,
				signUpMode: 'recommended',
				signUpLimitEnabled: true,
				signUpMaxParticipants: 25,
				signUpMaxParticipantsOverridden: false
			} as any,
			submitted: {
				summary: baseMaster.summary,
				signUpMode: 'recommended',
				signUpLimitEnabled: 'true',
				signUpMaxParticipants: '25',
				signUpMaxParticipantsOverridden: 'false'
			},
			targetStart: baseTargetStart,
			targetEnd: baseTargetEnd,
			submittedStart: baseTargetStart,
			submittedEnd: baseTargetEnd
		};

		expect(hasVirtualInstanceChanged(unchangedCap)).toBe(false);
		expect(
			hasVirtualInstanceChanged({
				...unchangedCap,
				submitted: { ...unchangedCap.submitted, signUpMaxParticipants: '30', signUpMaxParticipantsOverridden: 'true' }
			})
		).toBe(true);
		expect(
			hasVirtualInstanceChanged({
				...unchangedCap,
				submitted: { ...unchangedCap.submitted, signUpLimitEnabled: 'false' }
			})
		).toBe(true);
	});
});
