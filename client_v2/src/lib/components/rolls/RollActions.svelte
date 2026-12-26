<script lang="ts">
	import { untrack } from 'svelte';
	import Button from '../Button.svelte';
	import NumberInput from '../NumberInput.svelte';
	import LocationPicker from './LocationPicker.svelte';
	import type { Filament, Spool, Vendor } from '$lib/types';
	import { ROLL_BRANDS } from '$lib/rolls/catalog';
	import {
		finishRoll,
		loadEmptySpools,
		mountRoll,
		spoolBrandOf,
		statusOf,
		type EmptySpools
	} from '$lib/rolls/rolls';
	import type { Slot } from '$lib/rolls/slots';
	import { NEARLY_EMPTY } from '$lib/rolls/printer';
	import { toasts } from '$lib/stores/toasts.svelte';
	import { parseDecimal } from '$lib/utils/numeric';
	import * as m from '$lib/paraglide/messages';

	// The two steps in a roll's life: a refill goes on a spool, and later the roll is empty.
	interface Props {
		spool: Spool;
		filament: Filament;
		vendor?: Vendor;
		/** Put the refill on a spool for this slot: the form opens at once and asks no location. */
		slot?: Slot;
		/** Runs before the refill moves into `slot`. */
		beforemount?: () => Promise<void>;
		onclose?: () => void;
	}
	let { spool, filament, vendor, slot, beforemount, onclose }: Props = $props();

	let status = $derived(statusOf(spool));
	let open = $state(false);
	let busy = $state(false);
	let empties = $state<EmptySpools>({});
	let brand = $state('');
	let tare = $state('');
	let location = $state('');
	let attempted = $state(false);
	let tareN = $derived(parseDecimal(tare));
	let brands = $derived([...new Set([...ROLL_BRANDS, ...Object.keys(empties)])]);
	let available = $derived(empties[brand]?.count ?? 0);

	// Selecting another roll reuses this component, so an open form must not carry over to it.
	$effect(() => {
		void spool.id;
		open = false;
		attempted = false;
		if (slot) void untrack(start);
	});

	function pick(b: string) {
		brand = b;
		// `||`: an unknown weight can arrive as 0, and no spool weighs nothing.
		const own = b === vendor?.name ? filament.spoolWeight || vendor.emptyWeight : undefined;
		tare = String(empties[b]?.weight || own || DEFAULT_TARE[b] || '');
	}
	// SpoolmanDB's figures for these brands; corrected ones are remembered with the empty spools.
	const DEFAULT_TARE: Record<string, number> = { 'Bambu Lab': 250, Sunlu: 189 };

	async function start() {
		open = true;
		location = spool.location ?? '';
		if (status !== 'stock') return;
		try {
			empties = await loadEmptySpools();
		} catch (e) {
			console.error('Failed to load empty spools', e);
			toasts.error(m['rolls.empty.failed']());
		}
		const own = vendor?.name ?? '';
		const first = [own, ...brands].find((b) => (empties[b]?.count ?? 0) > 0);
		pick(first ?? (brands.includes(own) ? own : brands[0]));
	}

	function close() {
		open = false;
		onclose?.();
	}
	async function run(action: () => Promise<void>, done: string) {
		busy = true;
		try {
			await action();
			toasts.success(done);
			close();
		} catch (e) {
			console.error('Roll action failed', e);
			toasts.error(m['rolls.actionFailed']());
		} finally {
			busy = false;
		}
	}
	function mount() {
		attempted = true;
		if (!tareN || tareN <= 0) return;
		const weight = tareN;
		void run(async () => {
			await beforemount?.();
			await mountRoll(spool, brand, weight, available > 0, slot ?? location.trim());
		}, m['rolls.mounted']());
	}
	function finish(keep: boolean) {
		const b = spoolBrandOf(spool) || vendor?.name || ROLL_BRANDS[0];
		void run(() => finishRoll(spool, b, keep), m['rolls.finished']());
	}
</script>

{#if !spool.archived && status && status !== 'empty'}
	<div class="roll">
		<div class="line">
			<span class="badge" class:stock={status === 'stock'}
				>{status === 'stock'
					? m['rolls.status.stock']()
					: m['rolls.status.mounted']({ brand: spoolBrandOf(spool) })}</span
			>
			{#if !open}
				<Button variant="outline" onclick={start}
					>{status === 'stock' ? m['rolls.mount']() : m['rolls.finish']()}</Button
				>
			{/if}
		</div>
		{#if !open && status === 'mounted' && spool.remaining <= NEARLY_EMPTY}
			<p>{m['printer.nearlyEmpty']()}</p>
		{/if}
		{#if open && status === 'stock'}
			<div class="form">
				<label
					>{m['rolls.spoolFrom']()}
					<select value={brand} disabled={busy} onchange={(e) => pick(e.currentTarget.value)}>
						{#each brands as b (b)}
							<option value={b}>{m['rolls.spoolOption']({ brand: b, count: empties[b]?.count ?? 0 })}</option>
						{/each}
					</select></label
				>
				<label
					>{m['spool.fields.spoolWeight']()}
					<NumberInput
						bind:value={tare}
						ariaLabel={m['spool.fields.spoolWeight']()}
						min={0}
						step={10}
						unit="g"
						width="130px"
						disabled={busy}
					/></label
				>
				{#if !slot}
					<div class="location">
						<span>{m['spool.fields.location']()}</span>
						<LocationPicker bind:value={location} disabled={busy} />
					</div>
				{/if}
				<Button onclick={mount} disabled={busy}>{m['rolls.mount']()}</Button>
				<Button variant="ghost" onclick={close} disabled={busy}>{m['buttons.cancel']()}</Button>
			</div>
			<p aria-live="polite">
				{#if attempted && !(tareN && tareN > 0)}{m['rolls.error.tare']()}
				{:else if available > 0}{m['rolls.takesOne']({ brand })}
				{:else}{m['rolls.noneCounted']({ brand })}{/if}
			</p>
		{:else if open}
			<p>{m['rolls.finishHelp']()}</p>
			<div class="form">
				<Button onclick={() => finish(true)} disabled={busy}>{m['rolls.keepSpool']()}</Button>
				<Button variant="outline" onclick={() => finish(false)} disabled={busy}
					>{m['rolls.discardSpool']()}</Button
				>
				<Button variant="ghost" onclick={close} disabled={busy}>{m['buttons.cancel']()}</Button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.roll {
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		padding: 10px 12px;
		margin: 14px 20px;
	}
	.line,
	.form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.line {
		justify-content: space-between;
	}
	.form {
		align-items: flex-end;
		margin-top: 10px;
	}
	.badge {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-2);
	}
	.badge.stock {
		color: var(--unused-text);
	}
	.location {
		flex-basis: 100%;
	}
	.location span {
		display: block;
		margin-bottom: 5px;
		font-size: 12.5px;
		color: var(--text-muted);
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 12.5px;
		color: var(--text-muted);
	}
	select {
		height: 38px;
		padding: 0 10px;
		border: 1px solid var(--border-strong);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	p {
		font-size: 12.5px;
		color: var(--text-dim);
		margin: 8px 0 0;
	}
</style>
