import { getSettings, parseSetting, setSetting } from '$lib/api/settings';
import { FieldType, type EntityType, type FieldParams } from '$lib/api/fields';
import type { ExternalFilament } from '$lib/api/external';
import { spoolSource } from '$lib/api/spoolSource';
import { fields } from '$lib/stores/fields.svelte';
import { roundGrams } from '$lib/utils/format';
import type { Filament, Spool, SpoolPatch } from '$lib/types';
import { SLOTS, SLOT_KEY, slotPatch, type Slot } from './slots';
import { PRODUCT_LINE_KEY, productLineOf, same, type RollColor, type RollSpecs } from './catalog';

// How a roll was bought, where it is in its life, and which spool it sits on. Stored in
// ordinary extra fields, so the API and the database schema stay those of upstream Spoolman
// and the values can be filtered, grouped and edited like any other field. The names and
// choices are data shared by every browser, so they are not translated.

export const FORM = { refill: 'Navulling', spool: 'Met spoel' } as const;
export const STATUS = { stock: 'Voorraad', mounted: 'Op spoel', empty: 'Leeg' } as const;
export type RollForm = keyof typeof FORM;
export type RollStatus = keyof typeof STATUS;

const FORM_KEY = 'purchase_form';
const STATUS_KEY = 'roll_status';
const SPOOL_BRAND_KEY = 'spool_brand';

const FIELDS: [EntityType, string, FieldParams][] = [
	[
		'spool',
		STATUS_KEY,
		{
			name: 'Status',
			order: 1,
			field_type: FieldType.choice,
			choices: Object.values(STATUS),
			multi_choice: false
		}
	],
	[
		'spool',
		FORM_KEY,
		{
			name: 'Gekocht als',
			order: 2,
			field_type: FieldType.choice,
			choices: Object.values(FORM),
			multi_choice: false
		}
	],
	[
		'spool',
		SLOT_KEY,
		{
			name: 'AMS-vak',
			order: 4,
			field_type: FieldType.choice,
			choices: SLOTS.map(String),
			multi_choice: false
		}
	],
	['spool', SPOOL_BRAND_KEY, { name: 'Spoel van', order: 3, field_type: FieldType.text }],
	['filament', PRODUCT_LINE_KEY, { name: 'Productlijn', order: 1, field_type: FieldType.text }]
];

/** Create the extra fields above where they don't exist yet. */
export async function ensureRollFields(): Promise<void> {
	await Promise.all([fields.load('spool'), fields.load('filament')]);
	if (!fields.isLoaded('spool') || !fields.isLoaded('filament'))
		throw new Error('Could not load extra fields');
	// One at a time: definitions of one entity share a single setting on the server.
	for (const [entity, key, params] of FIELDS)
		if (!fields.get(entity).some((f) => f.key === key)) await fields.save(entity, key, params);
}

function text(spool: Spool, key: string): string {
	try {
		const v: unknown = JSON.parse(spool.extra[key] ?? '""');
		return typeof v === 'string' ? v : '';
	} catch {
		return '';
	}
}
export function statusOf(spool: Spool): RollStatus | undefined {
	const v = text(spool, STATUS_KEY);
	return (Object.keys(STATUS) as RollStatus[]).find((k) => STATUS[k] === v);
}
export function spoolBrandOf(spool: Spool): string {
	return text(spool, SPOOL_BRAND_KEY);
}

// --- catalog ----------------------------------------------------------------

/** Every SpoolmanDB filament of one brand. */
export async function loadBrandCatalog(brand: string, signal?: AbortSignal): Promise<ExternalFilament[]> {
	const LIMIT = 100;
	const out: ExternalFilament[] = [];
	for (let offset = 0; ; offset += LIMIT) {
		const { items, total } = await spoolSource.searchExternalFilaments(brand, LIMIT, offset, signal);
		out.push(...items);
		if (!items.length || offset + LIMIT >= total) break;
	}
	// The search also matches on name, and this client only handles 1.75 mm printers' rolls.
	return out.filter((f) => same(f.manufacturer, brand) && f.diameter === 1.75);
}

/** The brand's filaments in the own catalog. */
export async function loadOwnFilaments(brand: string): Promise<Filament[]> {
	const vendors = (await spoolSource.listVendors()).filter((v) => same(v.name, brand));
	return (await Promise.all(vendors.map((v) => spoolSource.listFilamentsByVendor(v.id)))).flat();
}

// --- adding rolls -----------------------------------------------------------

export interface CustomFilament {
	name: string;
	material: string;
	density: number;
	color: string;
	code?: string;
}

