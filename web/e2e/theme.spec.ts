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
 * T-037, drawio's themes (D-008): a person picks one in drawio's own menu, for
 * their browser alone. Each test picks Sketch, which differs most from
 * Classic: its toolbars float over the diagram, and it opens no shape panel.
 *
 * A new drawio release may add a theme, and the first test then fails. Check
 * that theme in segl's frame before you add its name.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
	area,
	cellOf,
	contentOf,
	diagramCounts,
	diagramReady,
	diagramXml,
	drawCell,
	drawio,
	drawioFolder,
	expectLoads,
	headXml,
	openDiagram,
	outlineOff,
	outlines,
	overDiagram,
	pageIds,
	penStatus,
	repair,
	selectionOf,
	settled,
	shapes,
	turnTo,
	zoomDiagram
} from './diagram.ts';
import { expectSaved, mountOf, tapSockets, test, watchConnectionId } from './pages.ts';

/** A tool of the Sketch theme's toolbar, by the start of its title. */
function tool(page: Page, title: string): Locator {
	return drawio(page).locator(`.geVerticalToolbar [title^="${title}"]`);
}

/** Open the themes of drawio's menu, in Classic, and return them. */
async function openThemes(page: Page): Promise<Locator> {
	const menus = drawio(page).locator('table.mxPopupMenu');
	await drawio(page).locator('.geMenubar').getByText('Settings', { exact: true }).click();
	await menus.getByText('Theme', { exact: true }).hover();
	return menus.last().locator('tr.mxPopupMenuItem');
}

/** The theme drawio's frame shows, by drawio's own name for it. Classic's is `kennedy`. */
async function themeOf(page: Page): Promise<string> {
	return drawio(page)
		.locator('body')
		.evaluate(
			() => (window as unknown as { Editor: { currentTheme: string } }).Editor.currentTheme
		);
}

/** Pick Sketch in drawio's menu. drawio's notice then asks for a restart. */
async function pickSketch(page: Page): Promise<void> {
	await (await openThemes(page)).filter({ hasText: 'Sketch' }).click();
	await expect(drawio(page).getByText(/^Changes will take effect after a restart/)).toBeVisible();
}

/** Reload the page, which then shows the Sketch theme. */
async function reloadInSketch(page: Page): Promise<void> {
	await page.reload();
	await diagramReady(page, tool(page, 'Rectangle'));
}

/** Type a label for the shape just drawn, once drawio has selected it. The label editor stays open. */
async function typeLabel(page: Page, cell: string, text: string): Promise<void> {
	await expect.poll(async () => (await selectionOf(page))?.cells).toEqual([cell]);
	await drawio(page).locator('.geDiagramContainer').press('F2');
	await page.keyboard.type(text);
}

