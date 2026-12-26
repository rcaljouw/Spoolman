import { describe, expect, it } from 'vitest';
import type { ExternalFilament } from '$lib/api/external';
import type { Filament } from '$lib/types';
import { buildLines, colorNameIn, specsFor, splitLine } from './catalog';
import { isOtherSize, rollBody, spoolKind, usedFromScale } from './rolls';
import { codeFor, findCode, isCompleteCode } from './codes';
import { buildOverview, placesOf } from './overview';
import type { Spool, Vendor } from '$lib/types';

const ext = (name: string, over: Partial<ExternalFilament> = {}): ExternalFilament => ({
	id: `x_${name}`,
	manufacturer: 'Bambu Lab',
	name,
	material: 'PLA',
	density: 1.24,
	weight: 1000,
	spool_weight: 250,
	diameter: 1.75,
	...over
});
const own = (over: Partial<Filament>): Filament =>
	({ id: '1', name: 'x', material: 'PLA', colors: [], weight: 1000, extra: {}, ...over }) as Filament;

describe('splitLine', () => {
	it.each([
		['Jade White', {}, 'PLA Basic', 'Jade White'],
		['Matte Ivory White', {}, 'PLA Matte', 'Ivory White'],
		['Silk+ Gold', {}, 'PLA Silk+', 'Gold'],
		['Iridium Gold Metallic', {}, 'PLA Metallic', 'Iridium Gold'],
		['Mint Lime', { color_hexes: ['a', 'b'] }, 'PLA Basic Gradient', 'Mint Lime'],
		['HF Black', { material: 'PETG' }, 'PETG HF', 'Black'],
		['Support for PLA/PETG Nature', {}, 'Support for PLA/PETG', 'Nature'],
		['White', { material: 'ABS' }, 'ABS', 'White'],
		[
			'High Speed Matte - Black',
			{ manufacturer: 'Sunlu', material: 'PETG' },
			'PETG High Speed Matte',
			'Black'
		],
		['White (Glow Green)', { manufacturer: 'JAYO' }, 'PLA Glow', 'White (Glow Green)'],
		['Black', { manufacturer: 'JAYO', material: 'PLA+' }, 'PLA+', 'Black']
	] as const)('%s', (name, over, line, color) => {
		expect(splitLine(ext(name, over as Partial<ExternalFilament>))).toEqual({ line, color });
	});
});

describe('buildLines', () => {
	it('joins imported filaments to their entry instead of listing them twice', () => {
		const lines = buildLines([ext('Jade White')], [own({ externalId: 'x_Jade White' })]);
		expect(lines).toHaveLength(1);
		expect(lines[0].colors).toHaveLength(1);
		expect(lines[0].colors[0].filament?.id).toBe('1');
	});
	it('lists own filaments under their stored line, first', () => {
		const lines = buildLines(
			[ext('Jade White')],
			[own({ extra: { product_line: '"Eco-ABS"' }, name: 'Black' })]
		);
		expect(lines.map((l) => l.name)).toEqual(['Eco-ABS', 'PLA Basic']);
	});
});

describe('specsFor', () => {
	const catalog = [ext('Jade White'), ext('Beige'), ext('Gray', { weight: 500 })];
	const corrected = own({ externalId: 'x_Jade White', weight: 900, spoolWeight: 240 });
	it('carries corrected figures over to another colour of the same size only', () => {
		const [line] = buildLines(catalog, [corrected]);
		expect(specsFor(line, line.colors[1])).toMatchObject({ weight: 900, spoolWeight: 240 });
		expect(specsFor(line, line.colors[2])).toMatchObject({ weight: 500, spoolWeight: 250 });
	});
});

describe('rollBody', () => {
	const specs = { weight: 1000, spoolWeight: 250 };
	it('registers a refill as stock without a spool', () => {
		const b = rollBody(3, { brand: 'Bambu Lab', form: 'refill', specs });
		expect(b.spool_weight).toBe(0);
		expect(b.extra).toEqual({ purchase_form: '"Navulling"', roll_status: '"Voorraad"' });
	});
	it('registers a roll bought with its spool as mounted', () => {
		const b = rollBody(3, { brand: 'Sunlu', form: 'spool', specs });
		expect(b.spool_weight).toBe(250);
		expect(b.extra).toEqual({
			purchase_form: '"Met spoel"',
			roll_status: '"Op spoel"',
			spool_brand: '"Sunlu"'
		});
	});
});

