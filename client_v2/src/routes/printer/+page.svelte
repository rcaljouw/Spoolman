<script lang="ts">
	import Swatch from '$components/Swatch.svelte';
	import Button from '$components/Button.svelte';
	import NumberInput from '$components/NumberInput.svelte';
	import LocationPicker from '$components/rolls/LocationPicker.svelte';
	import RollActions from '$components/rolls/RollActions.svelte';
	import { isAbortError } from '$lib/api/http';
	import { inventory } from '$lib/stores/inventory.svelte';
	import { toasts } from '$lib/stores/toasts.svelte';
	import { ROLL_BRANDS, colorNameIn, productLineOf } from '$lib/rolls/catalog';
	import { loadActiveRolls, spoolBrandOf, statusOf } from '$lib/rolls/rolls';
	import {
		NEARLY_EMPTY,
		loadHomes,
		putIn,
		recordEmpty,
		recordUse,
		remainingAfter,
		rememberHome,
		takeOut,
		tareOf,
		undoChange,
		type Change,
		type UseMode
	} from '$lib/rolls/printer';
	import { SLOTS, isLoose, placeOf, slotLabel, slotOf, type Slot } from '$lib/rolls/slots';
	import { migrateSlots } from '$lib/rolls/migrate';
	import { pct, weightAuto } from '$lib/utils/format';
	import { parseDecimal } from '$lib/utils/numeric';
	import type { Spool } from '$lib/types';
	import * as m from '$lib/paraglide/messages';

	let failed = $state(false);
	let busy = $state(false);

	/** Entering use: which way, for which rolls, and what was typed. */
	let mode = $state<UseMode | null>(null);
	let entering = $state<number[]>([]);
	let values = $state<Record<number, string>>({});
	let attempted = $state(false);

	let emptying = $state<number | null>(null);
	/** Rolls the user said aren't empty, with what they held then: asked again once that drops. */
	let notEmpty = $state<Record<number, number>>({});

	/** The slot being filled, and the refill chosen for it that still needs a spool. */
	let choosing = $state<Slot | null>(null);
	let refill = $state<Spool | null>(null);
	let clearing = $state(false);
	let clearTo = $state('');
	let search = $state('');

	let last = $state<{ text: string; changes: Change[] } | null>(null);

	$effect(() => {
		const ac = new AbortController();
		migrateSlots()
			.catch((e) => console.error('Failed to merge the AMS locations', e))
			.then(() => loadActiveRolls(ac.signal))
			.catch((e) => {
				if (isAbortError(e, ac.signal)) return;
				console.error('Failed to load rolls', e);
				failed = true;
			});
		return () => ac.abort();
	});

	let rolls = $derived(inventory.spools.filter((s) => !s.archived && inventory.filamentById(s.filamentId)));
	let loaded = $derived(rolls.filter((s) => slotOf(s)));
	let loose = $derived(rolls.filter(isLoose));
	/** A slot normally holds one roll, but locations are free text elsewhere, so show them all. */
	let rows = $derived(
		SLOTS.flatMap((slot): { slot: Slot; spool?: Spool; key: string }[] => {
			const inSlot = loaded.filter((s) => slotOf(s) === slot);
			return inSlot.length
				? inSlot.map((spool) => ({ slot, spool, key: `${slot}-${spool.id}` }))
				: [{ slot, spool: undefined, key: String(slot) }];
		})
	);
	let candidates = $derived(
		rolls
			.filter((s) => slotOf(s) !== choosing)
			.filter((s) =>
				search
					.toLowerCase()
					.split(/\s+/)
					.every((w) => `${nameOf(s)} ${placeOf(s)}`.toLowerCase().includes(w))
			)
			.sort(
				(a, b) =>
					Number(isLoose(b)) - Number(isLoose(a)) ||
					Number(statusOf(a) === 'stock') - Number(statusOf(b) === 'stock') ||
					nameOf(a).localeCompare(nameOf(b))
			)
	);

	const filamentOf = (s: Spool) => inventory.filamentById(s.filamentId)!;
	const vendorOf = (s: Spool) => inventory.vendorById(filamentOf(s).vendorId);
	const tare = (s: Spool) => tareOf(s, filamentOf(s), vendorOf(s));
	function nameOf(s: Spool): string {
		const f = filamentOf(s);
		const line = productLineOf(f);
		return [vendorOf(s)?.name, line || f.material, colorNameIn(line, f.name)].filter(Boolean).join(' ');
	}

	// --- recording use ---
	function enter(next: UseMode, ids: number[]) {
		mode = next;
		// Filled before the fields appear: they bind to these entries.
		values = Object.fromEntries(ids.map((id) => [id, '']));
		entering = ids;
		attempted = false;
		emptying = choosing = null;
	}
	function stopEntering() {
		mode = null;
		entering = [];
		values = {};
	}
	const filled = (s: Spool) => entering.includes(s.id) && !!values[s.id]?.trim();
	const after = (s: Spool) => remainingAfter(mode!, s, parseDecimal(values[s.id]), tare(s));
	function problem(s: Spool): string {
		if (!filled(s) || after(s) !== undefined) return '';
		if (mode === 'print') return m['printer.error.print']();
		return tare(s) ? m['rolls.error.scale']() : m['printer.error.tare']();
	}
	let toSave = $derived(mode ? loaded.filter(filled) : []);

	async function save() {
		attempted = true;
		if (!mode || busy || !toSave.length || toSave.some((s) => problem(s))) return;
		busy = true;
		const done: Change[] = [];
		const how = mode;
		try {
			for (const s of [...toSave]) {
				done.push(await recordUse(how, s, parseDecimal(values[s.id])!, tare(s)));
				// Cleared one by one, so after a failure only what wasn't recorded is left to retry.
				values[s.id] = '';
			}
			stopEntering();
		} catch (e) {
			console.error('Failed to record use', e);
			toasts.error(m['printer.failed']());
		} finally {
			busy = false;
			if (done.length) {
				const count = done.length;
				last = {
					text: how === 'print' ? m['printer.change.print']({ count }) : m['printer.change.weigh']({ count }),
					changes: done
				};
			}
		}
	}

	// --- empty ---
	const asksEmpty = (s: Spool) =>
		emptying === s.id || (!mode && s.remaining <= NEARLY_EMPTY && notEmpty[s.id] !== s.remaining);
	function declineEmpty(s: Spool) {
		notEmpty[s.id] = s.remaining;
		emptying = null;
	}
	async function finish(s: Spool, keep: boolean) {
		busy = true;
		const text = m['printer.change.empty']({ name: nameOf(s) });
		try {
			const change = await recordEmpty(s, spoolBrandOf(s) || vendorOf(s)?.name || ROLL_BRANDS[0], keep);
			last = { text, changes: [change] };
			emptying = null;
		} catch (e) {
			console.error('Failed to finish roll', e);
			toasts.error(m['rolls.actionFailed']());
		} finally {
			busy = false;
		}
	}
	async function undo() {
		if (!last) return;
		busy = true;
		const changes = last.changes;
		try {
			while (changes.length) {
				await undoChange(changes[changes.length - 1]);
				changes.pop();
			}
			toasts.success(m['printer.undone']());
		} catch (e) {
			console.error('Failed to undo', e);
			toasts.error(m['printer.undoFailed']());
		} finally {
			last = null;
			busy = false;
		}
	}

	// --- slots ---
	function choose(slot: Slot) {
		stopEntering();
		choosing = choosing === slot ? null : slot;
		refill = null;
		clearing = false;
		search = '';
	}
	let occupants = $derived(choosing ? loaded.filter((s) => slotOf(s) === choosing) : []);

	async function vacate() {
		const homes = await loadHomes();
		for (const s of [...occupants]) await takeOut(s, homes[s.id] ?? '');
	}
	async function startClearing() {
		clearing = true;
		try {
			clearTo = (await loadHomes())[occupants[0]?.id] ?? '';
		} catch (e) {
			console.error('Failed to load previous place', e);
		}
	}
	async function move(action: () => Promise<void>) {
		busy = true;
		try {
			await action();
			choosing = null;
		} catch (e) {
			console.error('Failed to move roll', e);
			toasts.error(m['printer.moveFailed']());
		} finally {
			busy = false;
		}
	}
	function place(s: Spool) {
		if (statusOf(s) === 'stock') {
			refill = s;
			return;
		}
		const slot = choosing!;
		void move(async () => {
			await vacate();
			await putIn(s, slot);
		});
	}
	function clear() {
		const to = clearTo.trim();
		void move(async () => {
			for (const s of [...occupants]) await takeOut(s, to);
		});
	}
