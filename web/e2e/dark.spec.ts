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
 * T-038, light and dark (S-026): one choice for the nine slots, kept in the
 * person's browser. The tests draw nothing.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { diagramReady, drawio, openDiagram } from './diagram.ts';
import { expectLive, SLOTS, test } from './pages.ts';

/** Whether drawio's frame is dark, by drawio's own word for it. */
function frameIsDark(page: Page): Promise<boolean> {
	return drawio(page)
		.locator('body')
		.evaluate(() =>
			(window as unknown as { Editor: { isDarkMode(): boolean } }).Editor.isDarkMode()
		);
}

async function expectBoard(page: Page, theme: 'light' | 'dark'): Promise<void> {
	await expectLive(page);
	const editor = page.locator('.excalidraw').first();
	if (theme === 'dark') await expect(editor).toHaveClass(/theme--dark/);
	else await expect(editor).not.toHaveClass(/theme--dark/);
}

/** Find a command of drawio's as a person does: by its name, in the search above the shapes. */
async function command(page: Page, name: 'Light' | 'Dark'): Promise<Locator> {
	const search = drawio(page).getByPlaceholder('Type / to search');
	await search.click();
	await search.fill('');
	await search.pressSequentially(name.toLowerCase());
	return drawio(page)
		.locator('table.mxPopupMenu tr')
		.filter({ hasText: new RegExp(`^\\s*${name}`) });
}

/** drawio's Settings menu, opened by `open`: the names of its items, and a way to press one. */
async function settings(page: Page, open: () => Promise<void>): Promise<Locator> {
	await open();
	const items = drawio(page).locator('table.mxPopupMenu').last().locator('tr.mxPopupMenuItem');
	await expect(items.filter({ hasText: /^\s*Theme/ })).toBeVisible();
	return items;
}

const classicSettings = (page: Page) =>
	settings(page, () =>
		drawio(page).locator('.geMenubar').getByText('Settings', { exact: true }).click()
	);

test('dark picked on a whiteboard is there after a reload and on the other slots, for that person alone', async ({
	page,
	person
}) => {
	// The computer's own setting is dark, and nobody has picked: segl is light.
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.goto(`s/${SLOTS.empty}`);
	await expectBoard(page, 'light');

	await page.locator('.main-menu-trigger').click();
	await page.getByTestId('toggle-dark-mode').click();
	await expectBoard(page, 'dark');
	await page.reload();
	await expectBoard(page, 'dark');
	await page.goto(`s/${SLOTS.tools}`);
	await expectBoard(page, 'dark');
	await openDiagram(page);
	expect(await frameIsDark(page)).toBe(true);

	const other = await person('Bravo2');
	await openDiagram(other);
	expect(await frameIsDark(other)).toBe(false);

	// Back to light, by the editor's keys, which it hears once the canvas has the focus.
	await page.goto(`s/${SLOTS.empty}`);
	await expectBoard(page, 'dark');
	await page.locator('.excalidraw canvas.interactive').click();
	await page.keyboard.press('Shift+Alt+D');
	await expectBoard(page, 'light');
	await page.reload();
	await expectBoard(page, 'light');
});

test('dark or light picked in drawio is there after a reload, and on the whiteboards', async ({
	page
}) => {
	await page.emulateMedia({ colorScheme: 'dark' });
	await openDiagram(page);
	expect(await frameIsDark(page)).toBe(false);
	await expect(await command(page, 'Light')).toHaveAttribute('aria-checked', 'true');

	// The pick does not load the frame again, which would lose a label being typed.
	const body = drawio(page).locator('body');
	await body.evaluate((element) => element.setAttribute('data-same-frame', ''));
	const menu = await classicSettings(page);
	await expect(menu.filter({ hasText: /^\s*Light/ })).toHaveCount(0);
	await menu.filter({ hasText: /^\s*Dark/ }).click();
	await expect.poll(() => frameIsDark(page)).toBe(true);
	await expect(body).toHaveAttribute('data-same-frame', '');
	await page.reload();
	await diagramReady(page);
	expect(await frameIsDark(page)).toBe(true);
	await expect(await command(page, 'Dark')).toHaveAttribute('aria-checked', 'true');
	await page.goto(`s/${SLOTS.empty}`);
	await expectBoard(page, 'dark');

	await openDiagram(page);
	await (await command(page, 'Light')).click();
	await expect.poll(() => frameIsDark(page)).toBe(false);
	await page.reload();
	await diagramReady(page);
	expect(await frameIsDark(page)).toBe(false);
	await page.goto(`s/${SLOTS.empty}`);
	await expectBoard(page, 'light');
});

test('in the Sketch theme too, the Settings menu has the look to change to', async ({ page }) => {
	await page.addInitScript(() =>
		localStorage.setItem('.drawio-config', JSON.stringify({ ui: 'sketch', isNew: false }))
	);
	const sketchSettings = () =>
		settings(page, async () => {
			await drawio(page).locator('[title="Diagram"].geButton').click();
			await drawio(page)
				.locator('table.mxPopupMenu')
				.getByText('Settings', { exact: true })
				.hover();
		});
	const ready = () =>
		diagramReady(page, drawio(page).locator('.geVerticalToolbar [title^="Rectangle"]'));
	await page.goto(`s/${SLOTS.diagram}`);
	await ready();
	await (await sketchSettings()).filter({ hasText: /^\s*Dark/ }).click();
	await expect.poll(() => frameIsDark(page)).toBe(true);
	await page.reload();
	await ready();
	expect(await frameIsDark(page)).toBe(true);
	await (await sketchSettings()).filter({ hasText: /^\s*Light/ }).click();
	await expect.poll(() => frameIsDark(page)).toBe(false);
});
