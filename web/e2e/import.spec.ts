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
 * JSON export and import (S-011, docs/TEST-PLAN.md T-009): the editor's own
 * export writes a file, an empty document clears the slot, and the file
 * brings the drawing back for every browser on the slot, with its image.
 *
 * `tests/test_import.py` holds the route, what it refuses, the edit gate, the
 * limits, and an import across a kill of the server.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
	canvasImages,
	chooseImport,
	collabUrl,
	confirmImport,
	connectionStatus,
	drawRectangle,
	dropFile,
	dropImage,
	elementIds,
	elementOf,
	expectLive,
	expectPainted,
	expectSaved,
	exportScene,
	importControl,
	joinSlot,
	mountOf,
	openHistory,
	openSlot,
	png,
	sceneDocument,
	slotEpoch,
	SLOTS,
	tapSockets,
	test,
	withoutFilePickers,
	type Rgb,
	type SceneElement,
	type TestFile
} from './pages.ts';
import { onPage } from './network.ts';
import { drawEmbed } from './web-embed.ts';

/** Each project's image is another color, so another file. */
const COLORS: Record<string, Rgb> = {
	direct: [150, 0, 255],
	root: [0, 120, 90],
	board: [220, 60, 0]
};

/** The colors of the images that only a file holds: never placed on any canvas. */
const UNSEEN: Record<string, Rgb> = {
	direct: [90, 200, 30],
	root: [200, 30, 90],
	board: [30, 90, 200]
};

interface Revision {
	revision: number;
	epoch: number;
	authorLabel: string;
}

interface ExportedDocument {
	type: string;
	version: number;
	source: string;
	elements: SceneElement[];
	files: Record<string, { mimeType: string; dataURL: string }>;
}

async function revisions(request: APIRequestContext, slot: number): Promise<Revision[]> {
	const response = await request.get(`api/v1/slots/${slot}/revisions`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { revisions: Revision[] }).revisions;
}

/** A scene document with no elements, as the editor exports an empty canvas. */
const EMPTY: TestFile = {
	name: 'empty.excalidraw',
	text: JSON.stringify(
		{ type: 'excalidraw', version: 2, source: 'segl', elements: [], appState: {}, files: {} },
		null,
		2
	)
};

/** A scene file with the canvas's elements under new ids, moved down and to the right. */
async function copyOfScene(
	page: Parameters<typeof sceneDocument>[0],
	name: string
): Promise<{ file: TestFile; ids: string[] }> {
	const scene = await sceneDocument(page);
	const elements = scene.elements
		.filter((element) => element.type === 'rectangle')
		.map((element, index) => ({
			...element,
			id: `copy-${index}-${element.id}`,
			x: element.x + 30,
			y: element.y + 30
		}));
	expect(elements.length).toBeGreaterThan(0);
	return {
		file: { name, text: JSON.stringify({ ...scene, elements, files: {} }) },
		ids: elements.map((element) => element.id)
	};
}

test('a drawing is exported, the slot is cleared, and the file brings it back for everyone', async ({
	page,
	person,
	request,
	baseURL
}, testInfo) => {
	// T-009.
	const slot = SLOTS.importing;
	const color = COLORS[testInfo.project.name]!;
	const { basePath } = mountOf(baseURL);
	const other = await person('Bea');
	await withoutFilePickers(page);
	await joinSlot(page, slot);
	await joinSlot(other, slot);

	// A drawing by two people, with an image in it.
	const mine = await drawRectangle(page, -250, -150);
	const theirs = await drawRectangle(other, 250, -150);
	const image = await dropImage(page, png(160, 100, color), 420, 420);
	await expectSaved(page);
	await expectSaved(other);
	await expect.poll(() => elementIds(page)).toContain(theirs);
	const before = {
		mine: (await elementOf(page, mine))!,
		theirs: (await elementOf(page, theirs))!
	};
	const epoch = await slotEpoch(request, slot);
	const history = await revisions(request, slot);

	// The editor's own export, named after the slot.
	const exported = await exportScene(page, testInfo.outputPath('exported.excalidraw'));
	expect(exported.name).toBe(`Workspace ${slot}.excalidraw`);
	const written = JSON.parse(exported.text) as ExportedDocument;
	expect([written.type, written.version, written.source]).toEqual(['excalidraw', 2, 'segl']);
	expect(written.elements.map((element) => element.id)).toEqual(
		expect.arrayContaining([mine, theirs, image.id])
	);
	// The file carries the image's bytes inside it.
	expect(written.files[image.fileId!]!.mimeType).toBe('image/png');
	expect(written.files[image.fileId!]!.dataURL).toMatch(/^data:image\/png;base64,/);

	// Clear the slot by importing an empty document. The file goes to the
	// import route under the mount, as it is, with who imported in a header.
	const asked = page.waitForRequest((sent) => sent.url().endsWith('/import'));
	await confirmImport(await chooseImport(page, EMPTY));
	const sent = await asked;
	expect(sent.method()).toBe('POST');
	expect(new URL(sent.url()).pathname).toBe(`${basePath}api/v1/slots/${slot}/import`);
	expect(sent.headers()['x-segl-display-name']).toBe('Tester');
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toEqual([]);
		expect(await canvasImages(browser)).toEqual([]);
	}
	expect(await slotEpoch(request, slot)).toBe(epoch + 1);
	await expect(importControl(page).getByRole('group')).toHaveCount(0);

	// The other person imports the file. The drawing returns in both browsers,
	// each element the copy the file held, and the image is painted.
	await confirmImport(await chooseImport(other, exported));
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toEqual(expect.arrayContaining([mine, theirs]));
		expect(await elementOf(browser, mine)).toMatchObject({
			version: before.mine.version,
			x: before.mine.x
		});
		expect(await elementOf(browser, theirs)).toMatchObject({
			version: before.theirs.version,
			x: before.theirs.x
		});
		await expectPainted(browser, image.id, color);
	}
	expect(await slotEpoch(request, slot)).toBe(epoch + 2);

	// A new revision exists: the import's, by whoever imported, and under it
	// the empty scene it replaced.
	const after = await revisions(request, slot);
	expect(after[0]!.revision).toBeGreaterThan(history[0]!.revision);
	expect([after[0]!.epoch, after[0]!.authorLabel]).toEqual([epoch + 2, 'Bea']);
	expect([after[1]!.epoch, after[1]!.authorLabel]).toEqual([epoch + 1, 'Tester']);
	const stored = (await (
		await request.get(`api/v1/slots/${slot}/revisions/${after[0]!.revision}`)
	).json()) as { scene: { elements: SceneElement[] }; files: { id: string }[] };
	expect(stored.scene.elements.map((element) => element.id)).toEqual(
		expect.arrayContaining([mine, theirs, image.id])
	);
	expect(stored.files.map((file) => file.id)).toEqual([image.fileId]);
	// A stored scene holds no file: the bytes are an upload beside it.
	expect(JSON.stringify(stored.scene)).not.toContain('base64');
	const rows = await openHistory(page);
	await expect(rows.first()).toHaveAttribute('data-epoch', String(epoch + 2));
	await expect(rows.first()).toContainText('Bea');
	await expect(rows.first()).toContainText('replacement');

	// A browser that opens the slot now starts from the imported scene.
	const later = await person('Cy');
	await joinSlot(later, slot);
	expect(await elementIds(later)).toEqual(expect.arrayContaining([mine, theirs, image.id]));
	await expectPainted(later, image.id, color);
});

