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
 * Follow mode, and the others' cursors in Diagram mode (T18; docs/TEST-PLAN.md
 * T-025 and T-026). A person presses a name in the bar's list of who is here
 * and follows that person's view, on a whiteboard and on slot 9, where each
 * take of the pen starts the others following the holder. Following ends when
 * the follower scrolls, zooms, or clicks themselves. On a whiteboard the page
 * ends it, on each press, and when the editor says that the person looked
 * away. Since T21 a follower's turn to a page on slot 9 sends nothing.
 *
 * The two browsers of a test have the same size of window, so the follower's
 * view is the leader's, to the pixel. The tests of a follower's turns to a
 * page give the follower other sizes.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
	area,
	atLeastPages,
	cellOf,
	diagramCounts,
	drawCell,
	drawio,
	expectLoads,
	onDiagram,
	onScreen,
	openDiagram,
	overDiagram,
	repair,
	sentSince,
	settled,
	turnBoth,
	turnTo,
	zoomDiagram,
	type Area
} from './diagram.ts';
import { expectSaved, joinSlot, openPeople, SLOTS, tapSockets, test } from './pages.ts';

interface BoardView {
	scrollX: number;
	scrollY: number;
	zoom: number;
	width: number;
	height: number;
}

async function boardView(page: Page): Promise<BoardView> {
	return JSON.parse(await page.evaluate(() => window.SEGL_CANVAS!.view())) as BoardView;
}

function boardArea({ scrollX, scrollY, zoom, width, height }: BoardView): Area {
	return { x: -scrollX, y: -scrollY, width: width / zoom, height: height / zoom, page: null };
}

/**
 * Whether a follower's area fits a leader's: all of it, centred, and the
 * leader's width or height exactly, to a pixel of the follower's screen. A
 * follow fits the leader's area whatever the two canvases' sizes, so their
 * bars may differ. Otherwise what is off, in pixels.
 */
function fits(follower: Area, leader: Area, scale: number): string {
	const centre =
		Math.max(
			Math.abs(follower.x + follower.width / 2 - (leader.x + leader.width / 2)),
			Math.abs(follower.y + follower.height / 2 - (leader.y + leader.height / 2))
		) * scale;
	// The tighter side's room to spare, and a side too short to hold the leader's.
	const spare =
		Math.abs(Math.min(follower.width - leader.width, follower.height - leader.height)) * scale;
	const short = Math.max(leader.width - follower.width, leader.height - follower.height, 0) * scale;
	if (follower.page !== leader.page) return `on page ${follower.page}, not ${leader.page}`;
	const off = { centre, spare, short };
	return Object.values(off).every((value) => value <= 1) ? 'fits' : JSON.stringify(off);
}

async function boardFits(follower: Page, leader: Page): Promise<string> {
	const [mine, theirs] = await Promise.all([boardView(follower), boardView(leader)]);
	return fits(boardArea(mine), boardArea(theirs), mine.zoom);
}

async function frameFits(follower: Page, leader: Page): Promise<string> {
	const [mine, theirs] = await Promise.all([area(follower), area(leader)]);
	const width = await drawio(follower)
		.locator('.geDiagramContainer')
		.evaluate((el) => el.clientWidth);
	return fits(mine, theirs, width / mine.width);
}

/** Press a name in the bar's list of who is here. */
async function press(page: Page, name: string): Promise<void> {
	const people = await openPeople(page);
	await people.filter({ hasText: name }).getByRole('button').click();
}

/** The editor's own sign of a follow, on a whiteboard. */
function badge(page: Page) {
	return page.locator('.excalidraw .viewport-status-frame__badge');
}

/** The bar's sign of a follow, on slot 9. */
function following(page: Page) {
	return page.locator('header.segl-bar .segl-bar__following');
}

