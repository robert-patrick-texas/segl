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
 * What the specs share: where a project is mounted, a browser that already
 * has a display name, and how to read the canvas.
 */
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import {
	test as base,
	expect,
	type APIRequestContext,
	type BrowserContext,
	type Locator,
	type Page,
	type WebSocketRoute
} from '@playwright/test';
import { ACCESS_CODE } from './sites.ts';

export interface Mount {
	/** `https://127.0.0.1:18951`. */
	origin: string;
	/** `/board/`, or `/` at a host root. */
	basePath: string;
}

export function mountOf(baseURL: string | undefined): Mount {
	const url = new URL(baseURL ?? '');
	return { origin: url.origin, basePath: url.pathname };
}

/** The `localStorage` key of this mount's display name. */
export function nameKey(baseURL: string | undefined): string {
	return `segl:${mountOf(baseURL).basePath}:displayName`;
}

/** The `localStorage` key of this mount's pass. Its last part is from when it held a token. */
export function passKey(baseURL: string | undefined): string {
	return `segl:${mountOf(baseURL).basePath}:editToken`;
}

/**
 * Buy a pass from the server of this project, as the access page does: with
 * an access code. `request` is the test's own, which asks under the mount.
 */
export async function buyPass(request: APIRequestContext, code = ACCESS_CODE): Promise<string> {
	const reply = await request.post('api/v1/access', { data: { code } });
	expect(reply.status(), await reply.text()).toBe(200);
	return ((await reply.json()) as { pass: string }).pass;
}

/** The slot's epoch, as the server has it. A restore or an import starts a new one. */
export async function slotEpoch(request: APIRequestContext, slot: number): Promise<number> {
	return ((await (await request.get(`api/v1/slots/${slot}`)).json()) as { epoch: number }).epoch;
}

/** The address of a slot's collaboration socket under this mount. */
export function collabUrl(baseURL: string | undefined, slot: number): string {
	const url = new URL(`collab?slot=${slot}`, baseURL);
	url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
	return url.href;
}

/** The label a test's browser has, unless the test asks for another or for none. */
export const STORED_NAME = 'Tester';

/**
 * Which slot a test may change (docs/DEVELOPMENT.md, "What the browser tests
 * start"). The slots are shared and outlast a test: the three projects run
 * against one server, and a room keeps what was drawn. So a test asserts on
 * what it drew itself, and slot 1 is never drawn on, for the tests about an
 * empty slot. Slots 8 and 9 are Diagram mode, drawio's editor (T-024, T-035).
 */
export const SLOTS = {
	/** The canvas tools, and the mount test's text. */
	tools: 2,
	/** Follow mode on a whiteboard draws nothing: it scrolls and zooms each browser's own view. */
	follow: 2,
	presence: 3,
	/**
	 * The presence tests draw nothing, so the history tests have this canvas
	 * to themselves. A restore replaces the whole scene of a slot.
	 */
	history: 3,
	/** The title test draws nothing, so the images have the canvas to themselves. */
	title: 4,
	images: 4,
	drawing: 5,
	deleting: 6,
	/**
	 * The deleting tests draw and delete their own shapes, so the network
	 * tests share the canvas and draw far from the middle (T-022). A restore
	 * here takes nothing the deleting tests wait for.
	 */
	network: 6,
	reconnect: 7,
	/** The names test draws nothing. A test that moves between slots draws one shape here. */
	names: 7,
	/**
	 * An import replaces the whole scene of a slot. The reconnect tests draw
	 * their own shapes, and the tests run one at a time, so an import here
	 * takes nothing they wait for. The web embed tests empty the slot the same
	 * way, before and after each test.
	 */
	importing: 7,
	/** Never drawn on. */
	empty: 1,
	/** Diagram mode. Each test draws its own shapes and counts them. */
	diagram: 9,
	/**
	 * Diagram mode too, for the tests that each slot has its own diagram and pen
	 * (T-035), and for the import tests, which replace its whole diagram (T-036).
	 */
	secondDiagram: 8
} as const;

