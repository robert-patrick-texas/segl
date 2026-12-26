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
 * Typing in a text on a whiteboard while another person changes that text
 * (S-002). The pinned editor takes the other person's copy, and writes the
 * typist's words over it. The canvas adapter keeps the text where the other
 * deleted it, or dragged it past the bound of the canvas (`makeEditor` in
 * `src/canvas/editor.ts`).
 */
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { drag, lookAt, onPage, scene, type Element } from './network.ts';
import { expectLive, joinSlot, SLOTS, socketSwitch, test } from './pages.ts';

const SLOT = SLOTS.importing;

type Stored = Element & { isDeleted: boolean };

/** The text `one`, with its left side at `x`. */
const textAt = (x: number) => ({
	id: `text-${randomUUID()}`,
	type: 'text',
	text: 'one',
	originalText: 'one',
	version: 1,
	versionNonce: 1,
	index: 'a1',
	isDeleted: false,
	x,
	y: 300,
	width: 40,
	height: 25,
	fontSize: 20,
	fontFamily: 5,
	lineHeight: 1.25,
	strokeColor: '#1e1e1e'
});

/** A box with this text as its label. */
const boxed = (id: string, label: ReturnType<typeof textAt>) => [
	{
		id,
		type: 'rectangle',
		version: 1,
		versionNonce: 1,
		index: 'a0',
		isDeleted: false,
		x: 500,
		y: 270,
		width: 180,
		height: 85,
		strokeColor: '#1e1e1e',
		boundElements: [{ type: 'text', id: label.id }]
	},
	{ ...label, containerId: id, textAlign: 'center', verticalAlign: 'middle' }
];

/** Replace the slot's scene with these. */
async function put(request: APIRequestContext, elements: object[]): Promise<void> {
	const data = { type: 'excalidraw', version: 2, elements, files: {} };
	expect((await request.post(`api/v1/slots/${SLOT}/import`, { data })).status()).toBe(200);
}

/** Replace the slot's scene with one text. Return its id. */
async function putText(request: APIRequestContext, x: number): Promise<string> {
	const text = textAt(x);
	await put(request, [text]);
	return text.id;
}

/** The server's copy of the element. */
async function stored(request: APIRequestContext, id: string): Promise<Stored | undefined> {
	const reply = await (await request.get(`api/v1/slots/${SLOT}/scene`)).json();
	return (reply as { scene: { elements: Stored[] } }).scene.elements.find((each) => each.id === id);
}

/** The page's copy, or undefined when its canvas shows none. */
async function shown(page: Page, id: string): Promise<Element | undefined> {
	return (await scene(page)).find((each) => each.id === id);
}

/** Open the text with a double click, with the caret at its end. */
async function open(page: Page, id: string): Promise<void> {
	const { x, y } = (await shown(page, id))!;
	const at = await onPage(page, x + 10, y + 12);
	await page.mouse.dblclick(at.x, at.y);
	await expect(page.locator('textarea.excalidraw-wysiwyg')).toBeFocused();
	await page.keyboard.press('Control+End');
}

/** Select the text with a click. */
async function pick(page: Page, id: string): Promise<void> {
	const { x, y } = (await shown(page, id))!;
	const at = await onPage(page, x + 10, y + 12);
	await page.mouse.click(at.x, at.y);
}

for (const [does, change, changed] of [
	[
		'moves',
		async (page: Page, id: string) => drag(page, (await shown(page, id))!, 120, 90),
		{ x: 620, y: 390 }
	],
	[
		'colors',
		async (page: Page, id: string) => {
			await pick(page, id);
			await page.getByTestId('color-top-pick-#e03131').click();
		},
		{ strokeColor: '#e03131' }
	],
	[
		'sizes',
		async (page: Page, id: string) => {
			await pick(page, id);
			await page.getByTestId('fontSize-large').click({ force: true });
		},
		{ fontSize: 28 }
	]
] as const) {
	test(`a person goes on typing in a text while another ${does} it, and both edits stay`, async ({
		page,
		person,
		request
	}) => {
		const id = await putText(request, 500);
		const other = await person('Bea');
		for (const browser of [page, other]) await joinSlot(browser, SLOT);

		await open(page, id);
		await page.keyboard.type(' two');
		await expect.poll(() => shown(other, id)).toMatchObject({ originalText: 'one two' });
		await change(other, id);
		await expect.poll(() => stored(request, id)).toMatchObject(changed);
		await page.keyboard.type(' three');
		await page.keyboard.press('Escape');

		const both = { originalText: 'one two three', ...changed };
		await expect.poll(() => stored(request, id)).toMatchObject(both);
		for (const browser of [page, other]) {
			await expect.poll(() => shown(browser, id)).toMatchObject(both);
		}
	});
}