/** What the bar says for a few seconds of a follow the server refused as a loop (T19). */
function refusal(page: Page): Locator {
	return page.locator('header.segl-bar').getByText(/^Can[’']t follow: they follow you$/);
}

/**
 * The one followed presses the follower's name, which would close a loop.
 * The server refuses it: that bar says why for a few seconds, its follow
 * ends at once, and the follow there was stays.
 */
async function closeLoop(
	follower: Page,
	leader: Page,
	sign: (page: Page) => Locator
): Promise<void> {
	await press(leader, 'Tester');

	await expect(refusal(leader)).toBeVisible();
	await expect(sign(leader)).toBeHidden();
	await expect(sign(follower)).toBeVisible();
	// It stays a few seconds, then goes.
	await leader.waitForTimeout(2_000);
	await expect(refusal(leader)).toBeVisible();
	await expect(refusal(leader)).toBeHidden({ timeout: 8_000 });
	await expect(sign(leader)).toBeHidden();
	await expect(sign(follower)).toBeVisible();
}

async function overCanvas(page: Page): Promise<void> {
	const canvas = (await page.locator('.excalidraw canvas.interactive').boundingBox())!;
	await page.mouse.move(canvas.x + 640, canvas.y + 400);
}

/** Zoom in one step, from the menu under the editor's zoom level. */
async function zoomIn(page: Page): Promise<void> {
	const item = page.getByTestId('zoom-menu-zoomIn');
	if (!(await item.isVisible())) await page.getByTestId('zoom-menu-trigger').click();
	await item.click();
}

test.describe('on a whiteboard', () => {
	test('a follower’s view matches the leader’s as the leader scrolls and zooms', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);

		await press(page, 'Bea');
		await expect(badge(page)).toHaveText(/Following\s*Bea/);
		await expect(await openPeople(page)).toContainText(['Beafollowing']);
		await page.keyboard.press('Escape');

		await overCanvas(leader);
		await leader.mouse.wheel(180, 260);
		await zoomIn(leader);
		await zoomIn(leader);
		expect((await boardView(leader)).zoom).toBeGreaterThan(1.1);
		await expect.poll(() => boardFits(page, leader)).toBe('fits');
		await expect(badge(page)).toBeVisible();
	});

	test('the follower scrolls, and the follow ends', async ({ page, person }) => {
		const leader = await person('Bea');
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);
		await press(page, 'Bea');
		await expect(badge(page)).toBeVisible();

		await overCanvas(page);
		await page.mouse.wheel(0, 300);
		await expect(badge(page)).toBeHidden();
		const mine = await settled(page, () => boardView(page));

		await overCanvas(leader);
		await leader.mouse.wheel(0, -500);
		// Give a view time to arrive, were one still sent.
		await leader.waitForTimeout(600);
		expect(await boardView(page)).toEqual(mine);
		await expect(await openPeople(page)).not.toContainText(['Beafollowing']);
	});

	test('each way to look away ends the follow, here and at the server, and the leader’s view does not', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		const tap = await tapSockets(leader);
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);
		// How many the server says follow the leader.
		const followers = () =>
			tap.received.filter((message) => message.type === 'followers').at(-1)?.['count'];
		const ways: Record<string, () => Promise<void>> = {
			scroll: () => page.mouse.wheel(0, 300),
			'zoom with the wheel': async () => {
				await page.keyboard.down('Control');
				await page.mouse.wheel(0, -100);
				await page.keyboard.up('Control');
			},
			'zoom from the menu': () => zoomIn(page),
			'press on the canvas': () => page.mouse.click(640, 460),
			'press with the laser': async () => {
				await page.locator('.App-toolbar__extra-tools-trigger').click();
				await page.getByTestId('toolbar-laser').click();
				await expect(badge(page)).toBeVisible();
				await page.mouse.click(640, 460);
			},
			// The laser is still picked. The editor hands the page no such press.
			'right press with the laser': async () => {
				await page.mouse.click(640, 460, { button: 'right' });
				await page.keyboard.press('Escape');
			},
			'drag on the minimap': async () => {
				await page.getByTestId('button-minimap').click();
				await expect(badge(page)).toBeVisible();
				const map = (await page.locator('.excalidraw .minimap canvas').boundingBox())!;
				// A drag does nothing until the editor has drawn the map.
				await expect(async () => {
					await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
					await page.mouse.down();
					await page.mouse.move(map.x + map.width / 2 + 30, map.y + map.height / 2, { steps: 5 });
					await page.mouse.up();
					await expect(badge(page)).toBeHidden({ timeout: 500 });
				}).toPass({ timeout: 5_000 });
			},
			'the sign’s stop': () => badge(page).getByRole('button').click()
		};

		for (const [way, lookAway] of Object.entries(ways)) {
			await press(page, 'Bea');
			await expect(badge(page), way).toBeVisible();
			await expect.poll(followers, way).toBe(1);
			// The leader moves, and the follower's canvas with it. The follow goes on.
			const before = await boardView(leader);
			await overCanvas(leader);
			await leader.mouse.wheel(0, 120);
			await expect.poll(async () => (await boardView(leader)).scrollY).not.toBe(before.scrollY);
			await expect.poll(() => boardFits(page, leader), way).toBe('fits');
			await expect(badge(page), way).toBeVisible();
			expect(followers(), way).toBe(1);

			await overCanvas(page);
			await lookAway();

			await expect(badge(page), way).toBeHidden();
			await expect.poll(followers, way).toBe(0);
		}
	});

	test('a press with the laser on a frame’s name ends the follow', async ({ page, person }) => {
		const leader = await person('Bea');
		const tap = await tapSockets(leader);
		const followers = () =>
			tap.received.filter((message) => message.type === 'followers').at(-1)?.['count'];
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);
		// The name is an element of its own over the canvas.
		await page.mouse.click(640, 460);
		await page.keyboard.press('f');
		await page.mouse.move(700, 350);
		await page.mouse.down();
		await page.mouse.move(900, 450, { steps: 5 });
		await page.mouse.up();
		const name = page.locator('.excalidraw .frame-name');
		await expect(name).toBeVisible();

		await press(page, 'Bea');
		await page.locator('.App-toolbar__extra-tools-trigger').click();
		await page.getByTestId('toolbar-laser').click();
		await expect(badge(page)).toBeVisible();
		await expect.poll(followers).toBe(1);
		await name.click();
		await expect(badge(page)).toBeHidden();
		await expect.poll(followers).toBe(0);

		// The slot is as it was, for the tests after this one.
		await page.keyboard.press('v');
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Delete');
		await expect(name).toHaveCount(0);
		await expectSaved(page);
	});

	test('pressing the name again, or the editor’s own stop, ends the follow', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);

		await press(page, 'Bea');
		await expect(badge(page)).toBeVisible();
		await press(page, 'Bea');
		await expect(badge(page)).toBeHidden();

		await press(page, 'Bea');
		await expect(badge(page)).toBeVisible();
		await badge(page).getByRole('button').click();
		await expect(badge(page)).toBeHidden();
		await expect(await openPeople(page)).not.toContainText(['Beafollowing']);
	});

	test('the leader leaves, and the follow ends', async ({ page, person }) => {
		const leader = await person('Bea');
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);
		await press(page, 'Bea');
		await expect(badge(page)).toBeVisible();

		await leader.close();

		await expect(badge(page)).toBeHidden();
		await expect(await openPeople(page)).toHaveText(['Testeryou']);
	});

	test('a follow that would close a loop is refused, and the bar says why', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		await joinSlot(page, SLOTS.follow);
		await joinSlot(leader, SLOTS.follow);
		await press(page, 'Bea');
		await expect(badge(page)).toBeVisible();

		await closeLoop(page, leader, badge);
	});
});

