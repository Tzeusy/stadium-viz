import { describe, expect, it } from 'vitest';
import { createEsplanadeConcertHall } from '../../src/venues/esplanadeConcertHall';
import { getVenueById, listVenues } from '../../src/venues/registry';
import {
  MockLiveSeatMapAdapter,
  SisticAdapterStub,
  TicketingAdapterNotConfiguredError,
  UnknownEventTicketingError,
  UnknownVenueTicketingError,
} from '../../src/adapters/ticketing';
import type {
  IntervalScheduler,
  SeatAvailabilityPatch,
} from '../../src/adapters/ticketing';

function createManualScheduler(): {
  scheduler: IntervalScheduler;
  tick: () => void;
  isCleared: () => boolean;
} {
  let cb: (() => void) | null = null;
  let cleared = false;
  return {
    scheduler: {
      schedule: (fn) => {
        cb = fn;
        return () => {
          cleared = true;
          cb = null;
        };
      },
    },
    tick: () => {
      cb?.();
    },
    isCleared: () => cleared,
  };
}

function createSteppedClock(baseEpochMs = 1798624800000): () => string {
  let step = 0;
  return () => new Date(baseEpochMs + step++ * 5000).toISOString();
}

describe('LiveSeatMapAdapter implementations', () => {
  it('MockLiveSeatMapAdapter generates deterministic complete seat coverage, preserves wheelchair seats, and honors seed/nowIso', async () => {
    const venue = createEsplanadeConcertHall();
    const validPresetIds = new Set(venue.acousticPresets.map((p) => p.id));
    const adapter = new MockLiveSeatMapAdapter();
    const nowIso = '2026-12-30T10:00:00.000Z';

    const first = await adapter.fetchEventSnapshots(venue.id, {
      seed: 42,
      nowIso,
    });
    const second = await adapter.fetchEventSnapshots(venue.id, {
      seed: 42,
      nowIso,
    });
    const differentSeed = await adapter.fetchEventSnapshots(venue.id, {
      seed: 999,
      nowIso,
    });

    expect(first).toEqual(second);
    expect(differentSeed[0]!.seatStates).not.toEqual(first[0]!.seatStates);
    expect(first.length).toBeGreaterThanOrEqual(3);

    const primaryEvent = first[0]!;
    expect(primaryEvent.currency).toBe('SGD');
    expect(primaryEvent.updatedAtIso).toBe(nowIso);
    expect(validPresetIds.has(primaryEvent.acousticPresetId)).toBe(true);
    expect(Object.keys(primaryEvent.seatStates).length).toBe(venue.seats.length);
    expect(primaryEvent.seatStates['FS-Q-01']?.status).toBe('wheelchair');
    expect(primaryEvent.seatStates['FS-Q-36']?.status).toBe('wheelchair');

    let availableCount = 0;
    let soldCount = 0;
    for (const seat of venue.seats) {
      const state = primaryEvent.seatStates[seat.id];
      expect(state, `Missing ticketing state for seat ${seat.id}`).toBeDefined();
      expect(state!.price).toBeGreaterThan(0);
      expect(state!.category).toBe(seat.priceCategory);
      if (state!.status === 'available') availableCount++;
      if (state!.status === 'sold') soldCount++;
    }
    expect(availableCount).toBeGreaterThan(100);
    expect(soldCount).toBeGreaterThan(100);
  });

  it('MockLiveSeatMapAdapter fails visibly on unknown venue, unknown event, or invalid intervalMs', async () => {
    const adapter = new MockLiveSeatMapAdapter();
    await expect(
      adapter.fetchEventSnapshots('unknown-stadium'),
    ).rejects.toThrow(UnknownVenueTicketingError);

    expect(() =>
      adapter.subscribeSeatUpdates(
        'unknown-stadium',
        'esplanade-sso-mahler5',
        () => {},
      ),
    ).toThrow(UnknownVenueTicketingError);

    expect(() =>
      adapter.subscribeSeatUpdates(
        'esplanade-concert-hall',
        'nonexistent-event',
        () => {},
      ),
    ).toThrow(UnknownEventTicketingError);

    expect(() =>
      adapter.subscribeSeatUpdates('esplanade-concert-hall', '   ', () => {}),
    ).toThrow(UnknownEventTicketingError);

    for (const badInterval of [0, -100, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        adapter.subscribeSeatUpdates(
          'esplanade-concert-hall',
          'esplanade-sso-mahler5',
          () => {},
          { intervalMs: badInterval },
        ),
      ).toThrow(RangeError);
    }
  });

  it('MockLiveSeatMapAdapter replays identical patches with injected seed/clock/scheduler, isolates events, and stops on unsubscribe', async () => {
    const venue = createEsplanadeConcertHall();
    const adapter = new MockLiveSeatMapAdapter();
    const events = await adapter.fetchEventSnapshots(venue.id, { seed: 7 });
    const eventA = events[0]!.eventId;
    const eventB = events[1]!.eventId;

    const runSubscription = (eventId: string) => {
      const manual = createManualScheduler();
      const clock = createSteppedClock();
      const patches: SeatAvailabilityPatch[] = [];
      const unsubscribe = adapter.subscribeSeatUpdates(
        venue.id,
        eventId,
        (patch) => patches.push(patch),
        { seed: 7, intervalMs: 2500, scheduler: manual.scheduler, clock },
      );

      manual.tick();
      manual.tick();
      unsubscribe();
      manual.tick(); // Must not emit after unsubscribe
      expect(manual.isCleared()).toBe(true);
      return patches;
    };

    const run1 = runSubscription(eventA);
    const run2 = runSubscription(eventA);
    const otherEventRun = runSubscription(eventB);

    expect(run1).toEqual(run2);
    expect(run1.length).toBe(2);
    expect(run1[0]!.updatedAtIso).toBe(new Date(1798624800000).toISOString());
    expect(run1[1]!.updatedAtIso).toBe(
      new Date(1798624800000 + 5000).toISOString(),
    );
    expect(otherEventRun[0]!.changes).not.toEqual(run1[0]!.changes);

    for (const patch of run1) {
      expect(patch.eventId).toBe(eventA);
      expect(patch.changes.length).toBeGreaterThan(0);
      const uniqueIds = new Set(patch.changes.map((c) => c.seatId));
      expect(uniqueIds.size).toBe(patch.changes.length);
      for (const change of patch.changes) {
        expect(events[0]!.seatStates[change.seatId]).toBeDefined();
        expect(change.seatId).not.toBe('FS-Q-01');
        expect(change.seatId).not.toBe('FS-Q-36');
      }
    }
  });

  it('SisticAdapterStub fails visibly across all methods without leaking apiKey credentials', async () => {
    const unconfigured = new SisticAdapterStub();
    expect(unconfigured.isLiveFeed).toBe(true);
    await expect(
      unconfigured.fetchEventSnapshots('esplanade-concert-hall'),
    ).rejects.toThrow(TicketingAdapterNotConfiguredError);
    expect(() =>
      unconfigured.subscribeSeatUpdates(
        'esplanade-concert-hall',
        'evt-1',
        () => {},
      ),
    ).toThrow(TicketingAdapterNotConfiguredError);

    const blankEndpoint = new SisticAdapterStub({ proxyEndpoint: '   ' });
    await expect(
      blankEndpoint.fetchEventSnapshots('esplanade-concert-hall'),
    ).rejects.toThrow(TicketingAdapterNotConfiguredError);

    const configured = new SisticAdapterStub({
      proxyEndpoint: 'https://proxy.example.internal/sistic',
      apiKey: 'super-secret-token-xyz',
    });
    let caughtError: unknown;
    try {
      await configured.fetchEventSnapshots('esplanade-concert-hall');
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(TicketingAdapterNotConfiguredError);
    expect((caughtError as TicketingAdapterNotConfiguredError).adapterId).toBe(
      'sistic-sg',
    );
    expect((caughtError as Error).message).not.toContain(
      'super-secret-token-xyz',
    );
  });

  it('MockLiveSeatMapAdapter covers all registered Singapore venues with accessible seats and valid presets', async () => {
    const adapter = new MockLiveSeatMapAdapter();
    expect(adapter.label).toContain('Singapore');

    for (const summary of listVenues()) {
      const venue = getVenueById(summary.id)!;
      const validPresets = new Set(venue.acousticPresets.map((p) => p.id));
      const events = await adapter.fetchEventSnapshots(venue.id, {
        seed: 77,
        nowIso: '2026-12-30T10:00:00.000Z',
      });
      expect(events.length).toBeGreaterThanOrEqual(2);
      const evt = events[0]!;
      expect(validPresets.has(evt.acousticPresetId)).toBe(true);
      expect(Object.keys(evt.seatStates).length).toBe(venue.seats.length);

      const wheelchairSeats = Object.entries(evt.seatStates).filter(
        ([, s]) => s.status === 'wheelchair',
      );
      expect(wheelchairSeats.length).toBeGreaterThanOrEqual(2);

      // Accessible wheelchair bays must always be located on ground-floor (levelIndex === 0) tiers
      const tierLevelById = new Map(venue.tiers.map((t) => [t.id, t.levelIndex]));
      const seatById = new Map(venue.seats.map((s) => [s.id, s]));
      for (const [seatId] of wheelchairSeats) {
        const seat = seatById.get(seatId);
        expect(seat, `[${venue.id}] Wheelchair seat ${seatId} missing`).toBeDefined();
        expect(
          tierLevelById.get(seat!.tierId),
          `[${venue.id}] Wheelchair seat ${seatId} must be on levelIndex 0`,
        ).toBe(0);
      }

      // Subscription patches must never mutate designated wheelchair seats
      const manual = createManualScheduler();
      const clock = createSteppedClock();
      const wheelchairIds = new Set(wheelchairSeats.map(([id]) => id));
      const patches: SeatAvailabilityPatch[] = [];
      const unsub = adapter.subscribeSeatUpdates(
        venue.id,
        evt.eventId,
        (p) => patches.push(p),
        { seed: 77, intervalMs: 3000, scheduler: manual.scheduler, clock },
      );
      for (let i = 0; i < 6; i++) manual.tick();
      unsub();
      expect(patches.length).toBe(6);
      for (const patch of patches) {
        for (const ch of patch.changes) {
          expect(wheelchairIds.has(ch.seatId)).toBe(false);
        }
      }
    }
  });
});
