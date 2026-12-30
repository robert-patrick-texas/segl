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
 * T-024, Diagram mode on slot 9: drawio's editor, co-editing, and the pen.
 * T-027 to T-029 (T19): a whole-diagram load that keeps the page and waits
 * for a press, History and restore, and the others' selections. T-032 (T20):
 * the pen the server frees from an idle holder. And T-024 again since T20:
 * a read-only frame's toolbar inserts nothing. T-027 again since T21: a turn
 * to a page sends nothing but a label it closes, and the label editor's
 * report after drawio's own startEditing. And T-027 again: an undo or redo
 * of a turn sends no copy. An undo or redo is marked a turn only when its
 * step holds turns alone. An undo or redo goes past a step on a page that
 * another browser deleted, and never puts that page back.
 *
 * Every test draws its own rectangles and counts them, or finds them by id,
 * since the three projects share one server and the room keeps what was
 * drawn. A test that needs pages adds them until the diagram has enough, so
 * the diagram gains pages as the tests run. A restart is in
 * `durability.spec.ts`, and a viewer in `access.spec.ts`.
 *
 * `window.SEGL_DIAGRAM.repair()` loads the whole diagram again by the path a
 * drift takes, and its `selection()` is this browser's selection as the frame
 * last reported it.
 */
import {
	expect,
	type APIRequestContext,
	type Locator,
	type Page,
	type WebSocketRoute
} from '@playwright/test';
import {
	area,
	atLeastPages,
	cellMiddle,
	cellOf,
	clickNothing,
	contentOf,
	diagramCounts,
	diagramXml,
	dragCell,
	drawCell,
	drawio,
	drawioFolder,
	drawShape,
	expectLoads,
	expectReadOnly,
	expectVertices,
	headXml,
	openDiagram,
	opened,
	outlineOff,
	outlines,
	overDiagram,
	pageIds,
	penStatus,
	placeOf,
	pressInserts,
	repair,
	scaleOf,
	selectionOf,
	sentSince,
	settled,
	shapes,
	shownPage,
	turnBoth,
	turnTo,
	vertexCount,
	vertices,
	zoomDiagram,
	type Area
} from './diagram.ts';
import {
	collabUrl,
	expectSaved,
	historyControl,
	mountOf,
	openHistory,
	restoreRow,
	slotEpoch,
	SLOTS,
	tapSockets,
	test,
	watchConnectionId,
	type SocketMessage,
	type SocketTap
} from './pages.ts';

async function headVertices(page: Page): Promise<number> {
	const reply = await page.request.get(`api/v1/slots/${SLOTS.diagram}/scene`);
	const body = (await reply.json()) as { scene: { diagram: string } };
	return vertexCount(body.scene.diagram);
}

test('slot 9 is drawio’s editor under the bar, which says Diagram mode', async ({ page }) => {
	await openDiagram(page);

	const bar = page.locator('header.segl-bar');
	await expect(bar.locator('.segl-bar__mode')).toHaveText('Diagram mode');
	await expect(penStatus(page)).toContainText('Pen free');
	// History and Import are here, as on a whiteboard.
	await expect(historyControl(page).getByRole('button', { name: 'History' })).toBeVisible();
	await expect(bar.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
	// drawio's own panel has its network and Cisco sets.
	const sets = drawio(page);
	await expect(sets.getByText('Network 2018', { exact: true })).toBeVisible();
	await expect(sets.getByText('Cisco 19 / Routing WAN', { exact: true })).toBeVisible();
	// No Save or Exit: the diagram is saved as it changes.
	await expect(sets.getByRole('button', { name: /^(Save|Exit)$/ })).toHaveCount(0);
});

test('two browsers on slot 9 see each other’s shapes', async ({ page, person }) => {
	await openDiagram(page);
	const other = await person('Bravo2');
	await openDiagram(other);
	const before = await vertices(page);

	await drawShape(page);
	await expectVertices(other, before + 1);
	await drawShape(other);
	await expectVertices(page, before + 2);

	await expectSaved(page);
	await expectSaved(other);
	expect(await diagramXml(page)).toBe(await diagramXml(other));
	expect(await headVertices(page)).toBe(before + 2);
});

test('each draws at the same time, and both shapes remain in both', async ({ page, person }) => {
	await openDiagram(page);
	const other = await person('Bravo2');
	await openDiagram(other);
	const before = await vertices(page);

	await Promise.all([drawShape(page), drawShape(other)]);

	await expectVertices(page, before + 2);
	await expectVertices(other, before + 2);
	await expectSaved(page);
	await expectSaved(other);
	await expect.poll(() => headVertices(page)).toBe(before + 2);
});

test('a reload keeps the diagram', async ({ page }) => {
	await openDiagram(page);
	const before = await vertices(page);
	await drawShape(page);
	await expectSaved(page);

	await page.reload();
	await openDiagram(page, page.url());

	await expectVertices(page, before + 1);
});

test('one browser takes the pen: the other sees its changes and cannot edit, then takes it in turn', async ({
	page,
	person
}) => {
	await openDiagram(page);
	const other = await person('Bravo2');
	await openDiagram(other);
	const before = await vertices(page);

	await page.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('You have the pen');
	await expect(penStatus(other)).toContainText('Pen: Tester');

	// The watcher's drawio is read-only: a click on a shape adds nothing.
	await shapes(other).first().click();
	await drawShape(page);
	await expectVertices(other, before + 1);
	await expectVertices(page, before + 1);

	await other.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bravo2');
	await shapes(page).first().click();
	await drawShape(other);
	await expectVertices(page, before + 2);
	await expectVertices(other, before + 2);

	await other.getByRole('button', { name: 'Give pen back' }).click();
	await expect(penStatus(page)).toContainText('Pen free');
	await drawShape(page);
	await expectVertices(other, before + 3);
});

test('the holder leaves, and the pen is free', async ({ page, person }) => {
	await openDiagram(page);
	const other = await person('Bravo2');
	await openDiagram(other);
	await other.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bravo2');

	await other.close();

	await expect(penStatus(page)).toContainText('Pen free');
	const before = await vertices(page);
	await drawShape(page);
	await expectVertices(page, before + 1);
	await expectSaved(page);
	expect(await diagramCounts(page)).toEqual({ mismatches: 0, reloads: 0 });
});

test('Diagram mode asks for nothing off its origin, sets no cookie, and stays in its mount', async ({
	page,
	baseURL
}) => {
	const { origin, basePath } = mountOf(baseURL);
	const outside: string[] = [];
	const local: string[] = [];
	const cookies: string[] = [];
	const sockets: string[] = [];
	page.on('websocket', (socket) => sockets.push(socket.url()));
	await page.context().route('**/*', async (route) => {
		const url = new URL(route.request().url());
		if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
		if (url.origin !== origin) {
			outside.push(url.href);
			return route.abort('internetdisconnected');
		}
		local.push(url.pathname);
		return route.continue();
	});
	page.on('response', async (response) => {
		if ((await response.headerValue('set-cookie')) !== null) cookies.push(response.url());
	});

	await openDiagram(page);
	const before = await vertices(page);
	await drawShape(page);
	await expectSaved(page);
	await page.waitForLoadState('networkidle');

	expect(outside).toEqual([]);
	expect(cookies).toEqual([]);
	expect(sockets).toEqual([collabUrl(baseURL, SLOTS.diagram)]);
	expect(local.every((path) => path.startsWith(basePath))).toBe(true);
	expect(local).toContain(`${basePath}${await drawioFolder(page)}js/app.min.js`);
	// drawio keeps its settings beside segl's, under keys of its own.
	const keys = await drawio(page)
		.locator('body')
		.evaluate(() => Object.keys(localStorage));
	expect(keys.filter((key) => !key.startsWith('segl:'))).toEqual(['.drawio-config']);
	// No service worker: drawio's offline mode is off.
	expect(
		await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)
	).toBe(0);
	await expectVertices(page, before + 1);
});

