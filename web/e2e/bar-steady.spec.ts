// Copyright 2026 segl contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

/**
 * The segl bar holds still while the save status changes, and its version
 * never takes a row of its own. The status's own box fits its text, and the
 * room for the widest of `Live`, `Saving…`, and `Saved` sits after it, so an
 * edit moves nothing after the status. The version reads `segl v0.12.0`
 * where that fits at the end of its row, `segl` where only that fits, and
 * nothing where neither does.
 */
import { expect, type Page } from '@playwright/test';
import { expectMostThatFits, versionPlace, type VersionPlace } from './bar-version.ts';
import { atLeastPages, openDiagram, pageIds } from './diagram.ts';
import { drawRectangle, expectSaved, joinSlot, SLOTS, test } from './pages.ts';

interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** What the test reads of the page each time the status changes. */
interface Read {
	said: string;
	/** The status's own box, and its text. */
	status: Box;
	statusText: { left: number; right: number; top: number; height: number };
	/** The bar, and drawio's frame on slot 9 (null on a whiteboard). */
	bar: Box;
	frame: Box | null;
	/** The status's part of the bar: the status and the room after it. */
	room: Box;
	/** Each part of the bar after that, by its class, in order. */
	after: [string, Box][];
}

/**
 * Read the bar now, and again each time the status changes, until
 * `readsOf` collects them. The reads happen in the page, at once, so a
 * status that lasts less than a frame is read too.
 */
async function watchBar(page: Page): Promise<void> {
	await page.evaluate(() => {
		const box = (rect: DOMRect) => ({
			left: rect.left,
			top: rect.top,
			width: rect.width,
			height: rect.height
		});
		const bar = document.querySelector('header.segl-bar')!;
		const status = bar.querySelector('.segl-bar__status')!;
		const read = () => {
			const parts = Array.from(bar.children);
			const room = parts.find((part) => part.contains(status))!;
			const frame = document.querySelector('iframe.segl-diagram');
			const range = document.createRange();
			range.selectNodeContents(status);
			const said = range.getBoundingClientRect();
			return {
				said: status.textContent ?? '',
				status: box(status.getBoundingClientRect()),
				statusText: { left: said.left, right: said.right, top: said.top, height: said.height },
				bar: box(bar.getBoundingClientRect()),
				frame: frame === null ? null : box(frame.getBoundingClientRect()),
				room: box(room.getBoundingClientRect()),
				after: parts
					.slice(parts.indexOf(room) + 1)
					.map((part) => [part.classList[0] ?? '', box(part.getBoundingClientRect())])
			};
		};
		const reads = [read()];
		Object.assign(window, { barReads: reads, readBar: () => reads.push(read()) });
		new MutationObserver(() => reads.push(read())).observe(status, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true
		});
	});
}

/** Wait two frames: the page has handled a resize or a change by then. */
async function twoFrames(page: Page): Promise<void> {
	await page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
	);
}

/** The reads since `watchBar`, and one more two frames after the last change. */
async function readsOf(page: Page): Promise<Read[]> {
	await twoFrames(page);
	return page.evaluate(() => {
		const watched = window as unknown as { barReads: Read[]; readBar: () => void };
		watched.readBar();
		return watched.barReads;
	});
}

/**
 * The edit went from `first` through `Saving…` to `Saved`. The status stayed
 * one line tall, and its own box ended where its text ends. Nothing else
 * changed: not where the status and its text start, not the status's part
 * of the bar, the bar, the frame, or any part after the status.
 */
function expectSteady(reads: Read[], first: string): void {
	const said = reads.map((read) => read.said);
	expect(said[0], 'what the status said first').toBe(first);
	expect(said, 'what the status said').toContain('Saving…');
	expect(said.at(-1), 'what the status said last').toBe('Saved');
	for (const read of reads) {
		expect(read.status.height, `the status's height at ${read.said}`).toBeLessThan(
			2 * read.statusText.height
		);
		expect(
			read.status.left + read.status.width,
			`the right edge of the status's box at ${read.said}, against its text's`
		).toBeLessThanOrEqual(read.statusText.right + 0.5);
	}
	const [start, ...rest] = reads.map(
		({ said: _said, status: { width: _width, ...status }, statusText, ...layout }) => ({
			status,
			statusText: { left: statusText.left, top: statusText.top, height: statusText.height },
			...layout
		})
	);
	for (const [index, layout] of rest.entries()) {
		expect(layout, `the bar while the status said ${said[index + 1]}`).toEqual(start);
	}
}

test('on a whiteboard at 1280 px, through an edit the status stays one line and its box no wider than its text, no part after it moves, nor the bar’s height, and the version shows whole', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await joinSlot(page, SLOTS.drawing);
	await watchBar(page);

	await drawRectangle(page, -240, -160);
	await expectSaved(page);

	const reads = await readsOf(page);
	expect(reads[0]!.after.map(([name]) => name)).toEqual([
		'segl-bar__history',
		'segl-bar__import',
		'segl-bar__you',
		'segl-bar__notice',
		'segl-bar__version'
	]);
	expectSteady(reads, 'Live');
	expect((await versionPlace(page)).shows, 'what the version shows').toBe('whole');
});

