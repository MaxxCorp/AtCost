import { describe, it, expect } from "vitest";
import { isSeriesItem, isNonSeriesEvent, isVirtualInstanceId, parseVirtualInstanceId, isSeriesMaster, isSeriesInstance, isMaterializedException, getSeriesRootId, getAllSeriesOccurrences, getUpcomingOccurrence, doesOccurrenceOverlapRange, isOccurrenceUpcoming, resolveDefaultSeriesOccurrence } from "./event-series";

describe("event-series helper", () => {
    it("identifies standard single one-off events as non-series events", () => {
        const singleEvent = {
            id: "evt-1",
            summary: "Special Guest Concert",
            startDateTime: "2026-10-15T19:00:00Z",
            endDateTime: "2026-10-15T21:00:00Z"
        };

        expect(isSeriesItem(singleEvent)).toBe(false);
        expect(isNonSeriesEvent(singleEvent)).toBe(true);
    });

    it("identifies events with recurrence array as series events", () => {
        const recurringEvent = {
            id: "evt-master",
            summary: "Weekly Choir Rehearsal",
            startDateTime: "2026-10-01T18:00:00Z",
            recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TH"]
        };

        expect(isSeriesItem(recurringEvent)).toBe(true);
        expect(isNonSeriesEvent(recurringEvent)).toBe(false);
    });

    it("identifies events with recurringEventId as series events", () => {
        const instanceEvent = {
            id: "evt-inst-1",
            summary: "Weekly Choir Rehearsal",
            startDateTime: "2026-10-08T18:00:00Z",
            recurringEventId: "evt-master"
        };

        expect(isSeriesItem(instanceEvent)).toBe(true);
        expect(isNonSeriesEvent(instanceEvent)).toBe(false);
    });

    it("identifies events with seriesId as series events", () => {
        const seriesEvent = {
            id: "evt-2",
            summary: "Bible Study Group",
            startDateTime: "2026-10-02T19:00:00Z",
            seriesId: "series-uuid-123"
        };

        expect(isSeriesItem(seriesEvent)).toBe(true);
        expect(isNonSeriesEvent(seriesEvent)).toBe(false);
    });

    it("identifies events with isSeries flag as series events", () => {
        const flagEvent = {
            id: "evt-3",
            summary: "Regular Service",
            startDateTime: "2026-10-04T10:00:00Z",
            isSeries: true
        };

        expect(isSeriesItem(flagEvent)).toBe(true);
        expect(isNonSeriesEvent(flagEvent)).toBe(false);
    });

    it("identifies compressed series items as series events", () => {
        const compressed = {
            id: "series-group-1",
            summary: "Weekly Meditation",
            startDateTime: "2026-10-01T08:00:00Z",
            isCompressedSeries: true,
            seriesDates: ["2026-10-01T08:00:00Z", "2026-10-08T08:00:00Z"]
        };

        expect(isSeriesItem(compressed)).toBe(true);
        expect(isNonSeriesEvent(compressed)).toBe(false);
    });

    it("identifies events tagged with 'Series' as series events", () => {
        const stringTagged = {
            id: "evt-4",
            summary: "Youth Gathering",
            startDateTime: "2026-10-05T17:00:00Z",
            tags: ["Series", "Youth"]
        };
        const objectTagged = {
            id: "evt-5",
            summary: "Youth Gathering",
            startDateTime: "2026-10-05T17:00:00Z",
            tags: [{ id: "tag-1", name: "Series" }]
        };

        expect(isSeriesItem(stringTagged)).toBe(true);
        expect(isNonSeriesEvent(stringTagged)).toBe(false);
        expect(isSeriesItem(objectTagged)).toBe(true);
        expect(isNonSeriesEvent(objectTagged)).toBe(false);
    });

    it("does not treat announcements as non-series events", () => {
        const announcement = {
            id: "ann-1",
            title: "Roof Renovation Notice",
            content: "Please be aware of scaffolding in courtyard."
        };

        expect(isSeriesItem(announcement)).toBe(false);
        expect(isNonSeriesEvent(announcement)).toBe(false);
    });

    it("identifies virtual instance events as series events", () => {
        const virtualInstance = {
            id: "master-uuid-123_inst_2026-10-01T10:00:00.000Z",
            summary: "Weekly Practice",
            startDateTime: "2026-10-01T10:00:00.000Z",
            endDateTime: "2026-10-01T11:00:00.000Z"
        };

        expect(isSeriesItem(virtualInstance)).toBe(true);
        expect(isNonSeriesEvent(virtualInstance)).toBe(false);
    });

    it("identifies materialized exception events as series events", () => {
        const exceptionEvent = {
            id: "exception-uuid-456",
            summary: "Weekly Practice (Rescheduled)",
            startDateTime: "2026-10-01T14:00:00.000Z",
            endDateTime: "2026-10-01T15:00:00.000Z",
            isException: true,
            originalStartTime: { dateTime: "2026-10-01T10:00:00.000Z" }
        };

        expect(isSeriesItem(exceptionEvent)).toBe(true);
        expect(isNonSeriesEvent(exceptionEvent)).toBe(false);
    });

    it("safely handles null or undefined values", () => {
        expect(isSeriesItem(null)).toBe(false);
        expect(isSeriesItem(undefined)).toBe(false);
        expect(isNonSeriesEvent(null)).toBe(false);
        expect(isNonSeriesEvent(undefined)).toBe(false);
    });

    it("parses and identifies virtual instance IDs correctly", () => {
        expect(isVirtualInstanceId("master-123_inst_2026-10-15T14%3A00%3A00.000Z")).toBe(true);
        expect(isVirtualInstanceId("regular-uuid-456")).toBe(false);
        expect(isVirtualInstanceId(null)).toBe(false);

        const parsed = parseVirtualInstanceId("master-123_inst_2026-10-15T14%3A00%3A00.000Z");
        expect(parsed).toEqual({
            masterId: "master-123",
            iso: "2026-10-15T14:00:00.000Z"
        });
        expect(parseVirtualInstanceId("not-a-virtual-id")).toBeNull();
    });

    it("correctly identifies series masters, instances, and resolves root series ID", () => {
        const master = {
            id: "master-123",
            recurrence: ["RRULE:FREQ=WEEKLY"]
        };
        const virtual = {
            id: "master-123_inst_2026-10-15T14:00:00.000Z"
        };
        const exception = {
            id: "exception-789",
            recurringEventId: "master-123",
            isException: true
        };

        expect(isSeriesMaster(master)).toBe(true);
        expect(isSeriesMaster(virtual)).toBe(false);
        expect(isSeriesMaster(exception)).toBe(false);

        expect(isSeriesInstance(master)).toBe(false);
        expect(isSeriesInstance(virtual)).toBe(true);
        expect(isSeriesInstance(exception)).toBe(true);

        expect(isMaterializedException(master)).toBe(false);
        expect(isMaterializedException(virtual)).toBe(false);
        expect(isMaterializedException(exception)).toBe(true);
        expect(isMaterializedException({
            id: "exception-790",
            recurringEventId: "master-123",
            isException: false,
            originalStartTime: { dateTime: "2026-10-15T14:00:00.000Z" }
        })).toBe(true);
        expect(isMaterializedException({
            id: "legacy-child-791",
            recurringEventId: "master-123",
            isException: false,
            originalStartTime: null
        })).toBe(false);
        expect(isMaterializedException(null)).toBe(false);

        expect(getSeriesRootId(master)).toBe("master-123");
        expect(getSeriesRootId(virtual)).toBe("master-123");
        expect(getSeriesRootId(exception)).toBe("master-123");
        expect(getSeriesRootId("master-123_inst_2026-10-15T14:00:00.000Z")).toBe("master-123");
    });

    it("ensures getSeriesRootId matches between a master with seriesId and its virtual instances", () => {
        const master = {
            id: "master-uuid",
            seriesId: "series-legacy-123",
            recurrence: ["RRULE:FREQ=WEEKLY"]
        };
        const virtual = {
            id: "master-uuid_inst_2026-10-15T14:00:00.000Z",
            recurringEventId: "master-uuid",
            seriesId: "series-legacy-123"
        };

        expect(getSeriesRootId(master)).toBe("master-uuid");
        expect(getSeriesRootId(virtual)).toBe("master-uuid");
    });

    it("getAllSeriesOccurrences includes Occurrence #1 (master) and subsequent instances chronologically", () => {
        const master = {
            id: "master-1",
            summary: "Weekly Class",
            startDateTime: "2026-10-01T10:00:00.000Z",
            endDateTime: "2026-10-01T11:00:00.000Z",
            status: "published",
            instances: [
                {
                    id: "master-1_inst_2026-10-08T10:00:00.000Z",
                    startDateTime: "2026-10-08T10:00:00.000Z",
                    endDateTime: "2026-10-08T11:00:00.000Z"
                },
                {
                    id: "master-1_inst_2026-10-15T10:00:00.000Z",
                    startDateTime: "2026-10-15T10:00:00.000Z",
                    endDateTime: "2026-10-15T11:00:00.000Z"
                }
            ]
        };

        const occurrences = getAllSeriesOccurrences(master);
        expect(occurrences).toHaveLength(3);
        expect(occurrences[0].id).toBe("master-1");
        expect(occurrences[0].isMaster).toBe(true);
        expect(occurrences[0].startDateTime).toBe("2026-10-01T10:00:00.000Z");

        expect(occurrences[1].id).toBe("master-1_inst_2026-10-08T10:00:00.000Z");
        expect(occurrences[1].isSeriesInstance).toBe(true);

        expect(occurrences[2].id).toBe("master-1_inst_2026-10-15T10:00:00.000Z");
    });

    it("getUpcomingOccurrence selects Occurrence #1 if Occurrence #1 is in the future", () => {
        const master = {
            id: "master-future",
            summary: "Future Workshop",
            startDateTime: "2026-10-20T10:00:00.000Z",
            endDateTime: "2026-10-20T11:00:00.000Z",
            instances: [
                {
                    id: "master-future_inst_2026-10-27T10:00:00.000Z",
                    startDateTime: "2026-10-27T10:00:00.000Z",
                    endDateTime: "2026-10-27T11:00:00.000Z"
                }
            ]
        };

        const now = new Date("2026-10-15T00:00:00.000Z");
        const next = getUpcomingOccurrence(master, { now });
        expect(next).not.toBeNull();
        expect(next?.id).toBe("master-future");
        expect(next?.startDateTime).toBe("2026-10-20T10:00:00.000Z");
    });

    it("getUpcomingOccurrence advances to Occurrence #2 if Occurrence #1 is in the past", () => {
        const master = {
            id: "master-past",
            summary: "Past Workshop",
            startDateTime: "2026-10-01T10:00:00.000Z",
            endDateTime: "2026-10-01T11:00:00.000Z",
            instances: [
                {
                    id: "master-past_inst_2026-10-20T10:00:00.000Z",
                    startDateTime: "2026-10-20T10:00:00.000Z",
                    endDateTime: "2026-10-20T11:00:00.000Z"
                }
            ]
        };

        const now = new Date("2026-10-15T00:00:00.000Z");
        const next = getUpcomingOccurrence(master, { now, excludePast: true });
        expect(next).not.toBeNull();
        expect(next?.id).toBe("master-past_inst_2026-10-20T10:00:00.000Z");
    });

    it("getUpcomingOccurrence returns null when all occurrences are in the past with excludePast=true", () => {
        const master = {
            id: "master-all-past",
            summary: "Concluded Workshop",
            startDateTime: "2026-09-01T10:00:00.000Z",
            endDateTime: "2026-09-01T11:00:00.000Z",
            instances: [
                {
                    id: "master-all-past_inst_2026-09-08T10:00:00.000Z",
                    startDateTime: "2026-09-08T10:00:00.000Z",
                    endDateTime: "2026-09-08T11:00:00.000Z"
                }
            ]
        };

        const now = new Date("2026-10-15T00:00:00.000Z");
        const next = getUpcomingOccurrence(master, { now, excludePast: true });
        expect(next).toBeNull();
    });

    it("getAllSeriesOccurrences resolves instances from seriesMaster.instances fallback", () => {
        const item = {
            id: "inst-1",
            summary: "Instance View",
            startDateTime: "2026-10-08T10:00:00.000Z",
            endDateTime: "2026-10-08T11:00:00.000Z",
            isSeriesInstance: true,
            seriesMaster: {
                id: "master-1",
                summary: "Master Title",
                startDateTime: "2026-10-01T10:00:00.000Z",
                endDateTime: "2026-10-01T11:00:00.000Z",
                instances: [
                    {
                        id: "inst-1",
                        startDateTime: "2026-10-08T10:00:00.000Z",
                        endDateTime: "2026-10-08T11:00:00.000Z"
                    },
                    {
                        id: "master-1_inst_2026-10-15T10:00:00.000Z",
                        startDateTime: "2026-10-15T10:00:00.000Z",
                        endDateTime: "2026-10-15T11:00:00.000Z"
                    }
                ]
            }
        };

        const occurrences = getAllSeriesOccurrences(item);
        // Master occurrence + 2 child instances = 3
        expect(occurrences).toHaveLength(3);
        expect(occurrences.map((o) => o.id)).toEqual([
            "master-1",
            "inst-1",
            "master-1_inst_2026-10-15T10:00:00.000Z"
        ]);
    });

    it("getAllSeriesOccurrences contains all expanded instances when legacy series extends from fixed count to until date", () => {
        const legacyMaster = {
            id: "legacy-master-uuid",
            summary: "Weekly Class",
            startDateTime: "2026-10-01T10:00:00.000Z",
            endDateTime: "2026-10-01T11:00:00.000Z",
            recurrence: ["RRULE:FREQ=WEEKLY;UNTIL=20261105T235959Z"],
            // Previously had 2 physical instances (fixed count = 2)
            // Now extended with virtual instances up to UNTIL date (6 total occurrences: 1 master + 5 instances)
            instances: [
                {
                    id: "legacy-physical-inst-1",
                    startDateTime: "2026-10-08T10:00:00.000Z",
                    endDateTime: "2026-10-08T11:00:00.000Z"
                },
                {
                    id: "legacy-physical-inst-2",
                    startDateTime: "2026-10-15T10:00:00.000Z",
                    endDateTime: "2026-10-15T11:00:00.000Z"
                },
                {
                    id: "legacy-master-uuid_inst_2026-10-22T10:00:00.000Z",
                    startDateTime: "2026-10-22T10:00:00.000Z",
                    endDateTime: "2026-10-22T11:00:00.000Z"
                },
                {
                    id: "legacy-master-uuid_inst_2026-10-29T10:00:00.000Z",
                    startDateTime: "2026-10-29T10:00:00.000Z",
                    endDateTime: "2026-10-29T11:00:00.000Z"
                },
                {
                    id: "legacy-master-uuid_inst_2026-11-05T10:00:00.000Z",
                    startDateTime: "2026-11-05T10:00:00.000Z",
                    endDateTime: "2026-11-05T11:00:00.000Z"
                }
            ]
        };

        const occurrences = getAllSeriesOccurrences(legacyMaster);
        expect(occurrences).toHaveLength(6);
        expect(occurrences.map((o) => o.id)).toEqual([
            "legacy-master-uuid",
            "legacy-physical-inst-1",
            "legacy-physical-inst-2",
            "legacy-master-uuid_inst_2026-10-22T10:00:00.000Z",
            "legacy-master-uuid_inst_2026-10-29T10:00:00.000Z",
            "legacy-master-uuid_inst_2026-11-05T10:00:00.000Z"
        ]);
    });

    it("doesOccurrenceOverlapRange handles point, multi-day, open-ended, and exclusive-midnight boundaries", () => {
        const dayStart = new Date("2026-11-21T00:00:00.000Z");
        const dayEnd = new Date("2026-11-21T23:59:59.999Z");

        // Timed event inside day
        expect(
            doesOccurrenceOverlapRange("2026-11-21T10:00:00.000Z", "2026-11-21T12:00:00.000Z", dayStart, dayEnd)
        ).toBe(true);

        // Multi-day event spanning across Nov 21
        expect(
            doesOccurrenceOverlapRange("2026-11-19T10:00:00.000Z", "2026-11-23T12:00:00.000Z", dayStart, dayEnd)
        ).toBe(true);

        // Exclusive midnight ending exactly at 2026-11-21T00:00:00.000Z does NOT overlap Nov 21
        expect(
            doesOccurrenceOverlapRange("2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z", dayStart, dayEnd)
        ).toBe(false);

        // Zero-duration event starting at rangeStart
        expect(
            doesOccurrenceOverlapRange("2026-11-21T00:00:00.000Z", null, dayStart, dayEnd)
        ).toBe(true);

        // Open-ended rangeEnd
        expect(
            doesOccurrenceOverlapRange("2026-12-01T10:00:00.000Z", "2026-12-01T11:00:00.000Z", dayStart, null)
        ).toBe(true);

        // Open-ended rangeStart
        expect(
            doesOccurrenceOverlapRange("2026-10-01T10:00:00.000Z", "2026-10-01T11:00:00.000Z", null, dayEnd)
        ).toBe(true);
    });

    it("getUpcomingOccurrence selects occurrence inside rangeStart/rangeEnd and returns null if none match", () => {
        const master = {
            id: "master-range",
            summary: "Weekly Yoga",
            startDateTime: "2026-11-02T10:00:00.000Z",
            endDateTime: "2026-11-02T11:00:00.000Z",
            instances: [
                {
                    id: "master-range_inst_2026-11-09T10:00:00.000Z",
                    startDateTime: "2026-11-09T10:00:00.000Z",
                    endDateTime: "2026-11-09T11:00:00.000Z"
                },
                {
                    id: "master-range_inst_2026-11-16T10:00:00.000Z",
                    startDateTime: "2026-11-16T10:00:00.000Z",
                    endDateTime: "2026-11-16T11:00:00.000Z"
                },
                {
                    id: "master-range_inst_2026-11-23T10:00:00.000Z",
                    startDateTime: "2026-11-23T10:00:00.000Z",
                    endDateTime: "2026-11-23T11:00:00.000Z"
                }
            ]
        };

        // Pick past occurrence when range targets Nov 9 (even if now is Nov 21)
        const pastRangeOcc = getUpcomingOccurrence(master, {
            now: new Date("2026-11-21T12:00:00.000Z"),
            rangeStart: new Date("2026-11-09T00:00:00.000Z"),
            rangeEnd: new Date("2026-11-09T23:59:59.999Z"),
        });
        expect(pastRangeOcc?.id).toBe("master-range_inst_2026-11-09T10:00:00.000Z");

        // Returns null when no occurrence overlaps the requested window (does not fall back outside range)
        const noMatch = getUpcomingOccurrence(master, {
            rangeStart: new Date("2026-11-11T00:00:00.000Z"),
            rangeEnd: new Date("2026-11-11T23:59:59.999Z"),
        });
        expect(noMatch).toBeNull();
    });

    it("getAllSeriesOccurrences preserves materialized instance overrides and empty values instead of master defaults", () => {
        const master = {
            id: "master-overrides",
            summary: "Series Master",
            startDateTime: "2026-11-01T10:00:00.000Z",
            endDateTime: "2026-11-01T11:00:00.000Z",
            rooms: ["Room A"],
            resources: [{ id: "res-a", name: "Room A", type: "room" }],
            locations: [{ id: "loc-a", name: "Location A" }],
            tags: [{ id: "t1", name: "Series" }, { id: "t2", name: "Music" }],
            prepMinutes: 20,
            instances: [
                {
                    id: "exc-changed",
                    startDateTime: "2026-11-08T10:00:00.000Z",
                    endDateTime: "2026-11-08T12:00:00.000Z",
                    rooms: ["Room B"],
                    resources: [{ id: "res-b", name: "Room B", type: "room" }],
                    locations: [{ id: "loc-b", name: "Location B" }],
                    tags: [{ id: "t1", name: "Series" }],
                    prepMinutes: 0,
                },
                {
                    id: "exc-cleared",
                    startDateTime: "2026-11-15T10:00:00.000Z",
                    endDateTime: "2026-11-15T11:00:00.000Z",
                    rooms: [],
                    resources: [],
                },
            ],
        };

        const occurrences = getAllSeriesOccurrences(master);
        expect(occurrences).toHaveLength(3);
        expect(occurrences[1].id).toBe("exc-changed");
        expect(occurrences[1].rooms).toEqual(["Room B"]);
        expect(occurrences[1].resources).toEqual([{ id: "res-b", name: "Room B", type: "room" }]);
        expect(occurrences[1].locations).toEqual([{ id: "loc-b", name: "Location B" }]);
        expect(occurrences[1].tags).toEqual([{ id: "t1", name: "Series" }]);
        expect(occurrences[1].prepMinutes).toBe(0);

        expect(occurrences[2].id).toBe("exc-cleared");
        expect(occurrences[2].rooms).toEqual([]);
        expect(occurrences[2].resources).toEqual([]);
    });

    it("getAllSeriesOccurrences inherits from rootMaster rather than the passed instance when called with an instance", () => {
        const instanceWithDifferentRoom = {
            id: "exc-1",
            summary: "Special Instance",
            startDateTime: "2026-11-08T10:00:00.000Z",
            endDateTime: "2026-11-08T11:00:00.000Z",
            rooms: ["Room Exception Only"],
            isSeriesInstance: true,
            recurringEventId: "master-root",
            seriesMaster: {
                id: "master-root",
                summary: "Master Title",
                startDateTime: "2026-11-01T10:00:00.000Z",
                endDateTime: "2026-11-01T11:00:00.000Z",
                rooms: ["Master Room"],
                instances: [
                    {
                        id: "exc-1",
                        summary: "Special Instance",
                        startDateTime: "2026-11-08T10:00:00.000Z",
                        endDateTime: "2026-11-08T11:00:00.000Z",
                        rooms: ["Room Exception Only"],
                    },
                    {
                        id: "master-root_inst_2026-11-15T10:00:00.000Z",
                        startDateTime: "2026-11-15T10:00:00.000Z",
                        endDateTime: "2026-11-15T11:00:00.000Z",
                    },
                ],
            },
        };

        const occurrences = getAllSeriesOccurrences(instanceWithDifferentRoom);
        expect(occurrences).toHaveLength(3);
        expect(occurrences[0].id).toBe("master-root");
        expect(occurrences[0].rooms).toEqual(["Master Room"]);
        expect(occurrences[1].id).toBe("exc-1");
        expect(occurrences[1].rooms).toEqual(["Room Exception Only"]);
        expect(occurrences[2].id).toBe("master-root_inst_2026-11-15T10:00:00.000Z");
        expect(occurrences[2].rooms).toEqual(["Master Room"]);
    });

    it("isOccurrenceUpcoming checks endDateTime, all-day end-of-day, and startDateTime", () => {
        const now = new Date("2026-12-03T12:00:00.000Z").getTime();

        expect(
            isOccurrenceUpcoming(
                { startDateTime: "2026-12-03T10:00:00.000Z", endDateTime: "2026-12-03T13:00:00.000Z" },
                now,
            ),
        ).toBe(true);
        expect(
            isOccurrenceUpcoming(
                { startDateTime: "2026-12-03T10:00:00.000Z", endDateTime: "2026-12-03T11:00:00.000Z" },
                now,
            ),
        ).toBe(false);
        expect(
            isOccurrenceUpcoming(
                { startDateTime: "2026-12-03T00:00:00.000Z", isAllDay: true },
                now,
            ),
        ).toBe(true);
        expect(
            isOccurrenceUpcoming(
                { startDateTime: "2026-12-02T00:00:00.000Z", isAllDay: true },
                now,
            ),
        ).toBe(false);
        expect(isOccurrenceUpcoming(null, now)).toBe(false);
    });

    it("resolveDefaultSeriesOccurrence selects Occurrence #1 when upcoming and signup is open", () => {
        const master = {
            id: "master-open-1",
            startDateTime: "2026-12-10T18:00:00.000Z",
            endDateTime: "2026-12-10T20:00:00.000Z",
            signUpMode: "required",
            signUpClosureDate: "2026-12-08T23:59:00.000Z",
            instances: [
                {
                    id: "master-open-1_inst_2026-12-17T18:00:00.000Z",
                    startDateTime: "2026-12-17T18:00:00.000Z",
                    endDateTime: "2026-12-17T20:00:00.000Z",
                    signUpClosureDate: "2026-12-15T23:59:00.000Z",
                },
            ],
        };

        const resolved = resolveDefaultSeriesOccurrence(master, {
            now: new Date("2026-12-03T10:00:00.000Z"),
        });
        expect(resolved?.id).toBe("master-open-1");
    });

    it("resolveDefaultSeriesOccurrence advances to Occurrence #2 when Occurrence #1 is in the past", () => {
        const master = {
            id: "master-past-1",
            startDateTime: "2026-12-01T18:00:00.000Z",
            endDateTime: "2026-12-01T20:00:00.000Z",
            signUpMode: "off",
            instances: [
                {
                    id: "master-past-1_inst_2026-12-08T18:00:00.000Z",
                    startDateTime: "2026-12-08T18:00:00.000Z",
                    endDateTime: "2026-12-08T20:00:00.000Z",
                },
            ],
        };

        const resolved = resolveDefaultSeriesOccurrence(master, {
            now: new Date("2026-12-03T10:00:00.000Z"),
        });
        expect(resolved?.id).toBe("master-past-1_inst_2026-12-08T18:00:00.000Z");
    });

    it("resolveDefaultSeriesOccurrence skips an upcoming occurrence whose required signup deadline already expired", () => {
        const master = {
            id: "master-thursdays",
            startDateTime: "2026-12-03T18:00:00.000Z",
            endDateTime: "2026-12-03T20:00:00.000Z",
            signUpMode: "required",
            signUpClosureDate: "2026-12-01T23:59:00.000Z",
            instances: [
                {
                    id: "master-thursdays_inst_2026-12-10T18:00:00.000Z",
                    startDateTime: "2026-12-10T18:00:00.000Z",
                    endDateTime: "2026-12-10T20:00:00.000Z",
                    signUpClosureDate: "2026-12-08T23:59:00.000Z",
                },
            ],
        };

        // Scanned on Wednesday Dec 2 for Thursday Dec 3 event (deadline Tuesday Dec 1 has passed)
        const resolved = resolveDefaultSeriesOccurrence(master, {
            now: new Date("2026-12-02T14:00:00.000Z"),
        });
        expect(resolved?.id).toBe("master-thursdays_inst_2026-12-10T18:00:00.000Z");
    });

    it("resolveDefaultSeriesOccurrence skips cancelled upcoming occurrences", () => {
        const master = {
            id: "master-cancel",
            startDateTime: "2026-12-03T18:00:00.000Z",
            endDateTime: "2026-12-03T20:00:00.000Z",
            status: "cancelled",
            instances: [
                {
                    id: "master-cancel_inst_2026-12-10T18:00:00.000Z",
                    startDateTime: "2026-12-10T18:00:00.000Z",
                    endDateTime: "2026-12-10T20:00:00.000Z",
                    status: "confirmed",
                },
            ],
        };

        const resolved = resolveDefaultSeriesOccurrence(master, {
            now: new Date("2026-12-02T10:00:00.000Z"),
        });
        expect(resolved?.id).toBe("master-cancel_inst_2026-12-10T18:00:00.000Z");
    });

    it("resolveDefaultSeriesOccurrence falls back to next non-cancelled upcoming occurrence when all signups are closed, and to final occurrence when all are past", () => {
        const masterAllClosed = {
            id: "master-closed",
            startDateTime: "2026-12-01T18:00:00.000Z",
            endDateTime: "2026-12-01T20:00:00.000Z",
            signUpMode: "required",
            signUpClosureDate: "2026-11-29T23:59:00.000Z",
            instances: [
                {
                    id: "master-closed_inst_2026-12-10T18:00:00.000Z",
                    startDateTime: "2026-12-10T18:00:00.000Z",
                    endDateTime: "2026-12-10T20:00:00.000Z",
                    signUpClosureDate: "2026-12-02T23:59:00.000Z",
                    status: "cancelled",
                },
                {
                    id: "master-closed_inst_2026-12-17T18:00:00.000Z",
                    startDateTime: "2026-12-17T18:00:00.000Z",
                    endDateTime: "2026-12-17T20:00:00.000Z",
                    signUpClosureDate: "2026-12-02T23:59:00.000Z",
                    status: "confirmed",
                },
            ],
        };

        expect(
            resolveDefaultSeriesOccurrence(masterAllClosed, {
                now: new Date("2026-12-03T10:00:00.000Z"),
            })?.id,
        ).toBe("master-closed_inst_2026-12-17T18:00:00.000Z");

        expect(
            resolveDefaultSeriesOccurrence(masterAllClosed, {
                now: new Date("2026-12-25T10:00:00.000Z"),
            })?.id,
        ).toBe("master-closed_inst_2026-12-17T18:00:00.000Z");
    });

    it("resolveDefaultSeriesOccurrence skips full upcoming occurrences for limited signups", () => {
        const masterWithCapacity = {
            id: "master-cap",
            startDateTime: "2026-12-03T18:00:00.000Z",
            endDateTime: "2026-12-03T20:00:00.000Z",
            signUpMode: "recommended",
            signUpLimitEnabled: true,
            signUpMaxParticipants: 10,
            signUpOccupancy: 10,
            instances: [
                {
                    id: "master-cap_inst_2026-12-10T18:00:00.000Z",
                    startDateTime: "2026-12-10T18:00:00.000Z",
                    endDateTime: "2026-12-10T20:00:00.000Z",
                    signUpLimitEnabled: true,
                    signUpMaxParticipants: 10,
                    signUpOccupancy: 10,
                    status: "confirmed",
                },
                {
                    id: "master-cap_inst_2026-12-17T18:00:00.000Z",
                    startDateTime: "2026-12-17T18:00:00.000Z",
                    endDateTime: "2026-12-17T20:00:00.000Z",
                    signUpLimitEnabled: true,
                    signUpMaxParticipants: 10,
                    signUpOccupancy: 4,
                    status: "confirmed",
                },
            ],
        };

        const resolved = resolveDefaultSeriesOccurrence(masterWithCapacity, {
            now: new Date("2026-12-02T10:00:00.000Z"),
        });
        expect(resolved?.id).toBe("master-cap_inst_2026-12-17T18:00:00.000Z");
    });
});