/**
 * How far apart two views of one frame are, in pixels of its screen: the
 * most that a corner of the area moved.
 */
function viewMoved(before: Area, after: Area, scale: number): number {
	return (
		Math.max(
			Math.abs(after.x - before.x),
			Math.abs(after.y - before.y),
			Math.abs(after.x + after.width - (before.x + before.width)),
			Math.abs(after.y + after.height - (before.y + before.height))
		) * scale
	);
}

test('a browser on page 3 that loads the whole diagram stays on page 3, at the same view, with its selection kept', async ({
	page
}) => {
	// T-027.
	await openDiagram(page);
	await atLeastPages(page, 3);
	const third = await turnTo(page, 2);
	// A view of its own on that page, two steps in, which a plain load would lose.
	const plain = await scaleOf(page);
	await zoomDiagram(page, -400);
	await zoomDiagram(page, -400);
	const cell = await drawCell(page);
	await expectSaved(page);
	const scale = await scaleOf(page);
	expect(Math.abs(scale / plain - 1)).toBeGreaterThan(0.2);
	const before = await settled(page, () => area(page));
	expect(before.page).toBe(third);
	await expect.poll(() => selectionOf(page)).toEqual({ page: third, cells: [cell] });
	const { reloads } = await diagramCounts(page);

	await repair(page);

	await expectLoads(page, reloads + 1);
	await expect.poll(() => shownPage(page)).toBe(third);
	const after = await settled(page, () => area(page));
	expect(after.page).toBe(third);
	expect(viewMoved(before, after, scale)).toBeLessThanOrEqual(2);
	await expect.poll(() => selectionOf(page)).toEqual({ page: third, cells: [cell] });
	expect(await shownPage(page)).toBe(third);
	// The turn back was quiet: a load leaves nothing to undo, so Undo turns no page.
	await drawio(page).locator('.geDiagramContainer').press('Control+z');
	await page.waitForTimeout(500);
	expect(await shownPage(page)).toBe(third);
	expect(await cellOf(page, cell)).toBeDefined();
});

test('an empty page keeps its view across a whole-diagram load', async ({ page }) => {
	// T-027. drawio sets no scale of its own on an empty page.
	await openDiagram(page);
	await drawio(page).locator('.geControlTab[title="Insert page" i]').click();
	await expectSaved(page);
	const empty = (await area(page)).page;
	expect(
		(await contentOf(page)).cells.filter((cell) => cell.page === empty && cell.vertex)
	).toEqual([]);
	const plain = await scaleOf(page);
	await zoomDiagram(page, -400);
	await zoomDiagram(page, -400);
	const scale = await scaleOf(page);
	expect(Math.abs(scale / plain - 1)).toBeGreaterThan(0.2);
	const before = await settled(page, () => area(page));
	const { reloads } = await diagramCounts(page);

	await repair(page);

	await expectLoads(page, reloads + 1);
	const after = await settled(page, () => area(page));
	expect(after.page).toBe(empty);
	expect(viewMoved(before, after, scale)).toBeLessThanOrEqual(2);
});

test('a shape drawn just as a load comes still takes its label', async ({ page }) => {
	// T-027. drawio selects a shape from its panel again some 200 ms after
	// the click, by the cell it had: a load in between left a cell the
	// diagram no longer holds selected, and F2 opened no label editor.
	await openDiagram(page);
	const before = new Set((await contentOf(page)).cells.map((cell) => cell.id));
	const { reloads } = await diagramCounts(page);
	await drawShape(page);
	await repair(page);
	await expectLoads(page, reloads + 1);
	let added: string[] = [];
	await expect
		.poll(async () => {
			added = (await contentOf(page)).cells
				.filter((cell) => cell.vertex && !before.has(cell.id))
				.map((cell) => cell.id);
			return added.length;
		})
		.toBe(1);
	const cell = added[0]!;
	await expect.poll(async () => (await selectionOf(page))?.cells).toEqual([cell]);

	await drawio(page).locator('.geDiagramContainer').press('F2');
	await page.keyboard.type('Core');
	await clickNothing(page);

	await expect.poll(async () => (await cellOf(page, cell))?.label).toBe('Core');
	await expectSaved(page);
	// No label editor is still taken for open: the next load comes.
	await repair(page);
	await expectLoads(page, reloads + 2);
	expect((await cellOf(page, cell))?.label).toBe('Core');
});

/**
 * What a test reaches of drawio's editor in the frame: the label editor, the
 * cells, the pages, and a step to undo.
 */
interface DrawioCell {
	getId(): string;
}
interface DrawioGraph {
	view: { currentRoot: DrawioCell | null };
	groupCells(group: null, border: number, cells: DrawioCell[]): DrawioCell;
	insertVertex(
		parent: DrawioCell,
		id: null,
		value: string,
		x: number,
		y: number,
		width: number,
		height: number
	): DrawioCell;
	removeCells(cells: DrawioCell[]): void;
	enterGroup(cell: DrawioCell): void;
	model: {
		getCell(id: string): DrawioCell | null;
		beginUpdate(): void;
		endUpdate(): void;
		execute(change: unknown): void;
		setValue(cell: DrawioCell, value: string): void;
	};
	startEditingAtCell(cell: DrawioCell): void;
	isEditing(): boolean;
}
interface DrawioUi {
	editor: { graph: DrawioGraph };
	pages: unknown[];
	createPage(): unknown;
	getPageById(id: string): unknown;
	removePage(page: unknown): void;
	movePage(from: number, to: number): void;
}
type DrawioWindow = Window & {
	EditorUi: {
		prototype: {
			createLoadMessage(this: DrawioUi, ...args: unknown[]): unknown;
		};
	};
	/** drawio's change that turns to a page. */
	SelectPage: new (ui: DrawioUi, page: unknown) => unknown;
	/** drawio's change that adds a page, and turns to one unless `noSelect` is set. */
	ChangePage: new (
		ui: DrawioUi,
		page: unknown,
		select: unknown,
		index: number,
		noSelect: boolean
	) => unknown;
	seglKept?: { ui: DrawioUi; graph: DrawioGraph; cell: DrawioCell };
};

/**
 * Keep drawio's editor and graph, and the cell of this id as it is now, in
 * the frame. drawio keeps no global handle on its editor. So the test asks
 * for an export, and takes the editor as drawio's `createLoadMessage` makes
 * the answer.
 */
async function keepCell(page: Page, id: string): Promise<void> {
	await drawio(page)
		.locator('body')
		.evaluate(async (_body, cellId) => {
			const frame = window as unknown as DrawioWindow;
			const drawioUi = frame.EditorUi.prototype;
			const create = drawioUi.createLoadMessage;
			const ui = await new Promise<DrawioUi>((resolve) => {
				drawioUi.createLoadMessage = function (...args) {
					drawioUi.createLoadMessage = create;
					resolve(this);
					return create.apply(this, args);
				};
				void window.parent.SEGL_DIAGRAM!.xml();
			});
			const graph = ui.editor.graph;
			frame.seglKept = { ui, graph, cell: graph.model.getCell(cellId)! };
		}, id);
}

/**
 * Call drawio's own `startEditingAtCell` in the frame, as F2 does, on the
 * cell kept. Return whether the diagram still holds that cell, and whether
 * drawio then has a label editor open.
 */