test('a text dragged past the bound while a person types in it goes back to where they opened it', async ({
	page,
	person,
	request
}) => {
	const start = 999_700;
	const id = await putText(request, start);
	const other = await person('Bea');
	for (const browser of [page, other]) {
		await joinSlot(browser, SLOT);
		await lookAt(browser, start, 300);
	}

	await open(page, id);
	await page.keyboard.type(' two');
	await expect.poll(() => shown(other, id)).toMatchObject({ originalText: 'one two' });
	// First to the edge, where every canvas still shows it. The words typed
	// after the drag would not fit there.
	const at = await onPage(other, start + 10, 312);
	await other.mouse.move(at.x, at.y);
	await other.mouse.down();
	await other.mouse.move(at.x + 210, at.y, { steps: 5 });
	await expect.poll(() => stored(request, id)).toMatchObject({ x: start + 210 });
	await other.mouse.move(at.x + 400, at.y, { steps: 5 });
	await other.mouse.up();
	await expect.poll(() => stored(request, id)).toMatchObject({ x: start + 400 });
	await page.keyboard.type(' three four five');
	await page.keyboard.press('Escape');

	const back = { originalText: 'one two three four five', x: start };
	await expect.poll(() => stored(request, id)).toMatchObject(back);
	for (const browser of [page, other]) {
		await expect.poll(() => shown(browser, id)).toMatchObject(back);
	}
});

test('a text that another person deletes stays for the one who types in it', async ({
	page,
	person,
	request
}) => {
	const id = await putText(request, 500);
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, SLOT);
	const remove = async () => {
		await other.keyboard.press('Delete');
		await expect.poll(async () => (await stored(request, id))?.isDeleted).toBe(true);
	};

	await open(page, id);
	await page.keyboard.type(' two');
	await expect.poll(() => shown(other, id)).toMatchObject({ originalText: 'one two' });
	// The drag leaves it selected. It stays where that put it.
	await drag(other, (await shown(other, id))!, 120, 90);
	await expect.poll(() => shown(page, id)).toMatchObject({ x: 620, y: 390 });
	await remove();
	await page.keyboard.type(' three');
	await page.keyboard.press('Escape');
	const kept = { originalText: 'one two three', isDeleted: false, x: 620, y: 390 };
	await expect.poll(() => stored(request, id)).toMatchObject(kept);
	for (const browser of [page, other]) {
		await expect.poll(() => shown(browser, id)).toMatchObject(kept);
	}

	// Left as it was, it goes.
	await open(page, id);
	await pick(other, id);
	await remove();
	expect(await shown(page, id)).toBeDefined();
	await page.keyboard.press('Escape');
	await expect.poll(() => shown(page, id)).toBeUndefined();
	expect(await stored(request, id)).toMatchObject({ isDeleted: true });
});

test('a box that another person deletes is gone when the one in its label erases the words', async ({
	page,
	person,
	request
}) => {
	const [box, label] = [`box-${randomUUID()}`, textAt(570)];
	await put(request, boxed(box, label));
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, SLOT);

	await open(page, label.id);
	await page.keyboard.type(' two');
	await expect.poll(() => shown(other, label.id)).toMatchObject({ originalText: 'one two' });
	await pick(other, box);
	await other.keyboard.press('Delete');
	await expect.poll(async () => (await stored(request, box))?.isDeleted).toBe(true);
	await page.keyboard.press('Control+a');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Escape');

	for (const id of [box, label.id]) {
		for (const browser of [page, other]) {
			await expect.poll(() => shown(browser, id)).toBeUndefined();
		}
		await expect.poll(async () => (await stored(request, id))?.isDeleted).toBe(true);
	}
	// It stays gone, for the person who opens the slot later too.
	const third = await person('Cy');
	await joinSlot(third, SLOT);
	for (const browser of [page, other, third]) {
		expect(await shown(browser, box)).toBeUndefined();
		expect(await shown(browser, label.id)).toBeUndefined();
	}

	// The one who erased the words can undo it. To the editor, all that a person
	// does from opening a text to leaving it is one step.
	await page.keyboard.press('Control+z');
	for (const browser of [page, other, third]) {
		await expect.poll(() => shown(browser, box)).toBeDefined();
		await expect
			.poll(() => shown(browser, label.id))
			.toMatchObject({ originalText: 'one', containerId: box });
	}
});

test('a box that one person colored with no network stays on their page when another deletes it', async ({
	page,
	person,
	request
}) => {
	const [box, label] = [`box-${randomUUID()}`, textAt(570)];
	await put(request, boxed(box, label));
	const network = await socketSwitch(page);
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, SLOT);

	// Each color is a version of the box. The label stays as it was.
	await network.kill();
	await pick(page, box);
	const colors = ['#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99'];
	for (const color of [...colors, ...colors]) {
		await page.getByTestId(`color-top-pick-${color}`).click();
	}
	await open(page, label.id);
	// The move makes this copy of the label newer than the one on the first page.
	await pick(other, box);
	await other.keyboard.press('ArrowRight');
	await other.keyboard.press('Delete');
	await expect.poll(async () => (await stored(request, label.id))?.isDeleted).toBe(true);

	network.restore();
	await expectLive(page);
	const kept = { backgroundColor: '#ffec99', isDeleted: false };
	await expect.poll(() => stored(request, box)).toMatchObject(kept);
	await page.keyboard.press('Escape');
	for (const browser of [page, other]) {
		await expect.poll(() => shown(browser, label.id)).toBeUndefined();
		await expect.poll(() => shown(browser, box)).toMatchObject(kept);
	}
});
