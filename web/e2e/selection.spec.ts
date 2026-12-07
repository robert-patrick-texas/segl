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
 * The others' selections on a whiteboard (S-023, docs/TEST-PLAN.md T-031).
 * One browser selects two shapes. The other's editor holds them as that
 * person's `selectedElementIds` (`window.SEGL_CANVAS.peers()`), and draws
 * their outline: dashed, in the color the editor gives that person's
 * connection id, the cursor's. segl sets no color. With three browsers
 * (T21), each outlines the two others' selections, in two colors. A viewer
 * is in `access.spec.ts`. Slot 9's selections are in `diagram.spec.ts`, and
 * with three people in `selection-diagram.spec.ts`.
 *
 * The outline is pixels on the editor's interactive canvas, which holds the
 * selections and the cursors but not the shapes: the static canvas has those.
 * Each test draws on the drawing slot in a region of its own, far from the
 * middle where the other tests draw, so its shapes have nothing near them.
 */
import { expect, type Page } from '@playwright/test';
import { lookAt, onPage, scene, type Element } from './network.ts';
import {
	canvasPeers,
	elementIds,
	expectLive,
	joinSlot,
	SLOTS,
	tapSockets,
	test,
	type CanvasPeer,
	type Rgb,
	type SocketTap
} from './pages.ts';
import { arrive, editorColor, type Person } from './selection-people.ts';

const SLOT = SLOTS.drawing;
const PROJECTS = ['direct', 'root', 'board'];

/**
 * A region of the canvas for one test, in one project and one repeat, far
 * from the middle and from the others: no shape of another run is near.
 */
function region(n: number): { x: number; y: number } {
	const { project, repeatEachIndex } = test.info();
	const lane = PROJECTS.indexOf(project.name) * 20 + repeatEachIndex;
	return { x: 4000 + n * 1500, y: 4000 + lane * 600 };
}

/** The editor's peers, with what each has selected (T20). */
interface SelectingPeer extends CanvasPeer {
	selectedElementIds: string[];
}

async function peersOf(page: Page): Promise<SelectingPeer[]> {
	return (await canvasPeers(page)) as SelectingPeer[];
}

/**
 * The ids a page's editor holds as this connection's selection, in order,
 * or null while the connection is not among its peers. Never throws, for
 * `expect.poll`.
 */
async function selectedBy(page: Page, connectionId: string): Promise<string[] | string | null> {
	const peer = (await peersOf(page)).find((each) => each.id === connectionId);
	if (peer === undefined) return null;
	if (!Array.isArray(peer.selectedElementIds)) return 'no selectedElementIds in peers()';
	return [...peer.selectedElementIds].sort();
}

/** The connection id of the newest `welcome` a tapped page had. */
function welcomeId(tap: SocketTap): string | null {
	const welcome = tap.received.filter((message) => message.type === 'welcome').at(-1);
	return (welcome?.['connectionId'] as string | undefined) ?? null;
}

/** The ids of the newest `selection` a tapped page sent, in order, or null for none. */
function lastSent(tap: SocketTap): string[] | null | undefined {
	const message = tap.sent.filter((each) => each.type === 'selection').at(-1);
	if (message === undefined) return undefined;
	const selection = message['selection'] as { elementIds: string[] } | null;
	return selection === null ? null : [...selection.elementIds].sort();
}

/** Draw a rectangle of 80 by 50 with its top left at this point of the scene. */
async function drawAt(page: Page, x: number, y: number): Promise<Element> {
	const before = new Set(await elementIds(page));
	await page.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
	const from = await onPage(page, x, y);
	const to = await onPage(page, x + 80, y + 50);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y, { steps: 5 });
	await page.mouse.up();
	const drawn = (await scene(page)).filter(
		(element) =>
			!before.has(element.id) &&
			element.type === 'rectangle' &&
			Math.abs(element.x - x) < 2 &&
			Math.abs(element.y - y) < 2
	);
	expect(drawn, 'the rectangle this page just drew').toHaveLength(1);
	return drawn[0]!;
}