async function editKept(page: Page): Promise<{ held: boolean; editing: boolean }> {
	return drawio(page)
		.locator('body')
		.evaluate(() => {
			const { graph, cell } = (window as unknown as DrawioWindow).seglKept!;
			graph.startEditingAtCell(cell);
			return { held: graph.model.getCell(cell.getId()) === cell, editing: graph.isEditing() };
		});
}

/** A message from drawio's frame to the page, as `hear` keeps it. */
interface Heard {
	event: unknown;
	editing?: unknown;
	turn?: unknown;
	/** Whether it held a patch. */
	patch: boolean;
}

/**
 * Keep, in the page, each message drawio's frame sends it from now on, in
 * order. The page's own listener still takes each one.
 */
async function hear(page: Page): Promise<void> {
	await page.evaluate(() => {
		const kept: Heard[] = [];
		(window as unknown as { seglHeard: Heard[] }).seglHeard = kept;
		window.addEventListener('message', (message) => {
			if (typeof message.data !== 'string') return;
			try {
				const { event, editing, turn, patch } = JSON.parse(message.data) as Record<string, unknown>;
				kept.push({ event, editing, turn, patch: patch != null });
			} catch {
				// Not JSON: not the frame's.
			}
		});
	});
}

/** The messages of this event that the page heard since `hear`. */
async function heard(page: Page, event: string): Promise<Heard[]> {
	return page.evaluate(
		(name) =>
			(window as unknown as { seglHeard: Heard[] }).seglHeard.filter((m) => m.event === name),
		event
	);
}

/** What the frame told the page of the label editor since `hear`: true for open. */
async function editingTold(page: Page): Promise<unknown[]> {
	return (await heard(page, 'editing')).map((message) => message.editing);
}

test('drawio opens no label editor for a cell the diagram no longer holds, and loads still come', async ({
	page
}) => {
	// T-027 (T21). After drawio's startEditing, PostConfig.js tells the page
	// whether a label editor opened: drawio opens none for a cell it does not
	// show. No action of a person reaches that case since T19, which swaps a
	// selected cell that a load replaced. So the test calls drawio's own
	// startEditing on such a cell.
	await openDiagram(page);
	const cell = await drawCell(page);
	await expectSaved(page);
	await keepCell(page, cell);
	const { reloads } = await diagramCounts(page);
	await hear(page);

	// On the cell the diagram holds, a label editor opens, and a load waits
	// for it. drawio's startEditing first closes any editor, so the frame
	// tells the page twice: closed, then open.
	expect(await editKept(page)).toEqual({ held: true, editing: true });
	await expect.poll(() => editingTold(page)).toEqual([false, true]);
	await repair(page);
	await page.waitForTimeout(600);
	expect((await diagramCounts(page)).reloads).toBe(reloads);
	await drawio(page).locator('.mxCellEditor').press('Escape');
	await expectLoads(page, reloads + 1);

	// The load replaced the cell: drawio opens no label editor for the one
	// kept, and the frame tells the page so. If drawio stops before its
	// startEditing for such a cell, no message comes, and the test fails: it
	// no longer reaches the report.
	const told = (await editingTold(page)).length;
	expect(await editKept(page)).toEqual({ held: false, editing: false });
	await expect.poll(async () => (await editingTold(page)).slice(told)).toEqual([false, false]);
	// The page knows no label is being typed: the next load comes.
	await repair(page);
	await expectLoads(page, reloads + 2);
});

test('a press that ends in a cancel, a lost focus, or a move with no button lets a load come', async ({
	page
}) => {
	// T-027. drawio's frame sees no release for these, so it ends the press
	// itself. A real cancel and a real loss of focus cannot be made with a
	// mouse here, so the frame is sent the events a browser sends.
	await openDiagram(page);
	const frame = drawio(page).locator('body');
	const endings = ['pointercancel', 'blur', 'pointermove'] as const;
	for (const [index, ending] of endings.entries()) {
		const pointerId = 70 + index;
		const { reloads } = await diagramCounts(page);
		await frame.evaluate((_body, id) => {
			window.dispatchEvent(new PointerEvent('pointerdown', { pointerId: id, buttons: 1 }));
		}, pointerId);
		await repair(page);
		// The press holds the load.
		await page.waitForTimeout(600);
		expect((await diagramCounts(page)).reloads, `held before the ${ending}`).toBe(reloads);

		await frame.evaluate(
			(_body, [id, kind]) => {
				const event =
					kind === 'blur'
						? new FocusEvent('blur')
						: new PointerEvent(kind, { pointerId: id, buttons: 0 });
				window.dispatchEvent(event);
			},
			[pointerId, ending] as const
		);

		await expectLoads(page, reloads + 1);
	}
});

test('a load that comes during a drag waits for the release, and every browser keeps the move', async ({
	page,
	person
}) => {
	// T-027.
	const tap = await tapSockets(page);
	const other = await person('Bea');
	await openDiagram(page);
	await openDiagram(other);
	const cell = await drawCell(page);
	await expectSaved(page);
	await expect.poll(async () => (await cellOf(other, cell)) !== undefined).toBe(true);
	const start = (await cellOf(page, cell))!;
	const scale = await scaleOf(page);
	const from = await cellMiddle(page, cell);
	const { reloads } = await diagramCounts(page);
	const asks = () => tap.sent.filter((message) => message.type === 'reload').length;
	const asked = asks();

	// Press on the shape and move part of the way, then a load is wanted.
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
	await repair(page);
	// While the button is down, the page asks for nothing and loads nothing.
	await page.waitForTimeout(1_000);
	expect(asks()).toBe(asked);
	expect((await diagramCounts(page)).reloads).toBe(reloads);

	// The rest of the way, and the release: the load comes now.
	await page.mouse.move(from.x + 100, from.y + 60, { steps: 5 });
	await page.mouse.up();
	await expectLoads(page, reloads + 1);
	expect(asks()).toBe(asked + 1);
	await expectSaved(page);

	// The whole move, less drawio's snap to its grid of 10.
	const moved = placeOf(await cellOf(page, cell))!;
	expect(Math.abs(moved.x - start.x - 100 / scale)).toBeLessThanOrEqual(10);
	expect(Math.abs(moved.y - start.y - 60 / scale)).toBeLessThanOrEqual(10);
	await expect.poll(async () => placeOf(await cellOf(other, cell))).toEqual(moved);
	await expect
		.poll(async () => placeOf(await cellOf(page, cell, await headXml(page))))
		.toEqual(moved);
});

interface DiagramRevision {
	revision: number;
	epoch: number;
}

async function diagramRevisions(request: APIRequestContext): Promise<DiagramRevision[]> {
	const reply = await request.get(`api/v1/slots/${SLOTS.diagram}/revisions`);
	expect(reply.status()).toBe(200);
	return ((await reply.json()) as { revisions: DiagramRevision[] }).revisions;
}

async function revisionXml(request: APIRequestContext, revision: number): Promise<string> {
	const reply = await request.get(`api/v1/slots/${SLOTS.diagram}/revisions/${revision}`);
	expect(reply.status()).toBe(200);
	return ((await reply.json()) as { scene: { diagram: string } }).scene.diagram;
}

/**
 * Draw a rectangle that gets a history row of its own, and return its id and
 * that row. The server keeps at most one row a second while people draw, so
 * the drawing waits until the newest row is older than that.
 */
async function drawRevision(
	page: Page,
	request: APIRequestContext
): Promise<{ id: string; revision: number }> {
	await page.waitForTimeout(1_100);
	const id = await drawCell(page);
	await expectSaved(page);
	let revision = 0;
	await expect
		.poll(
			async () => {
				revision = (await diagramRevisions(request))[0]?.revision ?? 0;
				return revision > 0 && (await cellOf(page, id, await revisionXml(request, revision)));
			},
			{ message: `the newest revision holds shape ${id}` }
		)
		.toBeTruthy();
	return { id, revision };
}

