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
 * The segl bar's layout at every width (web/src/bar/fitBar.ts), and its menu
 * button. The bar has no brand, and shows no version. The menu button stays
 * on the name's row, no larger than a slot button. The notice takes one or
 * two lines, or is hidden where it needs three. The menu opens About, which
 * names segl's version.
 *
 * A locked or refused bar here is the page's own. A route between the page
 * and this segl sets `viewOnly` in each `welcome`. This segl asks for no
 * code. A refused page also holds a pass, made up for the test.
 * access.spec.ts runs the real gate.
 */
import { expect, type ElementHandle, type Page } from '@playwright/test';
import { barLayout, expectBarRules, twoFrames } from './bar-fit.ts';
import { openDiagram } from './diagram.ts';
import { joinSlot, passKey, SLOTS, test } from './pages.ts';

/** The widths measured, widest first: 1600 to 360 pixels, 10 at a time, and 1024. */
const WIDTHS = [...Array.from({ length: 125 }, (_, step) => 1600 - step * 10), 1024].sort(
	(a, b) => b - a
);

/** Tell the page, in each `welcome`, that it may look and not edit. Call before `goto`. */
async function lockPage(page: Page): Promise<void> {
	await page.routeWebSocket(/\/collab\?slot=\d$/, (route) => {
		const server = route.connectToServer();
		route.onMessage((message) => server.send(message));
		server.onMessage((message) => {
			const parsed = JSON.parse(String(message)) as { type: string };
			route.send(
				parsed.type === 'welcome' ? JSON.stringify({ ...parsed, viewOnly: true }) : message
			);
		});
	});
}

/** Store a pass, then lock the page: its bar says the pass has ended. Call before `goto`. */
async function refusePage(page: Page, baseURL: string | undefined): Promise<void> {
	await page.addInitScript(([key]) => localStorage.setItem(key!, 'not-a-pass'), [passKey(baseURL)]);
	await lockPage(page);
}

/** Open a whiteboard or slot 9, open, locked, or refused, then narrow the page and check the rules at each width. */
async function expectRulesAtEveryWidth(
	page: Page,
	where: 'a whiteboard' | 'slot 9',
	state: 'open' | 'locked' | 'refused',
	baseURL?: string
): Promise<void> {
	await page.setViewportSize({ width: 1600, height: 800 });
	if (state === 'locked') await lockPage(page);
	if (state === 'refused') await refusePage(page, baseURL);
	if (where === 'slot 9') await openDiagram(page);
	else await joinSlot(page, SLOTS.empty);
	await expect(page.getByRole('note')).toHaveAttribute('data-editing', state);

	for (const width of WIDTHS) {
		await page.setViewportSize({ width, height: 800 });
		await twoFrames(page);
		expectBarRules(await barLayout(page), `${width} px, ${where}, ${state}`);
	}
}

test('on a whiteboard, open, from 1600 to 360 px: the menu on the name’s row, the notice on one or two lines or hidden', async ({
	page
}) => {
	await expectRulesAtEveryWidth(page, 'a whiteboard', 'open');
});

test('on a whiteboard, locked, from 1600 to 360 px: the menu on the name’s row, the notice on one or two lines or hidden', async ({
	page
}) => {
	await expectRulesAtEveryWidth(page, 'a whiteboard', 'locked');
});

test('on a whiteboard, refused, from 1600 to 360 px: the menu on the name’s row, the notice on one or two lines or hidden', async ({
	page,
	baseURL
}) => {
	await expectRulesAtEveryWidth(page, 'a whiteboard', 'refused', baseURL);
});

test('on slot 9, open, from 1600 to 360 px: the menu on the name’s row, the notice on one or two lines or hidden', async ({
	page
}) => {
	test.setTimeout(60_000);
	await expectRulesAtEveryWidth(page, 'slot 9', 'open');
});

test('on slot 9, locked, from 1600 to 360 px: the menu on the name’s row, the notice on one or two lines or hidden', async ({
	page
}) => {
	test.setTimeout(60_000);
	await expectRulesAtEveryWidth(page, 'slot 9', 'locked');
});