/** Select what lies in a box of the scene, by a drag from one corner to the other. */
async function selectBox(
	page: Page,
	from: { x: number; y: number },
	to: { x: number; y: number }
): Promise<void> {
	const start = await onPage(page, from.x, from.y);
	const end = await onPage(page, to.x, to.y);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(end.x, end.y, { steps: 6 });
	await page.mouse.up();
}

/** Put the pointer on a point of the scene. */
async function pointAt(page: Page, x: number, y: number): Promise<void> {
	const at = await onPage(page, x, y);
	await page.mouse.move(at.x, at.y);
}

/**
 * Where the two shapes of a test go, the box that selects them, and a place
 * with nothing on it, far enough below that a cursor there is not near them.
 */
function layout(at: { x: number; y: number }) {
	return {
		first: { x: at.x, y: at.y },
		second: { x: at.x + 200, y: at.y },
		middle: { x: at.x + 140, y: at.y + 25 },
		box: [
			{ x: at.x - 40, y: at.y - 40 },
			{ x: at.x + 320, y: at.y + 90 }
		] as const,
		empty: { x: at.x + 140, y: at.y + 250 }
	};
}

/** What a page's interactive canvas paints around one element. */
interface Paint {
	/** Pixels more than a quarter opaque, in a band 12 pixels round the element. */
	painted: number;
	/** Of those, the ones in the color asked about. */
	inColor: number;
	/** How many runs of paint lie along the line just above the element: its dashes. */
	dashes: number;
}

/**
 * Read what a page's interactive canvas paints around an element. The
 * editor draws another person's selection as a dashed line 4 pixels outside
 * the element's box, 1 pixel wide, 8 on and 4 off (`renderSelectionBorder`).
 * The canvas is not zoomed in these tests, so a scene unit is a pixel.
 */
async function paintRound(page: Page, element: Element, color: Rgb): Promise<Paint> {
	const view = JSON.parse(await page.evaluate(() => window.SEGL_CANVAS!.view())) as {
		scrollX: number;
		scrollY: number;
		zoom: number;
	};
	const box = {
		left: (element.x + view.scrollX) * view.zoom,
		top: (element.y + view.scrollY) * view.zoom,
		right: (element.x + element.width + view.scrollX) * view.zoom,
		bottom: (element.y + element.height + view.scrollY) * view.zoom
	};
	return page.evaluate(
		([{ left, top, right, bottom }, [red, green, blue]]) => {
			const canvas = document.querySelector<HTMLCanvasElement>('.excalidraw canvas.interactive')!;
			const scale = canvas.width / canvas.getBoundingClientRect().width;
			const margin = 12;
			const x0 = Math.floor((left - margin) * scale);
			const y0 = Math.floor((top - margin) * scale);
			const width = Math.ceil((right - left + 2 * margin) * scale);
			const height = Math.ceil((bottom - top + 2 * margin) * scale);
			const { data } = canvas.getContext('2d')!.getImageData(x0, y0, width, height);
			const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3]!;
			let painted = 0;
			let inColor = 0;
			for (let index = 0; index < data.length; index += 4) {
				if (data[index + 3]! < 64) continue;
				painted += 1;
				const near =
					Math.abs(data[index]! - red) <= 8 &&
					Math.abs(data[index + 1]! - green) <= 8 &&
					Math.abs(data[index + 2]! - blue) <= 8;
				if (near) inColor += 1;
			}
			// The line above the element, 4 pixels out: a row or two, as it falls.
			const row = Math.round((top - 4) * scale) - y0;
			let dashes = 0;
			let inDash = false;
			for (let x = Math.round((margin - 4) * scale); x < width - (margin - 4) * scale; x += 1) {
				let most = 0;
				for (let y = Math.max(row - 1, 0); y <= Math.min(row + 1, height - 1); y += 1) {
					most = Math.max(most, alpha(x, y));
				}
				const on = most >= 64;
				if (on && !inDash) dashes += 1;
				inDash = on;
			}
			return { painted, inColor, dashes };
		},
		[box, color] as const
	);
}