test('a restore from History on slot 9 reaches both browsers, each on its own page', async ({
	page,
	person,
	request
}) => {
	// T-028.
	const mine = watchConnectionId(page);
	const other = await person('Bea');
	await openDiagram(page);
	await openDiagram(other);
	await atLeastPages(page, 3);
	const second = await turnTo(page, 1);
	const third = await turnTo(other, 2);
	// The head has the pages, whether this test added them or found them.
	await expect
		.poll(async () => (await contentOf(page, await headXml(page))).pages)
		.toEqual(expect.arrayContaining([second, third]));
	const epoch = await slotEpoch(request, SLOTS.diagram);

	// Two revisions: the first shape, then both.
	const first = await drawRevision(page, request);
	const later = await drawRevision(page, request);
	const older = await contentOf(page, await revisionXml(request, first.revision));
	expect(older.pages).toEqual(expect.arrayContaining([second, third]));
	expect(older.cells.map((cell) => cell.id)).not.toContain(later.id);
	await expect.poll(async () => (await cellOf(other, later.id)) !== undefined).toBe(true);

	const rows = await openHistory(page);
	const restored = page.waitForRequest((asked) => asked.url().endsWith('/restore'));
	await restoreRow(rows.and(page.locator(`[data-revision="${first.revision}"]`)), 'diagram');
	// The restore names its connection, so the server can tell the pen holder's.
	expect((await restored).postDataJSON()).toEqual({
		revision: first.revision,
		displayName: 'Tester',
		connectionId: await mine()
	});

	// Both browsers load the restored diagram, and each stays on its page.
	for (const [browser, shown] of [
		[page, second],
		[other, third]
	] as const) {
		await expect.poll(async () => (await cellOf(browser, later.id)) === undefined).toBe(true);
		expect(await cellOf(browser, first.id)).toBeDefined();
		expect((await settled(browser, () => area(browser))).page).toBe(shown);
		expect(await shownPage(browser)).toBe(shown);
	}
	expect(await slotEpoch(request, SLOTS.diagram)).toBe(epoch + 1);
	// The open list read itself again: the restore is its newest row, and the
	// row under it is the diagram it replaced.
	await expect(rows.first()).toHaveAttribute('data-epoch', String(epoch + 1));
	await expect(rows.first()).toContainText('Tester');
	await expect(rows.first()).toContainText('replacement');
	await expect(rows.nth(1).locator('[data-kept="restore"]')).toBeVisible();

	// Drawing goes on, and is saved, in the diagram that came back.
	await page.keyboard.press('Escape');
	const next = await drawCell(page);
	await expectSaved(page);
	await expect.poll(async () => (await cellOf(other, next)) !== undefined).toBe(true);
	const head = (await contentOf(page, await headXml(page))).cells.map((cell) => cell.id);
	expect(head).toEqual(expect.arrayContaining([first.id, next]));
	expect(head).not.toContain(later.id);
});

test('while another holds the pen, History on slot 9 shows no Restore', async ({
	page,
	person,
	request
}) => {
	// T-028.
	const mine = watchConnectionId(page);
	const holder = await person('Bea');
	await openDiagram(page);
	await openDiagram(holder);
	// A row of this test's own to list.
	const drawn = await drawRevision(page, request);
	await holder.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bea');
	const epoch = await slotEpoch(request, SLOTS.diagram);
	const restore = /^Restore the version of /;

	const rows = await openHistory(page);
	await expect(rows.and(page.locator(`[data-revision="${drawn.revision}"]`))).toBeVisible();
	await expect(historyControl(page).getByRole('button', { name: restore })).toHaveCount(0);
	await expect(historyControl(page)).toContainText('Restoring needs the pen.');
	// The server refuses one from this browser too, and nothing is restored.
	const refused = await request.post(`api/v1/slots/${SLOTS.diagram}/restore`, {
		data: { revision: drawn.revision, displayName: 'Tester', connectionId: await mine() }
	});
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'pen_held' });
	expect(await slotEpoch(request, SLOTS.diagram)).toBe(epoch);
	// The holder may restore.
	const theirs = await openHistory(holder);
	await expect(theirs.first().getByRole('button', { name: restore })).toBeVisible();

	// The pen comes back, and with it Restore.
	await holder.getByRole('button', { name: 'Give pen back' }).click();
	await expect(penStatus(page)).toContainText('Pen free');
	await expect(rows.first().getByRole('button', { name: restore })).toBeVisible();
});

test('each browser sees the other’s selection outlined, on its page and not on another', async ({
	page,
	person
}) => {
	// T-029.
	const mine = watchConnectionId(page);
	await openDiagram(page);
	await atLeastPages(page, 2);
	const first = await turnTo(page, 0);
	const cell = await drawCell(page);
	await expectSaved(page);
	await expect.poll(() => selectionOf(page)).toEqual({ page: first, cells: [cell] });
	const me = await mine();

	// A browser that comes later sees the selection already made.
	const other = await person('Bea');
	const theirs = watchConnectionId(other);
	await openDiagram(other);
	expect((await area(other)).page).toBe(first);
	const outline = outlines(other, me, cell);
	await expect(outline).toBeVisible();
	await expect.poll(() => outlineOff(other, outline, cell)).toBeLessThanOrEqual(2);

	// And the first sees the second's. Neither outlines its own.
	const their = await drawCell(other);
	const them = await theirs();
	const theirOutline = outlines(page, them, their);
	await expect(theirOutline).toBeVisible();
	await expect.poll(() => outlineOff(page, theirOutline, their)).toBeLessThanOrEqual(2);
	await expect(outlines(page, me)).toHaveCount(0);
	await expect(outlines(other, them)).toHaveCount(0);
	// In the other person's cursor color.
	await overDiagram(other);
	const cursor = drawio(page).locator('.segl-cursor');
	await expect(cursor).toBeVisible();
	const color = await cursor
		.locator('svg path')
		.last()
		.evaluate((arrow) => getComputedStyle(arrow).fill);
	// The frame may draw the outline again meanwhile, and a node it removed
	// has no style: read again until the color shows.
	await expect
		.poll(() =>
			theirOutline
				.evaluate(
					(node) =>
						[node, ...Array.from(node.querySelectorAll('*'))].map(
							(el) => getComputedStyle(el).stroke
						),
					undefined,
					{ timeout: 1000 }
				)
				.catch(() => [])
		)
		.toContain(color);

	// On another page the first's selection is not outlined. Back on its page, it is.
	await turnTo(other, 1);
	await expect(outlines(other, me)).toHaveCount(0);
	await turnTo(other, 0);
	await expect(outline).toBeVisible();
	await expect.poll(() => outlineOff(other, outline, cell)).toBeLessThanOrEqual(2);

	// A load in the other browser replaces the cells, and the outline is drawn again.
	await outline.evaluate((node) => node.setAttribute('data-test', 'before the load'));
	const { reloads } = await diagramCounts(other);
	await repair(other);
	await expectLoads(other, reloads + 1);
	const redrawn = drawio(other).locator(
		`.segl-selection[data-segl-id="${me}"][data-segl-cell="${cell}"]:not([data-test])`
	);
	await expect(redrawn).toBeVisible();
	await expect.poll(() => outlineOff(other, redrawn, cell)).toBeLessThanOrEqual(2);
});

