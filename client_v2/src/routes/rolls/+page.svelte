<script lang="ts">
	import Swatch from '$components/Swatch.svelte';
	import Button from '$components/Button.svelte';
	import NumberInput from '$components/NumberInput.svelte';
	import EmptySpoolsCard from '$components/rolls/EmptySpoolsCard.svelte';
	import { getExternalMaterials, type ExternalMaterial } from '$lib/api/external';
	import { isAbortError } from '$lib/api/http';
	import { settings } from '$lib/stores/settings.svelte';
	import { toasts } from '$lib/stores/toasts.svelte';
	import { ui } from '$lib/stores/ui.svelte';
	import { parseDecimal } from '$lib/utils/numeric';
	import {
		ROLL_BRANDS,
		buildLines,
		same,
		specsFor,
		type RollBrand,
		type RollColor,
		type RollLine
	} from '$lib/rolls/catalog';
	import {
		addRolls,
		loadBrandCatalog,
		loadOwnFilaments,
		type NewRolls,
		type RollForm
	} from '$lib/rolls/rolls';
	import * as m from '$lib/paraglide/messages';

	/** How many product lines to show before "all types". */
	const TOP_LINES = 8;

	let brand = $state<RollBrand>(ROLL_BRANDS[0]);
	let lines = $state<RollLine[]>([]);
	let loading = $state(true);
	let loadFailed = $state(false);
	let showAll = $state(false);

	let line = $state<RollLine | null>(null);
	let color = $state<RollColor | null>(null);
	let form = $state<RollForm | null>(null);
	let count = $state('1');
	let details = $state(false);
	let submitting = $state(false);
	let attempted = $state(false);

	let weight = $state('');
	let tare = $state('');
	let nozzle = $state('');
	let bed = $state('');
	let price = $state('');

	// The way out for a filament SpoolmanDB doesn't have (all of Dremel's, today).
	let custom = $state(false);
	let materials = $state<ExternalMaterial[]>([]);
	let cLine = $state('');
	let cMaterial = $state('');
	let cName = $state('');
	let cHex = $state('#808080');

	async function load(b: RollBrand, signal?: AbortSignal) {
		loading = true;
		loadFailed = false;
		// Either half is useful without the other: SpoolmanDB may be switched off or unreachable.
		const [ext, own] = await Promise.allSettled([loadBrandCatalog(b, signal), loadOwnFilaments(b)]);
		if (signal?.aborted || b !== brand) return;
		for (const r of [ext, own])
			if (r.status === 'rejected' && !isAbortError(r.reason, signal)) {
				console.error('Failed to load filaments', r.reason);
				loadFailed = true;
			}
		lines = buildLines(
			ext.status === 'fulfilled' ? ext.value : [],
			own.status === 'fulfilled' ? own.value : []
		);
		loading = false;
	}

	$effect(() => {
		const ac = new AbortController();
		void load(brand, ac.signal);
		return () => ac.abort();
	});
	$effect(() => {
		getExternalMaterials()
			.then((l) => (materials = [...l].sort((a, b) => a.material.localeCompare(b.material))))
			.catch(() => {});
	});

	function resetSpecs() {
		weight = tare = nozzle = bed = price = '';
		attempted = false;
	}
	function pickBrand(b: RollBrand) {
		if (b === brand) return;
		brand = b;
		lines = [];
		line = color = null;
		custom = showAll = details = false;
		// Bambu Lab sells both all the time, so that one is always asked.
		form = same(b, 'Bambu Lab') ? null : 'spool';
		resetSpecs();
	}
	function pickLine(l: RollLine) {
		line = l;
		color = null;
		custom = false;
		resetSpecs();
	}
	function pickColor(c: RollColor) {
		color = c;
		const s = specsFor(line!, c);
		const str = (n?: number) => (n === undefined ? '' : String(n));
		weight = str(s.weight);
		tare = str(s.spoolWeight);
		nozzle = str(s.nozzleTemp);
		bed = str(s.bedTemp);
		price = str(s.price);
		attempted = false;
	}
	function startCustom() {
		custom = true;
		color = null;
		cLine = line?.name ?? '';
		cMaterial = line?.material ?? '';
		cName = '';
		line = null;
		details = true;
		resetSpecs();
	}

	let visibleLines = $derived(showAll ? lines : lines.slice(0, TOP_LINES));
	let countN = $derived(Math.floor(parseDecimal(count) ?? 0));
	let ready = $derived(!!color || custom);

	/** The first thing still missing, as a message, or '' when the roll can be added. */
	let problem = $derived.by(() => {
		if (custom) {
			if (!cLine.trim()) return m['rolls.error.line']();
			if (!materials.some((x) => x.material === cMaterial)) return m['rolls.error.material']();
			if (!cName.trim()) return m['rolls.error.colorName']();
		} else if (!line) return m['rolls.error.pickLine']();
		else if (!color) return m['rolls.error.pickColor']();
		if (!form) return m['rolls.error.form']();
		if (countN < 1 || countN > 50) return m['rolls.error.count']();
		if (!((parseDecimal(weight) ?? 0) > 0)) return m['rolls.error.weight']();
		return '';
	});

	/** Same type and colour as an existing entry, whatever the capitals: use that one. */
	function findExisting(): { line: RollLine; color: RollColor } | undefined {
		const l = lines.find((x) => same(x.name, cLine));
		const c = l?.colors.find((x) => same(x.name, cName));
		return l && c ? { line: l, color: c } : undefined;
	}

	async function submit() {
		attempted = true;
		if (problem || submitting || !form) return;
		submitting = true;
		const num = (v: string) => parseDecimal(v) ?? undefined;
		const existing = custom ? findExisting() : undefined;
		const picked = existing?.color ?? color;
		const lineName =
			existing?.line.name ??
			(custom ? (lines.find((x) => same(x.name, cLine))?.name ?? cLine.trim()) : line!.name);
		const pick: NewRolls['pick'] = picked
			? { color: picked }
			: {
					custom: {
						name: cName.trim(),
						material: cMaterial,
						density: materials.find((x) => x.material === cMaterial)!.density,
						color: cHex
					}
				};
		const label = `${brand} ${lineName} ${picked?.name ?? cName.trim()}`;
		let added = 0;
		try {
			await addRolls(
				{
					brand,
					line: lineName,
					pick,
					form,
					count: countN,
					specs: {
						weight: num(weight),
						spoolWeight: num(tare),
						nozzleTemp: num(nozzle),
						bedTemp: num(bed),
						price: num(price)
					}
				},
				() => added++
			);
			toasts.success(m['rolls.added']({ count: added, name: label }));
			// Stay on this type: the next roll of an order is usually another colour of it.
			count = '1';
			attempted = false;
			color = null;
			custom = false;
		} catch (e) {
			console.error('Failed to add rolls', e);
			toasts.error(m['rolls.addFailed']({ added, count: countN }));
			// Leave only what is still to be added, so pressing the button again is safe.
			count = String(countN - added);
		} finally {
			submitting = false;
			await load(brand);
			line = lines.find((l) => same(l.name, lineName)) ?? null;
			if (color) color = line?.colors.find((c) => c.key === color!.key) ?? null;
		}
	}

	/** Colours sold in several sizes would otherwise be indistinguishable. */
	function colorLabel(l: RollLine, c: RollColor): string {
		const twin = l.colors.some((o) => o !== c && same(o.name, c.name));
		return twin && c.weight ? `${c.name} (${c.weight} g)` : c.name;
	}
