<script lang="ts">
	import { tick } from 'svelte';
	import { spoolSource } from '$lib/api/spoolSource';
	import { same } from '$lib/rolls/catalog';
	import * as m from '$lib/paraglide/messages';

	// Known places as buttons, so a shelf is typed once and never spelled two ways.
	interface Props {
		/** The chosen place; empty means none. */
		value: string;
		disabled?: boolean;
	}
	let { value = $bindable(), disabled = false }: Props = $props();

	let known = $state<string[]>([]);
	let adding = $state(false);
	let draft = $state('');
	let input = $state<HTMLInputElement>();
	let options = $derived(
		[...new Set([...known, ...(value && !adding ? [value] : [])])].sort((a, b) =>
			a.localeCompare(b, undefined, { numeric: true })
		)
	);

	$effect(() => {
		spoolSource
			.locationChoices()
			.then((l) => (known = [...new Set([...l, ...known])]))
			.catch((e) => console.error('Failed to load locations', e));
	});

	async function startAdding() {
		adding = true;
		draft = value = '';
		await tick();
		input?.focus();
	}
	/** Applied while typing, so pressing Add straight away doesn't lose it. */
	function type(v: string) {
		draft = v;
		const text = v.trim();
		value = known.find((k) => same(k, text)) ?? text;
	}
	function commit() {
		if (value && !known.includes(value)) known = [...known, value];
		adding = false;
	}
	function choose(v: string) {
		value = v;
		adding = false;
	}
</script>

<div class="chips" role="group" aria-label={m['spool.fields.location']()}>
	<button type="button" class="chip" aria-pressed={!value && !adding} {disabled} onclick={() => choose('')}
		>{m['rolls.location.none']()}</button
	>
	{#each options as o (o)}
		<button
			type="button"
			class="chip"
			aria-pressed={value === o && !adding}
			{disabled}
			onclick={() => choose(o)}>{o}</button
		>
	{/each}
	{#if adding}
		<input
			bind:this={input}
			value={draft}
			oninput={(e) => type(e.currentTarget.value)}
			onblur={commit}
			onkeydown={(e) => {
				if (e.key !== 'Enter') return;
				e.preventDefault();
				commit();
			}}
			maxlength="64"
			placeholder="Rek A1"
			aria-label={m['rolls.location.new']()}
			autocomplete="off"
			{disabled}
		/>
	{:else}
		<button type="button" class="chip quiet" {disabled} onclick={startAdding}
			>{m['rolls.location.new']()}</button
		>
	{/if}
</div>

<style>
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		padding: 8px 14px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: none;
		color: var(--text-2);
		font: inherit;
		font-size: 13px;
		cursor: pointer;
	}
	.chip.quiet {
		border-style: dashed;
		color: var(--text-dim);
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
	.chip:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	input {
		width: 150px;
		padding: 0 11px;
		border: 1px solid var(--accent);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	@media (max-width: 860px) {
		.chip,
		input {
			min-height: 44px;
		}
	}
</style>