export interface NewRolls {
	brand: string;
	line: string;
	/** A colour from the list, or a filament SpoolmanDB doesn't have. */
	pick: { color: RollColor } | { custom: CustomFilament };
	form: RollForm;
	count: number;
	specs: RollSpecs;
	location?: string;
	/** Filament already used from an opened roll, in grams. */
	used?: number;
}

/**
 * Whether a weight means a different roll size (250 g of a filament usually sold per kg),
 * rather than a corrected figure for the same one (1000 g where the catalog says 1100 g).
 */
export function isOtherSize(weight?: number, usual?: number): boolean {
	return !!weight && !!usual && Math.abs(weight - usual) / usual > 0.2;
}

/**
 * Grams used from a roll that was weighed with its spool. Undefined when the reading can't be
 * right: lighter than the empty spool, or clearly heavier than a full roll. New rolls often
 * hold slightly more than stated, so up to 5% over counts as full.
 */
export function usedFromScale(reading: number, net: number, tare: number): number | undefined {
	const left = reading - tare;
	if (left < 0 || left > net * 1.05) return undefined;
	return roundGrams(Math.max(0, net - left));
}

/** Mini rolls come on a spool of their own, which is counted and weighed separately. */
export function spoolKind(brand: string, weight?: number): string {
	return weight && weight <= 250 ? `${brand} ${weight} g` : brand;
}

/** Empty-spool weights entered before on rolls of this brand, by roll size. */
export async function loadTares(brand: string): Promise<Record<number, number>> {
	const { items } = await spoolSource.listSpools({
		filters: { vendor: [brand] },
		sort: [{ field: 'id', dir: 'desc' }],
		allowArchived: true,
		limit: 200,
		offset: 0,
		lowThreshold: 0
	});
	const out: Record<number, number> = {};
	for (const s of items)
		if (s.spoolWeight && spoolBrandOf(s) === spoolKind(brand, s.initial)) out[s.initial] ??= s.spoolWeight;
	return out;
}

/** Find or create the filament, and store corrected figures on it for next time. */
async function resolveFilament(r: NewRolls): Promise<Filament> {
	const { specs } = r;
	const line = JSON.stringify(r.line);
	if ('custom' in r.pick) {
		const c = r.pick.custom;
		return spoolSource.createFilament({
			name: c.name,
			vendorName: r.brand,
			material: c.material,
			density: c.density,
			diameter: 1.75,
			colors: [c.color],
			articleNumber: c.code,
			...specs,
			extra: { [PRODUCT_LINE_KEY]: line }
		});
	}
	const { color } = r.pick;
	const filament = color.filament ?? (await spoolSource.importExternalFilament(color.ext!));
	const patch: Parameters<typeof spoolSource.saveFilament>[1] = {};
	// Another roll size is a property of that roll; the filament keeps its usual figures.
	const keys = isOtherSize(specs.weight, filament.weight)
		? (['nozzleTemp', 'bedTemp'] as const)
		: (['weight', 'spoolWeight', 'nozzleTemp', 'bedTemp', 'price'] as const);
	for (const k of keys) if (specs[k] !== undefined && specs[k] !== filament[k]) patch[k] = specs[k];
	if (!filament.articleNumber && color.code) patch.articleNumber = color.code;
	if (productLineOf(filament) !== r.line) patch.extra = { [PRODUCT_LINE_KEY]: line };
	if (Object.keys(patch).length) await spoolSource.saveFilament(filament.id, patch);
	return filament;
}

/** The spool request for one roll. A refill has no spool, so its tare is an explicit 0. */
export function rollBody(
	filamentId: number,
	r: Pick<NewRolls, 'brand' | 'form' | 'specs' | 'location' | 'used'>
) {
	const refill = r.form === 'refill';
	return {
		filament_id: filamentId,
		initial_weight: r.specs.weight,
		spool_weight: refill ? 0 : r.specs.spoolWeight,
		price: r.specs.price,
		location: r.location || undefined,
		used_weight: refill ? undefined : r.used,
		extra: {
			[FORM_KEY]: JSON.stringify(FORM[r.form]),
			[STATUS_KEY]: JSON.stringify(refill ? STATUS.stock : STATUS.mounted),
			...(refill ? {} : { [SPOOL_BRAND_KEY]: JSON.stringify(spoolKind(r.brand, r.specs.weight)) })
		}
	};
}

/** Register the rolls. `onadded` runs per roll, so a failure halfway can be reported honestly. */
export async function addRolls(r: NewRolls, onadded: () => void): Promise<void> {
	await ensureRollFields();
	const filament = await resolveFilament(r);
	for (let i = 0; i < r.count; i++) {
		await spoolSource.createSpool(rollBody(Number(filament.id), r));
		onadded();
	}
}