test('the outline follows a moved shape, and goes when the other selects nothing', async ({
	page,
	person
}) => {
	// T-029.
	const mine = watchConnectionId(page);
	const other = await person('Bea');
	await openDiagram(page);
	await openDiagram(other);
	const cell = await drawCell(page);
	await expectSaved(page);
	const outline = outlines(other, await mine(), cell);
	await expect(outline).toBeVisible();
	const start = (await cellOf(other, cell))!;
	const before = (await outline.boundingBox())!;

	await dragCell(page, cell, 100, 60);

	// The shape moves in the other browser, and its outline with it.
	await expect.poll(async () => (await cellOf(other, cell))?.x).not.toBe(start.x);
	await expect.poll(() => outlineOff(other, outline, cell)).toBeLessThanOrEqual(2);
	const after = (await outline.boundingBox())!;
	expect(after.x - before.x).toBeGreaterThan(50);
	expect(after.y - before.y).toBeGreaterThan(30);

	await clickNothing(page);

	await expect.poll(() => selectionOf(page)).toBeNull();
	await expect(outlines(other, await mine())).toHaveCount(0);
});

/** What the holder's bar says once the server freed the pen from them for being idle (T20). */
const PEN_FREED = 'Pen freed: you were idle';

/** The bar's sign of a follow. */
function following(page: Page): Locator {
	return page.locator('header.segl-bar .segl-bar__following');
}

/**
 * Stand between a page and slot 9's socket, and speak as the server's idle
 * timer does. The server frees the pen from a holder who has sent nothing a
 * person does for 10 minutes, a constant that no test waits for. So the
 * test gives the pen back for the holder, on the holder's socket, and the
 * `pen` that frees it reaches each armed page with the reason the timer
 * adds, `"reason": "idle"`. The holder's page itself does nothing, as a
 * person who walked away.
 */
async function idleTimer(page: Page): Promise<{ arm(): void; fire(): void }> {
	let armed = false;
	const servers: WebSocketRoute[] = [];
	await page.routeWebSocket(/\/collab\?slot=\d$/, (route) => {
		const server = route.connectToServer();
		servers.push(server);
		route.onMessage((message) => server.send(message));
		server.onMessage((message) => {
			const parsed = JSON.parse(String(message)) as SocketMessage;
			if (armed && parsed.type === 'pen' && parsed['holder'] === null) {
				armed = false;
				route.send(JSON.stringify({ ...parsed, reason: 'idle' }));
				return;
			}
			route.send(message);
		});
	});
	return {
		arm() {
			armed = true;
		},
		fire() {
			servers.at(-1)!.send(JSON.stringify({ type: 'pen', take: false }));
		}
	};
}

test('a pen freed from an idle holder: that bar says why, the others say Pen free, and every frame is editable', async ({
	page,
	person
}) => {
	// T-032.
	const timer = await idleTimer(page);
	const other = await person('Bea');
	const otherTimer = await idleTimer(other);
	await openDiagram(page);
	await openDiagram(other);
	await page.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('You have the pen');
	await expect(penStatus(other)).toContainText('Pen: Tester');
	await expect(following(other)).toHaveText(/Following Tester/);
	const before = await vertices(page);

	timer.arm();
	otherTimer.arm();
	timer.fire();

	await expect(penStatus(page)).toContainText(PEN_FREED);
	await expect(penStatus(page)).toHaveAttribute('data-pen', 'free');
	await expect(penStatus(page).getByRole('button', { name: 'Take pen' })).toBeVisible();
	await expect(penStatus(other)).toContainText('Pen free');
	await expect(penStatus(other)).not.toContainText(PEN_FREED);
	// The follow the take started ends, as at a give-back.
	await expect(following(other)).toBeHidden();

	// Each frame is editable, and the server takes what each draws.
	await drawShape(other);
	await expectVertices(page, before + 1);
	await drawShape(page);
	await expectVertices(other, before + 2);
	await expectSaved(page);
	await expectSaved(other);
	await expect.poll(() => headVertices(page)).toBe(before + 2);
	// A drawing moves no pen, and the phrase stays.
	await expect(penStatus(page)).toContainText(PEN_FREED);

	// It goes at the next change of the pen.
	await other.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bea');
	await other.getByRole('button', { name: 'Give pen back' }).click();
	await expect(penStatus(page)).toContainText('Pen free');
	await expect(penStatus(page)).not.toContainText(PEN_FREED);
	// A pen given back is not a pen freed: the one who gave it sees Pen free.
	await expect(penStatus(other)).toContainText('Pen free');
	await expect(penStatus(other)).not.toContainText(PEN_FREED);
});

/** The ids of the cells of a page's diagram, or of this XML, in order. */
async function cellIds(page: Page, xml?: string): Promise<string[]> {
	return (await contentOf(page, xml)).cells.map((cell) => cell.id).sort();
}

test('while another holds the pen, the toolbar adds nothing to the diagram', async ({
	page,
	person
}) => {
	// T-024. Shapes, Table, Insert, and Draw. drawio 32.8.0 turns Shapes
	// and Table off in a read-only frame, where they inserted shapes before
	// (jgraph/drawio#5865): the page sent the patch, and the server refused it.
	const tap = await tapSockets(page);
	const holder = await person('Bea');
	await openDiagram(page);
	await openDiagram(holder);
	await holder.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bea');
	await expectReadOnly(page);
	const mine = await cellIds(page);
	const theirs = await cellIds(holder);
	const head = await cellIds(page, await headXml(page));
	const counts = await diagramCounts(page);
	const said = tap.sent.length;
	const before = `${await vertices(page)} vertices before`;

	const shown = await pressInserts(page);
	await page.waitForTimeout(1_000);

	// The frame, the socket, the server, and the holder's frame: all as before.
	expect(await cellIds(page), [before, ...shown].join('; ')).toEqual(mine);
	const patches = tap.sent.slice(said).filter((message) => message.type === 'patch');
	expect(patches.length, `patches sent; ${[before, ...shown].join('; ')}`).toBe(0);
	expect(await diagramCounts(page)).toEqual(counts);
	expect(await cellIds(page, await headXml(page))).toEqual(head);
	expect(await cellIds(holder)).toEqual(theirs);
	// drawio 32.8.0 opens neither a picker nor a grid in a read-only frame.
	expect(opened(shown)).toEqual([]);
});

test('a watcher who turns pages while the pen is held sends no copy, and no later patch loads a diagram', async ({
	page,
	person
}) => {
	// T-027 (T21). A page that sent a copy for a turn while another held the
	// pen was refused with pen_held, and loaded the whole diagram.
	await openDiagram(page);
	await atLeastPages(page, 3);
	await turnTo(page, 0);
	const watcher = await person('Bea');
	const tap = await tapSockets(watcher);
	// A window of another size. drawio writes each page's settings from the
	// frame's view as it shows the page, and they differ from frame to frame.
	await watcher.setViewportSize({ width: 1240, height: 720 });
	// A join loads the whole diagram, on its first page.
	await openDiagram(watcher);
	await page.getByRole('button', { name: 'Take pen' }).click();
	await expect(following(watcher)).toHaveText(/Following Tester/);
	const browsers = [page, watcher];
	const counts = await Promise.all(browsers.map((browser) => diagramCounts(browser)));
	const from = tap.sent.length;

	// The holder turns to each other page, and the watcher with them, the
	// first time since its load. Then the watcher turns back with the tab.
	for (const index of [1, 2]) await turnBoth(page, watcher, index);
	await turnTo(watcher, 0);

	// The press on the tab ended the follow, and nothing else was sent.
	expect(await sentSince(watcher, tap, from)).toEqual(['follow']);

	// A patch from each browser: the holder's, then the watcher's once the pen is free.
	for (const drawer of browsers) {
		if (drawer === watcher) {
			await page.getByRole('button', { name: 'Give pen back' }).click();
			await expect(penStatus(watcher)).toContainText('Pen free');
		}
		const cell = await drawCell(drawer);
		await expectSaved(drawer);
		for (const browser of browsers) {
			await expect.poll(async () => (await cellOf(browser, cell)) !== undefined).toBe(true);
		}
	}

	// Each checksum matched: neither browser loaded the whole diagram. And
	// the two diagrams are the same, and the server's too.
	expect(await Promise.all(browsers.map((browser) => diagramCounts(browser)))).toEqual(counts);
	const content = await contentOf(page);
	expect(await contentOf(watcher)).toEqual(content);
	await expect.poll(async () => contentOf(page, await headXml(page))).toEqual(content);
});