test('a person picks Sketch in drawio’s menu, and after a reload works in it with a person on Classic', async ({
	page,
	person
}) => {
	const other = await person('Bea');
	const bea = watchConnectionId(other);
	await openDiagram(other);
	await openDiagram(page);
	expect(await themeOf(page)).toBe('kennedy');
	await expect(await openThemes(page)).toHaveText([
		'Automatic',
		'Classic',
		'Simple',
		'Minimal',
		'Sketch',
		'Atlas'
	]);
	await drawio(page).locator('.geDiagramContainer').press('Escape');

	// The label being typed when Sketch is picked is not lost in the reload.
	const labeled = await drawCell(page);
	await typeLabel(page, labeled, 'Edge');
	await pickSketch(page);
	await expect.poll(async () => (await cellOf(other, labeled))?.label).toBe('Edge');
	// Wait for the save. The page then loads the diagram once after the reload.
	// With two loads, drawio draws the tools again, which would hide grey ones.
	await expectSaved(page);
	await reloadInSketch(page);
	await expect.poll(async () => (await cellOf(page, labeled))?.label).toBe('Edge');
	expect(await themeOf(page)).toBe('sketch');
	expect(await themeOf(other)).toBe('kennedy');
	await expect(shapes(page).first()).toBeHidden();
	const has = async (browser: Page, id: string) => (await cellOf(browser, id)) !== undefined;

	// The tools are ready. Sketch has a menu of the pages in place of the tabs,
	// which names the page shown before any change to the pages.
	await expect(tool(page, 'Rectangle')).not.toHaveClass(/\bmxDisabled\b/);
	const menu = drawio(page).locator('.gePageMenu');
	const [name] = await drawio(other).locator('.gePageTab').allInnerTexts();
	await expect(menu).toHaveText(name!);
	await expect(menu).toBeVisible();

	// A page added in Sketch has a grid and a page view, as one added in Classic.
	const count = (await pageIds(page)).length;
	await menu.click();
	await drawio(page).locator('table.mxPopupMenu').getByText('Insert page', { exact: true }).click();
	await expect.poll(async () => (await pageIds(other)).length).toBe(count + 1);
	const added = (await diagramXml(other)).split('<mxGraphModel').at(-1);
	expect(added).toMatch(/^[^>]* grid="1"/);
	expect(added).toMatch(/^[^>]* page="1"/);
	await turnTo(other, count);

	// Each gets what the other draws, and an undo.
	const undone = await drawCell(page, tool(page, 'Rectangle'));
	await expect.poll(() => has(other, undone)).toBe(true);
	await drawio(page).locator('.geDiagramContainer').press('Control+z');
	await expect.poll(() => has(other, undone)).toBe(false);
	const theirs = await drawCell(other);
	const outline = outlines(page, await bea(), theirs);
	await expect.poll(() => outlineOff(page, outline, theirs)).toBeLessThanOrEqual(2);

	// A load waits for the label being typed, then keeps the view and the selection.
	await zoomDiagram(page, -400);
	const mine = await drawCell(page, tool(page, 'Rectangle'));
	const before = await settled(page, () => area(page));
	const { mismatches, reloads } = await diagramCounts(page);
	await typeLabel(page, mine, 'Core');
	await repair(page);
	await page.waitForTimeout(600);
	expect(await diagramCounts(page)).toEqual({ mismatches, reloads });
	// F2 closes the label editor, too, and leaves the shape selected.
	await page.keyboard.press('F2');
	await expectLoads(page, reloads + 1);
	await expect.poll(async () => (await cellOf(other, mine))?.label).toBe('Core');
	await expect.poll(async () => (await selectionOf(page))?.cells).toEqual([mine]);
	const after = await settled(page, () => area(page));
	expect(after.page).toBe(before.page);
	for (const side of ['x', 'y', 'width', 'height'] as const) {
		expect(Math.abs(after[side] - before[side]), side).toBeLessThanOrEqual(2);
	}
	await expect.poll(() => outlineOff(page, outline, theirs)).toBeLessThanOrEqual(2);
	expect(await contentOf(other)).toEqual(await contentOf(page));
	expect((await diagramCounts(page)).mismatches).toBe(mismatches);
});

