<script lang="ts">
	/* eslint-disable svelte/no-navigation-without-resolve --
	   libraryHref() already resolves against the deploy base path. */
	import { resolve } from '$app/paths';
	import Swatch from '$components/Swatch.svelte';
	import Button from '$components/Button.svelte';
	import { spoolSource } from '$lib/api/spoolSource';
	import { isAbortError } from '$lib/api/http';
	import { inventory } from '$lib/stores/inventory.svelte';
	import { libraryHref } from '$lib/library/params';
	import { buildOverview, placesOf, type StockFilter } from '$lib/rolls/overview';
	import { spoolBrandOf, statusOf } from '$lib/rolls/rolls';
	import { weightAuto } from '$lib/utils/format';
	import type { Spool } from '$lib/types';
	import * as m from '$lib/paraglide/messages';

	const FILTERS: { key: StockFilter; label: () => string }[] = [
		{ key: 'all', label: m['stock.all'] },
		{ key: 'stock', label: m['stock.refills'] },
		{ key: 'mounted', label: m['stock.mounted'] }
	];

	let loading = $state(true);
	let failed = $state(false);
	let filter = $state<StockFilter>('all');
	let brand = $state<string | null>(null);
	/** 'any', or 'in:' plus a place; an empty place means rolls without one. */
	let where = $state('any');
	let location = $derived(where === 'any' ? null : where.slice(3));
	let open = $state<Record<string, boolean>>({});

	// Fills the shared cache; live updates keep that current, so nothing is refetched after.
	$effect(() => {
		const ac = new AbortController();
		(async () => {
			const LIMIT = 500;
			for (let offset = 0; ; offset += LIMIT) {
				const { total } = await spoolSource.listSpools({
					filters: {},
					sort: [{ field: 'id', dir: 'asc' }],
					limit: LIMIT,
					offset,
					allowArchived: false,
					lowThreshold: 0,
					signal: ac.signal
				});
				if (offset + LIMIT >= total) break;
			}
		})()
			.catch((e) => {
				if (isAbortError(e, ac.signal)) return;
				console.error('Failed to load stock', e);
				failed = true;
			})
			.finally(() => (loading = false));
		return () => ac.abort();
	});

	const overview = (f: StockFilter, place: string | null = null) =>
		buildOverview(
			inventory.spools,
			(id) => inventory.filamentById(id),
			(id) => inventory.vendorById(id),
			f,
			place
		);
	let everything = $derived(overview('all'));
	let brands = $derived([...new Set(everything.map((l) => l.brand))]);
	let places = $derived(placesOf(everything.flatMap((l) => l.colors.flatMap((c) => c.rolls))));
	let lines = $derived(overview(filter, location).filter((l) => brand === null || l.brand === brand));
	let allOpen = $derived(lines.length > 0 && lines.every((l) => open[l.key]));

	function toggleAll() {
		const next = !allOpen;
		open = { ...open, ...Object.fromEntries(lines.map((l) => [l.key, next])) };
	}
	function rollLabel(s: Spool): string {
		const status = statusOf(s);
		if (status === 'stock') return m['rolls.refill']();
		return status === 'mounted' ? m['rolls.status.mounted']({ brand: spoolBrandOf(s) }) : '';
	}
</script>

<svelte:head><title>{m['stock.title']()} | Spoolman</title></svelte:head>