test('an image that only the file holds is stored by the server, and both browsers paint it', async ({
	page,
	person,
	request
}, testInfo) => {
	const slot = SLOTS.importing;
	const other = await person('Bea');
	await withoutFilePickers(page);
	await joinSlot(page, slot);
	await joinSlot(other, slot);
	// A file with an image in it, as the editor writes one.
	const own = COLORS[testInfo.project.name]!;
	const placed = await dropImage(page, png(160, 100, own), 420, 420);
	await expectSaved(page);
	const exported = await exportScene(page, testInfo.outputPath('with-image.excalidraw'));
	const written = JSON.parse(exported.text) as ExportedDocument;
	// The same file with another image in that one's place: bytes no browser
	// holds and the server has never been sent, under a file id of their own.
	// A note of its own makes the bytes new on each run: the server keeps the
	// bytes of earlier runs.
	const color = UNSEEN[testInfo.project.name]!;
	const bytes = png(160, 100, color, randomUUID());
	const fileId = createHash('sha1').update(bytes).digest('hex');
	const edited = {
		...written,
		elements: written.elements
			.filter((element) => element.id === placed.id)
			.map((element) => ({ ...element, id: `unseen-${fileId}`, fileId })),
		files: {
			[fileId]: {
				mimeType: 'image/png',
				id: fileId,
				dataURL: `data:image/png;base64,${bytes.toString('base64')}`
			}
		}
	};
	expect(edited.elements).toHaveLength(1);
	const hash = createHash('sha256').update(bytes).digest('hex');
	expect((await request.get(`api/v1/assets/${hash}`)).status()).toBe(404);
	// An earlier run may have left an image of the file's color in the same
	// place. Both browsers now paint the placed image over it, so that color
	// comes back there only from the file.
	for (const browser of [page, other]) await expectPainted(browser, placed.id, own);

	await confirmImport(
		await chooseImport(other, { name: 'edited.excalidraw', text: JSON.stringify(edited) })
	);

	// Each browser has to fetch the file: it is painted in the file's color.
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toEqual([`unseen-${fileId}`]);
		await expectPainted(browser, `unseen-${fileId}`, color);
	}
	// The bytes came out of the document, and are an upload like any other.
	const asset = await request.get(`api/v1/assets/${hash}`);
	expect(asset.status()).toBe(200);
	expect(asset.headers()['content-type']).toBe('application/octet-stream');
	expect((await asset.body()).equals(bytes)).toBe(true);
	const head = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		files: { id: string; hash: string; mimeType: string }[];
	};
	expect(head.files).toEqual([{ id: fileId, hash, mimeType: 'image/png' }]);
});

test('a scene file dropped on the canvas is offered for import, and the editor does not open it', async ({
	page,
	person,
	request
}) => {
	const slot = SLOTS.importing;
	const other = await person('Bea');
	await joinSlot(page, slot);
	await joinSlot(other, slot);
	const drawn = await drawRectangle(page, -250, 60);
	await expectSaved(page);
	await expect.poll(() => elementIds(other)).toContain(drawn);
	const { file, ids } = await copyOfScene(page, 'network.excalidraw');
	const epoch = await slotEpoch(request, slot);
	const imports: string[] = [];
	page.on('request', (sent) => {
		if (sent.url().endsWith('/import')) imports.push(sent.url());
	});
	const dropped = { name: file.name, type: '', bytes: Buffer.from(file.text) };
	const panel = importControl(page).getByRole('group');
	await page.clock.install();

	await dropFile(page, dropped, 500, 300);
	// Timers due within a second run now: an open of the file that a timer delays comes here.
	await page.clock.runFor(1_000);

	// The bar asks. Nothing was opened in this browser, and nothing was sent.
	await expect(panel).toContainText('network.excalidraw');
	await expect(panel).toContainText('Replace the canvas for everyone?');
	// An image dropped next goes to the editor, and on to the other browser.
	// Anything the editor took from the scene file would be in both before it.
	const image = await dropImage(page, png(60, 40, [0, 0, 0]), 800, 420);
	await expect.poll(() => elementIds(other)).toContain(image.id);
	for (const browser of [page, other]) {
		const held = await elementIds(browser);
		expect(held).toContain(drawn);
		expect(held.filter((id) => ids.includes(id))).toEqual([]);
	}
	expect(imports).toEqual([]);

	// Cancel lets go of the file.
	await panel.getByRole('button', { name: 'Cancel' }).click();
	await expect(panel).toHaveCount(0);
	expect(await slotEpoch(request, slot)).toBe(epoch);

	// Dropped again and confirmed, it is an import like any other.
	await dropFile(page, dropped, 500, 300);
	await confirmImport(panel);
	for (const browser of [page, other]) {
		await expect.poll(async () => (await elementIds(browser)).sort()).toEqual([...ids].sort());
	}
	expect(await slotEpoch(request, slot)).toBe(epoch + 1);
	expect(imports).toHaveLength(1);
});

