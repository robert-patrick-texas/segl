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
 * A board from before the editor moved (D2-025). `board-0.18.1.excalidraw`
 * was drawn with a mouse and a keyboard on segl 0.18.0, which has Excalidraw
 * 0.18.1, and exported from the editor's menu. It holds tied arrows of each
 * kind, labels, a frame, an image, a web page, two network objects with a link
 * between them, and a group. It stays as that editor wrote it.
 *
 * That editor writes an arrow's tie as `focus` and `gap`. This one writes
 * `mode` and `fixedPoint`, and works them out as it reads the arrow.
 */
import { readFileSync } from 'node:fs';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { onPage } from './network.ts';
import {
	expectPainted,
	expectSaved,
	joinSlot,
	openHistory,
	restoreRow,
	sceneDocument,
	SLOTS,
	test,
	type SceneElement
} from './pages.ts';

type Point = [number, number];

interface Tie {
	elementId: string;
	mode?: string;
	fixedPoint?: number[];
}

interface Drawn extends SceneElement {
	width: number;
	height: number;
	points?: Point[];
	boundElements: { id: string; type: string }[] | null;
	startBinding?: Tie | null;
	endBinding?: Tie | null;
}

const BOARD = JSON.parse(
	readFileSync(new URL('board-0.18.1.excalidraw', import.meta.url), 'utf8')
) as { elements: Drawn[] };
const EMPTY = { type: 'excalidraw', version: 2, elements: [], files: {} };
/** Put a document in place of the slot's scene. */
async function put(request: APIRequestContext, data: object): Promise<void> {
	const answer = await request.post(`api/v1/slots/${SLOTS.importing}/import`, { data });
	expect(answer.status(), await answer.text()).toBe(200);
}
/** The page of the board's web embed. No test reaches a real site. */
const serveSite = (page: Page) =>
	page.route('https://wiki.example.com/**', (route) => route.fulfill({ body: 'wiki' }));

