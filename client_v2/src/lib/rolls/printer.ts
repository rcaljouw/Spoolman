import { getSettings, parseSetting, setSetting } from '$lib/api/settings';
import { spoolSource } from '$lib/api/spoolSource';
import { inventory } from '$lib/stores/inventory.svelte';
import type { Filament, Spool, Vendor } from '$lib/types';
import { finishRoll, restoreRoll, updateEmptySpools, usedFromScale } from './rolls';

// The rolls in the printer, and recording what they lose. A slot is an ordinary location, so
// the stock overview, the dashboard and any other client see it without knowing about slots.

export const SLOTS = ['AMS 1', 'AMS 2', 'AMS 3', 'AMS 4'];
/** At or below this many grams the user is asked whether the roll is finished. */
export const NEARLY_EMPTY = 15;

/** In the printer according to its location, but not in a particular slot. */
export function isLoose(location: string): boolean {
	return /^(ams|printer)$/i.test(location.trim());
}

/** What the empty spool weighs, resolved in the server's order. Undefined when unknown. */
export function tareOf(spool: Spool, filament: Filament, vendor?: Vendor): number | undefined {
	return (spool.spoolWeight ?? filament.spoolWeight ?? vendor?.emptyWeight) || undefined;
}

// --- recording use ----------------------------------------------------------

export type UseMode = 'weigh' | 'print';

/** What would be left after this entry, or undefined when the entry can't be right. */
export function remainingAfter(
	mode: UseMode,
	spool: Spool,
	value: number | null,
	tare?: number
): number | undefined {
	if (value === null) return undefined;
	if (mode === 'print') {
		return value > 0 && value <= spool.initial ? Math.max(0, spool.remaining - value) : undefined;
	}
	if (!tare) return undefined;
	const used = usedFromScale(value, spool.initial, tare);
	return used === undefined ? undefined : spool.initial - used;
}

export interface Change {
	before: Spool;
	/** What the roll held right after the change, to tell whether something else changed it since. */
	after: number;
	/** The kind of empty spool that was put back in stock, if any. */
	keptSpool?: string;
}

export async function recordUse(mode: UseMode, spool: Spool, value: number, tare?: number): Promise<Change> {
	const before = { ...spool };
	// The server takes a reading above "full" as a bigger roll; a slightly heavy one is just full.
	const updated =
		mode === 'print'
			? await spoolSource.useSpoolWeight(spool.id, value)
			: await spoolSource.measureSpool(spool.id, Math.min(value, spool.initial + (tare ?? 0)));
	return { before, after: updated.remaining };
}

export async function recordEmpty(spool: Spool, brand: string, keep: boolean): Promise<Change> {
	const before = { ...spool };
	await finishRoll(spool, brand, keep);
	return { before, after: 0, keptSpool: keep ? brand : undefined };
}

/** Whether the roll is still as the change left it, so undoing loses nothing newer. */
export function canUndo(change: Change, current: Spool | undefined): boolean {
	return !!current && Math.abs(current.remaining - change.after) < 0.01;
}

export async function undoChange(change: Change): Promise<void> {
	const { before } = change;
	if (!canUndo(change, inventory.spoolById(before.id))) throw new Error('Roll changed since');
	await restoreRoll(before);
	if (change.keptSpool) await updateEmptySpools(change.keptSpool, { delta: -1 });
}

// --- slots ------------------------------------------------------------------

type Homes = Record<string, string>;

/** Where each roll in the printer came from, so taking it out can suggest that place. */
export async function loadHomes(): Promise<Homes> {
	return parseSetting<Homes>((await getSettings()).printer_homes, {});
}

/** Remember where a roll comes from before it goes into a slot. */
export async function rememberHome(spool: Spool): Promise<void> {
	// Moving between slots keeps the shelf it originally came from.
	if (SLOTS.includes(spool.location)) return;
	const home = isLoose(spool.location) ? '' : spool.location;
	await setSetting('printer_homes', { ...(await loadHomes()), [spool.id]: home });
}

/** Take a roll out of its slot. */
export async function takeOut(spool: Spool, to: string): Promise<void> {
	await spoolSource.saveSpool(spool.id, { location: to });
	const homes = await loadHomes();
	if (!(spool.id in homes)) return;
	delete homes[spool.id];
	await setSetting('printer_homes', homes);
}

/** Put a roll in a slot. */
export async function putIn(spool: Spool, slot: string): Promise<void> {
	await rememberHome(spool);
	await spoolSource.saveSpool(spool.id, { location: slot });
}