/** Put a value in a context's `localStorage` before any of its pages loads. */
async function store(context: BrowserContext, key: string, value: string): Promise<void> {
	await context.addInitScript(
		([storageKey, stored]) => {
			try {
				// Only when absent, so a rename survives a reload.
				if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, stored);
			} catch {
				// A page without storage, such as about:blank.
			}
		},
		[key, value] as const
	);
}

export interface PersonOptions {
	/** This browser has a pass stored, as after a code entered on the access page. */
	editor?: boolean;
	/** What this browser has stored where a pass goes, whatever it is. */
	pass?: string;
}

interface Fixtures {
	storedName: string | null;
	/**
	 * Another person: a page in a browser context of its own, with this
	 * display name already stored. "Two browsers" in docs/TEST-PLAN.md is two
	 * of these against the one server.
	 */
	person: (name: string, options?: PersonOptions) => Promise<Page>;
}

/**
 * `test`, with a display name already in the browser's `localStorage`.
 *
 * The server gives one address 30 names a minute (docs/SECURITY.md), and
 * every test here comes from 127.0.0.1. So a test's browser starts with a
 * label, as a returning visitor does, and asks the server for nothing. The
 * few tests about a new visitor say `test.use({ storedName: null })`.
 */
export const test = base.extend<Fixtures>({
	storedName: [STORED_NAME, { option: true }],
	context: async ({ context, baseURL, storedName }, use) => {
		if (storedName !== null) await store(context, nameKey(baseURL), storedName);
		await use(context);
	},
	person: async ({ browser, baseURL, request }, use) => {
		const contexts: BrowserContext[] = [];
		await use(async (name, options = {}) => {
			const context = await browser.newContext();
			contexts.push(context);
			await store(context, nameKey(baseURL), name);
			const pass = options.editor ? await buyPass(request) : options.pass;
			if (pass !== undefined) await store(context, passKey(baseURL), pass);
			return context.newPage();
		});
		for (const context of contexts) await context.close();
	}
});

/** The button in the segl bar that shows this browser's display name. */
export function nameButton(page: Page): Locator {
	return page.locator('header.segl-bar button.segl-bar__name');
}

/** Open a path under the mount, such as `s/1`, and wait for the editor to paint. */
export async function openSlot(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expectEditor(page);
}

export async function expectEditor(page: Page): Promise<void> {
	await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
	await page.waitForFunction(() => window.SEGL_CANVAS !== undefined);
}

/**
 * What the bar says about the connection: `Connecting…`, `Live`, `Saving…`,
 * `Saved`, or `Disconnected`.
 */
export function connectionStatus(page: Page): Locator {
	return page.locator('header.segl-bar .segl-bar__status');
}

/**
 * Wait until this page is in the slot's room. The bar then says `Live`, or
 * already `Saving…` or `Saved` when the page had something to send.
 */
export async function expectLive(page: Page): Promise<void> {
	await expect(connectionStatus(page)).toHaveAttribute('data-state', /^(live|saving|saved)$/);
}

/** Wait until the server has called everything this page sent saved. */
export async function expectSaved(page: Page): Promise<void> {
	await expect(connectionStatus(page)).toHaveText('Saved');
	await expect(connectionStatus(page)).toHaveAttribute('data-state', 'saved');
}

/** Open a slot and wait until this page is in the slot's room. */
export async function joinSlot(page: Page, slot: number): Promise<void> {
	await openSlot(page, `s/${slot}`);
	await expectLive(page);
}

/**
 * Go to another slot through the bar, without a page load, and wait until
 * this page is in that slot's room. The heading is waited for first: until
 * the page has moved, the bar still says `Live`, about the slot it is leaving.
 */
