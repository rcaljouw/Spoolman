import type { ExternalFilament } from '$lib/api/external';
import { externalColors, externalDirection } from '$lib/api/external';
import type { Filament, MultiColorDirection } from '$lib/types';
import { codeFor } from './codes';

// Turns the flat SpoolmanDB listing of a brand into "product line → colours", which is how
// a roll is bought. SpoolmanDB has no product-line field: it puts the line in the name
// ("Matte Ivory White") and leaves the standard line unnamed, so it is derived here.

/** Brands offered as buttons, most used first. */
export const ROLL_BRANDS = ['Bambu Lab', 'Sunlu', 'JAYO', 'Dremel'] as const;
export type RollBrand = (typeof ROLL_BRANDS)[number];

/** Key of the filament extra field that stores the product line. */
export const PRODUCT_LINE_KEY = 'product_line';

export interface RollColor {
	key: string;
	name: string;
	colors: string[];
	direction?: MultiColorDirection;
	weight?: number;
	/** The manufacturer's code for this colour, as printed on the box. */
	code?: string;
	/** The SpoolmanDB entry, unless this is a filament the user defined. */
	ext?: ExternalFilament;
	/** The filament in the own catalog, once it exists there. */
	filament?: Filament;
}

export interface RollLine {
	name: string;
	material: string;
	colors: RollColor[];
	/** Whether the own catalog already holds a filament of this line. */
	owned: boolean;
}

const MATERIAL_NAMES: Record<string, string> = { 'PLA+WOOD': 'PLA Wood', WOOD: 'Wood' };

// Longest first, so "High Speed Matte" is not read as "High Speed" plus a colour "Matte …".
const PREFIXES = [
	'High Speed Matte',
	'Anti-string',
	'Lightweight',
	'Translucent',
	'Transparent',
	'High Speed',
	'Silk 2.0',
	'Palette',
	'For AMS',
	'Tough+',
	'Matte',
	'Silk+',
	'Silk',
	'Glow',
	'Lite',
	'Aero',
	'Pure',
	'Easy',
	'Meta',
	'2.0',
	'HF',
	'FR'
];
const SUFFIXES = ['Metallic', 'Galaxy', 'Sparkle', 'Marble', 'Aero'];
const SUPPORT = ['Support for PLA/PETG', 'Support for PLA'];

export function same(a: string, b: string): boolean {
	return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Split a SpoolmanDB entry into its product line and colour name. */
export function splitLine(ext: ExternalFilament): { line: string; color: string } {
	const name = ext.name.trim();
	const material = MATERIAL_NAMES[ext.material] ?? ext.material;

	if (name.startsWith('Support for ')) {
		const line = SUPPORT.find((s) => name.startsWith(s + ' '));
		return line ? { line, color: name.slice(line.length + 1) } : { line: name, color: name };
	}
	for (const p of PREFIXES)
		if (name.startsWith(p + ' '))
			return { line: `${material} ${p}`, color: name.slice(p.length + 1).replace(/^-\s*/, '') };
	for (const s of SUFFIXES) {
		if (name.endsWith(' ' + s)) return { line: `${material} ${s}`, color: name.slice(0, -s.length - 1) };
	}
	if (/\(glow /i.test(name)) return { line: `${material} Glow`, color: name };

	if (same(ext.manufacturer, 'Bambu Lab')) {
		if (material === 'PLA') {
			if (name === 'Red Granite') return { line: 'PLA Marble', color: name };
			const gradient = (ext.color_hexes?.length ?? 0) > 1;
			return { line: gradient ? 'PLA Basic Gradient' : 'PLA Basic', color: name };
		}
		if (material === 'PETG')
			return { line: name === 'Clear' ? 'PETG Translucent' : 'PETG Basic', color: name };
	}
	return { line: material, color: name };
}

/** A colour's name without the part its line already says: "Matte Dark Red" in "PLA Matte". */
export function colorNameIn(line: string, name: string): string {
	const words = line.split(' ');
	for (let i = 0; i < words.length; i++) {
		const tail = words.slice(i).join(' ').toLowerCase() + ' ';
		if (name.toLowerCase().startsWith(tail)) return name.slice(tail.length).replace(/^-\s*/, '');
	}
	return name;
}

/** The product line stored on a filament, or '' when it has none. */
export function productLineOf(f: Filament): string {
	try {
		const v: unknown = JSON.parse(f.extra[PRODUCT_LINE_KEY] ?? '""');
		return typeof v === 'string' ? v : '';
	} catch {
		return '';
	}
}

/**
 * Every line of a brand with its colours: SpoolmanDB's, joined with the brand's filaments
 * from the own catalog. Lines the user already has come first, then the widest ranges.
 */
export function buildLines(external: ExternalFilament[], own: Filament[]): RollLine[] {
	const lines = new Map<string, RollLine>();
	const lineFor = (name: string, material: string): RollLine => {
		const key = name.toLowerCase();
		let line = lines.get(key);
		if (!line) lines.set(key, (line = { name, material, colors: [], owned: false }));
		return line;
	};

	const byExternalId = new Map(own.filter((f) => f.externalId).map((f) => [f.externalId!, f]));
	const placed = new Set<string>();
	for (const ext of external) {
		const { line: name, color } = splitLine(ext);
		const line = lineFor(name, ext.material);
		const filament = byExternalId.get(ext.id);
		if (filament) {
			placed.add(filament.id);
			line.owned = true;
		}
		line.colors.push({
			key: ext.id,
			name: color,
			colors: externalColors(ext),
			direction: externalDirection(ext),
			weight: ext.weight,
			code:
				filament?.articleNumber ||
				(same(ext.manufacturer, 'Bambu Lab') ? codeFor(name, color, externalColors(ext)) : undefined),
			ext,
			filament
		});
	}
	for (const f of own) {
		if (placed.has(f.id)) continue;
		const line = lineFor(productLineOf(f) || f.material || '?', f.material);
		line.owned = true;
		line.colors.push({
			key: `own-${f.id}`,
			name: f.name,
			colors: f.colors,
			direction: f.multiColorDirection,
			weight: f.weight || undefined,
			code: f.articleNumber || undefined,
			filament: f
		});
	}
	return [...lines.values()].sort(
		(a, b) =>
			Number(b.owned) - Number(a.owned) || b.colors.length - a.colors.length || a.name.localeCompare(b.name)
	);
}

export interface RollSpecs {
	weight?: number;
	spoolWeight?: number;
	nozzleTemp?: number;
	bedTemp?: number;
	price?: number;
}

/**
 * What to pre-fill for a colour. Its own filament wins. Otherwise figures corrected earlier
 * on another colour of the same line apply, provided SpoolmanDB lists both in the same size;
 * SpoolmanDB itself fills in the rest.
 */
export function specsFor(line: RollLine, color: RollColor): RollSpecs {
	const sibling =
		color.filament ??
		line.colors
			.filter((c) => c.filament && c.ext?.weight === color.ext?.weight)
			.map((c) => c.filament!)
			.sort((a, b) => Number(b.id) - Number(a.id))[0];
	return {
		weight: sibling?.weight || color.ext?.weight || undefined,
		spoolWeight: sibling?.spoolWeight ?? color.ext?.spool_weight ?? undefined,
		nozzleTemp: sibling?.nozzleTemp || color.ext?.extruder_temp || undefined,
		bedTemp: sibling?.bedTemp || color.ext?.bed_temp || undefined,
		price: sibling?.price || undefined
	};
}