test('a label still open at a turn to another page reaches the other browser and the server', async ({
	page,
	person
}) => {
	// T-027 (T21). drawio closes the label editor as it turns to a page, so
	// the label comes in the turn's own autosave, with a patch. The page sends
	// that one: it drops only a turn's autosave that has no patch.
	await openDiagram(page);
	await atLeastPages(page, 2);
	await turnTo(page, 0);
	const other = await person('Bea');
	await openDiagram(other);
	const browsers = [page, other];
	const cell = await drawCell(page);
	await expectSaved(page);
	await expect.poll(async () => (await cellOf(other, cell)) !== undefined).toBe(true);
	await expect.poll(async () => (await selectionOf(page))?.cells).toEqual([cell]);
	const counts = await Promise.all(browsers.map((browser) => diagramCounts(browser)));
	await hear(page);

	await drawio(page).locator('.geDiagramContainer').press('F2');
	await expect(drawio(page).locator('.mxCellEditor')).toBeVisible();
	await page.keyboard.type('Uplink');
	await turnTo(page, 1);

	await expect.poll(async () => (await cellOf(other, cell))?.label).toBe('Uplink');
	await expect
		.poll(async () => (await cellOf(page, cell, await headXml(page)))?.label)
		.toBe('Uplink');
	// The label came in the turn's own autosave: the test holds the case it is for.
	expect(await heard(page, 'autosave')).toContainEqual(
		expect.objectContaining({ turn: true, patch: true })
	);
	// The other browser's checksum matched: neither loaded the whole diagram.
	expect(await Promise.all(browsers.map((browser) => diagramCounts(browser)))).toEqual(counts);
});

/** Draw a rectangle, and wait until the other browser holds it. Return its id. */
async function drawFor(drawer: Page, receiver: Page): Promise<string> {
	const cell = await drawCell(drawer);
	await expectSaved(drawer);
	await expect.poll(async () => (await cellOf(receiver, cell)) !== undefined).toBe(true);
	return cell;
}

/**
 * Press keys in drawio's frame, wait until `done` says they took effect, and
 * return the patches and copies the page sent since the press.
 */
async function pressSends(
	page: Page,
	tap: SocketTap,
	keys: string,
	done: () => Promise<boolean>
): Promise<string[]> {
	const from = tap.sent.length;
	await drawio(page).locator('.geDiagramContainer').press(keys);
	await expect.poll(done).toBe(true);
	return (await sentSince(page, tap, from)).filter((type) => type === 'patch' || type === 'copy');
}

test('an undo or redo of a turn to a page another browser changed sends no copy, a shape’s undo and redo send their patches, and no later patch loads a diagram', async ({
	page,
	person
}) => {
	// T-027. drawio keeps a turn by a tab as a step to undo, and its undo and
	// redo turn without selectPage. Before, each one sent a copy when a patch
	// had changed a page since.
	await openDiagram(page);
	await atLeastPages(page, 2);
	await turnTo(page, 0);
	const other = await person('Bea');
	// A window of another size: drawio writes each page's settings from the frame's view.
	await other.setViewportSize({ width: 1180, height: 760 });
	const tap = await tapSockets(other);
	await openDiagram(other);
	const browsers = [page, other];
	const counts = await Promise.all(browsers.map((browser) => diagramCounts(browser)));
	const [first, second] = await pageIds(other);
	// Two steps to undo: a turn by the tab, then a shape on that page.
	await turnTo(other, 1);
	const mine = await drawFor(other, page);
	// The first browser changes the page the other left.
	await drawFor(page, other);
	await hear(other);

	const gone = async () => (await cellOf(page, mine)) === undefined;
	const undoShape = await pressSends(other, tap, 'Control+z', gone);
	const undoTurn = await pressSends(
		other,
		tap,
		'Control+z',
		async () => (await area(other)).page === first
	);
	// The first browser changes the page the redo turns to.
	await turnTo(page, 1);
	await drawFor(page, other);
	const redoTurn = await pressSends(
		other,
		tap,
		'Control+y',
		async () => (await area(other)).page === second
	);
	const redoShape = await pressSends(other, tap, 'Control+Shift+Z', async () => !(await gone()));

	expect({ undoShape, undoTurn, redoTurn, redoShape }).toEqual({
		undoShape: ['patch'],
		undoTurn: [],
		redoTurn: [],
		redoShape: ['patch']
	});
	// drawio sent an autosave with no patch for each turn: the test holds the
	// case it is for. Only the turns' autosaves were marked.
	const autosaves = await heard(other, 'autosave');
	expect(autosaves.map(({ turn, patch }) => [turn === true, patch])).toEqual([
		[false, true],
		[true, false],
		[true, false],
		[false, true]
	]);

	// A patch from each browser after: each checksum matched, and neither
	// browser loaded the whole diagram. The two diagrams are the same, and the
	// server's too.
	await drawFor(page, other);
	await drawFor(other, page);
	expect(await Promise.all(browsers.map((browser) => diagramCounts(browser)))).toEqual(counts);
	const content = await contentOf(page);
	expect(await contentOf(other)).toEqual(content);
	await expect.poll(async () => contentOf(page, await headXml(page))).toEqual(content);
});

/**
 * Make one step to undo that turns to the first page and sets the kept cell's
 * label. drawio's Replace All also turns and labels in one step.
 */
async function turnAndLabel(page: Page, label: string): Promise<void> {
	await drawio(page)
		.locator('body')
		.evaluate((_body, text) => {
			const frame = window as unknown as DrawioWindow;
			const { ui, cell } = frame.seglKept!;
			const model = ui.editor.graph.model;
			model.beginUpdate();
			model.execute(new frame.SelectPage(ui, ui.pages[0]));
			model.setValue(cell, text);
			model.endUpdate();
		}, label);
}

/**
 * Delete the page of this id with drawio's removePage: the call behind its
 * Remove Page item. `keepCell` has kept the editor.
 */
async function deletePage(page: Page, id: string): Promise<void> {
	await drawio(page)
		.locator('body')
		.evaluate((_body, pageId) => {
			const { ui } = (window as unknown as DrawioWindow).seglKept!;
			ui.removePage(ui.getPageById(pageId));
		}, id);
}

/** Move the page at one place to another, as a drag of its tab does. `keepCell` has kept the editor. */
async function movePage(page: Page, from: number, to: number): Promise<void> {
	await drawio(page)
		.locator('body')
		.evaluate(
			(_body, places) => {
				(window as unknown as DrawioWindow).seglKept!.ui.movePage(places.from, places.to);
			},
			{ from, to }
		);
}

/** Group the shapes of these ids with drawio's groupCells. Return the group's id. `keepCell` has kept the editor. */
async function groupShapes(page: Page, ids: string[]): Promise<string> {
	return drawio(page)
		.locator('body')
		.evaluate((_body, cellIds) => {
			const { graph } = (window as unknown as DrawioWindow).seglKept!;
			const cells = cellIds.map((id) => graph.model.getCell(id)!);
			return graph.groupCells(null, 10, cells).getId();
		}, ids);
}