test.describe('on slot 9', () => {
	test('a take of the pen starts a follow of the holder, who leads until the watcher looks away', async ({
		page,
		person
	}) => {
		const holder = await person('Bea');
		await openDiagram(page);
		await openDiagram(holder);

		await holder.getByRole('button', { name: 'Take pen' }).click();
		await expect(following(page)).toHaveText(/Following Bea/);

		// The holder scrolls and zooms, and the watcher's view matches.
		await overDiagram(holder);
		await holder.mouse.wheel(120, 240);
		await zoomDiagram(holder, -300);
		await expect.poll(() => frameFits(page, holder)).toBe('fits');

		// The holder turns to a new page of the diagram, and the watcher with them.
		const before = (await area(holder)).page;
		await drawio(holder).locator('.geControlTab[title="Insert page" i]').click();
		await expect.poll(async () => (await area(holder)).page).not.toBe(before);
		await expect.poll(() => frameFits(page, holder)).toBe('fits');

		// The watcher scrolls away and stays away.
		await overDiagram(page);
		await page.mouse.wheel(0, 400);
		await expect(following(page)).toBeHidden();
		const mine = await settled(page, () => area(page));
		await overDiagram(holder);
		await holder.mouse.wheel(0, -300);
		await holder.waitForTimeout(600);
		expect(await area(page)).toEqual(mine);

		// A press of the holder's name follows again.
		await press(page, 'Bea');
		await expect(following(page)).toHaveText(/Following Bea/);
		await expect.poll(() => frameFits(page, holder)).toBe('fits');

		// Giving the pen back ends the follow it started.
		await holder.getByRole('button', { name: 'Give pen back' }).click();
		await expect(following(page)).toBeHidden();
	});

	test('a follower with a smaller window sees all of the leader’s view, to a pixel, at each zoom', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		await openDiagram(page);
		await openDiagram(leader);
		await press(page, 'Bea');
		await expect(following(page)).toHaveText(/Following Bea/);

		// Each needs a scale that is no whole percent.
		await overDiagram(leader);
		for (const [height, step] of [
			[540, -300],
			[660, 600]
		] as const) {
			await page.setViewportSize({ width: 1280, height });
			await zoomDiagram(leader, step);
			await expect.poll(() => frameFits(page, leader)).toBe('fits');
		}
	});

	test('the bar’s stop ends a follow', async ({ page, person }) => {
		const leader = await person('Bea');
		await openDiagram(page);
		await openDiagram(leader);

		await press(page, 'Bea');
		await expect(following(page)).toHaveText(/Following Bea/);
		await following(page).click();
		await expect(following(page)).toBeHidden();
	});

	test('a follow that would close a loop is refused, and the bar says why', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		await openDiagram(page);
		await openDiagram(leader);
		await press(page, 'Bea');
		await expect(following(page)).toHaveText(/Following Bea/);

		await closeLoop(page, leader, following);
	});
});