// --- linked codes -----------------------------------------------------------

export interface LinkedCode {
	brand: string;
	line: string;
	color: string;
	weight?: number;
	form: RollForm;
}
export const codeKey = (code: string) => code.trim().toUpperCase();

export async function findLinkedCode(code: string): Promise<LinkedCode | undefined> {
	const all = parseSetting<Record<string, LinkedCode>>((await getSettings()).roll_codes, {});
	return Object.hasOwn(all, codeKey(code)) ? all[codeKey(code)] : undefined;
}
export async function linkCode(code: string, to: LinkedCode): Promise<void> {
	const all = parseSetting<Record<string, LinkedCode>>((await getSettings()).roll_codes, {});
	await setSetting('roll_codes', { ...all, [codeKey(code)]: to });
}

// --- empty spools -----------------------------------------------------------

export type EmptySpools = Record<string, { count: number; weight?: number }>;

export async function loadEmptySpools(): Promise<EmptySpools> {
	return parseSetting<EmptySpools>((await getSettings()).empty_spools, {});
}

/** Change one brand's entry, starting from what the server holds now. */
export async function updateEmptySpools(
	brand: string,
	change: { delta?: number; weight?: number }
): Promise<EmptySpools> {
	const all = await loadEmptySpools();
	const cur = all[brand] ?? { count: 0 };
	const next = {
		...all,
		[brand]: { count: Math.max(0, cur.count + (change.delta ?? 0)), weight: change.weight ?? cur.weight }
	};
	await setSetting('empty_spools', next);
	return next;
}

// --- life of a roll ---------------------------------------------------------

/** Put a refill on a spool: from now on weighing subtracts that spool. */
export async function mountRoll(
	spool: Spool,
	brand: string,
	tare: number,
	takeFromStock: boolean,
	/** Where it goes: a place, or a slot in the AMS. */
	to: string | Slot
) {
	await ensureRollFields();
	const move: SpoolPatch =
		typeof to === 'number' ? slotPatch(to) : to !== (spool.location ?? '') ? { location: to } : {};
	await spoolSource.saveSpool(spool.id, {
		...move,
		spoolWeight: tare,
		extra: {
			...move.extra,
			[STATUS_KEY]: JSON.stringify(STATUS.mounted),
			[SPOOL_BRAND_KEY]: JSON.stringify(brand)
		}
	});
	if (takeFromStock) await updateEmptySpools(brand, { delta: -1, weight: tare });
}

/** Put a roll back exactly as it was before use was recorded or it was declared empty. */
export async function restoreRoll(before: Spool): Promise<void> {
	await spoolSource.saveSpool(before.id, {
		remaining: before.remaining,
		firstUsed: before.firstUsed,
		lastUsed: before.lastUsed,
		archived: before.archived,
		location: before.location,
		extra: {
			...(before.extra[STATUS_KEY] ? { [STATUS_KEY]: before.extra[STATUS_KEY] } : {}),
			...(before.extra[SLOT_KEY] ? { [SLOT_KEY]: before.extra[SLOT_KEY] } : {})
		}
	});
}

/** Bring an archived roll back; one that was declared empty is on its spool again. */
export async function unarchiveRoll(spool: Spool): Promise<void> {
	await spoolSource.saveSpool(spool.id, {
		archived: false,
		...(statusOf(spool) === 'empty' ? { extra: { [STATUS_KEY]: JSON.stringify(STATUS.mounted) } } : {})
	});
}

/** Load every roll in the house into the shared cache, which live updates then keep current. */
export async function loadActiveRolls(signal?: AbortSignal): Promise<void> {
	const LIMIT = 500;
	for (let offset = 0; ; offset += LIMIT) {
		const { total } = await spoolSource.listSpools({
			filters: {},
			sort: [{ field: 'id', dir: 'asc' }],
			limit: LIMIT,
			offset,
			allowArchived: false,
			lowThreshold: 0,
			signal
		});
		if (offset + LIMIT >= total) break;
	}
}

/** The roll is used up: archive it, and optionally keep its spool for a refill. */
export async function finishRoll(spool: Spool, brand: string, keepSpool: boolean) {
	await ensureRollFields();
	await spoolSource.saveSpool(spool.id, {
		remaining: 0,
		archived: true,
		// An empty roll is nowhere; leaving it would keep a printer slot or shelf occupied.
		location: '',
		extra: { [STATUS_KEY]: JSON.stringify(STATUS.empty), [SLOT_KEY]: null }
	});
	if (keepSpool) await updateEmptySpools(brand, { delta: 1, weight: spool.spoolWeight || undefined });
}