test('a file that is not a scene is refused in words, and nothing changes', async ({
	page,
	request
}) => {
	const slot = SLOTS.importing;
	await joinSlot(page, slot);
	const drawn = await drawRectangle(page, 250, 60);
	await expectSaved(page);
	const epoch = await slotEpoch(request, slot);
	const control = importControl(page);

	const panel = await chooseImport(page, {
		name: 'notes.txt',
		text: 'not a drawing',
		type: 'text/plain'
	});
	await confirmImport(panel);

	await expect(control.getByRole('alert')).toHaveText('That is not an Excalidraw file.');
	// The file is still there to cancel, and the canvas is as it was.
	await expect(panel).toContainText('notes.txt');
	expect(await slotEpoch(request, slot)).toBe(epoch);
	expect(await elementIds(page)).toContain(drawn);

	// Another file is another question, without the words about the last one:
	// one dropped on the canvas while they are still showing.
	const dropped = { name: 'other.excalidraw', type: '', bytes: Buffer.from(EMPTY.text) };
	await dropFile(page, dropped, 500, 300);
	await expect(panel).toContainText('other.excalidraw');
	await expect(panel).toContainText('Replace the canvas for everyone?');
	await expect(control.getByRole('alert')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(panel).toHaveCount(0);
	// What the server answers for a file over `max_scene_bytes`, which is 50 MiB
	// here: the answer is put in the server's place.
	await page.route('**/api/v1/slots/*/import', (route) =>
		route.fulfill({
			status: 413,
			contentType: 'application/json',
			body: JSON.stringify({ error: 'payload_too_large', message: 'The body is larger.' })
		})
	);
	const again = await chooseImport(page, EMPTY);
	await expect(control.getByRole('alert')).toHaveCount(0);
	await confirmImport(again);
	await expect(control.getByRole('alert')).toHaveText('That file is larger than this segl takes.');
	expect(await slotEpoch(request, slot)).toBe(epoch);
	expect(await elementIds(page)).toContain(drawn);
});

/**
 * A rectangle as a scene file or a socket carries one, with any of its fields
 * as given. It is in view where `x` is above 0. It has its place in the
 * drawing order, `index`: an editor gives one that has none a place of its
 * own, and sends it back as a new version.
 */
function stored(
	id: string,
	index: string,
	x: number,
	fields: Record<string, unknown>
): Record<string, unknown> {
	return {
		id,
		type: 'rectangle',
		version: 1,
		versionNonce: 1,
		index,
		isDeleted: false,
		x,
		y: 200,
		width: 80,
		height: 50,
		...fields
	};
}

/** The link of each of these elements on the page's canvas, by id. */
async function linksOf(page: Page, ids: readonly string[]): Promise<Record<string, unknown>> {
	const elements = (await sceneDocument(page)).elements as unknown as {
		id: string;
		link: unknown;
	}[];
	return Object.fromEntries(
		elements.filter((element) => ids.includes(element.id)).map(({ id, link }) => [id, link])
	);
}

/**
 * Send elements in one message on a socket of the page's own, as a client other
 * than the editor could, and wait until the server says they are saved.
 */
async function sendElements(page: Page, url: string, elements: unknown[]): Promise<void> {
	const answer = await page.evaluate(
		([address, sent]) =>
			new Promise<string>((resolve) => {
				const socket = new WebSocket(address);
				const done = (said: string) => {
					socket.close();
					resolve(said);
				};
				socket.onopen = () =>
					socket.send(
						JSON.stringify({ type: 'hello', clientId: 'raw-1', displayName: null, editToken: '' })
					);
				socket.onmessage = (event) => {
					const message = JSON.parse(String(event.data)) as Record<string, unknown>;
					if (message['type'] === 'scene') {
						socket.send(
							JSON.stringify({
								type: 'elements',
								epoch: message['epoch'],
								seq: 1,
								elements: sent
							})
						);
					}
					if (message['type'] === 'saved' || message['type'] === 'error') {
						done(String(message['type']));
					}
				};
				socket.onclose = () => resolve('closed');
				setTimeout(() => done('no answer'), 5000);
			}),
		[url, elements] as const
	);
	expect(answer).toBe('saved');
}

/** The server's copy of each element on the slot, by id. */
async function serverScene(
	request: APIRequestContext,
	slot: number
): Promise<Record<string, Record<string, unknown>>> {
	const reply = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		scene: { elements: Record<string, unknown>[] };
	};
	return Object.fromEntries(reply.scene.elements.map((element) => [element['id'], element]));
}

/** Click an empty place on the canvas, below the middle and clear of the editor's buttons. */
async function clickEmpty(page: Page): Promise<void> {
	const canvas = (await page.locator('.excalidraw canvas.interactive').boundingBox())!;
	await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height - 150);
}

test('a link that is not text is dropped in every browser', async ({
	page,
	person,
	request,
	baseURL
}) => {
	// The editor reads a link as text. The server keeps each element as it
	// came, and each browser leaves off a link of any other kind.
	const slot = SLOTS.importing;
	const run = randomUUID();
	const given = [
		stored(`number-${run}`, 'a0', -300, { link: 5 }),
		stored(`list-${run}`, 'a1', -150, { link: ['https://example.com/'] }),
		stored(`object-${run}`, 'a2', 0, { link: { url: 'https://example.com/' } }),
		stored(`text-${run}`, 'a3', 150, { link: 'https://example.com/' })
	];
	const ids = given.map((element) => element.id as string);
	const expected = {
		[`number-${run}`]: null,
		[`list-${run}`]: null,
		[`object-${run}`]: null,
		[`text-${run}`]: 'https://example.com/'
	};
	const other = await person('Bea');
	await joinSlot(page, slot);
	await joinSlot(other, slot);

	// An import: both open browsers put the file's scene in place of theirs.
	const file = {
		name: 'links.excalidraw',
		text: JSON.stringify({ type: 'excalidraw', version: 2, elements: given, files: {} })
	};
	await confirmImport(await chooseImport(page, file));
	for (const browser of [page, other]) {
		await expect.poll(() => linksOf(browser, ids)).toEqual(expected);
	}
	// A shape drawn in the second browser still reaches the first.
	const drawn = await drawRectangle(other, 250, 60);
	await expect.poll(() => elementIds(page)).toContain(drawn);

	// A browser that opens the slot now loads the stored scene, which still
	// holds each link as the file had it.
	const head = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		scene: { elements: { id: string; link: unknown }[] };
	};
	expect(
		Object.fromEntries(
			head.scene.elements
				.filter((element) => ids.includes(element.id))
				.map(({ id, link }) => [id, link])
		)
	).toEqual(Object.fromEntries(given.map((element) => [element.id, element.link])));
	const later = await person('Cy');
	await joinSlot(later, slot);
	expect(await linksOf(later, ids)).toEqual(expected);

	// An edit from a socket: each open browser merges it into its canvas.
	const sent = `sent-${run}`;
	await sendElements(page, collabUrl(baseURL, slot), [stored(sent, 'a8', 300, { link: [7] })]);
	for (const browser of [page, other, later]) {
		await expect.poll(() => linksOf(browser, [sent])).toEqual({ [sent]: null });
	}
});

