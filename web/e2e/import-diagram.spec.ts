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
 * T-036, import on a diagram slot in two browsers (D-007, D2-044): a drawio
 * file replaces the diagram for everyone, and the one before comes back from
 * History. A file that is not drawio's is refused in words. While another
 * holds the pen, Import waits.
 *
 * An import replaces the whole diagram, so each test makes its own file, with
 * page and shape ids no other test has. `tests/test_diagram_import.py` holds
 * what the server takes from a file and what it refuses.
 */
import { expect, type Page } from '@playwright/test';
import {
	area,
	clickNothing,
	contentOf,
	diagramCounts,
	drawCell,
	drawio,
	openDiagram,
	pageIds,
	penStatus,
	shownPage,
	turnTo
} from './diagram.ts';
import {
	chooseImport,
	confirmImport,
	expectSaved,
	importControl,
	openHistory,
	restoreRow,
	slotEpoch,
	SLOTS,
	test,
	type TestFile
} from './pages.ts';

/** The diagram slot these tests import into. */
const SLOT = SLOTS.secondDiagram;

/** One page's model, with one rectangle of this id, this far to the right. */
function model(id: string, x = 80): string {
	return (
		'<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
		`<mxCell id="${id}" value="${id}" style="rounded=0;html=1;" vertex="1" parent="1">` +
		`<mxGeometry x="${x}" y="80" width="120" height="60" as="geometry"/></mxCell>` +
		'</root></mxGraphModel>'
	);
}

/** Text as the pinned drawio compresses a page of a file. */
async function compressed(page: Page, xml: string): Promise<string> {
	return drawio(page)
		.locator('body')
		.evaluate(
			(_, text) =>
				(window as unknown as { Graph: { compress(data: string): string } }).Graph.compress(text),
			xml
		);
}

/** A file of one page, and the id of that page and of its shape. */
function onePage(): { id: string; file: TestFile } {
	const id = `import-${crypto.randomUUID()}`;
	const text = `<mxfile><diagram id="${id}" name="One">${model(id)}</diagram></mxfile>`;
	return { id, file: { name: 'network.drawio', text } };
}

/** Choose a file, and import it. */
async function importFile(page: Page, file: TestFile): Promise<void> {
	await confirmImport(await chooseImport(page, file), 'diagram');
}

/** Wait until the page's diagram holds this shape. */
async function expectShape(page: Page, id: string): Promise<void> {
	await expect
		.poll(async () => (await contentOf(page)).cells.map((cell) => cell.id), {
			message: `the diagram holds shape ${id}`
		})
		.toContain(id);
}

test('a drawio file of two pages, one compressed, replaces the diagram in both browsers, and the one before comes back', async ({
	page,
	person,
	request
}) => {
	const other = await person('Bea');
	await openDiagram(page, `s/${SLOT}`);
	await openDiagram(other, `s/${SLOT}`);
	const before = await drawCell(page);
	await expectSaved(page);
	await expectShape(other, before);
	const epoch = await slotEpoch(request, SLOT);
	const loads = await Promise.all([page, other].map(diagramCounts));

	// The second page has no id, as in a file another tool wrote. Its new one is
	// not that of the page a browser was on: each browser turns to the first.
	const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
	const text =
		`<mxfile><diagram id="${first}" name="Core">${model(`a-${first}`)}</diagram>` +
		`<diagram name="Sites">${await compressed(page, model(`b-${second}`))}</diagram></mxfile>`;
	const panel = await chooseImport(page, { name: 'network.drawio', text });
	expect(await slotEpoch(request, SLOT)).toBe(epoch);
	await confirmImport(panel, 'diagram');

	// Both browsers show both pages, under the same ids, and nothing of the one before.
	for (const browser of [page, other]) {
		await expectShape(browser, `b-${second}`);
		const { cells } = await contentOf(browser);
		expect(cells.filter((cell) => cell.vertex).map((cell) => cell.id)).toEqual([
			`a-${first}`,
			`b-${second}`
		]);
		await expect(drawio(browser).locator('.gePageTab')).toHaveText(['Core', 'Sites']);
	}
	await expect(importControl(page).getByRole('group')).toHaveCount(0);
	const pages = await pageIds(page);
	expect(await pageIds(other)).toEqual(pages);
	expect(pages[0]).toBe(first);
	expect(await slotEpoch(request, SLOT)).toBe(epoch + 1);

	// Each edits another page. The edits reach the other browser as patches:
	// the import was the only load.
	await turnTo(other, 1);
	const drawnHere = await drawCell(page);
	await expectShape(other, drawnHere);
	const drawnThere = await drawCell(other);
	await expectShape(page, drawnThere);
	expect(await shownPage(page)).toBe(first);
	await expectSaved(other);
	expect(await Promise.all([page, other].map(diagramCounts))).toEqual(
		loads.map(({ mismatches, reloads }) => ({ mismatches, reloads: reloads + 1 }))
	);

	// The row the import replaced is marked, and holds the diagram before it.
	const rows = await openHistory(page);
	const replaced = rows.and(page.locator(`[data-epoch="${epoch}"]`)).first();
	await expect(replaced.locator('[data-kept="import"]')).toHaveText('Before import');
	await restoreRow(replaced, 'diagram');
	for (const browser of [page, other]) {
		await expectShape(browser, before);
		expect((await contentOf(browser)).cells.map((cell) => cell.id)).not.toContain(`a-${first}`);
	}
});

