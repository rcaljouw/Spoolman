import { getSettings, parseSetting, setSetting } from '$lib/api/settings';
import { spoolSource } from '$lib/api/spoolSource';
import { inventory } from '$lib/stores/inventory.svelte';
import { ensureRollFields, loadActiveRolls } from './rolls';
import { AMS, OLD_SLOT, slotOf, slotPatch } from './slots';

// Version 1.3 stored the AMS as four locations. This turns them into one location plus a slot
// number, and the four dashboard cards into one. Safe to run again: it then finds nothing.

/** One AMS card in the place of the first slot card. */
export function mergeSlotCards(cards: string[]): string[] {
	const merged = cards.map((c) => (OLD_SLOT.test(c) ? AMS : c));
	return merged.filter((c, i) => c !== AMS || merged.indexOf(AMS) === i);
}

/** Returns whether anything was changed. */
export async function migrateSlots(): Promise<boolean> {
	const [locations, settings] = await Promise.all([spoolSource.locationChoices(), getSettings()]);
	const boards = parseSetting<Record<string, string[]>>(settings.dashboard_groups, {});
	const oldCards = (boards.location ?? []).some((c) => OLD_SLOT.test(c));
	const oldRolls = locations.some((l) => OLD_SLOT.test(l));
	if (!oldCards && !oldRolls) return false;

	if (oldRolls) {
		await ensureRollFields();
		await loadActiveRolls();
		for (const s of inventory.spools.filter((x) => !x.archived && OLD_SLOT.test(x.location ?? '')))
			await spoolSource.saveSpool(s.id, slotPatch(slotOf(s)!));
	}
	if (oldCards)
		await setSetting('dashboard_groups', { ...boards, location: mergeSlotCards(boards.location) });
	return true;
}