/** Two browsers on slot 9, the second following the first, on the first page of three or more. */
async function followOnSlot9(follower: Page, leader: Page): Promise<void> {
	await openDiagram(leader);
	await atLeastPages(leader, 3);
	await turnTo(leader, 0);
	// The follower's join loads the whole diagram, on its first page.
	await openDiagram(follower);
	await press(follower, 'Bea');
	await expect(following(follower)).toHaveText(/Following Bea/);
}

test.describe('a follower’s turns to a page on slot 9', () => {
	test('the first turn to each page after a load sends nothing', async ({ page, person }) => {
		const leader = await person('Bea');
		const tap = await tapSockets(page);
		// A window of another size, as two people's often are. drawio writes
		// each page's settings from the frame's view as it shows the page, and
		// they then differ from those the leader wrote.
		await page.setViewportSize({ width: 1180, height: 760 });
		await followOnSlot9(page, leader);
		const joined = tap.sent.length;

		for (const index of [1, 2, 0]) await turnBoth(leader, page, index);

		expect(await sentSince(page, tap, joined)).toEqual([]);

		// Another size again, a whole-diagram load, as after a drift, and the
		// first turns after it.
		await page.setViewportSize({ width: 1240, height: 720 });
		const { reloads } = await diagramCounts(page);
		await repair(page);
		await expectLoads(page, reloads + 1);
		const loaded = tap.sent.length;
		for (const index of [2, 1, 0]) await turnBoth(leader, page, index);

		expect(await sentSince(page, tap, loaded)).toEqual([]);
		// A patch from the leader after the turns. The follower's checksum
		// matches, so its one whole-diagram load is the one the test asked for.
		const theirs = await drawCell(leader);
		await expect.poll(async () => (await cellOf(page, theirs)) !== undefined).toBe(true);
		expect(await diagramCounts(page)).toEqual({ mismatches: 0, reloads: reloads + 1 });
	});

	test('turns after the leader’s patch send nothing, and an edit just after a turn goes', async ({
		page,
		person
	}) => {
		const leader = await person('Bea');
		const tap = await tapSockets(page);
		// A window of another size, as in the test before.
		await page.setViewportSize({ width: 1180, height: 760 });
		await followOnSlot9(page, leader);
		// Before any turn or patch: each later patch's checksum must match.
		const browsers = [page, leader];
		const counts = await Promise.all(browsers.map((browser) => diagramCounts(browser)));
		await turnBoth(leader, page, 1);
		// The leader's patch, on the page both show.
		const theirs = await drawCell(leader);
		await expectSaved(leader);
		await expect.poll(async () => (await cellOf(page, theirs)) !== undefined).toBe(true);
		const patched = tap.sent.length;

		// Away from the page the patch changed, and back to it.
		for (const index of [2, 1, 0, 1]) await turnBoth(leader, page, index);

		expect(await sentSince(page, tap, patched)).toEqual([]);

		// Just after a turn, a setting outside the pages goes as a copy, and a
		// shape as a patch. drawio's Ctrl+Shift+G turns the grid off.
		await turnBoth(leader, page, 2);
		const turned = tap.sent.length;
		const diagram = drawio(page).locator('.geDiagramContainer');
		await diagram.press('Control+Shift+G');
		await expect
			.poll(() => tap.sent.slice(turned).find((message) => message.type === 'copy')?.['xml'])
			.toMatch(/ grid="0"/);
		const mine = await drawCell(page);
		await expect.poll(async () => (await cellOf(leader, mine)) !== undefined).toBe(true);
		expect(tap.sent.slice(turned).map((message) => message.type)).toContain('patch');
		// The grid back on, for the tests after this one.
		const off = tap.sent.length;
		await diagram.press('Control+Shift+G');
		await expect
			.poll(() => tap.sent.slice(off).some((message) => message.type === 'copy'))
			.toBe(true);
		// Every checksum matched, the first patch after a turn's too: neither
		// browser loaded the whole diagram.
		expect(await Promise.all(browsers.map((browser) => diagramCounts(browser)))).toEqual(counts);
	});
});