/** Delete the shape of this id with drawio's removeCells. `keepCell` has kept the editor. */
async function deleteShape(page: Page, id: string): Promise<void> {
	await drawio(page)
		.locator('body')
		.evaluate((_body, cellId) => {
			const { graph } = (window as unknown as DrawioWindow).seglKept!;
			graph.removeCells([graph.model.getCell(cellId)!]);
		}, id);
}

test('the undo and redo of a page added or deleted, or of a turn and a label in one step, are not marked as a turn', async ({
	page
}) => {
	// T-027. PostConfig.js marks the autosave of an undo or redo whose step
	// holds only turns. drawio adds or deletes a page with a ChangePage, which
	// is also a SelectPage, a turn. Replace All turns and labels in one step.
	// None of these steps is only a turn, so none is marked. The test above
	// holds the steps of turns alone.
	await openDiagram(page);
	await turnTo(page, 0);
	const cell = await drawCell(page);
	await keepCell(page, cell);
	await hear(page);
	const press = (keys: string) => drawio(page).locator('.geDiagramContainer').press(keys);
	const pages = async () => (await pageIds(page)).length;
	const label = async () => (await cellOf(page, cell))?.label;
	const first = await pageIds(page);
	const before = first.length;

	await drawio(page).locator('.geControlTab[title="Insert page" i]').click();
	await expect.poll(pages).toBe(before + 1);
	await press('Control+z');
	await expect.poll(pages).toBe(before);
	await press('Control+y');
	await expect.poll(pages).toBe(before + 1);
	// From the page added, back to the first page.
	await turnAndLabel(page, 'Uplink');
	await expect.poll(label).toBe('Uplink');
	await press('Control+z');
	await expect.poll(label).toBe('');
	await press('Control+y');
	await expect.poll(label).toBe('Uplink');
	// Delete the page added, not the page shown. The diagram ends with the pages it had.
	const added = (await pageIds(page)).find((id) => !first.includes(id))!;
	await deletePage(page, added);
	await expect.poll(pages).toBe(before);
	await press('Control+z');
	await expect.poll(pages).toBe(before + 1);
	await press('Control+y');
	await expect.poll(pages).toBe(before);

	// Each step's autosave had a patch, and none was marked.
	const autosaves = await heard(page, 'autosave');
	expect(autosaves.map(({ turn, patch }) => [turn === true, patch])).toEqual([
		[false, true],
		[false, true],
		[false, true],
		[false, true],
		[false, true],
		[false, true],
		[false, true],
		[false, true],
		[false, true]
	]);
});

test('an undo goes past the steps on a page another browser deleted, to the one before them, and no undo or redo puts that page back', async ({
	page,
	person
}) => {
	// T-027. drawio keeps the steps on a page that is gone. Its undo of such a
	// step does nothing, and its next redo puts the page back for everyone.
	const tap = await tapSockets(page);
	await openDiagram(page);
	await atLeastPages(page, 2);
	const second = await turnTo(page, 1);
	const other = await person('Bea');
	await openDiagram(other);
	const first = await pageIds(page);
	const browsers = [page, other];
	const counts = await Promise.all(browsers.map((browser) => diagramCounts(browser)));
	const shape = await drawFor(page, other);
	for (const browser of browsers) await keepCell(browser, shape);
	const pages = async (browser: Page) => (await pageIds(browser)).length;
	const gone = async (cell: string) => (await cellOf(other, cell)) === undefined;

	// Four more steps: a page, a shape on it, a turn back, and the page's delete.
	await atLeastPages(page, first.length + 1);
	const onAdded = await drawFor(page, other);
	const added = (await pageIds(page)).at(-1)!;
	await turnTo(page, 1);
	await deletePage(page, added);
	await expect.poll(() => pages(other)).toBe(first.length);

	// A person's own undo brings back the page they deleted.
	const ownPage = async () => (await pages(other)) > first.length;
	expect(await pressSends(page, tap, 'Control+z', ownPage)).toEqual(['patch']);
	// The other browser deletes it. The redo has nothing left to delete.
	await deletePage(other, added);
	await expect.poll(() => pages(page)).toBe(first.length);
	expect(await pressSends(page, tap, 'Control+y', async () => true)).toEqual([]);
	// One press goes past all four steps to the shape, also after a zoom. The
	// zoom changed the text drawio saves, so the page sends a copy as well.
	await zoomDiagram(page, -300);
	await settled(page, () => area(page));
	expect(await pressSends(page, tap, 'Control+z', () => gone(shape))).toEqual(['copy', 'patch']);
	// One more puts the shape back, and the last goes past the four again.
	const back = async () => !(await gone(shape));
	expect(await pressSends(page, tap, 'Control+y', back)).toEqual(['patch']);
	expect(await pressSends(page, tap, 'Control+y', async () => true)).toEqual([]);
	for (const browser of browsers) expect(await pageIds(browser)).toEqual(first);

	// The other browser brings the page back. The steps on it undo as before:
	// the turn, the shape, and the page, with the turn back to the second page.
	await drawio(other).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => pages(page)).toBe(first.length + 1);
	const shown = async () => (await area(page)).page;
	await pressSends(page, tap, 'Control+z', async () => (await shown()) === added);
	expect(await pressSends(page, tap, 'Control+z', () => gone(onAdded))).toEqual(['patch']);
	const noPage = async () => (await pages(other)) === first.length;
	expect(await pressSends(page, tap, 'Control+z', noPage)).toEqual(['patch']);
	expect(await shown()).toBe(second);
	expect(await gone(shape)).toBe(false);

	// Each checksum matched, and the two diagrams are the same.
	expect(await Promise.all(browsers.map((browser) => diagramCounts(browser)))).toEqual(counts);
	expect(await contentOf(other)).toEqual(await contentOf(page));
});

test('an undo of a page’s move moves no other page after another browser deleted a page', async ({
	page,
	person
}) => {
	// T-027. drawio's step of a move names the page by its place. With a page
	// gone, that place is another page's.
	const tap = await tapSockets(page);
	await openDiagram(page);
	await turnTo(page, 0);
	const other = await person('Bea');
	await openDiagram(other);
	const start = (await pageIds(page)).length;
	await atLeastPages(page, start + 3);
	const [q, r, l] = (await pageIds(page)).slice(start) as [string, string, string];
	await turnTo(page, 0);
	const shape = await drawFor(page, other);
	for (const browser of [page, other]) await keepCell(browser, shape);
	const added = async (browser: Page) => (await pageIds(browser)).slice(start);

	// Move a page that stays, then the page the other browser deletes.
	await movePage(page, start, start + 1);
	await expect.poll(() => added(other)).toEqual([r, q, l]);
	await movePage(page, start, start + 2);
	await expect.poll(() => added(other)).toEqual([q, l, r]);
	await deletePage(other, r);
	await expect.poll(() => added(page)).toEqual([q, l]);

	// Neither move has anything left to undo, so one press undoes the shape.
	const gone = async () => (await cellOf(other, shape)) === undefined;
	expect(await pressSends(page, tap, 'Control+z', gone)).toEqual(['patch']);
	for (const browser of [page, other]) expect(await added(browser)).toEqual([q, l]);

	// The other browser brings the page back where it was. The redo of its
	// move has nothing to do, and the undo then moves that page.
	await drawio(other).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => added(page)).toEqual([q, l, r]);
	await pressSends(page, tap, 'Control+y', async () => !(await gone()));
	expect(await pressSends(page, tap, 'Control+y', async () => true)).toEqual([]);
	for (const browser of [page, other]) expect(await added(browser)).toEqual([q, l, r]);
	await drawio(page).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => added(other)).toEqual([r, q, l]);
});

