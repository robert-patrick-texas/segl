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
 * T-035, two slots in Diagram mode: slot 8 is drawio's editor as slot 9 is,
 * and each has its own diagram and pen. What Diagram mode does on a slot is in
 * `diagram.spec.ts` and the specs beside it, which run on slot 9.
 */
import { expect, type Page } from '@playwright/test';
import { contentOf, diagramReady, drawCell, headXml, openDiagram, penStatus } from './diagram.ts';
import { expectSaved, presenceCount, SLOTS, test } from './pages.ts';

const [EIGHT, NINE] = [SLOTS.secondDiagram, SLOTS.diagram];

/** The ids of the shapes in the page's frame, or in a slot's stored head. */
async function shapeIds(page: Page, slot?: number): Promise<string[]> {
	const xml = slot === undefined ? undefined : await headXml(page, slot);
	return (await contentOf(page, xml)).cells.filter(({ vertex }) => vertex).map(({ id }) => id);
}

async function takePen(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'Take pen' }).click();
	await expect(penStatus(page)).toContainText('You have the pen');
}

/** Go to another diagram slot through the bar, with no page load. */
async function moveTo(page: Page, slot: number): Promise<void> {
	await page.getByRole('link', { name: `Slot ${slot}:` }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Workspace ${slot}`);
	await diagramReady(page);
}

test('slot 8 is drawio’s editor, and two browsers share its diagram', async ({ page, person }) => {
	const other = await person('Bea');
	await openDiagram(page, `s/${EIGHT}`);
	await openDiagram(other, `s/${EIGHT}`);
	await expect(page.locator('header.segl-bar .segl-bar__mode')).toHaveText('Diagram mode');

	const mine = await drawCell(page);
	await expect.poll(() => shapeIds(other)).toContain(mine);
	const theirs = await drawCell(other);
	await expect.poll(() => shapeIds(page)).toContain(theirs);

	await expect.poll(() => shapeIds(page, EIGHT)).toEqual(expect.arrayContaining([mine, theirs]));
});

test('a shape and the pen on slot 8 do not show on slot 9', async ({ page, person }) => {
	const other = await person('Bea');
	await openDiagram(page, `s/${EIGHT}`);
	await openDiagram(other, `s/${NINE}`);
	await expect(presenceCount(page)).toHaveText('1');
	await expect(presenceCount(other)).toHaveText('1');

	await takePen(page);
	const onEight = await drawCell(page);
	await expectSaved(page);

	// Slot 9 is still open to all. Its own shape comes after slot 8's, so
	// anything of slot 8's would be there before it.
	const onNine = await drawCell(other);
	await expectSaved(other);
	await expect(penStatus(other)).toContainText('Pen free');
	for (const ids of [await shapeIds(other), await shapeIds(other, NINE)]) {
		expect(ids).toContain(onNine);
		expect(ids).not.toContain(onEight);
	}
	for (const ids of [await shapeIds(page), await shapeIds(page, EIGHT)]) {
		expect(ids).toContain(onEight);
		expect(ids).not.toContain(onNine);
	}
});

test('one tab moves from slot 8 to slot 9 and back, and shows each slot’s own diagram', async ({
	page
}) => {
	await openDiagram(page, `s/${EIGHT}`);
	const onEight = await drawCell(page);
	await expectSaved(page);
	await takePen(page);

	await moveTo(page, NINE);
	await expect(penStatus(page)).toContainText('Pen free');
	expect(await shapeIds(page)).not.toContain(onEight);
	const onNine = await drawCell(page);
	await expectSaved(page);
	expect(await shapeIds(page, EIGHT)).not.toContain(onNine);

	// The pen of slot 8 came free as its holder left.
	await moveTo(page, EIGHT);
	await expect(penStatus(page)).toContainText('Pen free');
	const ids = await shapeIds(page);
	expect(ids).toContain(onEight);
	expect(ids).not.toContain(onNine);
	expect(await shapeIds(page, NINE)).toContain(onNine);
});

test('on the way from slot 8 to slot 9, the bar never gives slot 9 the title of slot 8', async ({
	page
}) => {
	await openDiagram(page, `s/${EIGHT}`);
	// The titles come with the slot's answer, which waits until the bar was read.
	let answer = () => {};
	const waiting = new Promise<void>((resolve) => (answer = resolve));
	await page.route('**/api/v1/slots', async (route) => {
		await waiting;
		await route.continue();
	});
	const asked = page.waitForRequest('**/api/v1/slots');

	await page.getByRole('link', { name: `Slot ${NINE}:` }).click();
	await asked;

	await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Workspace ${NINE}`);
	answer();
	await diagramReady(page);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Workspace ${NINE}`);
});
