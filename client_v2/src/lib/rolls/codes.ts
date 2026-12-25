import { BAMBU_CODES } from './bambuCodes';

// Bambu Lab prints a five-digit filament code on every box ("11401"), and its SKU
// ("A01-Y3-1.75-1000-SPLFREE") names the same colour plus the size and whether a spool is
// included. Either one identifies a roll without looking anything up.

export interface BambuCode {
	code: string;
	sku: string;
	type: string;
	name: string;
	colors: string[];
}

export interface CodeMatch extends BambuCode {
	/** Known only from a full SKU. */
	form?: 'refill' | 'spool';
	weight?: number;
}

const ENTRIES: BambuCode[] = BAMBU_CODES.map(([code, sku, type, name, hex]) => ({
	code,
	sku,
	type,
	name,
	colors: hex.split(',').map((h) => '#' + h)
}));

const SKU = /^([A-Z]\d{2}-[A-Z]\d{1,2})(?:-1\.75-(\d+)-(SPLFREE|SPL)(?:-[A-Z]+)?)?$/;

/** Look up a filament code or (the start of) a SKU. */
export function findCode(input: string): CodeMatch | undefined {
	const text = input.trim().toUpperCase().replace(',', '.');
	if (/^\d{5}$/.test(text)) return ENTRIES.find((e) => e.code === text);
	const m = SKU.exec(text);
	const entry = m && ENTRIES.find((e) => e.sku === m[1]);
	if (!entry) return undefined;
	if (!m[3]) return entry;
	return { ...entry, weight: Number(m[2]), form: m[3] === 'SPLFREE' ? 'refill' : 'spool' };
}

/** Whether the input is finished, so it can be applied without pressing Enter. */
export function isCompleteCode(input: string): boolean {
	return /^\s*(\d{5}|.*-SPL(FREE)?(-[A-Z]+)?)\s*$/i.test(input);
}

// SpoolmanDB and Bambu Studio spell the same line and colour slightly differently.
const lineKey = (s: string) =>
	s
		.toLowerCase()
		.replace(/ gradient$/, '')
		.replace('metallic', 'metal')
		.replace(/[^a-z0-9+/]/g, '');
const nameKey = (s: string) =>
	s
		.toLowerCase()
		.replace(/\(.*\)/, '')
		.replace(/ metallic$/, '')
		.replaceAll('grey', 'gray')
		.replace(/[^a-z0-9]/g, '');

/**
 * The code of a SpoolmanDB colour: the same line and name, or else the only colour of that
 * line with exactly the same hex values. No guess beyond that — a wrong code is worse than none.
 */
export function codeFor(line: string, name: string, colors: string[]): string | undefined {
	const ofLine = ENTRIES.filter((e) => lineKey(e.type) === lineKey(line));
	const byName = ofLine.filter((e) => nameKey(e.name) === nameKey(name));
	if (byName.length === 1) return byName[0].code;
	const hex = colors.join().toUpperCase();
	const byHex = hex ? ofLine.filter((e) => e.colors.join().toUpperCase() === hex) : [];
	return byHex.length === 1 ? byHex[0].code : undefined;
}