test('an import opens on the first page, at its drawing, wherever the person was', async ({
	page
}) => {
	await openDiagram(page, `s/${SLOT}`);
	const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
	// Both files have the same pages, as a slot's own export that comes back has.
	const pages = (x: number) => ({
		name: 'network.drawio',
		text:
			`<mxfile><diagram id="${first}" name="One">${model(`a-${x}-${first}`, x)}</diagram>` +
			`<diagram id="${second}" name="Two">${model(`b-${second}`)}</diagram></mxfile>`
	});
	await importFile(page, pages(80));
	await expectShape(page, `a-80-${first}`);
	await turnTo(page, 1);

	await importFile(page, pages(3000));

	await expect
		.poll(async () => {
			const { page: shown, x, width } = await area(page);
			return shown === first && x < 3000 && x + width > 3000;
		})
		.toBe(true);
});

test('a file that is not a drawio file says so, and the diagram stays', async ({
	page,
	request
}) => {
	await openDiagram(page, `s/${SLOT}`);
	const epoch = await slotEpoch(request, SLOT);
	const control = importControl(page);

	await importFile(page, {
		name: 'board.excalidraw',
		text: JSON.stringify({ type: 'excalidraw', elements: [] })
	});

	await expect(control.getByRole('alert')).toHaveText('That is not a drawio file.');
	expect(await slotEpoch(request, SLOT)).toBe(epoch);
	// A press in drawio's frame closes the panel, as a press on a canvas does.
	await clickNothing(page);
	await expect(control.getByRole('group')).toHaveCount(0);
});

test('while another holds the pen, Import waits, and the holder imports', async ({
	page,
	person,
	request
}) => {
	const holder = await person('Bea');
	await openDiagram(page, `s/${SLOT}`);
	await openDiagram(holder, `s/${SLOT}`);
	const epoch = await slotEpoch(request, SLOT);
	const control = importControl(page);
	const button = control.getByRole('button', { name: 'Import', exact: true });
	const { id, file } = onePage();

	// The pen is taken while an import is on its way: the panel says so once.
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(/\/import$/, async (route) => {
		await held;
		await route.continue();
	});
	const panel = await chooseImport(page, file);
	const confirm = panel.getByRole('button', { name: 'Import it' });
	const answer = page.waitForResponse(/\/import$/);
	await confirm.click();
	await holder.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('Pen: Bea');
	release();
	expect((await answer).status()).toBe(409);
	await (await answer).finished();
	await expect(panel).toHaveText(`${file.name}Importing needs the pen.`);
	// The pen comes back, and with it the question alone.
	await holder.getByRole('button', { name: 'Give pen back' }).click();
	await expect(confirm).toBeVisible();
	await expect(panel.getByRole('alert')).toHaveCount(0);
	// It is taken while a file waits for the second press: the question goes.
	await holder.getByRole('button', { name: 'Take pen' }).click();
	await expect(panel).toContainText('Importing needs the pen.');
	await expect(confirm).toHaveCount(0);
	// With no file, a press says the same.
	await button.click();
	await expect(control.getByRole('group')).toHaveCount(0);
	await button.click();
	await expect(control.getByRole('group')).toHaveText('Importing needs the pen.');
	// The server refuses an import that names no connection.
	const refused = await request.post(`api/v1/slots/${SLOT}/import`, { data: file.text });
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'pen_held' });
	expect(await slotEpoch(request, SLOT)).toBe(epoch);

	// The holder imports, and keeps the pen.
	await importFile(holder, file);
	await expectShape(page, id);
	await expectShape(holder, id);
	await expect(penStatus(page)).toContainText('Pen: Bea');

	// The pen comes back, and with it Import.
	await holder.getByRole('button', { name: 'Give pen back' }).click();
	await expect(penStatus(page)).toContainText('Pen free');
	await expect(control.getByRole('group')).toHaveCount(0);
	await chooseImport(page, file);
	await expect(control.getByRole('button', { name: 'Import it' })).toBeVisible();
});