describe('codes', () => {
	it('finds a colour by its code', () => {
		expect(findCode(' 11401 ')).toMatchObject({ type: 'PLA Matte', name: 'Desert Tan', sku: 'A01-Y3' });
		expect(findCode('99999')).toBeUndefined();
	});
	it('reads size and spool from a SKU', () => {
		expect(findCode('A01-Y3-1.75-1000-SPLFREE')).toMatchObject({
			code: '11401',
			form: 'refill',
			weight: 1000
		});
		expect(findCode('a01-y3-1.75-1000-spl-us')).toMatchObject({ code: '11401', form: 'spool' });
		expect(findCode('A01-Y3')?.form).toBeUndefined();
	});
	it('waits for a code to be finished', () => {
		expect(isCompleteCode('1140')).toBe(false);
		expect(isCompleteCode('A01-Y3-1.75')).toBe(false);
		expect(isCompleteCode('A01-Y3-1.75-1000-SPLFREE')).toBe(true);
	});
	it('links SpoolmanDB colours, and leaves unknown ones without a code', () => {
		expect(codeFor('PLA Matte', 'Desert Tan', ['#E8DBB7'])).toBe('11401');
		expect(codeFor('PLA Metallic', 'Iridium Gold', [])).toBe('13400');
		expect(codeFor('PLA Basic', 'No Such Colour', ['#123456'])).toBeUndefined();
	});
});

describe('buildOverview', () => {
	const f = own({ vendorId: '9', extra: { product_line: '"PLA Matte"' }, name: 'Desert Tan' });
	const roll = (id: number, status: string, over: Partial<Spool> = {}): Spool =>
		({
			id,
			filamentId: '1',
			remaining: 500,
			archived: false,
			extra: { roll_status: JSON.stringify(status) },
			...over
		}) as Spool;
	const rolls = [
		roll(1, 'Voorraad'),
		roll(2, 'Op spoel'),
		roll(3, 'Leeg'),
		roll(4, 'Op spoel', { archived: true })
	];
	const run = (filter?: 'stock') =>
		buildOverview(
			rolls,
			() => f,
			() => ({ id: '9', name: 'Bambu Lab' }) as Vendor,
			filter
		);
	it('counts the rolls still in the house per line and colour', () => {
		const [line] = run();
		expect(line).toMatchObject({ brand: 'Bambu Lab', line: 'PLA Matte', rolls: 2, remaining: 1000 });
		expect(line.colors[0]).toMatchObject({ stock: 1, mounted: 1 });
	});
	it('can show refills only', () => expect(run('stock')[0].rolls).toBe(1));
});

describe('roll sizes', () => {
	it('tells another size from a corrected figure', () => {
		expect(isOtherSize(250, 1000)).toBe(true);
		expect(isOtherSize(1000, 1100)).toBe(false);
		expect(isOtherSize(1000, undefined)).toBe(false);
	});
	it('keeps mini spools apart from the usual ones', () => {
		expect(spoolKind('Sunlu', 250)).toBe('Sunlu 250 g');
		expect(spoolKind('Sunlu', 1000)).toBe('Sunlu');
	});
});

describe('locations', () => {
	const f = own({ vendorId: '9' });
	const roll = (id: number, location: string) =>
		({ id, filamentId: '1', remaining: 1, archived: false, extra: {}, location }) as unknown as Spool;
	const rolls = [roll(1, 'Rek A10'), roll(2, 'Rek A2'), roll(3, '')];
	const count = (place: string | null) =>
		buildOverview(
			rolls,
			() => f,
			() => undefined,
			'all',
			place
		)[0].rolls;
	it('lists places in shelf order', () => expect(placesOf(rolls)).toEqual(['', 'Rek A2', 'Rek A10']));
	it('filters on a place, on no place, or not at all', () => {
		expect([count('Rek A2'), count(''), count(null)]).toEqual([1, 1, 3]);
	});
	it('sends a place only when there is one', () => {
		const r = { brand: 'Sunlu', form: 'spool', specs: {} } as const;
		expect(rollBody(1, { ...r, location: 'Rek A1' }).location).toBe('Rek A1');
		expect(rollBody(1, { ...r, location: '' }).location).toBeUndefined();
	});
});

describe('usedFromScale', () => {
	it('subtracts the spool', () => expect(usedFromScale(730, 1000, 250)).toBe(520));
	it('takes a slightly heavy new roll as full', () => expect(usedFromScale(1270, 1000, 250)).toBe(0));
	it('accepts an empty one', () => expect(usedFromScale(250, 1000, 250)).toBe(1000));
	it('refuses readings that cannot be right', () => {
		expect(usedFromScale(200, 1000, 250)).toBeUndefined();
		expect(usedFromScale(1500, 1000, 250)).toBeUndefined();
	});
	it('never counts use on a refill', () => {
		const r = { brand: 'Sunlu', specs: { weight: 1000 }, used: 300 };
		expect(rollBody(1, { ...r, form: 'refill' }).used_weight).toBeUndefined();
		expect(rollBody(1, { ...r, form: 'spool' }).used_weight).toBe(300);
	});
});

it('does not repeat the line in the colour name', () => {
	expect(colorNameIn('PLA Matte', 'Matte Dark Red')).toBe('Dark Red');
	expect(colorNameIn('PETG High Speed Matte', 'High Speed Matte - Black')).toBe('Black');
	expect(colorNameIn('PLA Basic', 'Jade White')).toBe('Jade White');
});