test('with a name of 40 letters, the bar keeps its rules at 390 and 1280 px, the menu on the name’s row', async ({
	page
}) => {
	await joinSlot(page, SLOTS.empty);
	await page.getByRole('button', { name: /^Your name: / }).click();
	await page.getByRole('textbox', { name: 'Your name' }).fill('W'.repeat(40));
	await page.keyboard.press('Enter');
	// segl shows it as `Www…`: a capital, then lowercase.
	await expect(page.getByRole('button', { name: /^Your name: Ww{39}\./ })).toBeVisible();
	for (const width of [390, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await twoFrames(page);
		expectBarRules(await barLayout(page), `${width} px, a long name`);
	}
});

test('at 320, 340, 360, and 390 px, the menu covers no part of the name field or its hint, and the bar keeps its rules', async ({
	page
}) => {
	await joinSlot(page, SLOTS.empty);
	const field = page.getByRole('textbox', { name: 'Your name' });
	for (const width of [320, 340, 360, 390]) {
		await page.setViewportSize({ width, height: 800 });
		await page.getByRole('button', { name: /^Your name: / }).click();
		// An empty name is refused, and the hint shows beside the field.
		await field.fill('');
		await field.press('Enter');
		await expect(page.locator('header.segl-bar').getByRole('alert')).toBeVisible();
		await twoFrames(page);
		expectBarRules(await barLayout(page), `${width} px, the name field and its hint`);
		await field.press('Escape');
		await expect(field).toHaveCount(0);
	}
});

test('a notice squeezed to three lines or more hides, and shows again once it fits, after a resize or a change in the bar', async ({
	page
}) => {
	await lockPage(page);
	await joinSlot(page, SLOTS.empty);
	await expect(page.getByRole('note')).toBeVisible();
	const field = page.getByRole('textbox', { name: 'Your name' });

	// A column a few words wide, as a large font would leave it.
	const squeeze = () =>
		page.addStyleTag({ content: 'header.segl-bar .segl-bar__notice { max-width: 6rem; }' });
	const letGo = (style: ElementHandle) =>
		style.evaluate((tag) => (tag as HTMLStyleElement).remove());
	async function expectNotice(shown: boolean, where: string): Promise<void> {
		await twoFrames(page);
		const layout = await barLayout(page);
		expect(layout.notice.shown, `the notice shown at ${where}`).toBe(shown);
		expectBarRules(layout, where);
	}

	// A resize fits the bar again.
	let style = await squeeze();
	await page.setViewportSize({ width: 1270, height: 800 });
	await expectNotice(false, '1270 px, the notice squeezed');
	await letGo(style);
	await page.setViewportSize({ width: 1280, height: 800 });
	await expectNotice(true, '1280 px');

	// So does a change in the bar at the same width: the name's field opens, then closes.
	style = await squeeze();
	await page.getByRole('button', { name: /^Your name: / }).click();
	await expect(field).toBeFocused();
	await expectNotice(false, '1280 px, the notice squeezed, the name field open');
	await letGo(style);
	await field.press('Escape');
	await expect(field).toHaveCount(0);
	await expectNotice(true, '1280 px, the name field closed');
});

function menuButton(page: Page) {
	return page.locator('header.segl-bar').getByRole('button', { name: 'Menu', exact: true });
}

function about(page: Page) {
	return page.locator('header.segl-bar').getByRole('group', { name: 'About' });
}

/** About is open: the button says so, and the panel names segl's version (slot.spec.ts: which). */
async function expectAboutOpen(page: Page): Promise<void> {
	await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
	await expect(about(page)).toHaveText(/^segl v\d+\.\d+\.\d+$/);
	await expect(about(page)).toBeVisible();
	const panel = (await about(page).getAttribute('id'))!;
	await expect(menuButton(page)).toHaveAttribute('aria-controls', panel);
}

async function expectAboutClosed(page: Page): Promise<void> {
	await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
	await expect(about(page)).toHaveCount(0);
}

/** Open About and close it each way: a second press, Escape, and a press outside. A turn to another window keeps it open. */
async function openAndCloseAbout(page: Page, where: 'a whiteboard' | 'slot 9'): Promise<void> {
	if (where === 'slot 9') await openDiagram(page);
	else await joinSlot(page, SLOTS.empty);
	await expectAboutClosed(page);

	await menuButton(page).click();
	await expectAboutOpen(page);
	// Under the button, and inside the page.
	const button = (await menuButton(page).boundingBox())!;
	const panel = (await about(page).boundingBox())!;
	expect(panel.y).toBeGreaterThanOrEqual(button.y + button.height);
	expect(panel.x + panel.width).toBeLessThanOrEqual(1280);

	await menuButton(page).click();
	await expectAboutClosed(page);

	await menuButton(page).click();
	await expectAboutOpen(page);
	await page.keyboard.press('Escape');
	await expectAboutClosed(page);

	// A press on the bar, left of the slot buttons.
	await menuButton(page).click();
	await expectAboutOpen(page);
	await page.locator('header.segl-bar').click({ position: { x: 4, y: 4 } });
	await expectAboutClosed(page);

	// A press on the canvas. On slot 9 it lands in drawio's frame.
	await menuButton(page).click();
	await expectAboutOpen(page);
	await page.mouse.click(640, 500);
	await expectAboutClosed(page);
	if (where === 'slot 9') {
		expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
	}

	// The page losing the focus to another window keeps About open.
	// The test sends the window's blur event itself.
	await menuButton(page).click();
	await expectAboutOpen(page);
	await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
	await twoFrames(page);
	await expectAboutOpen(page);
}

test('on a whiteboard, the menu opens About, which reads segl and a version, and a second press, Escape, or a press outside closes it', async ({
	page
}) => {
	await openAndCloseAbout(page, 'a whiteboard');
});

test('on slot 9, the menu opens About, which reads segl and a version, and a second press, Escape, or a press outside closes it', async ({
	page
}) => {
	await openAndCloseAbout(page, 'slot 9');
});

test('a keyboard reaches the menu after the name, opens About, reaches the panel, and closes it with Escape', async ({
	page
}) => {
	await joinSlot(page, SLOTS.empty);
	await page.getByRole('button', { name: /^Your name: / }).focus();

	await page.keyboard.press('Tab');
	await expect(menuButton(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expectAboutOpen(page);
	await page.keyboard.press('Tab');
	await expect(about(page)).toBeFocused();
	await page.keyboard.press('Escape');
	await expectAboutClosed(page);
	await expect(menuButton(page)).toBeFocused();
	await page.keyboard.press('Space');
	await expectAboutOpen(page);
});