/**
 * Say how an element is outlined on a page: `dashed, in their color`, or
 * `nothing`, or the numbers when it is neither. Never throws, for `expect.poll`.
 */
async function outline(page: Page, element: Element, color: Rgb): Promise<string> {
	try {
		const paint = await paintRound(page, element, color);
		if (paint.painted === 0) return 'nothing';
		const outlined =
			paint.painted >= 100 && paint.inColor >= paint.painted * 0.9 && paint.dashes >= 4;
		return outlined ? 'dashed, in their color' : JSON.stringify(paint);
	} catch (error) {
		return String(error);
	}
}

/** Wait until a page outlines each element, or none, for a connection's selection. */
async function expectOutlined(
	page: Page,
	elements: readonly Element[],
	color: Rgb,
	shown: 'dashed, in their color' | 'nothing'
): Promise<void> {
	for (const element of elements) {
		await expect
			.poll(() => outline(page, element, color), { message: `the outline of ${element.id}` })
			.toBe(shown);
	}
}

test('one browser selects two shapes, and the other outlines them in its color until it selects nothing', async ({
	page,
	person
}) => {
	// T-031.
	const place = layout(region(0));
	const tap = await tapSockets(page);
	const other = await person('Bea');
	await joinSlot(page, SLOT);
	await joinSlot(other, SLOT);
	for (const browser of [page, other]) await lookAt(browser, place.middle.x, place.middle.y);
	const first = await drawAt(page, place.first.x, place.first.y);
	const second = await drawAt(page, place.second.x, place.second.y);
	const both = [first.id, second.id].sort();
	const me = welcomeId(tap)!;
	const color = editorColor(me);

	await selectBox(page, ...place.box);
	// Both pointers away from the shapes: a cursor is drawn in the same color.
	await pointAt(page, place.empty.x, place.empty.y);
	await pointAt(other, place.empty.x - 400, place.empty.y);

	await expect.poll(() => selectedBy(other, me)).toEqual(both);
	await expectOutlined(other, [first, second], color, 'dashed, in their color');
	expect(lastSent(tap)).toEqual(both);

	// It selects nothing: a click where nothing is.
	const empty = await onPage(page, place.empty.x, place.empty.y);
	await page.mouse.click(empty.x, empty.y);

	await expect.poll(() => selectedBy(other, me)).toEqual([]);
	await expectOutlined(other, [first, second], color, 'nothing');
	expect(lastSent(tap)).toBeNull();
});

test('a browser that comes later sees a selection already made, again after a reconnect, and not once its browser leaves', async ({
	page,
	person
}) => {
	// T-031.
	const place = layout(region(1));
	const tap = await tapSockets(page);
	await joinSlot(page, SLOT);
	await lookAt(page, place.middle.x, place.middle.y);
	const first = await drawAt(page, place.first.x, place.first.y);
	const second = await drawAt(page, place.second.x, place.second.y);
	const both = [first.id, second.id].sort();
	await selectBox(page, ...place.box);
	await pointAt(page, place.empty.x, place.empty.y);
	// The server has the selection before the other browser comes.
	await expect.poll(() => lastSent(tap)).toEqual(both);
	const me = welcomeId(tap)!;

	const other = await person('Bea');
	await joinSlot(other, SLOT);
	await lookAt(other, place.middle.x, place.middle.y);
	await pointAt(other, place.empty.x - 400, place.empty.y);
	await expect.poll(() => selectedBy(other, me)).toEqual(both);
	await expectOutlined(other, [first, second], editorColor(me), 'dashed, in their color');

	// The socket drops: the selection goes with the connection. The page
	// comes back as a new connection, and sends its selection again.
	await tap.kill();
	await expect.poll(() => selectedBy(other, me)).toBeNull();
	await expectOutlined(other, [first, second], editorColor(me), 'nothing');
	tap.restore();
	await expectLive(page);
	await expect.poll(() => welcomeId(tap)).not.toBe(me);
	const again = welcomeId(tap)!;
	await expect.poll(() => selectedBy(other, again)).toEqual(both);
	await expectOutlined(other, [first, second], editorColor(again), 'dashed, in their color');

	// It leaves, and its selection with it.
	await page.close();
	await expect.poll(() => selectedBy(other, again)).toBeNull();
	await expectOutlined(other, [first, second], editorColor(again), 'nothing');
});

