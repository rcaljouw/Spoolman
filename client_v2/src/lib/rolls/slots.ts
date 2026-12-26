import type { Extra, Spool, SpoolPatch } from '$lib/types';

// Which AMS slot a roll is in. To every other part of Spoolman the whole AMS is one location,
// so it is one card on the dashboard; the slot number is an extra field beside it, and only
// counts while the roll is at that location.

export const SLOTS = [1, 2, 3, 4] as const;
export type Slot = (typeof SLOTS)[number];

export const AMS = 'AMS';
export const SLOT_KEY = 'ams_slot';
/** Version 1.3 used a separate location per slot. */
export const OLD_SLOT = /^AMS ([1-4])$/;

export const slotLabel = (slot: Slot) => `${AMS} ${slot}`;

export function slotOf(spool: Spool): Slot | undefined {
	const location = spool.location ?? '';
	const old = OLD_SLOT.exec(location);
	if (old) return Number(old[1]) as Slot;
	if (location !== AMS) return undefined;
	return SLOTS.find((n) => spool.extra[SLOT_KEY] === JSON.stringify(String(n)));
}

/** Where a roll is, down to the slot. */
export function placeOf(spool: Spool): string {
	const slot = slotOf(spool);
	return slot ? slotLabel(slot) : (spool.location ?? '');
}

/** In the printer according to its location, but not in a particular slot. */
export function isLoose(spool: Spool): boolean {
	return !slotOf(spool) && /^(ams|printer)$/i.test((spool.location ?? '').trim());
}

export function slotPatch(slot: Slot): SpoolPatch {
	return { location: AMS, extra: { [SLOT_KEY]: JSON.stringify(String(slot)) } };
}

export function withoutSlot(extra: Extra): Extra {
	const next = { ...extra };
	delete next[SLOT_KEY];
	return next;
}