test.describe('cursors on slot 9', () => {
	/**
	 * How far the frame's one cursor is from where the frame shows this point
	 * of the diagram, in pixels, rounded. It never throws, for `expect.poll`.
	 */
	async function cursorOff(watcher: Page, point: { x: number; y: number }): Promise<number[]> {
		const cursor = drawio(watcher).locator('.segl-cursor');
		const box = await cursor.boundingBox({ timeout: 2_000 }).catch(() => null);
		if (box === null) return [Infinity, Infinity];
		const expected = await onScreen(watcher, point);
		return [Math.round(Math.abs(box.x - expected.x)), Math.round(Math.abs(box.y - expected.y))];
	}

	test('each browser shows the other’s cursor with its name, on the point under the other’s pointer', async ({
		page,
		person
	}) => {
		const other = await person('Bea');
		await openDiagram(page);
		await openDiagram(other);

		// The two look at the diagram at different scales and scrolls: two
		// steps in, around a point off the centre. Under the tests' Windows
		// browser drawio also zooms on a plain wheel, so none follows.
		await zoomDiagram(page, -400);
		await zoomDiagram(page, -400);
		const scaleOf = async (browser: Page) => {
			const width = await drawio(browser)
				.locator('.geDiagramContainer')
				.evaluate((el) => el.clientWidth);
			return width / (await settled(browser, () => area(browser))).width;
		};
		const [mine, theirs] = await Promise.all([scaleOf(page), scaleOf(other)]);
		expect(Math.abs(mine / theirs - 1)).toBeGreaterThan(0.2);

		for (const [mover, watcher, name] of [
			[other, page, 'Bea'],
			[page, other, 'Tester']
		] as const) {
			const place = await overDiagram(mover);
			await mover.mouse.move(place.x - 37, place.y + 23);
			const point = await onDiagram(mover, { x: place.x - 37, y: place.y + 23 });
			const cursor = drawio(watcher).locator('.segl-cursor');
			await expect(cursor).toBeVisible();
			await expect(cursor.locator('.segl-cursor__name')).toHaveText(name);
			const expected = await onScreen(watcher, point);
			await expect
				.poll(async () => {
					const box = (await cursor.boundingBox())!;
					return [
						Math.round(Math.abs(box.x - expected.x)),
						Math.round(Math.abs(box.y - expected.y))
					];
				})
				.toEqual([0, 0]);
		}
	});

	test('a cursor on another page of the diagram does not show, and one who leaves takes theirs', async ({
		page,
		person
	}) => {
		const other = await person('Bea');
		await openDiagram(page);
		await openDiagram(other);
		const cursor = drawio(page).locator('.segl-cursor');

		await overDiagram(other);
		await expect(cursor).toBeVisible();

		// The other adds a page, which drawio turns to in their frame alone.
		const first = (await area(other)).page;
		await drawio(other).locator('.geControlTab[title="Insert page" i]').click();
		await expect.poll(async () => (await area(other)).page).not.toBe(first);
		const place = await overDiagram(other);
		await other.mouse.move(place.x + 15, place.y + 15);
		await expect(cursor).toBeHidden();

		await other.close();
		await expect(cursor).toHaveCount(0);
	});

	test('the cursors stay on their points across a whole-diagram load', async ({ page, person }) => {
		const other = await person('Bea');
		await openDiagram(page);
		await openDiagram(other);
		// One looks two steps in: a load that lost its view would move the cursor it shows.
		await zoomDiagram(page, -400);
		await zoomDiagram(page, -400);
		await settled(page, () => area(page));

		const points = new Map<Page, { x: number; y: number }>();
		for (const mover of [page, other]) {
			const place = await overDiagram(mover);
			await mover.mouse.move(place.x - 37, place.y + 23);
			points.set(mover, await onDiagram(mover, { x: place.x - 37, y: place.y + 23 }));
		}
		const pairs = [
			[page, other],
			[other, page]
		] as const;
		for (const [watcher, mover] of pairs) {
			await expect.poll(() => cursorOff(watcher, points.get(mover)!)).toEqual([0, 0]);
		}
		const [mine, theirs] = await Promise.all([diagramCounts(page), diagramCounts(other)]);

		await Promise.all([repair(page), repair(other)]);

		await expectLoads(page, mine.reloads + 1);
		await expectLoads(other, theirs.reloads + 1);
		for (const [watcher, mover] of pairs) {
			await expect(drawio(watcher).locator('.segl-cursor')).toBeVisible();
			await expect.poll(() => cursorOff(watcher, points.get(mover)!)).toEqual([0, 0]);
		}
	});
});
