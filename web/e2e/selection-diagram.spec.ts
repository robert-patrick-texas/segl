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
 * The others' selections on slot 9, with three people (T-029, T21). Two
 * people are in `diagram.spec.ts`. Each browser outlines each other
 * person's selection in drawio's frame, on its page, in that person's
 * color, and never its own. One person's change or departure changes only
 * that person's outline, and a browser that comes later sees each selection
 * already made. The last test holds the view the frame tells after a turn
 * back to a page (T-025, T21), which those outlines brought to light.
 *
 * Each person draws a rectangle, which drawio leaves selected: that is
 * their selection. drawio puts each new shape in the middle of the view, so
 * the shapes lie on top of each other, and a test finds an outline by its
 * person and its cell. `diagram.spec.ts` holds an outline to its cell's
 * place.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import {
	area,
	type Area,
	atLeastPages,
	drawCell,
	openDiagram,
	outlineOff,
	outlines,
	pageIds,
	settled,
	turnTo
} from './diagram.ts';
import { expectSaved, test } from './pages.ts';
import { arrive, type Person } from './selection-people.ts';

/**
 * Wait until a page outlines a person's selection as this one cell, and
 * nothing else of theirs, in their color. The page must show the cell's page.
 */
async function expectOutline(page: Page, who: Person, cell: string): Promise<void> {
	const outline = outlines(page, who.id, cell);
	await expect(outline, `${who.name}'s outline of ${cell}`).toBeVisible();
	await expect(outlines(page, who.id), `${who.name}'s outlines`).toHaveCount(1);
	// The color is the stroke of the outline's node, or of a node inside it.
	// The frame may draw the outline again meanwhile, and a node it removed
	// has no style: read again until the color shows.
	await expect
		.poll(() => strokesOf(outline), { message: `${who.name}'s color` })
		.toContain(`rgb(${who.color.join(', ')})`);
}

/** The strokes of an outline's node and the nodes in it, or none while it is drawn again. */
function strokesOf(outline: Locator): Promise<string[]> {
	return outline
		.evaluate(
			(node) =>
				[node, ...Array.from(node.querySelectorAll('*'))].map(
					(each) => getComputedStyle(each).stroke
				),
			undefined,
			{ timeout: 1000 }
		)
		.catch(() => []);
}

/**
 * Keep each view the frame tells the page from now on, and return a reader
 * of them. The frame posts each as JSON text with `event: 'view'`.
 */
async function viewsTold(page: Page): Promise<() => Promise<Area[]>> {
	await page.evaluate(() => {
		const told: unknown[] = [];
		(window as unknown as { seglViewsTold: unknown[] }).seglViewsTold = told;
		window.addEventListener('message', (event) => {
			if (typeof event.data !== 'string') return;
			try {
				const message = JSON.parse(event.data) as { event?: unknown; view?: unknown };
				if (message.event === 'view') told.push(message.view);
			} catch {
				// Not the frame's.
			}
		});
	});
	return () => page.evaluate(() => (window as unknown as { seglViewsTold: Area[] }).seglViewsTold);
}

/** Open slot 9 on its first page. */
async function openFirstPage(page: Page): Promise<void> {
	await openDiagram(page);
	await turnTo(page, 0);
}

test('three on one page of slot 9: each outlines the two others’ selections in their colors, a later one sees each, and a change or a departure changes only that one', async ({
	person
}) => {
	// T-029, with three people (T21).
	const ada = await arrive(person, 'Ada', openFirstPage, []);
	const adas = await drawCell(ada.page);
	await expectSaved(ada.page);
	const bea = await arrive(person, 'Bea', openFirstPage, [ada]);
	const beas = await drawCell(bea.page);
	// The server has both before the third browser comes.
	await expectOutline(ada.page, bea, beas);
	await expectOutline(bea.page, ada, adas);

	// A browser that comes later sees each selection already made, in two colors.
	const cy = await arrive(person, 'Cy', openFirstPage, [ada, bea]);
	await expectOutline(cy.page, ada, adas);
	await expectOutline(cy.page, bea, beas);

	// With the third's selection too, each outlines the two others', and not its own.
	const cys = await drawCell(cy.page);
	const selected = new Map([
		[ada, adas],
		[bea, beas],
		[cy, cys]
	]);
	for (const viewer of selected.keys()) {
		for (const [who, cell] of selected) {
			if (who !== viewer) await expectOutline(viewer.page, who, cell);
		}
		await expect(outlines(viewer.page, viewer.id), `${viewer.name}'s own`).toHaveCount(0);
	}

	// Bea selects another shape: her outline moves to it, and the others' stay.
	const another = await drawCell(bea.page);
	await expectOutline(ada.page, bea, another);
	await expectOutline(cy.page, bea, another);
	await expectOutline(ada.page, cy, cys);
	await expectOutline(cy.page, ada, adas);

	// Bea leaves: her outline goes, and the others' stay.
	await bea.page.close();
	await expect(outlines(ada.page, bea.id)).toHaveCount(0);
	await expect(outlines(cy.page, bea.id)).toHaveCount(0);
	await expectOutline(ada.page, cy, cys);
	await expectOutline(cy.page, ada, adas);
});

