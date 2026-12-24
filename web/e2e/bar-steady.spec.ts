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
 * The segl bar holds still while the save status changes. The status's own
 * box fits its text. The room for the widest of `Live`, `Saving…`, and
 * `Saved` sits after it. So an edit moves nothing after the status, and the
 * bar keeps its height. bar-fit.spec.ts holds the rest of the bar's layout.
 */
import { expect, type Page } from '@playwright/test';
import { barLayout, expectBarRules, twoFrames } from './bar-fit.ts';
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
 * changed: not where the status and its text start, and not the status's
 * part of the bar. Nor did the bar, the frame, or any part after the status.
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

test('on a whiteboard at 1280 px, an edit leaves the status on one line, moves nothing after it, and keeps the bar’s height', async ({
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
		'segl-bar__notice'
	]);
	expectSteady(reads, 'Live');
	expectBarRules(await barLayout(page), '1280 px, after the edit');
});

test('on slot 9 at 1280 and 1440 px, a new page leaves the status on one line, moves nothing after it, and keeps drawio’s height', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await openDiagram(page);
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
			'segl-bar__import',
			'segl-bar__you',
			'segl-bar__notice'
		]);
		expect(reads[0]!.frame).not.toBeNull();
		expectSteady(reads, first);
		expectBarRules(await barLayout(page), `${width} px, after the new page`);
	}
});