test('an undo of an added page leaves the only page of the diagram, and what is drawn on it still reaches the other browser', async ({
	page,
	person
}) => {
	// T-027. A frame with no page left sends nothing of what is drawn in it.
	const tap = await tapSockets(page);
	await openDiagram(page);
	const other = await person('Bea');
	await openDiagram(other);
	const before = await pageIds(page);
	await atLeastPages(page, before.length + 1);
	const added = (await pageIds(page)).at(-1)!;
	await expect.poll(() => pageIds(other)).toContain(added);
	await keepCell(other, '0');
	for (const id of before) await deletePage(other, id);
	await expect.poll(() => pageIds(page)).toEqual([added]);

	const nothing = async (keys: string, pages: string[]) => {
		expect(await pressSends(page, tap, keys, async () => true)).toEqual([]);
		for (const browser of [page, other]) expect(await pageIds(browser)).toEqual(pages);
	};
	await nothing('Control+z', [added]);
	// With a second page, the redo has nothing to put back. The next undo takes
	// the page out, and its redo puts it back.
	await atLeastPages(other, 2);
	const second = (await pageIds(other)).at(-1)!;
	await expect.poll(() => pageIds(page)).toEqual([added, second]);
	await nothing('Control+y', [added, second]);
	const shows = (pages: string[]) => async () =>
		JSON.stringify(await pageIds(other)) === JSON.stringify(pages);
	expect(await pressSends(page, tap, 'Control+z', shows([second]))).toEqual(['patch']);
	expect(await pressSends(page, tap, 'Control+y', shows([added, second]))).toEqual(['patch']);

	// The undo keeps the page again. Then the other browser deletes it, and
	// drawio puts an empty page in its place. The redo leaves it gone.
	await deletePage(other, second);
	await expect.poll(() => pageIds(page)).toEqual([added]);
	await nothing('Control+z', [added]);
	await deletePage(other, added);
	const [empty] = await pageIds(other);
	expect(empty).not.toBe(added);
	await expect.poll(() => pageIds(page)).toEqual([empty]);
	await nothing('Control+y', [empty!]);

	// The other browser brings the page back. The undo keeps it once more, and
	// what is drawn on it is shared.
	await drawio(other).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => pageIds(page)).toEqual([added]);
	await nothing('Control+z', [added]);
	await drawFor(page, other);
	expect(await pageIds(other)).toEqual([added]);
});

test('a redo of a page added with no turn turns to no page after another browser deleted it and brought it back', async ({
	page,
	person
}) => {
	// T-027. drawio's import of a file with several pages adds them so.
	const tap = await tapSockets(page);
	await openDiagram(page);
	const other = await person('Bea');
	await openDiagram(other);
	for (const browser of [page, other]) await keepCell(browser, '0');
	const before = await pageIds(page);
	const shown = (await area(page)).page;
	await drawio(page)
		.locator('body')
		.evaluate(() => {
			const frame = window as unknown as DrawioWindow;
			const { ui, graph } = frame.seglKept!;
			const added = ui.createPage();
			graph.model.execute(new frame.ChangePage(ui, added, added, ui.pages.length, true));
		});
	await expect.poll(() => pageIds(other)).toHaveLength(before.length + 1);
	const pages = await pageIds(other);

	await deletePage(other, pages.at(-1)!);
	await expect.poll(() => pageIds(page)).toEqual(before);
	expect(await pressSends(page, tap, 'Control+z', async () => true)).toEqual([]);
	await drawio(other).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => pageIds(page)).toEqual(pages);
	expect(await pressSends(page, tap, 'Control+y', async () => true)).toEqual([]);
	expect((await area(page)).page).toBe(shown);
	for (const browser of [page, other]) expect(await pageIds(browser)).toEqual(pages);
});

test('an undo that brings back a shape of a group another browser deleted goes no further, and its redo takes that shape away alone', async ({
	page,
	person
}) => {
	// T-027. drawio puts the shape back into the group that is gone, and moves
	// it to a layer once the whole undo is done. So its replay saves nothing.
	await openDiagram(page);
	const other = await person('Bea');
	await openDiagram(other);
	for (const browser of [page, other]) await keepCell(browser, '0');
	const shape = await drawFor(page, other);
	const group = await groupShapes(page, [shape, await drawFor(page, other)]);
	const earlier = await drawFor(page, other);
	await deleteShape(page, shape);
	const later = await drawFor(page, other);
	const inner = await drawio(page)
		.locator('body')
		.evaluate((_body, id) => {
			const { graph } = (window as unknown as DrawioWindow).seglKept!;
			return graph.insertVertex(graph.model.getCell(id)!, null, '', 10, 10, 40, 40).getId();
		}, group);
	const last = await drawFor(page, other);
	const has = async (browser: Page, id: string) => (await cellOf(browser, id)) !== undefined;
	await deleteShape(other, group);
	await expect.poll(() => has(page, group)).toBe(false);

	const press = async (keys: string, left: string[]) => {
		await drawio(page).locator('.geDiagramContainer').press(keys);
		const mine = async () => {
			const ids = (await contentOf(page)).cells.map((cell) => cell.id);
			return [earlier, shape, later, last].filter((id) => ids.includes(id));
		};
		await expect.poll(mine).toEqual(left);
	};
	await press('Control+z', [earlier, later]);
	// Past the shape drawn in the group, which went with the group.
	await press('Control+z', [earlier]);
	await press('Control+z', [earlier, shape]);
	await press('Control+y', [earlier]);
	await press('Control+z', [earlier, shape]);
	await press('Control+z', [shape]);
	await expect.poll(() => has(other, shape)).toBe(true);

	// The other browser brings the group back, with the shape drawn in it. So
	// the redo of that shape has nothing to do.
	await drawio(other).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => has(page, inner)).toBe(true);
	await press('Control+y', [earlier, shape]);
	await press('Control+y', [earlier]);
	await press('Control+y', [earlier, later]);
	await press('Control+y', [earlier, later, last]);
	await expect.poll(() => has(other, last)).toBe(true);
	expect(await contentOf(other)).toEqual(await contentOf(page));
});

test('an undo of a turn to a page, or of a step into a group, goes no further', async ({
	page
}) => {
	// T-027. Such a step changes what drawio shows and not the diagram, so
	// drawio may save nothing for it. The undo still stops there.
	await openDiagram(page);
	await atLeastPages(page, 2);
	await turnTo(page, 0);
	const press = () => drawio(page).locator('.geDiagramContainer').press('Control+z');
	const cells = [await drawCell(page), await drawCell(page)];
	await keepCell(page, cells[0]!);
	const group = await groupShapes(page, cells);
	await drawio(page)
		.locator('body')
		.evaluate((_body, id) => {
			const { graph } = (window as unknown as DrawioWindow).seglKept!;
			graph.enterGroup(graph.model.getCell(id)!);
		}, group);
	const inside = () =>
		drawio(page)
			.locator('body')
			.evaluate(() => {
				const { graph } = (window as unknown as DrawioWindow).seglKept!;
				return graph.view.currentRoot?.getId();
			});
	expect(await inside()).toBe(group);
	await press();
	expect(await inside()).toBeUndefined();
	expect(await cellOf(page, group)).toBeDefined();

	// The first turns write each page's settings. The last one writes nothing.
	for (const index of [1, 0]) await turnTo(page, index);
	const text = await diagramXml(page);
	await turnTo(page, 1);
	expect(await diagramXml(page)).toBe(text);
	await press();
	expect((await area(page)).page).toBe((await pageIds(page))[0]);
	expect(await cellOf(page, group)).toBeDefined();
	// Past the other two turns, and then the group.
	for (let presses = 0; presses < 3; presses += 1) await press();
	expect(await cellOf(page, group)).toBeUndefined();
});
