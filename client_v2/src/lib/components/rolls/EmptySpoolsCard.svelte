<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { ROLL_BRANDS } from '$lib/rolls/catalog';
	import { loadEmptySpools, updateEmptySpools, type EmptySpools } from '$lib/rolls/rolls';
	import { toasts } from '$lib/stores/toasts.svelte';
	import * as m from '$lib/paraglide/messages';

	let empties = $state<EmptySpools>({});
	let ready = $state(false);
	let busy = $state(false);
	let brands = $derived([...new Set([...ROLL_BRANDS, ...Object.keys(empties)])]);

	$effect(() => {
		loadEmptySpools()
			.then((e) => {
				empties = e;
				ready = true;
			})
			.catch((e) => {
				console.error('Failed to load empty spools', e);
				toasts.error(m['rolls.empty.failed']());
			});
	});

	async function change(brand: string, delta: number) {
		busy = true;
		try {
			empties = await updateEmptySpools(brand, { delta });
		} catch (e) {
			console.error('Failed to save empty spools', e);
			toasts.error(m['rolls.empty.failed']());
		} finally {
			busy = false;
		}
	}
</script>

<section class="panel" aria-labelledby="empty-title">
	<h2 id="empty-title">{m['rolls.empty.title']()}</h2>
	<p>{m['rolls.empty.help']()}</p>
	{#each brands as b (b)}
		{@const n = empties[b]?.count ?? 0}
		<div class="row">
			<span class="name">{b}</span>
			<button
				type="button"
				disabled={!ready || busy || n === 0}
				aria-label={m['rolls.empty.less']({ brand: b })}
				onclick={() => change(b, -1)}><Minus size={14} /></button
			>
			<span class="n mono" aria-live="polite">{ready ? n : '–'}</span>
			<button
				type="button"
				disabled={!ready || busy}
				aria-label={m['rolls.empty.more']({ brand: b })}
				onclick={() => change(b, 1)}><Plus size={14} /></button
			>
		</div>
	{/each}
</section>

<style>
	.panel {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		padding: 18px 20px;
	}
	h2 {
		font-size: 15px;
		font-weight: 600;
		margin: 0;
	}
	p {
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--text-dim);
		margin: 6px 0 10px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 0;
		border-top: 1px solid var(--border-soft);
		font-size: 13px;
	}
	.name {
		flex: 1;
	}
	.n {
		min-width: 22px;
		text-align: center;
	}
	button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		border-color: var(--accent);
	}
	button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	@media (max-width: 860px) {
		button {
			width: 44px;
			height: 44px;
		}
	}
</style>