/** What of an element this editor may not change as it reads it. */
const KEPT = [
	...['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'points'],
	...['groupIds', 'frameId', 'containerId', 'text', 'originalText', 'fontSize', 'fontFamily'],
	...['strokeColor', 'strokeWidth', 'strokeStyle', 'roundness', 'elbowed', 'link', 'fileId'],
	...['startArrowhead', 'endArrowhead', 'customData', 'name']
] as const;

const kept = (element: Drawn) =>
	Object.fromEntries(
		KEPT.map((field) => [field, (element as unknown as Record<string, unknown>)[field]])
	);
/** The arrows and label a shape names, in no order. A shape with none has null or an empty list. */
const bound = (element: Drawn) => (element.boundElements ?? []).map(({ id }) => id).sort();

/** By id: the editor moves a device's label to the place after its card. */
const inOrder = (elements: readonly Drawn[]) => elements.toSorted((a, b) => (a.id < b.id ? -1 : 1));
const ARROWS = inOrder(BOARD.elements).filter((element) => element.type === 'arrow');

const canvas = async (page: Page) => inOrder((await sceneDocument(page)).elements as Drawn[]);
const drawn = async (page: Page, id: string) =>
	(await canvas(page)).find((element) => element.id === id)!;

/** Expect the whole board on the canvas, each element as it was drawn and each tie in place. */
async function expectWhole(page: Page): Promise<void> {
	await expect
		.poll(async () => (await canvas(page)).map((element) => element.id))
		.toEqual(inOrder(BOARD.elements).map((element) => element.id));
	const now = await canvas(page);
	expect(now.map(kept)).toEqual(inOrder(BOARD.elements).map(kept));
	expect(now.map(bound)).toEqual(inOrder(BOARD.elements).map(bound));
	const arrows = now.filter((element) => element.type === 'arrow');
	for (const [n, { startBinding, endBinding }] of ARROWS.entries()) {
		for (const [tie, was] of [
			[arrows[n]!.startBinding, startBinding],
			[arrows[n]!.endBinding, endBinding]
		] as const) {
			expect(tie).toMatchObject({
				elementId: was!.elementId,
				mode: expect.stringMatching(/^(inside|orbit)$/),
				fixedPoint: [expect.any(Number), expect.any(Number)]
			});
		}
	}
	const image = BOARD.elements.find((element) => element.type === 'image')!;
	await expectPainted(page, image.id, [150, 0, 255]);
	await expect(page.locator('iframe.excalidraw__embeddable')).toHaveAttribute(
		'src',
		'https://wiki.example.com/'
	);
}

/** Where an arrow's two ends are. */
function ends({ x, y, points }: Drawn): { start: Point; end: Point } {
	const [dx, dy] = points?.at(-1) ?? [0, 0];
	return { start: [x, y], end: [x + dx, y + dy] };
}

const ties = ({ startBinding, endBinding }: Drawn) => [startBinding, endBinding];

/** Move the shape at the end of each arrow, and expect that end to go with it and the other to stay. */
async function expectFollowed(page: Page): Promise<void> {
	for (const { id, endBinding } of ARROWS) {
		const shape = await drawn(page, endBinding!.elementId);
		const before = ends(await drawn(page, id));
		await page.keyboard.press('Escape');
		// On its top edge: a shape with no fill is taken by its line.
		const at = await onPage(page, shape.x + shape.width / 2, shape.y + 1);
		await page.mouse.click(at.x, at.y);
		for (let n = 0; n < 4; n += 1) await page.keyboard.press('Shift+ArrowDown');
		await expect.poll(async () => (await drawn(page, shape.id)).y).toBe(shape.y + 20);
		const after = ends(await drawn(page, id));
		const near = ([x, y]: Point) => [expect.closeTo(x, 0), expect.closeTo(y, 0)];
		expect(after.start, `the start of the arrow to a ${shape.type}`).toEqual(near(before.start));
		const [x, y] = before.end;
		expect(after.end, `the end of the arrow to a ${shape.type}`).toEqual(near([x, y + 20]));
	}
}

// The import tests share the slot, and one of them counts its files.
test.afterEach(({ request }) => put(request, EMPTY));

test('a board drawn on Excalidraw 0.18.1 loads with every element and tie, and its arrows follow', async ({
	page,
	request
}) => {
	const slot = SLOTS.importing;
	await serveSite(page);
	await put(request, BOARD);
	await joinSlot(page, slot);

	await expectWhole(page);
	// Reading a tie is no edit: the server still has each arrow as it was drawn.
	const stored = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		scene: { elements: Drawn[] };
	};
	const arrows = stored.scene.elements.filter((element) => element.type === 'arrow');
	expect(inOrder(arrows)).toEqual(ARROWS);

	await expectFollowed(page);
	await expectSaved(page);
	// A browser that opens the slot now has the arrows where this one left them.
	const left = (await canvas(page)).filter((element) => element.type === 'arrow');
	await page.reload();
	await joinSlot(page, slot);
	const again = (await canvas(page)).filter((element) => element.type === 'arrow');
	expect(again.map(ends)).toEqual(left.map(ends));
	expect(again.map(ties)).toEqual(left.map(ties));
});

test('a board drawn on Excalidraw 0.18.1 comes back whole from History', async ({
	page,
	person,
	request
}) => {
	const slot = SLOTS.importing;
	const other = await person('Bea');
	await put(request, BOARD);
	const { revisions } = (await (await request.get(`api/v1/slots/${slot}/revisions`)).json()) as {
		revisions: { revision: number }[];
	};
	await put(request, EMPTY);
	for (const browser of [page, other]) {
		await serveSite(browser);
		await joinSlot(browser, slot);
		expect(await canvas(browser)).toEqual([]);
	}

	const rows = await openHistory(page);
	await restoreRow(rows.and(page.locator(`[data-revision="${revisions[0]!.revision}"]`)));
	for (const browser of [page, other]) await expectWhole(browser);
	await page.keyboard.press('Escape');
	await expectFollowed(page);
	// The other browser's arrows went along.
	const left = (await canvas(page)).map(ends);
	await expect.poll(async () => (await canvas(other)).map(ends)).toEqual(left);
});
