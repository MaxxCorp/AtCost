import * as v from 'valibot';
import * as m from '#lib/paraglide/messages.js';

const recurrenceSchema = v.union([v.array(v.string()), v.string()]);
const attendeesSchema = v.array(v.object({
	id: v.optional(v.string()),
	email: v.pipe(v.string(), v.email()),
	displayName: v.optional(v.string()),
	optional: v.optional(v.boolean()),
	responseStatus: v.optional(v.string()),
	organizer: v.optional(v.boolean()),
	self: v.optional(v.boolean()),
	resource: v.optional(v.boolean()),
	comment: v.optional(v.string()),
	additionalGuests: v.optional(v.number()),
}));
const remindersSchema = v.object({
	useDefault: v.union([v.boolean(), v.string()]),
	overrides: v.optional(v.array(v.object({
		method: v.string(),
		minutes: v.number()
	})))
});

/**
 * Shared Valibot schema for event creation and updates
 * Using string for start/end to be compatible with RemoteFormInput (SvelteKit)
 */
export const eventBaseSchema = v.object({
	summary: v.pipe(v.string(), v.minLength(1, 'Event title is required')),
	description: v.optional(v.string()),
	internalNotes: v.optional(v.string()),
	locationIds: v.optional(v.union([v.array(v.string()), v.string()])),
	// RemoteFormInput only allows string | number | boolean | File | ...
	// So we use string and parse to Date manually where needed.
	isAllDay: v.optional(v.union([v.boolean(), v.string()])),
	startDate: v.pipe(v.string(), v.minLength(1, 'Start date is required')),
	startTime: v.optional(v.string()),
	startTimeZone: v.optional(v.string()),
	endDate: v.pipe(v.string(), v.minLength(1, 'End date is required')),
	endTime: v.optional(v.string()),
	endTimeZone: v.optional(v.string()),
	recurrence: v.optional(recurrenceSchema),
	attendees: v.optional(attendeesSchema),
	reminders: v.optional(remindersSchema),
	remindersJson: v.optional(v.string()),
	isPublic: v.optional(v.union([v.boolean(), v.string()])),
	guestsCanInviteOthers: v.optional(v.union([v.boolean(), v.string()])),
	guestsCanModify: v.optional(v.union([v.boolean(), v.string()])),
	guestsCanSeeOtherGuests: v.optional(v.union([v.boolean(), v.string()])),
	resourceIds: v.optional(v.union([v.array(v.string()), v.string()])),
	contactIds: v.optional(v.string()),
	contactRolesJson: v.optional(v.string()),
	categoryBerlinDotDe: v.optional(v.string()),
	ticketPrice: v.pipe(v.string(), v.minLength(1, m.ticket_price_required?.() ?? 'Ticket price is required')),
	ticketPriceUnknown: v.optional(v.union([v.boolean(), v.string()])),
	currency: v.optional(v.string(), 'EUR'),
	tags: v.optional(v.string()),
	syncIds: v.optional(v.union([v.array(v.string()), v.string()])),
	status: v.optional(v.string()),
	heroImage: v.optional(v.string()),
	participantsCount: v.optional(v.union([v.number(), v.string()])),
	signUpMode: v.optional(v.picklist(['off', 'recommended', 'required']), 'off'),
	signUpClosureDate: v.optional(v.string()),
	signUpRecurrence: v.optional(recurrenceSchema),
	signUpContactId: v.optional(v.string()),
	signUpContactOverridden: v.optional(v.union([v.boolean(), v.string()])),
	signUpLimitEnabled: v.optional(v.union([v.boolean(), v.string()])),
	signUpMaxParticipants: v.optional(v.union([v.number(), v.string()])),
	signUpMaxParticipantsOverridden: v.optional(v.union([v.boolean(), v.string()])),
	contactPartySizesJson: v.optional(v.string()),
	contactParticipationStatusesJson: v.optional(v.string()),
	priceIds: v.optional(v.union([v.array(v.string()), v.string()])),
	prepMinutes: v.optional(v.union([v.number(), v.string()])),
	teardownMinutes: v.optional(v.union([v.number(), v.string()])),

});

/**
 * Schema for creating events
 */
export const createEventSchema = eventBaseSchema;

/**
 * Schema for updating events
 * Using explicit v.object entries for better compatibility with Remote Function field extraction
 */
export const updateEventSchema = v.object({
    ...v.partial(eventBaseSchema).entries,
    id: v.pipe(v.string(), v.minLength(1)),
    seriesMode: v.optional(v.string()),
});

export const updateEventsStatusSchema = v.object({
	ids: v.array(v.string()),
	status: v.picklist(['confirmed', 'tentative', 'cancelled', 'draft']),
	updateSeries: v.optional(v.boolean()),
});