export async function switchSlot(page: Page, slot: number, title: string): Promise<void> {
	await page.getByRole('link', { name: `Slot ${slot}:` }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
	await expectEditor(page);
	await expectLive(page);
}

/**
 * A switch on a page's collaboration socket. `kill` closes the socket the
 * page has and refuses the ones it tries next, as a network that went away.
 * `restore` lets the next one through to the server. Call before `goto`.
 */
export async function socketSwitch(
	page: Page
): Promise<{ kill(): Promise<void>; restore(): void }> {
	let down = false;
	const open: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
	await page.routeWebSocket(/\/collab\?slot=\d$/, (route) => {
		if (down) {
			void route.close({ code: 1001, reason: 'the test took the network away' });
			return;
		}
		// With no handlers, messages pass both ways untouched.
		open.push({ page: route, server: route.connectToServer() });
	});
	return {
		async kill() {
			down = true;
			for (const pair of open.splice(0)) {
				await pair.server.close();
				await pair.page.close({ code: 1001, reason: 'the test took the network away' });
			}
		},
		restore() {
			down = false;
		}
	};
}

/** A message on the collaboration socket, as JSON. */
export interface SocketMessage {
	type: string;
	[field: string]: unknown;
}

/** What `tapSockets` hands a test. */
export interface SocketTap {
	/** What the page sent the server, on every socket, in order. */
	sent: SocketMessage[];
	/** What the server sent the page. */
	received: SocketMessage[];
	/** What the page sent while held, which never reached the server. */
	dropped: SocketMessage[];
	/** Drop what the page sends from now on, until the next `kill`. */
	hold(): void;
	/** Close every open socket, as a lost network would, and refuse new ones. */
	kill(): Promise<void>;
	/** Let the next socket through. */
	restore(): void;
	/** Send the page a message on every open socket, as if the server had sent it. */
	tell(message: SocketMessage): void;
}

/**
 * Stand between the page's collaboration socket and the server, and keep
 * what goes each way. `hold` makes the network lose what the page sends: the
 * page believes it went. Call before `goto`.
 */
export async function tapSockets(page: Page): Promise<SocketTap> {
	let down = false;
	let holding = false;
	const open: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
	const tap: SocketTap = {
		sent: [],
		received: [],
		dropped: [],
		hold() {
			holding = true;
		},
		async kill() {
			down = true;
			for (const pair of open.splice(0)) {
				await pair.server.close();
				await pair.page.close({ code: 1001, reason: 'the test took the network away' });
			}
			holding = false;
		},
		restore() {
			down = false;
		},
		tell(message) {
			for (const pair of open) pair.page.send(JSON.stringify(message));
		}
	};
	await page.routeWebSocket(/\/collab\?slot=\d$/, (route) => {
		if (down) {
			void route.close({ code: 1001, reason: 'the test took the network away' });
			return;
		}
		const server = route.connectToServer();
		open.push({ page: route, server });
		route.onMessage((message) => {
			const parsed = JSON.parse(String(message)) as SocketMessage;
			if (holding) {
				tap.dropped.push(parsed);
				return;
			}
			tap.sent.push(parsed);
			server.send(message);
		});
		server.onMessage((message) => {
			tap.received.push(JSON.parse(String(message)) as SocketMessage);
			route.send(message);
		});
	});
	return tap;
}

/**
 * Read the connection id the server gives a page in its `welcome`, the newest
 * one. Call before `goto`. The returned function waits for an id, and gives it.
 */
export function watchConnectionId(page: Page): () => Promise<string> {
	let id: string | null = null;
	page.on('websocket', (socket) => {
		if (!/\/collab\?slot=\d$/.test(socket.url())) return;
		socket.on('framereceived', ({ payload }) => {
			const message = JSON.parse(String(payload)) as SocketMessage;
			if (message.type === 'welcome' && typeof message['connectionId'] === 'string') {
				id = message['connectionId'];
			}
		});
	});
	return async () => {
		await expect.poll(() => id, { message: 'the welcome of this page' }).not.toBeNull();
		return id!;
	};
}

/** The number in the presence control. */
export function presenceCount(page: Page): Locator {
	return page.getByTestId('presence-count');
}

/** Open the list of who is on the slot, and return its entries. */
export async function openPeople(page: Page): Promise<Locator> {
	const control = page.getByTestId('presence');
	if ((await control.getByRole('list').count()) === 0) await control.getByRole('button').click();
	return control.getByRole('listitem');
}

/** The History control in the segl bar. */
export function historyControl(page: Page): Locator {
	return page.getByTestId('history');
}

/**
 * Open the slot's history, wait for the server's list, and return its rows,
 * newest first. Each has the revision's number in `data-revision`.
 */
export async function openHistory(page: Page): Promise<Locator> {
	const control = historyControl(page);
	const panel = control.getByRole('group', { name: 'History of this slot' });
	if ((await panel.count()) === 0) await control.getByRole('button', { name: 'History' }).click();
	await expect(panel).toHaveAttribute('data-state', 'ready');
	return panel.getByRole('listitem');
}

/**
 * Restore one row of the open history: the press, and the press that confirms
 * it. The question names what goes: a whiteboard's canvas, or a slot's diagram.
 */
export async function restoreRow(
	row: Locator,
	what: 'canvas' | 'diagram' = 'canvas'
): Promise<void> {
	await row.getByRole('button', { name: /^Restore the version of / }).click();
	await expect(row).toContainText(`Replace the ${what} for everyone?`);
	await row.getByRole('button', { name: 'Restore it' }).click();
}

/** The Import control in the segl bar. */
export function importControl(page: Page): Locator {
	return page.getByTestId('import');
}

/** A file as a test hands one to the page. */
export interface TestFile {
	name: string;
	text: string;
	/** The type the browser gives it. A `.excalidraw` file from a folder has none. */
	type?: string;
}

/**
 * Choose a file to import, through the bar's Import button and the browser's
 * file dialog, and return the control's panel once it asks about that file.
 */
export async function chooseImport(page: Page, file: TestFile): Promise<Locator> {
	const control = importControl(page);
	const chooser = page.waitForEvent('filechooser');
	await control.getByRole('button', { name: 'Import', exact: true }).click();
	await (
		await chooser
	).setFiles({
		name: file.name,
		mimeType: file.type ?? '',
		buffer: Buffer.from(file.text)
	});
	const panel = control.getByRole('group', { name: 'Import a file into this slot' });
	await expect(panel).toContainText(file.name);
	return panel;
}

/**
 * Import the file the control is asking about: the press that confirms it. The
 * question names what goes, as a restore's does.
 */
export async function confirmImport(
	panel: Locator,
	what: 'canvas' | 'diagram' = 'canvas'
): Promise<void> {
	await expect(panel).toContainText(`Replace the ${what} for everyone?`);
	await panel.getByRole('button', { name: 'Import it' }).click();
}

/**
 * Take the browser's own save and open dialogs away from a page, before it
 * loads. Chromium has them, and Playwright cannot drive them. Without them
 * the editor saves a file as a download, as it does in Firefox and Safari,
 * and opens one through a file field, both of which a test can see.
 */
export async function withoutFilePickers(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const pickers = window as unknown as Record<string, unknown>;
		delete pickers['showSaveFilePicker'];
		delete pickers['showOpenFilePicker'];
	});
}

