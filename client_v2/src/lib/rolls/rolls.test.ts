import { describe, expect, it } from 'vitest';
import type { ExternalFilament } from '$lib/api/external';
import type { Filament } from '$lib/types';
import { buildLines, specsFor, splitLine } from './catalog';
import { rollBody } from './rolls';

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
