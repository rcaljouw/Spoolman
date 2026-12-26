import type { Filament, Spool, Vendor } from '$lib/types';
import { productLineOf } from './catalog';
import { statusOf } from './rolls';

export interface ColorStock {
	filament: Filament;
	rolls: Spool[];
	stock: number;
	mounted: number;
	/** Rolls without a status, added through the extended form. */
	unknown: number;
	remaining: number;
}
export interface LineStock {
	key: string;
	brand: string;
	line: string;
	colors: ColorStock[];
	rolls: number;
	remaining: number;
}
export type StockFilter = 'all' | 'stock' | 'mounted';

/** The rolls still in the house, grouped by brand and product line, then by colour. */
export function buildOverview(
	spools: Spool[],
	filamentById: (id: string) => Filament | undefined,
	vendorById: (id: string) => Vendor | undefined,
	filter: StockFilter = 'all',
	/** Only rolls in this place; '' means those without one, null means anywhere. */
	location: string | null = null
): LineStock[] {
	const lines = new Map<string, LineStock>();
	for (const s of spools) {
		const status = statusOf(s);
		if (s.archived || status === 'empty') continue;
		if (filter !== 'all' && status !== filter) continue;
		if (location !== null && (s.location ?? '') !== location) continue;
		const f = filamentById(s.filamentId);
		if (!f) continue;
		const brand = vendorById(f.vendorId)?.name ?? '';
		const name = productLineOf(f) || f.material || '?';
		const key = `${brand}|${name}`.toLowerCase();
		let line = lines.get(key);
		if (!line) lines.set(key, (line = { key, brand, line: name, colors: [], rolls: 0, remaining: 0 }));
		let color = line.colors.find((c) => c.filament.id === f.id);
		if (!color)
			line.colors.push((color = { filament: f, rolls: [], stock: 0, mounted: 0, unknown: 0, remaining: 0 }));
		color.rolls.push(s);
		color[status ?? 'unknown']++;
		color.remaining += s.remaining;
		line.rolls++;
		line.remaining += s.remaining;
	}
	const out = [...lines.values()].sort(
		(a, b) => a.brand.localeCompare(b.brand) || a.line.localeCompare(b.line)
	);
	for (const l of out) {
		l.colors.sort((a, b) => a.filament.name.localeCompare(b.filament.name));
		for (const c of l.colors) c.rolls.sort((a, b) => a.id - b.id);
	}
	return out;
}

/**
 * The places in use, in shelf order ("Rek A2" before "Rek A10"). By default whole places, to
 * filter on; pass `placeOf` to name the AMS slot as well.
 */
export function placesOf(rolls: Spool[], name: (r: Spool) => string = (r) => r.location ?? ''): string[] {
	return [...new Set(rolls.map(name))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