/**
 * Export the scene with the editor's own menu, "Save to…" and then "Save to
 * file", and return the file: its name, and its text as it was written to
 * `saveTo`. The page needs `withoutFilePickers`.
 */
export async function exportScene(page: Page, saveTo: string): Promise<TestFile> {
	await page.locator('[data-testid="main-menu-trigger"]').click();
	await page.locator('[data-testid="json-export-button"]').click();
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Save to file' }).click();
	const file = await download;
	await file.saveAs(saveTo);
	// The editor closes its dialog once the file is on its way.
	await expect(page.locator('.excalidraw .Modal')).toHaveCount(0);
	return { name: file.suggestedFilename(), text: readFileSync(saveTo, 'utf8') };
}

export interface SceneElement {
	id: string;
	type: string;
	isDeleted: boolean;
	version: number;
	x: number;
	y: number;
}

export interface SceneDocument {
	type: string;
	version: number;
	source: string;
	/** Without the deleted ones: the editor leaves them out of this document. */
	elements: SceneElement[];
	appState: Record<string, unknown>;
	/** Left out of a document made for storage: files are stored apart (T07). */
	files?: Record<string, unknown>;
}

/** The scene document the mounted editor would store. */
export async function sceneDocument(page: Page): Promise<SceneDocument> {
	// Between two slots there is no canvas for a moment.
	await page.waitForFunction(() => window.SEGL_CANVAS !== undefined);
	const text = await page.evaluate(() => window.SEGL_CANVAS!.document());
	return JSON.parse(text) as SceneDocument;
}