test('three on two pages of slot 9: each outlines only the selections on the page it shows', async ({
	person
}) => {
	// T-029, with three people (T21).
	const ada = await arrive(person, 'Ada', openFirstPage, []);
	await atLeastPages(ada.page, 2);
	await turnTo(ada.page, 0);
	const adas = await drawCell(ada.page);
	await expectSaved(ada.page);
	const bea = await arrive(person, 'Bea', openFirstPage, [ada]);
	await expectOutline(bea.page, ada, adas);
	await turnTo(bea.page, 1);
	await expect(outlines(bea.page, ada.id)).toHaveCount(0);
	const beas = await drawCell(bea.page);
	await expectSaved(bea.page);

	// A browser that comes later sees each selection already made, each on its page.
	const cy = await arrive(person, 'Cy', openFirstPage, [ada, bea]);
	await expectOutline(cy.page, ada, adas);
	await expect(outlines(cy.page, bea.id)).toHaveCount(0);
	await turnTo(cy.page, 1);
	await expectOutline(cy.page, bea, beas);
	await expect(outlines(cy.page, ada.id)).toHaveCount(0);

	// The third selects on the second page: Bea, there, outlines it, and still not Ada's.
	const cys = await drawCell(cy.page);
	await expectOutline(bea.page, cy, cys);
	await expect(outlines(bea.page, ada.id)).toHaveCount(0);

	// Ada turns to the second page: there she outlines the two others', in their colors.
	await turnTo(ada.page, 1);
	await expectOutline(ada.page, bea, beas);
	await expectOutline(ada.page, cy, cys);
	// Back on the first page, neither.
	await turnTo(ada.page, 0);
	await expect(outlines(ada.page, bea.id)).toHaveCount(0);
	await expect(outlines(ada.page, cy.id)).toHaveCount(0);
});

// Found in T21. drawio keeps each page's view as the browser left it. Back
// on the page, drawio says the page changed, and only then fits the view to
// the frame's size: with no event, and often with no scroll. If the frame's
// size changed while the browser was away, the frame told the page a view
// that drawio did not show, and a follower fitted that view. A shorter
// window did it every time. Adding a page and turning away at once did it
// by 4 pixels: segl's bar is about 5 pixels taller for a moment after a page
// is added, so the frame is shorter. The frame now tells the view of a turn
// once the turn is done (`js/PostConfig.js`).
test('the frame reports the view drawio shows after a turn back to a page it showed at another size', async ({
	person
}) => {
	// T-025 (T21).
	const ada = await arrive(person, 'Ada', openFirstPage, []);
	const added = (await pageIds(ada.page)).length;
	await atLeastPages(ada.page, added + 1);
	const bea = await arrive(person, 'Bea', openFirstPage, []);
	await turnTo(bea.page, added);
	const beas = await drawCell(bea.page);
	await expectSaved(bea.page);
	const outline = outlines(ada.page, bea.id, beas);
	await expect.poll(() => outlineOff(ada.page, outline, beas)).toBeLessThanOrEqual(2);

	// Ada turns away, makes her window shorter, and turns back.
	await turnTo(ada.page, 0);
	const tall = (await area(ada.page)).height;
	await ada.page.setViewportSize({ width: 1280, height: 700 });
	await expect.poll(async () => (await area(ada.page)).height).toBeLessThan(tall);
	await settled(ada.page, () => area(ada.page));
	const told = await viewsTold(ada.page);
	await turnTo(ada.page, added);
	await expect.poll(() => outlineOff(ada.page, outline, beas)).toBeLessThanOrEqual(2);
	// Each view told for that page is the one drawio shows: a follower fits no other.
	const shown = await area(ada.page);
	const views = (await told()).filter((view) => view.page === shown.page);
	expect(views.length).toBeGreaterThan(0);
	for (const view of views) expect(view, 'a view told after the turn').toEqual(shown);
});
