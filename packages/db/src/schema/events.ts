import { pgTable, text, timestamp, boolean, uuid, jsonb, integer, index, primaryKey } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { contact } from "./contacts";
import { location, resource } from "./resources";
import { campaign } from "./campaigns";

// --- EVENT TABLES ---

export const recurringSeries = pgTable("recurring_series", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    rrule: text("rrule").notNull(),
    anchorDate: timestamp("anchor_date").notNull(),
    anchorEndDate: timestamp("anchor_end_date"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export const event = pgTable("event", {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    seriesId: uuid("series_id").references((): AnyPgColumn => recurringSeries.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    description: text("description"),
    internalNotes: text("internal_notes"),
    //   location: text("location"),
    startDateTime: timestamp("start_date_time"),
    startTimeZone: text("start_time_zone"),
    endDateTime: timestamp("end_date_time").notNull(),
    endTimeZone: text("end_time_zone").notNull(),
    isAllDay: boolean("is_all_day").default(false).notNull(),
    prepMinutes: integer("prep_minutes").default(0).notNull(),
    teardownMinutes: integer("teardown_minutes").default(0).notNull(),
    status: text("status").default("tentative").notNull(),
    recurrence: jsonb("recurrence").$type<string[]>(),
    exdates: jsonb("exdates").$type<string[]>().default([]).notNull(),
    recurringEventId: uuid("recurring_event_id").references((): AnyPgColumn => event.id, { onDelete: "cascade" }),
    originalStartTime: jsonb("original_start_time"),
    isException: boolean("is_exception").default(false).notNull(),
    isPublic: boolean("is_public").default(false).notNull(),
    guestsCanInviteOthers: boolean("guests_can_invite_others").default(true).notNull(),
    guestsCanModify: boolean("guests_can_modify").default(false).notNull(),
    guestsCanSeeOtherGuests: boolean("guests_can_see_other_guests").default(true).notNull(),
    campaignId: uuid("campaign_id").references(() => campaign.id, { onDelete: "set null" }),
    ticketPrice: text("ticket_price"),
    ticketPriceUnknown: boolean("ticket_price_unknown").default(false).notNull(),
    currency: text("currency").default("EUR"),
    categoryBerlinDotDe: text("category_berlin_de"),
    qrCodePath: text("qrcode_path"),
    iCalPath: text("ical_path"),
    iCalUID: text("ical_uid"),
    heroImage: text("hero_image"),
    attendees: jsonb("attendees"),
    participantsCount: integer("participants_count").default(0).notNull(),
    signUpMode: text("sign_up_mode", { enum: ["off", "recommended", "required"] }).default("off").notNull(),
    signUpClosureDate: timestamp("sign_up_closure_date"),
    signUpRecurrence: jsonb("sign_up_recurrence").$type<string[]>(),
    signUpContactId: uuid("sign_up_contact_id").references(() => contact.id, { onDelete: "set null" }),
    signUpContactOverridden: boolean("sign_up_contact_overridden").default(false).notNull(),
    signUpLimitEnabled: boolean("sign_up_limit_enabled").default(false).notNull(),
    signUpMaxParticipants: integer("sign_up_max_participants"),
    signUpMaxParticipantsOverridden: boolean("sign_up_max_participants_overridden").default(false).notNull(),
    reminders: jsonb("reminders").$type<{ useDefault?: boolean; overrides?: any[] }>(),
    fingerprints: jsonb("fingerprints").$type<Record<string, string>>().default({}).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().$onUpdate(() => new Date()).notNull(),
}, (table) => [
    index("event_user_id_idx").on(table.userId),
]);

export const eventContact = pgTable("event_contact", {
    eventId: uuid("event_id").notNull().references(() => event.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull().references(() => contact.id, { onDelete: "cascade" }),
    participationStatus: text("participation_status").default("needsAction").notNull(),
    partySize: integer("party_size").default(1).notNull(),
    notifyOnChanges: boolean("notify_on_changes").default(false).notNull(),
    newsletterSubscribed: boolean("newsletter_subscribed").default(false).notNull(),
}, (table) => [primaryKey({ columns: [table.eventId, table.contactId] })]);

export const eventLocation = pgTable("event_location", {
    eventId: uuid("event_id").notNull().references(() => event.id, { onDelete: "cascade" }),
    locationId: uuid("location_id").notNull().references(() => location.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.eventId, table.locationId] })]);

export const eventResource = pgTable("event_resource", {
    eventId: uuid("event_id").notNull().references(() => event.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id").notNull().references(() => resource.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.eventId, table.resourceId] })]);

import { tag } from "./contacts";

export const eventTag = pgTable("event_tag", {
    eventId: uuid("event_id").notNull().references(() => event.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id").notNull().references(() => tag.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.eventId, table.tagId] })]);

export const eventRole = pgTable("event_role", {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    color: text("color").default("blue").notNull(),
    description: text("description"),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().$onUpdate(() => new Date()).notNull(),
});

export const eventContactRole = pgTable("event_contact_role", {
    eventId: uuid("event_id").notNull().references(() => event.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull().references(() => contact.id, { onDelete: "cascade" }),
    roleId: uuid("role_id").notNull().references(() => eventRole.id, { onDelete: "cascade" }),
}, (table) => [
    primaryKey({ columns: [table.eventId, table.contactId, table.roleId] }),
    index("event_contact_role_event_contact_idx").on(table.eventId, table.contactId),
]);

export type Event = typeof event.$inferSelect;
export type NewEvent = typeof event.$inferInsert;
export type RecurringSeries = typeof recurringSeries.$inferSelect;
export type NewRecurringSeries = typeof recurringSeries.$inferInsert;
export type EventRole = typeof eventRole.$inferSelect;
export type NewEventRole = typeof eventRole.$inferInsert;
export type EventContactRole = typeof eventContactRole.$inferSelect;
export type NewEventContactRole = typeof eventContactRole.$inferInsert;