test('a browser changes no element it leaves out, and keeps each tie to one', async ({
	page,
	person,
	request,
	baseURL
}) => {
	// Each browser leaves out an element the editor cannot read, and the
	// server keeps it. The browser's own edits leave that element, and each
	// tie to it, as the server holds them.
	const slot = SLOTS.importing;
	const run = randomUUID();
	const id = (name: string) => `${name}-${run}`;
	const tie = (name: string) => ({ elementId: id(name), focus: 0, gap: 1 });
	const bound = (name: string, type: string) => ({ boundElements: [{ id: id(name), type }] });
	const line = (length: number) => ({
		...{ type: 'arrow', width: length, height: 0 },
		points: [
			[0, 0],
			[length, 0]
		]
	});
	const label = { type: 'text', text: 'a', originalText: 'a', fontSize: 20, width: 10, height: 25 };
	const far = { x: 2_000_000 };
	// An arrow and a label are tied to shapes that go past the bound. One
	// shape's arrow is past the bound from the start, and another shape's
	// frame is past it. An arrow is tied to a web embed that its maker holds
	// back until it has an address.
	const given = [
		stored(id('box'), 'a0', 260, bound('arrow', 'arrow')),
		stored(id('arrow'), 'a1', 360, { ...line(80), startBinding: tie('box') }),
		stored(id('holder'), 'a2', 470, bound('label', 'text')),
		stored(id('label'), 'a3', 480, { ...label, containerId: id('holder') }),
		stored(id('kept'), 'a4', 580, bound('long', 'arrow')),
		stored(id('long'), 'a5', 600, { ...line(2_000_000), startBinding: tie('kept') }),
		stored(id('back'), 'a6', 690, {}),
		stored(id('frame'), 'a7', 0, { type: 'frame', name: 'f', ...far }),
		stored(id('child'), 'a8', 260, { y: 300, frameId: id('frame') }),
		stored(id('pointer'), 'a9', 360, { ...line(80), y: 300, endBinding: tie('embed') }),
		stored(id('odd'), 'aA', 470, { y: 300 }),
		stored(id('flat'), 'aB', 580, { y: 300 })
	];
	const scene = () => serverScene(request, slot);
	const tiesOf = (elements: Record<string, Record<string, unknown>>) => ({
		arrow: elements[id('arrow')]!['startBinding'],
		label: elements[id('label')]!['containerId'],
		kept: elements[id('kept')]!['boundElements'],
		child: elements[id('child')]!['frameId'],
		pointer: elements[id('pointer')]!['endBinding']
	});
	const ties = {
		arrow: tie('box'),
		label: id('holder'),
		kept: bound('long', 'arrow').boundElements,
		child: id('frame'),
		pointer: tie('embed')
	};
	const data = { type: 'excalidraw', version: 2, elements: given, files: {} };
	expect((await request.post(`api/v1/slots/${slot}/import`, { data })).status()).toBe(200);
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, slot);

	// Newer copies on a socket: two shapes past the bound, one of them sent to
	// the back, and two of kinds the editor drops. Then a new shape takes the
	// old place in the drawing order, with an id that comes first.
	const url = collabUrl(baseURL, slot);
	await sendElements(page, url, [
		stored(id('box'), 'a0', 2_000_000, { version: 2, ...bound('arrow', 'arrow') }),
		stored(id('holder'), 'a2', 2_000_000, { version: 2, ...bound('label', 'text') }),
		stored(id('back'), 'Zz', 2_000_000, { version: 2 }),
		stored(id('odd'), 'aA', 470, { version: 2, y: 300, type: 'hexagon' }),
		stored(id('flat'), 'aB', 580, { version: 2, y: 300, width: 0, height: 0 })
	]);
	await sendElements(page, url, [stored(id('after'), 'a6', 690, { y: 400 })]);
	const gone = ['box', 'holder', 'back', 'odd', 'flat', 'long', 'frame'].map(id);
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toContain(id('after'));
		expect((await elementIds(browser)).filter((each) => gone.includes(each))).toEqual([]);
	}

	// The second browser draws a shape and deletes it. The editor's delete
	// looks at every deleted element on the canvas.
	const drawn = await drawRectangle(other, 250, 60);
	await other.keyboard.press('Delete');
	await expect.poll(async () => (await scene())[drawn]?.['isDeleted']).toBe(true);
	const held = await scene();
	expect(held[id('back')]).toMatchObject({ version: 2, isDeleted: false });
	expect(tiesOf(held)).toEqual(ties);

	// A browser that opens the slot now leaves out the same elements, and
	// moves every shape it shows.
	const later = await person('Cy');
	await joinSlot(later, slot);
	expect((await elementIds(later)).filter((each) => gone.includes(each))).toEqual([]);
	await clickEmpty(later);
	await later.keyboard.press('Control+a');
	await later.keyboard.press('ArrowRight');
	const moved = ['arrow', 'kept', 'child', 'pointer'].map(id);
	await expect
		.poll(async () => {
			const now = await scene();
			return moved.every((each) => Number(now[each]!['version']) > Number(held[each]!['version']));
		})
		.toBe(true);
	expect(tiesOf(await scene())).toEqual(ties);

	// The box comes back inside the bound. The third browser's editor dropped
	// the arrow's tie when it loaded, and its canvas puts the tie back. So the
	// arrow follows the box when the third browser moves it.
	await sendElements(later, url, [
		stored(id('box'), 'a0', 260, {
			version: 3,
			backgroundColor: '#a5d8ff',
			...bound('arrow', 'arrow')
		})
	]);
	await expect.poll(() => elementIds(later)).toContain(id('box'));
	const arrow = Number((await scene())[id('arrow')]!['version']);
	const middle = await onPage(later, 300, 225);
	await later.keyboard.press('Escape');
	await later.mouse.click(middle.x, middle.y);
	await later.keyboard.press('ArrowDown');
	await expect
		.poll(async () => Number((await scene())[id('arrow')]!['version']))
		.toBeGreaterThan(arrow);
	expect((await scene())[id('arrow')]!['startBinding']).toMatchObject({ elementId: id('box') });
});