/** The ids of the elements on the canvas. */
export async function elementIds(page: Page): Promise<string[]> {
	return (await sceneDocument(page)).elements.map((element) => element.id);
}

/** One element on the canvas, or undefined when it is not there, or deleted. */
export async function elementOf(page: Page, id: string): Promise<SceneElement | undefined> {
	return (await sceneDocument(page)).elements.find((element) => element.id === id);
}

/**
 * Draw a rectangle with the mouse, `dx` and `dy` from the middle of the
 * canvas, and return its id. It is left selected, as the editor leaves it.
 */
export async function drawRectangle(page: Page, dx = 0, dy = 0): Promise<string> {
	const before = new Set(await elementIds(page));
	await page.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
	const canvas = (await page.locator('.excalidraw canvas.interactive').boundingBox())!;
	const x = canvas.x + canvas.width / 2 + dx;
	const y = canvas.y + canvas.height / 2 + dy;
	await page.mouse.move(x - 40, y - 25);
	await page.mouse.down();
	await page.mouse.move(x + 40, y + 25, { steps: 5 });
	await page.mouse.up();
	// Whatever else arrived meanwhile is someone else's, and is not a rectangle
	// this page drew at this place.
	const drawn = (await sceneDocument(page)).elements.filter(
		(element) => !before.has(element.id) && element.type === 'rectangle'
	);
	const mine = drawn.filter((element) => Math.abs(element.x + 40 - (x - canvas.x)) < 10);
	expect(mine, 'the rectangle this page just drew').toHaveLength(1);
	return mine[0]!.id;
}

export interface CanvasPeer {
	id: string;
	username: string;
	pointer: { x: number; y: number } | null;
}

/** The other connections the editor is drawing cursors for. */
export async function canvasPeers(page: Page): Promise<CanvasPeer[]> {
	await page.waitForFunction(() => window.SEGL_CANVAS !== undefined);
	return JSON.parse(await page.evaluate(() => window.SEGL_CANVAS!.peers())) as CanvasPeer[];
}

/** A color as red, green, blue. */
export type Rgb = readonly [number, number, number];

/**
 * A PNG file of one color: an image whose every pixel a test can know. A
 * `note` goes in a text chunk, which no browser paints: the same picture in
 * other bytes.
 */
