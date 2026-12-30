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
import { expectLive, mountOf, SLOTS, test } from './pages.ts';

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

/** Put dark in the browser before its first page loads, as an earlier pick left it. */
async function storeDark(page: Page, baseURL: string | undefined): Promise<void> {
	const key = `segl:${mountOf(baseURL).basePath}:theme`;
	await page.addInitScript((name) => localStorage.setItem(name, 'dark'), key);
}

/** How much of what shows under the bar is light, from 0 to 1, as the screen has it. */
async function lightPart(page: Page): Promise<number> {
	const main = (await page.locator('.segl__canvas').boundingBox())!;
	const shot = (await page.screenshot({ clip: main })).toString('base64');
	return page.evaluate(async (data) => {
		const image = new Image();
		image.src = `data:image/png;base64,${data}`;
		await image.decode();
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [image.width, image.height];
		const context = canvas.getContext('2d')!;
		context.drawImage(image, 0, 0);
		const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
		let light = 0;
		for (let at = 0; at < pixels.length; at += 4) {
			if (pixels[at]! + pixels[at + 1]! + pixels[at + 2]! > 3 * 128) light += 1;
		}
		return light / (pixels.length / 4);
	}, shot);
}

/** Hold back every answer from an address, until the function this returns is called. */
async function hold(page: Page, address: RegExp): Promise<() => void> {
	let release!: () => void;
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route(address, async (route) => {
		await released;
		await route.continue();
	});
	return release;
}

test('in dark, nothing light shows while a slot loads', async ({ page, baseURL }) => {
	await storeDark(page, baseURL);
	const release = await hold(page, /\/api\/v1\/slots\/\d\/scene$/);
	await page.goto(`s/${SLOTS.empty}`);
	await expect(page.getByText(`Loading slot ${SLOTS.empty}…`)).toBeVisible();
	expect(await lightPart(page)).toBeLessThan(0.02);

	release();
	await expectBoard(page, 'dark');
	expect(await lightPart(page)).toBeLessThan(0.1);
});

test('in dark, nothing light shows while drawio starts, and it is dark once it shows', async ({
	page,
	baseURL
}) => {
	await storeDark(page, baseURL);
	const release = await hold(page, /\/drawio\/[0-9a-f]{16}\/js\/app\.min\.js/);
	await page.goto(`s/${SLOTS.diagram}`);
	await expect(page.getByText('Loading the editor…')).toBeVisible();
	await expect(page.locator('iframe.segl-diagram')).toBeAttached();
	expect(await lightPart(page)).toBeLessThan(0.02);

	// What drawio is at the moment its frame shows, and not some time after.
	const shown = page.evaluate(
		() =>
			new Promise<boolean>((resolve) => {
				const frame = document.querySelector<HTMLIFrameElement>('iframe.segl-diagram')!;
				const look = () => {
					if (getComputedStyle(frame).visibility !== 'visible') return requestAnimationFrame(look);
					const { Editor } = frame.contentWindow as unknown as {
						Editor?: { isDarkMode(): boolean };
					};
					resolve(Editor?.isDarkMode() === true);
				};
				look();
			})
	);
	release();
	expect(await shown).toBe(true);
	await diagramReady(page);
	await expect(page.getByText('Loading the editor…')).toBeHidden();
	expect(await lightPart(page)).toBeLessThan(0.1);
});