test('an arrow keeps its tie to a web embed that waits for its address', async ({
	page,
	person,
	request
}) => {
	// The browser that draws a web embed holds it back until it has an
	// address. A browser that opens the slot meanwhile does not hold it, and
	// its editor drops an arrow's tie to it.
	const slot = SLOTS.importing;
	const head = () => serverScene(request, slot);
	const cleared = await request.post(`api/v1/slots/${slot}/import`, {
		data: JSON.parse(EMPTY.text)
	});
	expect(cleared.status()).toBe(200);
	await joinSlot(page, slot);
	await drawEmbed(page);
	await page.keyboard.press('Escape');
	// An arrow from the left, with its end on the box.
	await page.locator('[data-testid="toolbar-arrow"]').click({ force: true });
	await page.mouse.move(250, 420);
	await page.mouse.down();
	await page.mouse.move(410, 420, { steps: 5 });
	await page.mouse.up();
	const drawn = (await sceneDocument(page)).elements;
	const embed = drawn.find((element) => element.type === 'embeddable')!.id;
	const arrow = drawn.find((element) => element.type === 'arrow') as SceneElement & {
		endBinding: unknown;
	};
	const tie = { elementId: embed };
	expect(arrow['endBinding']).toMatchObject(tie);
	// The server holds the arrow with its tie, and not the box.
	await expect.poll(async () => (await head())[arrow.id]?.['endBinding']).toMatchObject(tie);
	expect(await head()).not.toHaveProperty(embed);

	const other = await person('Bea');
	await joinSlot(other, slot);
	await other.mouse.click(330, 420);
	await other.keyboard.press('ArrowDown');
	await expect
		.poll(async () => Number((await head())[arrow.id]!['version']))
		.toBeGreaterThan(arrow.version);
	expect((await head())[arrow.id]!['endBinding']).toMatchObject(tie);
});

test('an undo does not bring back a shape that another browser moved past the bound', async ({
	page,
	person,
	request
}) => {
	// The editor keeps a copy it takes off the canvas, deleted, and an undo
	// would put it back one version newer. The canvas would then send it.
	const slot = SLOTS.importing;
	const box = `box-${randomUUID()}`;
	// Its right side is at 999,998, two short of the bound. Its place in the
	// drawing order leaves the first place to the shape drawn at the end.
	const data = {
		type: 'excalidraw',
		version: 2,
		elements: [stored(box, 'a1', 999_918, {})],
		files: {}
	};
	expect((await request.post(`api/v1/slots/${slot}/import`, { data })).status()).toBe(200);
	const scene = () => serverScene(request, slot);
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, slot);

	// The second browser moves the box. The click after it puts the move on
	// the editor's undo list.
	await clickEmpty(other);
	await other.keyboard.press('Control+a');
	await other.keyboard.press('ArrowRight');
	await clickEmpty(other);
	await expect.poll(async () => (await scene())[box]?.['version']).toBe(2);
	await expect.poll(async () => (await elementOf(page, box))?.version).toBe(2);
	// The first browser moves it past the bound in one step.
	await clickEmpty(page);
	await page.keyboard.press('Control+a');
	await page.keyboard.press('Shift+ArrowRight');
	await expect.poll(async () => (await scene())[box]?.['version']).toBe(3);
	await expect.poll(() => elementIds(other)).not.toContain(box);

	// The second browser undoes its move, then draws a shape. What the undo
	// sent reaches the first browser and the server before the shape does.
	await other.keyboard.press('Control+z');
	const drawn = await drawRectangle(other, 250, 60);
	await expect.poll(() => elementIds(page)).toContain(drawn);
	expect(await elementIds(page)).toContain(box);
	await expect.poll(async () => (await scene())[drawn]).toBeTruthy();
	expect((await scene())[box]).toMatchObject({ version: 3, isDeleted: false });
});

test('what a person types in a text stays, though another moved the text past the bound meanwhile', async ({
	page,
	person,
	request,
	baseURL
}) => {
	const slot = SLOTS.importing;
	const run = randomUUID();
	const id = (name: string) => `${name}-${run}`;
	const text = { type: 'text', text: 'old', originalText: 'old', width: 30, height: 25 };
	const elements = [
		stored(id('alone'), 'a0', 300, text),
		stored(id('shape'), 'a1', 540, { boundElements: [{ type: 'text', id: id('label') }] }),
		stored(id('label'), 'a2', 565, { ...text, y: 212, containerId: id('shape') }),
		stored(id('left'), 'a3', 700, text),
		stored(id('theirs'), 'a4', 820, text)
	];
	const data = { type: 'excalidraw', version: 2, elements, files: {} };
	expect((await request.post(`api/v1/slots/${slot}/import`, { data })).status()).toBe(200);
	const scene = () => serverScene(request, slot);
	const other = await person('Bea');
	for (const browser of [page, other]) await joinSlot(browser, slot);
	const open = async (name: string) => {
		const { x, y } = (await elementOf(page, id(name)))!;
		const at = await onPage(page, x + 5, y + 5);
		await page.mouse.dblclick(at.x, at.y);
		await expect(page.locator('textarea.excalidraw-wysiwyg')).toBeFocused();
	};
	/** Move these past the bound on a socket, many versions on, as a drag does. */
	const moveAway = async (names: readonly string[], more: object = {}) => {
		const held = await scene();
		const moved = names.map((name) => {
			const own = held[id(name)]!;
			const version = Number(own['version']) + 20;
			return { ...own, version, x: Number(own['x']) + 2_000_000, ...more };
		});
		await sendElements(other, collabUrl(baseURL, slot), moved);
		// The other browser takes them off its canvas. This one holds the text open.
		for (const name of names) {
			await expect.poll(() => elementIds(other)).not.toContain(id(name));
		}
	};

	for (const [name, names] of [
		['alone', ['alone']],
		['label', ['shape', 'label']]
	] as const) {
		await open(name);
		await page.keyboard.type('new');
		await expect.poll(async () => (await scene())[id(name)]!['originalText']).toBe('new');
		await moveAway(names);
		await page.keyboard.type(' words');
		await page.keyboard.press('Escape');
		await expect.poll(async () => (await scene())[id(name)]!['originalText']).toBe('new words');
		for (const browser of [page, other]) {
			await expect
				.poll(() => elementOf(browser, id(name)))
				.toMatchObject({ originalText: 'new words' });
		}
	}
	// Each is back in its place, the label with its shape.
	for (const browser of [page, other]) {
		expect(await elementOf(browser, id('alone'))).toMatchObject({ x: 300 });
		expect(await elementOf(browser, id('shape'))).toMatchObject({ x: 540 });
	}

	// The person leaves a text as it was, and the move stands.
	await open('left');
	await moveAway(['left']);
	expect(await elementIds(page)).toContain(id('left'));
	await page.keyboard.press('Escape');
	await expect.poll(() => elementIds(page)).not.toContain(id('left'));
	expect((await scene())[id('left')]).toMatchObject({ x: 2_000_700, originalText: 'old' });

	// Another person changed the words too. Their copy stands at once, whatever
	// this person then types: each letter makes a copy one version newer.
	const theirs = { text: 'their words', originalText: 'their words' };
	await open('theirs');
	await moveAway(['theirs'], theirs);
	await expect.poll(() => elementIds(page)).not.toContain(id('theirs'));
	await page.keyboard.type('more letters than the move had steps');
	await page.keyboard.press('Escape');
	await expectSaved(page);
	expect((await scene())[id('theirs')]).toMatchObject({ x: 2_000_820, ...theirs });
});