test('on slot 9 at 1280 and 1440 px, through a new page the status stays one line and its box no wider than its text, no part after it moves, nor the bar’s or drawio’s height, and the version shows the most that fits, whole at 1440', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await openDiagram(page);
	// At 1280 px, how much of the version fits depends on the font: all of it,
	// segl, or nothing. At 1440 px it shows whole.
	for (const [width, first] of [
		[1280, 'Live'],
		[1440, 'Saved']
	] as const) {
		await page.setViewportSize({ width, height: 800 });
		await twoFrames(page);
		await watchBar(page);

		await atLeastPages(page, (await pageIds(page)).length + 1);
		await expectSaved(page);

		const reads = await readsOf(page);
		expect(reads[0]!.after.map(([name]) => name)).toEqual([
			'segl-bar__mode',
			'segl-bar__pen',
			'segl-bar__history',
			'segl-bar__you',
			'segl-bar__notice',
			'segl-bar__version'
		]);
		expect(reads[0]!.frame).not.toBeNull();
		expectSteady(reads, first);
		const place = await versionPlace(page);
		expectPlace(place, `${width} px`);
		if (width === 1440) expect(place.shows, 'what the version shows at 1440 px').toBe('whole');
	}
});

/**
 * The version adds no row, and shows the most of its text that fits after
 * the part before it: all of it, `segl`, or nothing (`expectMostThatFits`).
 * Shown, it ends the bar, a gap after the part before it. Below 720 pixels
 * the notice takes a whole row (T10b), so that row has no room.
 */
function expectPlace(place: VersionPlace, where: string): void {
	expectMostThatFits(place, where);
	if (place.shows !== 'hidden') {
		expect(place.right, `the version's right edge at ${where}`).toBeCloseTo(place.end, 1);
		expect(place.space, `the space before the version at ${where}`).toBeGreaterThanOrEqual(
			place.gap - 0.5
		);
	}
}

/** What the version showed at each width, from 1440 to 360 pixels, 10 at a time. */
async function narrow(page: Page): Promise<[number, VersionPlace['shows']][]> {
	const seen: [number, VersionPlace['shows']][] = [];
	for (let width = 1440; width >= 360; width -= 10) {
		await page.setViewportSize({ width, height: 800 });
		await twoFrames(page);
		const place = await versionPlace(page);
		expectPlace(place, `${width} px`);
		seen.push([width, place.shows]);
	}
	return seen;
}

/** The widths where the version, as the page narrowed, went whole, then segl, then hidden. */
function wholeSeglHidden(seen: [number, VersionPlace['shows']][]): number[][] {
	const changes = seen.filter(([, shows], index) => index === 0 || shows !== seen[index - 1]![1]);
	const runs: number[][] = [];
	for (let index = 0; index + 2 < changes.length; index += 1) {
		const [a, b, c] = [changes[index]!, changes[index + 1]!, changes[index + 2]!];
		if (a[1] === 'whole' && b[1] === 'segl' && c[1] === 'hidden') runs.push([a[0], b[0], c[0]]);
	}
	return runs;
}

/** A screen reader reads the whole version, also when it shows only `segl`. */
async function expectWholeRead(page: Page): Promise<void> {
	const version = page.locator('header.segl-bar .segl-bar__version');
	const text = (await version.textContent()) ?? '';
	expect(text).toMatch(/^segl v\d+\.\d+\.\d+$/);
	expect(await version.ariaSnapshot(), 'what a screen reader reads').toContain(text);
}

test('on a whiteboard from 1440 to 360 px, the version shows whole, segl, or nothing, the most that fits, adds no row, a hidden one no height, goes whole, segl, hidden as the page narrows, and hides at 390', async ({
	page
}) => {
	await joinSlot(page, SLOTS.empty);

	const seen = await narrow(page);

	expect(wholeSeglHidden(seen), 'whole, then segl, then hidden').not.toEqual([]);
	expect(seen).toContainEqual([390, 'hidden']);
	const cut = seen.find(([, shows]) => shows === 'segl')![0];
	await page.setViewportSize({ width: cut, height: 800 });
	await twoFrames(page);
	expect((await versionPlace(page)).shows).toBe('segl');
	await expectWholeRead(page);
});

test('on slot 9 from 1440 to 360 px, the version shows whole, segl, or nothing, the most that fits, adds no row, a hidden one no height, goes whole, segl, hidden as the page narrows, and hides at 390', async ({
	page
}) => {
	await openDiagram(page);

	const seen = await narrow(page);

	expect(wholeSeglHidden(seen), 'whole, then segl, then hidden').not.toEqual([]);
	expect(seen).toContainEqual([390, 'hidden']);
});

test('on a whiteboard from 1440 to 1100 px, opening the title field cuts or hides the version where it no longer fits, adding no row, a hidden one no height, and closing it shows the version as before', async ({
	page
}) => {
	await joinSlot(page, SLOTS.empty);
	const button = page.getByRole('heading', { level: 1 }).getByRole('button');
	const field = page.getByRole('textbox', { name: 'Slot title' });
	const order = ['hidden', 'segl', 'whole'];
	const lessByField: number[] = [];
	for (let width = 1440; width >= 1100; width -= 10) {
		await page.setViewportSize({ width, height: 800 });
		await twoFrames(page);
		const closed = await versionPlace(page);

		// The window keeps this width: only the title's part of the bar changes.
		await button.click();
		await expect(field).toBeFocused();
		const open = await versionPlace(page);
		expectPlace(open, `${width} px, with the title field open`);
		if (order.indexOf(open.shows) < order.indexOf(closed.shows)) lessByField.push(width);

		await field.press('Escape');
		await expect(button).toBeFocused();
		const again = await versionPlace(page);
		expectPlace(again, `${width} px, with the title field closed`);
		expect(again.shows, `what the version shows at ${width} px, as before the field`).toBe(
			closed.shows
		);
	}
	expect(lessByField, 'widths where the field cut or hid the version').not.toEqual([]);
});