export function png(width: number, height: number, [red, green, blue]: Rgb, note?: string): Buffer {
	const chunk = (type: string, data: Buffer): Buffer => {
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const whole = Buffer.alloc(body.length + 8);
		whole.writeUInt32BE(data.length, 0);
		body.copy(whole, 4);
		whole.writeUInt32BE(crc32(body), body.length + 4);
		return whole;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	// Eight bits a channel, RGB, no interlace.
	header.set([8, 2, 0, 0, 0], 8);
	// Each row starts with its filter, 0 for none.
	const row = Buffer.alloc(1 + width * 3);
	for (let x = 0; x < width; x += 1) row.set([red, green, blue], 1 + x * 3);
	const rows = Buffer.concat(Array.from({ length: height }, () => row));
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		...(note === undefined ? [] : [chunk('tEXt', Buffer.from(`Comment\0${note}`, 'latin1'))]),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

export interface CanvasImage {
	id: string;
	fileId: string | null;
	x: number;
	y: number;
	width: number;
	height: number;
	/** The type of the image's file, or null while the canvas does not hold the file. */
	mimeType: string | null;
}

/** The images on a page's canvas that are not deleted. */
export async function canvasImages(page: Page): Promise<CanvasImage[]> {
	await page.waitForFunction(() => window.SEGL_CANVAS !== undefined);
	return JSON.parse(await page.evaluate(() => window.SEGL_CANVAS!.images())) as CanvasImage[];
}

/**
 * Place an image by dropping a file on the canvas, `x` and `y` from its top
 * left corner, as a person drags one in from a folder. `file` is a PNG, as
 * `png` makes. Returns the image once the editor holds it with its file and
 * has given it the file's own size.
 *
 * Until the file is decoded the editor shows a placeholder of 100 by 100,
 * then sizes the element to the image and centers it where the placeholder
 * was. On a busy machine the file can already be held while the placeholder
 * is still there, and its place is not yet the one every browser ends with.
 */
export async function dropImage(
	page: Page,
	file: Buffer,
	x: number,
	y: number
): Promise<CanvasImage> {
	// A PNG's width and height are the first fields of its IHDR chunk.
	const size = `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
	const before = new Set((await canvasImages(page)).map((image) => image.id));
	await dropFile(page, { name: 'picture.png', type: 'image/png', bytes: file }, x, y);
	let placed: CanvasImage | undefined;
	await expect
		.poll(
			async () => {
				placed = (await canvasImages(page)).find((image) => !before.has(image.id));
				return placed ? `${placed.mimeType} ${placed.width}x${placed.height}` : null;
			},
			{ message: 'the dropped image is on the canvas with its file, at its own size' }
		)
		.toBe(`image/png ${size}`);
	return placed!;
}

/**
 * Drop a file on the canvas, `x` and `y` from its top left corner, as a
 * person drags one in from a folder.
 */
export async function dropFile(
	page: Page,
	file: { name: string; type: string; bytes: Buffer },
	x: number,
	y: number
): Promise<void> {
	const canvas = page.locator('.excalidraw canvas.interactive');
	const box = (await canvas.boundingBox())!;
	const dataTransfer = await page.evaluateHandle(
		([base64, name, type]) => {
			const binary = atob(base64);
			const bytes = new Uint8Array(binary.length);
			for (let index = 0; index < binary.length; index += 1)
				bytes[index] = binary.charCodeAt(index);
			const transfer = new DataTransfer();
			transfer.items.add(new File([bytes], name, { type }));
			return transfer;
		},
		[file.bytes.toString('base64'), file.name, file.type] as const
	);
	await canvas.dispatchEvent('drop', { dataTransfer, clientX: box.x + x, clientY: box.y + y });
}

/** One image on a page's canvas, or undefined when it is not there. */
export async function imageOf(page: Page, id: string): Promise<CanvasImage | undefined> {
	return (await canvasImages(page)).find((image) => image.id === id);
}

/**
 * The color the canvas shows in the middle of an image, as the page painted
 * it. The canvas is not scrolled or zoomed in these tests, so the image is
 * where its element says. An image without its file is painted as a gray
 * placeholder, which is no test's color.
 */
export async function colorOf(page: Page, image: CanvasImage): Promise<number[]> {
	return page.evaluate(
		([x, y]) => {
			const canvas = document.querySelector<HTMLCanvasElement>('.excalidraw canvas.static')!;
			const scale = canvas.width / canvas.getBoundingClientRect().width;
			const pixel = canvas
				.getContext('2d')!
				.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1);
			return Array.from(pixel.data.slice(0, 3));
		},
		[image.x + image.width / 2, image.y + image.height / 2] as const
	);
}

/** Wait until a page paints an image in its own color. */
export async function expectPainted(page: Page, id: string, color: Rgb): Promise<void> {
	await expect
		.poll(
			async () => {
				const image = await imageOf(page, id);
				return image === undefined ? null : await colorOf(page, image);
			},
			{ message: `image ${id} is painted` }
		)
		.toEqual([...color]);
}
