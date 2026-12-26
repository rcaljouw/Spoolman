import { describe, expect, it } from 'vitest';
import type { Filament, Spool, Vendor } from '$lib/types';
import { canUndo, remainingAfter, tareOf } from './printer';
import { mergeSlotCards } from './migrate';
import { isLoose, placeOf, slotOf, slotPatch, withoutSlot } from './slots';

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

describe('slots', () => {
	const at = (location: string, slot?: string) =>
		spool({ location, extra: slot ? { ams_slot: JSON.stringify(slot) } : {} } as Partial<Spool>);
	it('names the slot only while the roll is in the AMS', () => {
		expect([at('AMS', '3'), at('Rek A', '3'), at('AMS'), at('AMS', '9')].map(slotOf)).toEqual([
			3,
			undefined,
			undefined,
			undefined
		]);
		expect(placeOf(at('AMS', '3'))).toBe('AMS 3');
		expect(placeOf(at('Rek A', '3'))).toBe('Rek A');
	});
	it('still reads the separate locations of version 1.3', () => expect(slotOf(at('AMS 2'))).toBe(2));
	it('recognizes a printer location without a slot', () => {
		expect([at('AMS'), at('printer'), at('AMS', '1'), at('Rek A1')].map(isLoose)).toEqual([
			true,
			true,
			false,
			false
		]);
	});
	it('writes one location plus the slot', () => {
		expect(slotPatch(4)).toEqual({ location: 'AMS', extra: { ams_slot: '"4"' } });
		expect(withoutSlot({ ams_slot: '"4"', x: '1' })).toEqual({ x: '1' });
	});
});

describe('mergeSlotCards', () => {
	it('puts one AMS card where the first slot was', () => {
		expect(mergeSlotCards(['Rack A', 'AMS 1', 'Rack B', 'AMS 2', 'AMS 3', 'AMS 4'])).toEqual([
			'Rack A',
			'AMS',
			'Rack B'
		]);
	});
	it('keeps an existing AMS card, and other names alone', () => {
		expect(mergeSlotCards(['AMS 1', 'AMS', 'AMS 10'])).toEqual(['AMS', 'AMS 10']);
	});
});