test('while another holds the pen, the Sketch theme’s tools, its keys, and a double click add nothing', async ({
	page,
	person
}) => {
	const tap = await tapSockets(page);
	const holder = await person('Bea');
	await openDiagram(holder);
	await openDiagram(page);
	await pickSketch(page);
	await reloadInSketch(page);
	const cells = async (browser: Page, xml?: string) =>
		(await contentOf(browser, xml)).cells.map((cell) => cell.id).sort();
	const diagram = drawio(page).locator('.geDiagramContainer');
	// Each tool, then a stroke across the diagram, which Draw needs.
	const press = async (title: string) => {
		await tool(page, title).click({ force: true });
		const { x, y } = await overDiagram(page);
		await page.mouse.down();
		await page.mouse.move(x + 120, y + 40, { steps: 10 });
		await page.mouse.up();
		await diagram.press('Escape');
	};
	await holder.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bea');
	await expect(tool(page, 'Rectangle')).toHaveClass(/\bmxDisabled\b/);
	const before = await cells(page);
	const from = tap.sent.length;

	for (const title of ['Text', 'Sticky note', 'Rectangle', 'Ellipse', 'Connector', 'Draw']) {
		await press(title);
	}
	for (const title of ['Shapes', 'Insert']) await tool(page, title).click({ force: true });
	for (const key of ['a', 's', 'd', 'f', 'c', 'x', 'Delete']) await diagram.press(key);
	const { x, y } = await overDiagram(page);
	await page.mouse.dblclick(x + 60, y + 150);
	await page.waitForTimeout(500);
	await expect(drawio(page).locator('.geShapePicker, .mxPopupMenu')).toHaveCount(0);

	expect(await cells(page)).toEqual(before);
	expect(await cells(holder)).toEqual(before);
	expect(await cells(page, await headXml(page))).toEqual(before);
	const sent = tap.sent.slice(from).map((message) => message.type);
	expect(sent.filter((type) => type === 'patch' || type === 'copy')).toEqual([]);

	// The pen comes back, and the same tool draws.
	await holder.getByRole('button', { name: 'Give pen back' }).click();
	await expect(tool(page, 'Rectangle')).not.toHaveClass(/\bmxDisabled\b/);
	const drawn = await drawCell(page, tool(page, 'Rectangle'));
	await expect.poll(() => cells(holder)).toContain(drawn);
});

test('text in the Sketch theme’s font asks no other site for it, in that frame, in Classic, or in print', async ({
	page,
	person,
	baseURL
}) => {
	const { origin, basePath } = mountOf(baseURL);
	const outside: string[] = [];
	const fonts = new Map<Page, Set<string>>();
	const other = await person('Bea');
	for (const browser of [page, other]) {
		const asked = new Set<string>();
		fonts.set(browser, asked);
		// These include the requests of a print window, which a route can miss.
		browser.context().on('request', (request) => {
			const url = new URL(request.url());
			if (!url.protocol.startsWith('http')) return;
			if (url.origin !== origin) outside.push(url.href);
			else if (url.pathname.includes('ArchitectsDaughter')) asked.add(url.pathname);
		});
	}
	await openDiagram(other);
	await openDiagram(page);
	await pickSketch(page);
	await reloadInSketch(page);

	const cell = await drawCell(page, tool(page, 'Text'));
	await typeLabel(page, cell, 'Core switch');
	// F2 closes the label editor, and leaves the text selected.
	await page.keyboard.press('F2');
	await expect.poll(async () => (await cellOf(other, cell))?.label).toContain('Core switch');
	const own = `${basePath}${await drawioFolder(page)}styles/fonts/ArchitectsDaughter-Regular.ttf`;
	for (const browser of [page, other]) {
		await expect.poll(() => [...fonts.get(browser)!]).toEqual([own]);
	}

	// drawio prints from a window of its own, a PDF too. It waits up to 10
	// seconds for the fonts, prints, and closes the window.
	const opened = other.waitForEvent('popup');
	await drawio(other).locator('.geDiagramContainer').press('Control+p');
	await drawio(other).getByRole('button', { name: 'Print', exact: true }).click();
	const printed = await opened;
	await expect.poll(() => printed.isClosed(), { timeout: 15_000 }).toBe(true);
	for (const browser of [page, other]) await browser.waitForLoadState('networkidle');
	expect(outside).toEqual([]);

	// The font in drawio's list is that copy, too.
	await drawio(page).locator('.geFormatTitle[title="Text"]').click();
	await drawio(page).locator('[title="Font family"]').click();
	await drawio(page).locator('table.mxPopupMenu').getByText('Architects Daughter').click();
	expect(await diagramXml(page)).not.toContain('fonts.googleapis.com');
});