<div class="scroll">
	<div class="page">
		<div class="head">
			<h1>{m['stock.title']()}</h1>
			{#if lines.length}<Button variant="ghost" onclick={toggleAll}
					>{allOpen ? m['stock.collapse']() : m['stock.expand']()}</Button
				>{/if}
			<Button href={resolve('/rolls')}>{m['rolls.title']()}</Button>
		</div>
		<div class="filters">
			<div class="chips" role="group" aria-label={m['stock.brand']()}>
				<button type="button" class="chip" aria-pressed={brand === null} onclick={() => (brand = null)}
					>{m['stock.all']()}</button
				>
				{#each brands as b (b)}
					<button type="button" class="chip" aria-pressed={brand === b} onclick={() => (brand = b)}
						>{b || m['stock.noBrand']()}</button
					>
				{/each}
			</div>
			<div class="chips" role="group" aria-label={m['stock.show']()}>
				{#each FILTERS as f (f.key)}
					<button type="button" class="chip" aria-pressed={filter === f.key} onclick={() => (filter = f.key)}
						>{f.label()}</button
					>
				{/each}
			</div>
			{#if places.some((x) => x !== '')}
				<label class="where"
					>{m['spool.fields.location']()}
					<select bind:value={where}>
						<option value="any">{m['stock.anywhere']()}</option>
						{#each places as x (x)}<option value={'in:' + x}>{x || m['rolls.location.none']()}</option>{/each}
						{#if location !== null && !places.includes(location)}<option value={where}>{location}</option
							>{/if}
					</select></label
				>
			{/if}
		</div>

		{#if failed}<p class="note" role="alert">{m['stock.failed']()}</p>
		{:else if loading && !lines.length}<p class="note">{m['add.searching']()}</p>
		{:else if !lines.length}<p class="note">{m['stock.empty']()}</p>{/if}

		{#each lines as l (l.key)}
			<details class="line" bind:open={() => !!open[l.key], (v) => (open[l.key] = v)}>
				<summary>
					<span class="name"
						>{l.line}{#if brand === null}<small>{l.brand || m['stock.noBrand']()}</small>{/if}</span
					>
					<span class="strip" aria-hidden="true">
						{#each l.colors.slice(0, 12) as c (c.filament.id)}
							<Swatch
								colors={c.filament.colors}
								direction={c.filament.multiColorDirection}
								size={16}
								radius={8}
							/>
						{/each}
					</span>
					<span class="sum"
						>{m['stock.summary']({
							colors: l.colors.length,
							rolls: l.rolls,
							weight: weightAuto(l.remaining)
						})}</span
					>
				</summary>
				{#each l.colors as c (c.filament.id)}
					<details class="color">
						<summary>
							<Swatch
								colors={c.filament.colors}
								direction={c.filament.multiColorDirection}
								size={24}
								radius={12}
							/>
							<span class="name"
								>{c.filament.name}{#if c.filament.articleNumber}<small class="mono"
										>{c.filament.articleNumber}</small
									>{/if}</span
							>
							<span class="places">{placesOf(c.rolls).filter(Boolean).join(', ')}</span>
							<span class="badges">
								{#if c.stock}<span class="badge stock">{m['stock.nRefill']({ count: c.stock })}</span>{/if}
								{#if c.mounted}<span class="badge">{m['stock.nMounted']({ count: c.mounted })}</span>{/if}
								{#if c.unknown}<span class="badge">{m['stock.nUnknown']({ count: c.unknown })}</span>{/if}
							</span>
							<span class="weight mono">{weightAuto(c.remaining)}</span>
						</summary>
						<ul>
							{#each c.rolls as s (s.id)}
								<li>
									<a href={libraryHref('spool', String(s.id))}
										><span class="mono">#{s.id}</span><span class="grow">{rollLabel(s)}</span><span
											>{s.location}</span
										><span class="mono">{weightAuto(s.remaining)}</span></a
									>
								</li>
							{/each}
						</ul>
					</details>
				{/each}
			</details>
		{/each}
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
	.head {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	h1 {
		flex: 1;
		font-size: 18px;
		font-weight: 600;
		margin: 0;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 10px 24px;
		margin: 16px 0;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		padding: 7px 13px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: none;
		color: var(--text-2);
		font: inherit;
		font-size: 13px;
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--accent);
	}
	.chip[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent-wash);
		color: var(--text);
		font-weight: 600;
	}
	.chip:focus-visible,
	summary:focus-visible,
	a:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	.line {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		margin-bottom: 10px;
		overflow: hidden;
	}
	summary {
		display: flex;
		align-items: center;
		gap: 12px;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::before {
		content: '›';
		width: 10px;
		font-size: 18px;
		line-height: 1;
		color: var(--text-dim);
	}
	details[open] > summary::before {
		transform: rotate(90deg);
	}
	.line > summary {
		padding: 14px 16px;
		font-size: 15px;
		font-weight: 600;
	}
	.color > summary {
		padding: 10px 16px 10px 26px;
		border-top: 1px solid var(--border-soft);
		font-size: 13.5px;
	}
	summary:hover {
		background: var(--accent-wash-soft);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	small {
		margin-left: 8px;
		font-size: 12px;
		font-weight: 400;
		color: var(--text-dim);
	}
	.strip {
		display: flex;
		gap: 4px;
	}
	.sum {
		font-size: 12.5px;
		font-weight: 400;
		color: var(--text-dim);
	}
	.where {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--text-muted);
	}
	select {
		height: 36px;
		padding: 0 10px;
		border: 1px solid var(--border-strong);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	.places {
		font-size: 12.5px;
		color: var(--text-dim);
		text-align: right;
	}
	.badges {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 6px;
	}
	.badge {
		padding: 3px 9px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		font-size: 12px;
		color: var(--text-2);
		white-space: nowrap;
	}
	.badge.stock {
		border-color: var(--unused-border);
		background: var(--unused-bg);
		color: var(--unused-text);
	}
	.weight {
		min-width: 62px;
		text-align: right;
		font-size: 12.5px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0 0 8px;
	}
	li a {
		display: flex;
		gap: 12px;
		padding: 7px 16px 7px 72px;
		font-size: 13px;
		color: var(--text-2);
		text-decoration: none;
	}
	li a:hover {
		color: var(--text);
		background: var(--accent-wash-soft);
	}
	.grow {
		flex: 1;
	}
	.note {
		font-size: 13px;
		color: var(--text-dim);
	}
	@media (max-width: 860px) {
		.page {
			padding: 14px 10px 30px;
		}
		.chip {
			min-height: 44px;
		}
		.strip {
			display: none;
		}
		select {
			min-height: 44px;
		}
		.color > summary {
			flex-wrap: wrap;
		}
		.color .name {
			flex: 1 1 0;
		}
		.places {
			order: 1;
			flex-basis: 100%;
			padding-left: 58px;
			text-align: left;
		}
		.places:empty {
			display: none;
		}
		.line > summary {
			flex-wrap: wrap;
		}
		.sum {
			flex-basis: 100%;
			padding-left: 22px;
		}
		li a {
			padding: 12px 16px 12px 36px;
		}
	}
</style>