test('three browsers: each outlines the two others’ selections in their colors, a later one sees each, and a change or a departure changes only that one', async ({
	person
}) => {
	// T-031, with three people (T21).
	const at = region(2);
	const middle = { x: at.x + 340, y: at.y + 25 };
	const open = async (page: Page) => {
		await joinSlot(page, SLOT);
		await lookAt(page, middle.x, middle.y);
	};
	const ada = await arrive(person, 'Ada', open, []);
	// Four shapes in a row, with 120 between each two.
	const shapes: Element[] = [];
	for (let n = 0; n < 4; n += 1) shapes.push(await drawAt(ada.page, at.x + n * 200, at.y));
	const [first, second, third, fourth] = shapes as [Element, Element, Element, Element];
	const bea = await arrive(person, 'Bea', open, [ada]);
	// Each person selects one shape, by a box round it alone, and then puts
	// the pointer below the shapes, at a place of their own: a cursor is
	// drawn in the same color as a selection.
	const select = async (who: Person, shape: Element, place: number) => {
		await selectBox(
			who.page,
			{ x: shape.x - 40, y: shape.y - 40 },
			{ x: shape.x + 120, y: shape.y + 90 }
		);
		await pointAt(who.page, at.x + place * 300, at.y + 250);
	};
	/** Wait until a page holds a person's selection as this shape, and outlines it in their color. */
	const expectSees = async (viewer: Person, who: Person, shape: Element) => {
		await expect.poll(() => selectedBy(viewer.page, who.id)).toEqual([shape.id]);
		await expectOutlined(viewer.page, [shape], who.color, 'dashed, in their color');
	};
	await select(ada, first, 0);
	await select(bea, second, 1);
	// The server has both before the third browser comes.
	await expectSees(bea, ada, first);
	await expectSees(ada, bea, second);

	// A browser that comes later sees each selection already made, in two colors.
	const cy = await arrive(person, 'Cy', open, [ada, bea]);
	await expectSees(cy, ada, first);
	await expectSees(cy, bea, second);

	// With the third's selection too, each outlines the two others', and not its own.
	await select(cy, third, 2);
	const selected = new Map([
		[ada, first],
		[bea, second],
		[cy, third]
	]);
	for (const [viewer, own] of selected) {
		for (const [who, shape] of selected) {
			if (who !== viewer) await expectSees(viewer, who, shape);
		}
		// Its own is not among the others', and has no outline in its own color.
		expect(await selectedBy(viewer.page, viewer.id), `${viewer.name}'s own`).toBeNull();
		const paint = await paintRound(viewer.page, own, viewer.color);
		expect(paint.inColor, `${viewer.name}'s own color`).toBe(0);
	}

	// Bea selects another shape: her outline moves to it, and the others' stay.
	await select(bea, fourth, 1);
	for (const viewer of [ada, cy]) {
		await expectSees(viewer, bea, fourth);
		await expectOutlined(viewer.page, [second], bea.color, 'nothing');
	}
	await expectSees(ada, cy, third);
	await expectSees(cy, ada, first);

	// Bea leaves: her outline goes, and the others' stay.
	await bea.page.close();
	for (const viewer of [ada, cy]) {
		await expect.poll(() => selectedBy(viewer.page, bea.id)).toBeNull();
		await expectOutlined(viewer.page, [fourth], bea.color, 'nothing');
	}
	await expectSees(ada, cy, third);
	await expectSees(cy, ada, first);
});