test('an element with a field the editor cannot read is left out in every browser', async ({
	page,
	person,
	request,
	baseURL
}) => {
	// The server keeps each element as it came. Each browser leaves out one
	// that the editor's own code cannot restore or measure, and shows the rest.
	// Every shape is in view, so the editor draws it too.
	const slot = SLOTS.importing;
	const run = randomUUID();
	const curve = {
		type: 'line',
		points: [
			[0, 0],
			[30, 40],
			[60, 0],
			[80, 40]
		],
		roundness: { type: 2 }
	};
	const unread: Record<string, Record<string, unknown>> = {
		'text-text': { type: 'text', text: 5 },
		'line-points': { type: 'line', points: [null, null] },
		'arrow-points': { type: 'arrow', points: [[0, 0], 5] },
		'arrow-none': { type: 'arrow' },
		'elbow-segments': { ...curve, type: 'arrow', elbowed: true, fixedSegments: [null] },
		'freehand-points': { type: 'freedraw', points: 5 },
		'freehand-text': {
			type: 'freedraw',
			points: [
				['a', 'b'],
				['c', 'd']
			]
		}
	};
	// Fields the editor can do without: the shape shows with none.
	const label = (container: string) => ({ type: 'text', text: 'a', containerId: container });
	const filled: Record<string, Record<string, unknown>> = {
		'frame-name': { type: 'frame', name: {} },
		'text-original': { ...label('gone'), originalText: 5 },
		'text-bound': { ...label('gone'), boundElements: 5 },
		'text-in-text': label(`text-bound-${run}`),
		'curve-rough': {
			...curve,
			roughness: 'a',
			boundElements: [{ type: 'text', id: `curve-label-${run}` }]
		},
		'curve-label': label(`curve-rough-${run}`),
		groups: { groupIds: 5 },
		width: { width: 'a' },
		'text-size': { type: 'text', text: 'a', fontSize: 'a' },
		'text-font': { type: 'text', text: 'a', font: 5 },
		'text-zero': { type: 'text', text: 'a', fontSize: 0 },
		'bound-ids': { boundElementIds: 5 },
		'bound-number': { boundElements: 5 },
		'bound-null': { boundElements: [null] },
		// A name that every object of the page has.
		'image-file': { type: 'image', fileId: '__proto__' }
	};
	// No place in the drawing order, as the editor reads one: it gives each a new one.
	const least = `A${'0'.repeat(25)}1`;
	const unplaced = { text: 'x', tilde: 'a~', number: 5, none: null, mark: '!', zero: '0', least };
	const first = `first-${run}`;
	const last = `last-${run}`;
	// Each in a place of its own, to the right of the panel the editor opens
	// beside a selected shape.
	const keys = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((digit) => `a${digit}`);
	const given = [
		[first, {}] as const,
		...Object.entries({ ...unread, ...filled }).map(
			([name, fields]) => [`${name}-${run}`, fields] as const
		),
		[last, {}] as const,
		...Object.entries(unplaced).map(([name, index]) => [`${name}-${run}`, { index }] as const)
	].map(([id, fields], place) =>
		stored(id, keys[place]!, 260 + (place % 8) * 110, {
			y: 100 + Math.floor(place / 8) * 90,
			...fields
		})
	);
	const kept = [...Object.keys(filled), ...Object.keys(unplaced)];
	const shown = [first, last, ...kept.map((name) => `${name}-${run}`)].sort();
	const shownIn = async (browser: Page) => (await elementIds(browser)).sort();
	const text = JSON.stringify({ type: 'excalidraw', version: 2, elements: given, files: {} });

	// A browser that opens the slot loads the stored scene. No other is on the
	// slot, so the server holds every field as the file had it.
	const imported = await request.post(`api/v1/slots/${slot}/import`, { data: JSON.parse(text) });
	expect(imported.status()).toBe(200);
	const head = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		scene: { elements: Record<string, unknown>[] };
	};
	expect(head.scene.elements).toEqual(expect.arrayContaining(given));
	await joinSlot(page, slot);
	expect(await shownIn(page)).toEqual(shown);
	// A person can change each text whose size was wrong.
	const canvas = (await page.locator('.excalidraw canvas.interactive').boundingBox())!;
	for (const name of ['text-size', 'text-font', 'text-zero']) {
		const { x, y, version } = (await elementOf(page, `${name}-${run}`))!;
		await page.mouse.dblclick(canvas.x + x + 5, canvas.y + y + 5);
		await page.keyboard.type('b');
		await page.keyboard.press('Escape');
		await expect
			.poll(async () => (await elementOf(page, `${name}-${run}`))!.version)
			.toBeGreaterThan(version);
	}
	// The editor can fit all of them in view, and a person can draw there, and
	// select and move every shape at once.
	await page.keyboard.press('Shift+1');
	await page.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
	await page.mouse.move(canvas.x + 600, canvas.y + 580);
	await page.mouse.down();
	await page.mouse.move(canvas.x + 680, canvas.y + 630, { steps: 5 });
	await page.mouse.up();
	await expect.poll(async () => (await elementIds(page)).length).toBe(shown.length + 1);
	const before = (await elementOf(page, last))!.x;
	await page.keyboard.press('Control+a');
	await page.keyboard.press('ArrowRight');
	await expect.poll(async () => (await elementOf(page, last))!.x).toBeGreaterThan(before);
	expect(await shownIn(page)).toEqual(expect.arrayContaining(shown));

	// An import: both open browsers put the file's scene in place of theirs.
	const other = await person('Bea');
	await joinSlot(other, slot);
	await confirmImport(await chooseImport(page, EMPTY));
	for (const browser of [page, other]) await expect.poll(() => elementIds(browser)).toEqual([]);
	await confirmImport(await chooseImport(page, { name: 'fields.excalidraw', text }));
	for (const browser of [page, other]) await expect.poll(() => shownIn(browser)).toEqual(shown);
	// A shape drawn in the second browser still reaches the first.
	const drawn = await drawRectangle(other, 250, 60);
	await expect.poll(() => elementIds(page)).toContain(drawn);

	// Edits from a socket. A newer copy that the editor cannot read takes the
	// element off every canvas, and the shape sent after it shows. That copy has
	// a new place in the drawing order, and the shape beside it keeps its own.
	const sent = `sent-${run}`;
	const url = collabUrl(baseURL, slot);
	await sendElements(page, url, [
		stored(last, 'Zz', 60, { version: 2, type: 'freedraw', points: 5 }),
		stored(first, 'a0', 60, { version: 2, y: 100 })
	]);
	await sendElements(page, url, [stored(sent, 'az', 300, {})]);
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toContain(sent);
		expect(await elementIds(browser)).not.toContain(last);
		expect(await elementOf(browser, first)).toMatchObject({ version: 2, index: 'a0' });
	}
});

