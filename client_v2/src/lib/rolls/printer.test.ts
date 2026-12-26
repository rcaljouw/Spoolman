import { describe, expect, it } from 'vitest';
import type { Filament, Spool, Vendor } from '$lib/types';
import { canUndo, isLoose, remainingAfter, tareOf } from './printer';

const spool = (over: Partial<Spool> = {}) => ({ id: 1, initial: 1000, remaining: 600, ...over }) as Spool;

describe('remainingAfter', () => {
	it('weighs with the spool', () => expect(remainingAfter('weigh', spool(), 730, 250)).toBe(480));
	it('takes a print off what is left, never below nothing', () => {
		expect(remainingAfter('print', spool(), 42.5)).toBe(557.5);
		expect(remainingAfter('print', spool({ remaining: 30 }), 42)).toBe(0);
	});
	it('refuses typos and unknown spool weights', () => {
		expect(remainingAfter('weigh', spool(), 7300, 250)).toBeUndefined();
		expect(remainingAfter('weigh', spool(), 730)).toBeUndefined();
		expect(remainingAfter('print', spool(), 4200)).toBeUndefined();
		expect(remainingAfter('print', spool(), 0)).toBeUndefined();
		expect(remainingAfter('print', spool(), null)).toBeUndefined();
	});
});

it('finds the spool weight like the server does, and treats 0 as unknown', () => {
	const f = { spoolWeight: 189 } as Filament;
	expect(tareOf(spool({ spoolWeight: 110 }), f)).toBe(110);
	expect(tareOf(spool(), f)).toBe(189);
	expect(tareOf(spool(), {} as Filament, { emptyWeight: 200 } as Vendor)).toBe(200);
	expect(tareOf(spool({ spoolWeight: 0 }), f)).toBeUndefined();
});

it('only undoes when nothing changed the roll since', () => {
	const change = { before: spool(), after: 480 };
	expect(canUndo(change, spool({ remaining: 480 }))).toBe(true);
	expect(canUndo(change, spool({ remaining: 470 }))).toBe(false);
	expect(canUndo(change, undefined)).toBe(false);
});

it('recognizes a printer location without a slot', () => {
	expect(['AMS', 'printer', 'AMS 1', 'Rek A1'].map(isLoose)).toEqual([true, true, false, false]);
});