</script>

<svelte:head><title>{m['printer.title']()} | Spoolman</title></svelte:head>

<div class="scroll">
	<div class="page">
		<div class="head">
			<h1>{m['printer.title']()}</h1>
			{#if loaded.length && !mode}
				<Button
					variant="outline"
					onclick={() =>
						enter(
							'weigh',
							loaded.map((s) => s.id)
						)}>{m['printer.weighAll']()}</Button
				>
				<Button
					onclick={() =>
						enter(
							'print',
							loaded.map((s) => s.id)
						)}>{m['printer.print']()}</Button
				>
			{/if}
		</div>

		{#if last}
			<div class="last" role="status">
				<span>{last.text}</span>
				<Button variant="outline" onclick={undo} disabled={busy}>{m['printer.undo']()}</Button>
			</div>
		{/if}
		{#if failed}<p class="note" role="alert">{m['stock.failed']()}</p>{/if}
		{#if loose.length}
			<p class="note">{m['printer.loose']({ names: loose.map(nameOf).join(', ') })}</p>
		{/if}
		{#if mode}
			<p class="note">{mode === 'print' ? m['printer.printHelp']() : m['printer.weighHelp']()}</p>
		{/if}

		<form
			class="panel"
			onsubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			{#each rows as { slot, spool: s, key } (key)}
				<div class="row" class:warn={s && asksEmpty(s)}>
					<span class="slot">{slotLabel(slot)}</span>
					{#if s}
						{@const f = filamentOf(s)}
						<Swatch colors={f.colors} direction={f.multiColorDirection} size={26} radius={13} />
						<div class="what">
							<span class="name">{nameOf(s)}</span>
							{#if asksEmpty(s)}
								<span class="ask"
									>{emptying === s.id ? m['printer.questionEmpty']() : m['printer.nearlyEmpty']()}</span
								>
							{:else}
								<div class="bar"><div style="width:{pct(s.remaining, s.initial)}%"></div></div>
							{/if}
						</div>
						<span class="left mono">{weightAuto(s.remaining)}</span>
						<div class="acts">
							{#if asksEmpty(s)}
								<Button onclick={() => finish(s, true)} disabled={busy}>{m['printer.keep']()}</Button>
								<Button variant="outline" onclick={() => finish(s, false)} disabled={busy}
									>{m['printer.discard']()}</Button
								>
								<Button variant="ghost" onclick={() => declineEmpty(s)} disabled={busy}
									>{m['printer.no']()}</Button
								>
							{:else if entering.includes(s.id)}
								<NumberInput
									bind:value={values[s.id]}
									min={0}
									step={mode === 'print' ? 1 : 10}
									unit="g"
									width="140px"
									disabled={busy}
									ariaLabel={mode === 'print'
										? m['printer.grams']({ name: nameOf(s) })
										: m['printer.weightOf']({ name: nameOf(s) })}
								/>
							{:else if !mode}
								<Button
									variant="outline"
									onclick={() => enter('weigh', [s.id])}
									ariaLabel={`${m['printer.weigh']()}: ${nameOf(s)}`}>{m['printer.weigh']()}</Button
								>
								<Button
									variant="outline"
									onclick={() => (emptying = s.id)}
									ariaLabel={`${m['printer.empty']()}: ${nameOf(s)}`}>{m['printer.empty']()}</Button
								>
								<Button
									variant="ghost"
									onclick={() => choose(slot)}
									ariaLabel={`${m['printer.swap']()}: ${slotLabel(slot)}`}>{m['printer.swap']()}</Button
								>
							{/if}
						</div>
						{#if filled(s)}
							{@const next = after(s)}
							<p class="result" class:error={next === undefined && attempted} aria-live="polite">
								{#if next !== undefined}{m['printer.after']({
										after: weightAuto(next),
										before: weightAuto(s.remaining)
									})}{:else if attempted}{problem(s)}{/if}
							</p>
						{/if}
					{:else}
						<span class="hole" aria-hidden="true"></span>
						<span class="what dim">{m['printer.emptySlot']()}</span>
						<div class="acts">
							{#if !mode}
								<Button
									variant="outline"
									onclick={() => choose(slot)}
									ariaLabel={`${m['printer.load']()}: ${slotLabel(slot)}`}>{m['printer.load']()}</Button
								>
							{/if}
						</div>
					{/if}
				</div>
			{/each}
			{#if mode}
				<div class="foot">
					<Button type="submit" disabled={busy}>{m['printer.save']()}</Button>
					<Button variant="ghost" onclick={stopEntering} disabled={busy}>{m['buttons.cancel']()}</Button>
					<span class="error" aria-live="polite"
						>{attempted && !toSave.length ? m['printer.enter']() : ''}</span
					>
				</div>
			{/if}
		</form>

		{#if choosing}
			<section class="panel choose" aria-labelledby="choose-title">
				<div class="choose-head">
					<h2 id="choose-title">
						{clearing ? m['printer.clearTo']() : m['printer.choose']({ slot: slotLabel(choosing) })}
					</h2>
					{#if occupants.length && !clearing && !refill}
						<Button variant="outline" onclick={startClearing}>{m['printer.clear']()}</Button>
					{/if}
					<Button variant="ghost" onclick={() => (choosing = null)} disabled={busy}
						>{m['buttons.cancel']()}</Button
					>
				</div>
				{#if clearing}
					<LocationPicker bind:value={clearTo} disabled={busy} />
					<div class="confirm">
						<Button onclick={clear} disabled={busy}>{m['printer.clear']()}</Button>
					</div>
				{:else if refill}
					{@const r = refill}
					<p class="note">{nameOf(r)}</p>
					<RollActions
						spool={r}
						filament={filamentOf(r)}
						vendor={vendorOf(r)}
						slot={choosing}
						beforemount={async () => {
							await vacate();
							await rememberHome(r);
						}}
						onclose={() => (choosing = null)}
					/>
				{:else}
					<input
						type="search"
						bind:value={search}
						placeholder={m['printer.filter']()}
						aria-label={m['printer.filter']()}
						autocomplete="off"
					/>
					<ul>
						{#each candidates as s (s.id)}
							{@const f = filamentOf(s)}
							<li>
								<button type="button" disabled={busy} onclick={() => place(s)}>
									<Swatch colors={f.colors} direction={f.multiColorDirection} size={22} radius={11} />
									<span class="what">{nameOf(s)}</span>
									<span class="dim"
										>{[statusOf(s) === 'stock' ? m['rolls.refill']() : '', placeOf(s)]
											.filter(Boolean)
											.join(', ')}</span
									>
									<span class="mono">{weightAuto(s.remaining)}</span>
								</button>
							</li>
						{:else}
							<li class="note">{m['printer.noRolls']()}</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/if}
	</div>
</div>

<style>
	.scroll {
		flex: 1;
		overflow-y: auto;
	}
	.page {
		max-width: 900px;
		margin: 0 auto;
		padding: 22px 18px 40px;
	}
	.head,
	.choose-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		margin-bottom: 14px;
	}
	h1,
	h2 {
		flex: 1;
		margin: 0;
		font-size: 18px;
		font-weight: 600;
	}
	h2 {
		font-size: 15px;
	}
	.panel {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}
	.choose {
		margin-top: 14px;
		padding: 16px;
	}
	.last {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
		padding: 8px 8px 8px 14px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-md);
		font-size: 13px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 12px;
		padding: 13px 16px;
	}
	.row + .row,
	.foot {
		border-top: 1px solid var(--border-soft);
	}
	.row.warn {
		background: var(--unused-bg);
	}
	.slot {
		width: 46px;
		font-size: 12.5px;
		color: var(--text-dim);
	}
	.hole {
		width: 26px;
		height: 26px;
		box-sizing: border-box;
		border: 1px dashed var(--border-strong);
		border-radius: 50%;
	}
	.what {
		flex: 1 1 180px;
		min-width: 0;
		font-size: 13.5px;
		overflow-wrap: anywhere;
	}
	.name,
	.ask {
		display: block;
	}
	.ask {
		margin-top: 3px;
		font-size: 12.5px;
		color: var(--unused-text);
	}
	.bar {
		height: 6px;
		margin-top: 7px;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
	}
	.bar div {
		height: 100%;
		background: var(--accent);
	}
	.left {
		min-width: 62px;
		text-align: right;
		font-size: 13px;
		font-weight: 600;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
	}
	.result {
		flex-basis: 100%;
		margin: 0;
		text-align: right;
		font-size: 12.5px;
		color: var(--text-dim);
	}
	.result.error,
	.error {
		font-size: 12.5px;
		color: var(--danger-soft);
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 13px 16px;
	}
	.confirm {
		margin-top: 14px;
	}
	.note {
		margin: 0 0 12px;
		font-size: 13px;
		color: var(--text-dim);
	}
	.dim {
		font-size: 12.5px;
		color: var(--text-dim);
	}
	input[type='search'] {
		box-sizing: border-box;
		width: 100%;
		height: 40px;
		padding: 0 12px;
		border: 1px solid var(--border-strong);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	ul {
		list-style: none;
		margin: 10px 0 0;
		padding: 0;
	}
	li button {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 44px;
		padding: 7px 10px;
		border: 0;
		border-top: 1px solid var(--border-soft);
		background: none;
		color: var(--text);
		font: inherit;
		font-size: 13px;
		text-align: left;
		cursor: pointer;
	}
	li button:hover {
		background: var(--accent-wash-soft);
	}
	li button:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	@media (max-width: 700px) {
		.page {
			padding: 14px 10px 30px;
		}
		.acts {
			flex-basis: 100%;
			justify-content: flex-start;
			padding-left: 58px;
		}
		.what {
			flex-basis: 120px;
		}
		.result {
			text-align: left;
			padding-left: 58px;
		}
	}
</style>