test('a shape past the bound of the canvas is left out, and a pattern of too many lines is solid', async ({
	page,
	person,
	request,
	baseURL
}) => {
	// The server keeps each element as it came. Each browser holds what it takes
	// to the bound the editor itself has, 1,000,000 from the canvas's origin.
	const slot = SLOTS.importing;
	const run = randomUUID();
	const filled = { backgroundColor: '#ffc9c9', strokeWidth: 1 };
	const far: Record<string, Record<string, unknown>> = {
		'far-right': { x: 1e300 },
		'far-up': { y: -1_000_100 },
		'wide-ellipse': { type: 'ellipse', width: 1e308, height: 1e308 },
		'wide-line': {
			type: 'line',
			points: [
				[0, 0],
				[1e300, 10]
			]
		}
	};
	const near: Record<string, Record<string, unknown>> = {
		'edge-hachure': { ...filled, fillStyle: 'hachure', x: 999_900 },
		'wide-solid': { ...filled, fillStyle: 'solid', width: 900_000, height: 900_000 },
		'small-hachure': { ...filled, fillStyle: 'hachure' },
		'wide-hachure': { ...filled, fillStyle: 'hachure', width: 900_000, height: 900_000 },
		'wide-zigzag': { ...filled, fillStyle: 'zigzag', type: 'ellipse', width: 900_000 },
		'wide-loop': {
			...{ ...filled, fillStyle: 'cross-hatch', type: 'line', strokeWidth: 0.01 },
			points: [
				[0, 0],
				[900_000, 0],
				[900_000, 900_000],
				[0, 0]
			]
		},
		'rough-ellipse': { ...filled, fillStyle: 'hachure', type: 'ellipse', roughness: 1e12 },
		'round-corners': { ...filled, roundness: { type: 3, value: -1e300 } },
		'wide-pen': {
			...{ type: 'arrow', strokeWidth: 1e100, endArrowhead: 'circle' },
			points: [
				[0, 0],
				[80, 40]
			]
		}
	};
	const last = `last-${run}`;
	const given = [
		...Object.entries({ ...far, ...near }).map(([name, fields]) => [`${name}-${run}`, fields]),
		[last, {}]
	].map(([id, fields], place) =>
		stored(id as string, `a${place.toString(36)}`, 260 + (place % 8) * 110, {
			y: 200 + Math.floor(place / 8) * 90,
			...(fields as Record<string, unknown>)
		})
	);
	const shown = [...Object.keys(near).map((name) => `${name}-${run}`), last].sort();
	const shownIn = async (browser: Page) => (await elementIds(browser)).sort();
	const fills = async (browser: Page) => {
		const elements = (await sceneDocument(browser)).elements as unknown as {
			id: string;
			fillStyle: string;
		}[];
		return Object.fromEntries(
			elements
				.filter(({ id }) => id.includes('hachure') || id.includes('zigzag') || id.includes('loop'))
				.map(({ id, fillStyle }) => [id.replace(`-${run}`, ''), fillStyle])
		);
	};

	// A browser that opens the slot loads the stored scene, as the file had it.
	const data = { type: 'excalidraw', version: 2, elements: given, files: {} };
	const imported = await request.post(`api/v1/slots/${slot}/import`, { data });
	expect(imported.status()).toBe(200);
	const head = (await (await request.get(`api/v1/slots/${slot}/scene`)).json()) as {
		scene: { elements: Record<string, unknown>[] };
	};
	expect(head.scene.elements).toEqual(expect.arrayContaining(given));
	const other = await person('Bea');
	for (const browser of [page, other]) {
		await joinSlot(browser, slot);
		expect(await shownIn(browser)).toEqual(shown);
		expect(await fills(browser)).toEqual({
			'edge-hachure': 'hachure',
			'small-hachure': 'hachure',
			'wide-hachure': 'solid',
			'wide-zigzag': 'solid',
			'wide-loop': 'solid'
		});
	}

	// The editor can fit all of them in view, and a person can draw there. The
	// shape has its place in numbers, and reaches the other browser.
	const canvas = (await page.locator('.excalidraw canvas.interactive').boundingBox())!;
	await page.mouse.click(canvas.x + 900, canvas.y + 560);
	await page.keyboard.press('Escape');
	await page.keyboard.press('Shift+1');
	await page.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
	await page.mouse.move(canvas.x + 600, canvas.y + 480);
	await page.mouse.down();
	await page.mouse.move(canvas.x + 680, canvas.y + 530, { steps: 5 });
	await page.mouse.up();
	await expect.poll(async () => (await elementIds(page)).length).toBe(shown.length + 1);
	const drawn = (await elementIds(page)).find((id) => !shown.includes(id))!;
	expect(await elementOf(page, drawn)).toMatchObject({ x: expect.any(Number), width: 800 });
	await expect.poll(() => elementIds(other)).toContain(drawn);

	// A newer copy from a socket that reaches past the bound takes the element
	// off every canvas. The shape sent after it shows.
	const sent = `sent-${run}`;
	const url = collabUrl(baseURL, slot);
	await sendElements(page, url, [stored(last, 'az', 1e300, { version: 2 })]);
	await sendElements(page, url, [stored(sent, 'azV', 300, {})]);
	for (const browser of [page, other]) {
		await expect.poll(() => elementIds(browser)).toContain(sent);
		expect(await elementIds(browser)).not.toContain(last);
	}
});