</script>

<svelte:head><title>{m['rolls.title']()} | Spoolman</title></svelte:head>

<div class="scroll">
	<div class="page">
		<section class="panel" aria-labelledby="rolls-title">
			<h1 id="rolls-title">{m['rolls.title']()}</h1>

			<h2>{m['rolls.brand']()}</h2>
			<div class="chips">
				{#each ROLL_BRANDS as b (b)}
					<button
						type="button"
						class="chip"
						aria-pressed={b === brand}
						disabled={submitting}
						onclick={() => pickBrand(b)}>{b}</button
					>
				{/each}
			</div>

			<h2>{m['rolls.line']()}</h2>
			{#if loadFailed}<p class="note error" role="alert">{m['rolls.loadFailed']()}</p>{/if}
			{#if loading && !lines.length}
				<p class="note">{m['add.searching']()}</p>
			{:else}
				{#if !lines.length && !custom}<p class="note">{m['rolls.noLines']({ brand })}</p>{/if}
				<div class="chips">
					{#each visibleLines as l (l.name)}
						<button
							type="button"
							class="chip"
							aria-pressed={line?.name === l.name}
							disabled={submitting}
							onclick={() => pickLine(l)}>{l.name}</button
						>
					{/each}
					{#if lines.length > TOP_LINES}
						<button
							type="button"
							class="chip quiet"
							aria-expanded={showAll}
							onclick={() => (showAll = !showAll)}
							>{showAll ? m['rolls.fewerLines']() : m['rolls.allLines']({ count: lines.length })}</button
						>
					{/if}
					<button
						type="button"
						class="chip quiet"
						aria-pressed={custom}
						disabled={submitting}
						onclick={startCustom}>{m['rolls.notListed']()}</button
					>
				</div>
			{/if}

			{#if line}
				<h2>{m['rolls.color']()}</h2>
				<div class="colors">
					{#each line.colors as c (c.key)}
						<button
							type="button"
							class="color"
							aria-pressed={color?.key === c.key}
							disabled={submitting}
							onclick={() => pickColor(c)}
						>
							<Swatch colors={c.colors} direction={c.direction} size={22} radius={11} />
							<span>{colorLabel(line, c)}</span>
						</button>
					{/each}
				</div>
			{/if}

			{#if custom}
				<div class="fields custom">
					<label
						>{m['rolls.line']()}<input
							bind:value={cLine}
							list="roll-lines"
							maxlength="64"
							placeholder="PLA"
							autocomplete="off"
						/></label
					>
					<datalist id="roll-lines"
						>{#each lines as l (l.name)}<option value={l.name}></option>{/each}</datalist
					>
					<label
						>{m['filament.fields.material']()}<select bind:value={cMaterial}>
							<option value="" disabled>{m['rolls.choose']()}</option>
							{#each materials as x (x.material)}<option>{x.material}</option>{/each}
						</select></label
					>
					<label>{m['rolls.colorName']()}<input bind:value={cName} maxlength="64" autocomplete="off" /></label
					>
					<label>{m['rolls.color']()}<input type="color" bind:value={cHex} /></label>
				</div>
			{/if}

			{#if ready}
				<h2>{m['rolls.form']()}</h2>
				<div class="chips">
					<button
						type="button"
						class="chip"
						aria-pressed={form === 'refill'}
						onclick={() => (form = 'refill')}>{m['rolls.refill']()}</button
					>
					<button type="button" class="chip" aria-pressed={form === 'spool'} onclick={() => (form = 'spool')}
						>{m['rolls.withSpool']()}</button
					>
				</div>

				<h2>{m['rolls.count']()}</h2>
				<NumberInput bind:value={count} min={1} max={50} width="110px" ariaLabel={m['rolls.count']()} />

				<button type="button" class="details" aria-expanded={details} onclick={() => (details = !details)}>
					{weight
						? m['rolls.prefilled']({ weight, temps: nozzle ? `, ${nozzle} °C` : '' })
						: m['rolls.details']()}
					<span class="link">{details ? m['rolls.hide']() : m['rolls.adjust']()}</span>
				</button>
				{#if details}
					<div class="fields">
						<label
							>{m['filament.fields.weight']()}<NumberInput
								bind:value={weight}
								ariaLabel={m['filament.fields.weight']()}
								min={0}
								step={50}
								unit="g"
							/></label
						>
						{#if form !== 'refill'}
							<label
								>{m['filament.fields.spoolWeight']()}<NumberInput
									bind:value={tare}
									ariaLabel={m['filament.fields.spoolWeight']()}
									min={0}
									step={10}
									unit="g"
								/></label
							>
						{/if}
						<label
							>{m['filament.fields.settingsExtruderTemp']()}<NumberInput
								bind:value={nozzle}
								ariaLabel={m['filament.fields.settingsExtruderTemp']()}
								min={0}
								step={5}
								unit="°C"
							/></label
						>
						<label
							>{m['filament.fields.settingsBedTemp']()}<NumberInput
								bind:value={bed}
								ariaLabel={m['filament.fields.settingsBedTemp']()}
								min={0}
								step={5}
								unit="°C"
							/></label
						>
						<label
							>{m['filament.fields.price']()}<NumberInput
								bind:value={price}
								ariaLabel={m['filament.fields.price']()}
								min={0}
								unit={settings.currencySymbol}
							/></label
						>
					</div>
					<p class="note">{m['rolls.remembered']()}</p>
				{/if}
			{/if}

			<div class="foot">
				<Button onclick={submit} disabled={submitting}
					>{submitting
						? m['add.adding']()
						: form === 'refill'
							? m['rolls.submitStock']()
							: m['rolls.submit']()}</Button
				>
				<Button variant="ghost" onclick={() => ui.openAddModal()}>{m['rolls.extended']()}</Button>
				<span class="err" aria-live="polite">{attempted ? problem : ''}</span>
			</div>
		</section>

		<EmptySpoolsCard />
	</div>
</div>

<style>
	.scroll {
		flex: 1;
		overflow-y: auto;
	}
	.page {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 300px;
		gap: 18px;
		align-items: start;
		max-width: 1080px;
		margin: 0 auto;
		padding: 22px 18px 40px;
	}
	.panel {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		padding: 20px 22px;
	}
	h1 {
		font-size: 18px;
		font-weight: 600;
		margin: 0;
	}
	h2 {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-muted);
		margin: 20px 0 8px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip,
	.color {
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: none;
		color: var(--text-2);
		font: inherit;
		font-size: 13px;
		cursor: pointer;
	}
	.chip {
		padding: 8px 14px;
	}
	.chip.quiet {
		border-style: dashed;
		color: var(--text-dim);
	}
	.colors {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(165px, 1fr));
		gap: 6px;
	}
	.color {
		display: flex;
		align-items: center;
		gap: 9px;
		padding: 7px 10px;
		text-align: left;
		min-width: 0;
	}
	.color span {
		overflow-wrap: anywhere;
	}
	.chip:hover,
	.color:hover {
		border-color: var(--accent);
	}
	.chip[aria-pressed='true'],
	.color[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent-wash);
		color: var(--text);
		font-weight: 600;
	}
	.chip:focus-visible,
	.color:focus-visible,
	.details:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 12px;
		margin-top: 12px;
	}
	.fields.custom {
		margin-top: 18px;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 12.5px;
		color: var(--text-muted);
	}
	label > input,
	select {
		height: 38px;
		box-sizing: border-box;
		width: 100%;
		padding: 0 11px;
		border: 1px solid var(--border-strong);
		border-radius: 7px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	label > input[type='color'] {
		padding: 4px;
	}
	.details {
		display: block;
		margin-top: 18px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--text-dim);
		font: inherit;
		font-size: 13px;
		text-align: left;
		cursor: pointer;
	}
	.link {
		color: var(--accent-link);
		margin-left: 6px;
	}
	.note {
		font-size: 12.5px;
		color: var(--text-dim);
		margin: 8px 0;
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		margin-top: 24px;
		padding-top: 16px;
		border-top: 1px solid var(--border-soft);
	}
	.err,
	.note.error {
		font-size: 13px;
		color: var(--danger-soft);
	}
	@media (max-width: 860px) {
		.page {
			grid-template-columns: minmax(0, 1fr);
			padding: 12px 10px 30px;
		}
		.panel {
			padding: 16px 14px;
		}
		.chip,
		.color {
			min-height: 44px;
		}
	}
</style>