test("the editor's own way to open a file is gone, and its export is there", async ({ page }) => {
	// The editor would open a file in this browser's canvas alone.
	await withoutFilePickers(page);
	await joinSlot(page, SLOTS.importing);
	const choosers: string[] = [];
	page.on('filechooser', () => choosers.push('opened'));

	await page.locator('[data-testid="main-menu-trigger"]').click();

	await expect(page.locator('[data-testid="json-export-button"]')).toBeVisible();
	await expect(page.locator('[data-testid="load-button"]')).toHaveCount(0);
	await expect(page.locator('.excalidraw .dropdown-menu')).not.toContainText('Open');
	await page.keyboard.press('Escape');

	// Its shortcut opens nothing either.
	await page.locator('.excalidraw canvas.interactive').click({ position: { x: 600, y: 500 } });
	await page.clock.install();
	await page.keyboard.press('Control+o');
	// Timers due within a second run now: a dialog that a timer delays comes here.
	await page.clock.runFor(1_000);

	// The bar's own button does open the file dialog. It is the first one: a
	// dialog from the shortcut would have come before it.
	const chooser = page.waitForEvent('filechooser');
	await importControl(page).getByRole('button', { name: 'Import', exact: true }).click();
	await chooser;
	expect(choosers).toEqual(['opened']);
});

test('importing waits while the page is not in the room of its slot', async ({ page, request }) => {
	// A page that is not in the room would not be sent the imported scene.
	const slot = SLOTS.importing;
	const sockets = await tapSockets(page);
	// The page's hello never reaches the server, so no welcome comes back. The
	// socket is open, and the page is not in the room.
	sockets.hold();
	await openSlot(page, `s/${slot}`);
	await expect(connectionStatus(page)).toHaveAttribute('data-state', 'connecting');
	await expect.poll(() => sockets.dropped.map((m) => m.type)).toContain('hello');
	const epoch = await slotEpoch(request, slot);
	const choosers: string[] = [];
	page.on('filechooser', () => choosers.push('opened'));
	const control = importControl(page);
	const button = control.getByRole('button', { name: 'Import', exact: true });

	// The button says why, and opens no file dialog.
	await page.clock.install();
	await button.click();
	// Timers due within a second run now: a dialog that a timer delays comes here.
	await page.clock.runFor(1_000);
	await expect(control.getByRole('group')).toHaveText('Importing waits for the connection.');
	// A file dropped meanwhile is named, with the same words and nothing to press.
	const dropped = { name: 'later.excalidraw', type: '', bytes: Buffer.from(EMPTY.text) };
	await dropFile(page, dropped, 500, 300);
	await expect(control.getByRole('group')).toContainText('later.excalidraw');
	await expect(control.getByRole('group')).toContainText('Importing waits for the connection.');
	await expect(control.getByRole('button', { name: 'Import it' })).toHaveCount(0);

	// With the socket down, the file still waits.
	await sockets.kill();
	await expect(connectionStatus(page)).toHaveAttribute('data-state', 'disconnected');
	await expect(control.getByRole('group')).toContainText('later.excalidraw');
	await expect(control.getByRole('group')).toContainText('Importing waits for the connection.');
	await expect(control.getByRole('button', { name: 'Import it' })).toHaveCount(0);

	// In the room, the same file can be imported.
	sockets.restore();
	await expectLive(page);
	await confirmImport(control.getByRole('group'));
	await expect.poll(() => elementIds(page)).toEqual([]);
	expect(await slotEpoch(request, slot)).toBe(epoch + 1);

	// The panel closes after the import. The button then opens the file
	// dialog, the first one: a dialog from the press above would have come
	// before it.
	await expect(control.getByRole('group')).toHaveCount(0);
	const chooser = page.waitForEvent('filechooser');
	await button.click();
	await chooser;
	expect(choosers).toEqual(['opened']);
});

test('with no file, the panel that says importing waits closes once the page is in the room', async ({
	page
}) => {
	const sockets = await tapSockets(page);
	sockets.hold();
	await openSlot(page, `s/${SLOTS.importing}`);
	await expect(connectionStatus(page)).toHaveAttribute('data-state', 'connecting');
	const control = importControl(page);
	const button = control.getByRole('button', { name: 'Import', exact: true });

	await button.click();
	await expect(control.getByRole('group')).toHaveText('Importing waits for the connection.');

	await sockets.kill();
	sockets.restore();
	await expectLive(page);
	await expect(control.getByRole('group')).toHaveCount(0);
	await expect(button).toHaveAttribute('aria-expanded', 'false');
});

test('the import question stays inside a narrow page', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await joinSlot(page, SLOTS.importing);

	const panel = await chooseImport(page, EMPTY);

	const box = (await panel.boundingBox())!;
	const button = (await importControl(page)
		.getByRole('button', { name: 'Import', exact: true })
		.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(390);
	expect(box.y).toBeGreaterThanOrEqual(button.y + button.height);
	// The page did not gain a sideways scroll.
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
