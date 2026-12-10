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
 * The slot page: the editor inside the segl bar (S-001), the shared notice
 * (S-016), the navigation rules (D2-006), and the update notice (T-030).
 * Each test runs at a host root and at `/board/`.
 */
import { expect, type Page } from '@playwright/test';
import { readProjectVersion } from '../scripts/app-version.ts';
import { barLayout, expectBarRules } from './bar-fit.ts';
import { diagramReady, openDiagram } from './diagram.ts';
import {
	drawRectangle,
	elementIds,
	elementOf,
	expectEditor,
	expectLive,
	joinSlot,
	mountOf,
	openSlot,
	sceneDocument,
	SLOTS,
	test,
	passKey,
	type SocketMessage
} from './pages.ts';

const VERSION = readProjectVersion(new URL('../../versions.toml', import.meta.url));

test('a slot shows the editor under the segl bar', async ({ page }) => {
	await openSlot(page, 's/1');

	const bar = page.locator('header.segl-bar');
	await expect(bar.getByRole('heading', { level: 1 })).toHaveText('Workspace 1');
	await expect(bar.getByRole('navigation', { name: 'Slots' }).getByRole('link')).toHaveText([
		'1',
		'2',
		'3',
		'4',
		'5',
		'6',
		'7',
		'8',
		'9'
	]);
	await expect(bar.getByRole('link', { name: 'Slot 1: Workspace 1' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(bar.getByTestId('presence')).toBeAttached();
	await expect(bar.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
	expectBarRules(await barLayout(page), '1280 px');
	await expect(page).toHaveTitle('Workspace 1 · segl');

	// The bar is outside the canvas: the editor starts where the bar ends.
	const barBox = (await bar.boundingBox())!;
	const editorBox = (await page.locator('.excalidraw').first().boundingBox())!;
	expect(editorBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 1);
	expect(editorBox.height).toBeGreaterThan(400);
});

test('the notice says the workspace is shared', async ({ page }) => {
	await openSlot(page, 's/1');

	await expect(page.getByRole('note')).toBeVisible();
	await expect(page.getByRole('note')).toHaveText('Shared workspace; open access.');
});

test('without access codes every browser edits, and the bar offers no access page', async ({
	page,
	person,
	baseURL
}) => {
	// The last sentence of T-008: with no codes, both clients can edit.
	// One of the two comes by an address that ends in `#e=`, as an edit link
	// of an earlier build did. It is an address like any other.
	const slot = SLOTS.tools;
	const row = ['direct', 'root', 'board'].indexOf(test.info().project.name);
	const other = await person('Bea');

	await page.goto(`s/${slot}#e=an-old-token`);
	await expectEditor(page);
	await expectLive(page);
	await joinSlot(other, slot);

	for (const browser of [page, other]) {
		await expect(browser.getByRole('note')).toHaveAttribute('data-editing', 'open');
		await expect(browser.getByRole('note')).toHaveText('Shared workspace; open access.');
		await expect(browser.getByRole('link', { name: 'Enter access code' })).toHaveCount(0);
	}
	const mine = await drawRectangle(page, -330, 120 + row * 70);
	await expect.poll(() => elementIds(other)).toContain(mine);
	const theirs = await drawRectangle(other, -210, 120 + row * 70);
	await expect.poll(() => elementIds(page)).toContain(theirs);
	// Nothing read the fragment: it is where it was, and nothing was stored.
	expect(await page.evaluate(() => location.hash)).toBe('#e=an-old-token');
	expect(await page.evaluate((key) => localStorage.getItem(key), passKey(baseURL))).toBeNull();
});

test('the access page of a segl without codes says that everyone can edit', async ({
	page,
	baseURL
}) => {
	const asked: string[] = [];
	page.on('request', (request) => {
		if (request.method() === 'POST') asked.push(request.url());
	});

	await page.goto('access');

	await expect(page).toHaveURL(new URL('access', baseURL).href);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Access code');
	await expect(page.getByRole('status')).toHaveText(
		'This segl asks for no access code. Everyone can edit.'
	);
	// Nothing to enter, and nothing was asked of the server.
	await expect(page.getByRole('textbox')).toHaveCount(0);
	expect(asked).toEqual([]);
	expect(await page.evaluate((key) => localStorage.getItem(key), passKey(baseURL))).toBeNull();

	// The way back is there, and the slot is open.
	await page.getByRole('link', { name: 'Back to slot 1' }).click();
	await expect(page).toHaveURL(new URL('s/1', baseURL).href);
	await expectEditor(page);
	await expect(page.getByRole('note')).toHaveAttribute('data-editing', 'open');
});

test('a slot nobody has drawn on loads empty', async ({ page }) => {
	await openSlot(page, `s/${SLOTS.empty}`);

	expect((await sceneDocument(page)).elements).toEqual([]);
});

test('the canvas tools work', async ({ page }) => {
	// Not an empty slot: the room keeps what this test drew the last time.
	await openSlot(page, `s/${SLOTS.tools}`);
	const before = await elementIds(page);

	const id = await drawRectangle(page);

	expect(before).not.toContain(id);
	expect(await elementOf(page, id)).toMatchObject({ type: 'rectangle', isDeleted: false });
});

test('the root opens slot 1 first, and afterwards the last slot', async ({ page, baseURL }) => {
	const { basePath } = mountOf(baseURL);

	await page.goto('./');
	await expect(page).toHaveURL(new URL('s/1', baseURL).href);
	await expectEditor(page);

	await openSlot(page, 's/4');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workspace 4');
	// The key carries the mount, so two mounts on one origin stay separate.
	const stored = await page.evaluate(
		(key) => localStorage.getItem(key),
		`segl:${basePath}:lastSlot`
	);
	expect(stored).toBe('4');

	await page.goto('./');
	await expect(page).toHaveURL(new URL('s/4', baseURL).href);
	await expectEditor(page);
});

// One address for each route that sends a wrong address to slot 1. s/10
// reaches the slot route, which finds no slot in it, and s/ the route for
// every other address. Vitest holds the other texts that name no slot
// (web/src/slots.test.ts). pytest holds the server's page for s/0, s/01, and
// s/abc (tests/test_web.py).
for (const path of ['s/10', 's/']) {
	test(`${path} goes to slot 1`, async ({ page, baseURL }) => {
		await page.goto(path);

		await expect(page).toHaveURL(new URL('s/1', baseURL).href);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workspace 1');
		await expectEditor(page);
	});
}

test('a slot button opens that slot', async ({ page, baseURL }) => {
	await openSlot(page, 's/1');

	await page.getByRole('link', { name: 'Slot 3: Workspace 3' }).click();

	await expect(page).toHaveURL(new URL('s/3', baseURL).href);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workspace 3');
	await expect(page.getByRole('link', { name: 'Slot 3: Workspace 3' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expectEditor(page);
	// A reload of the new address works too: Python serves the page for every slot.
	await page.reload();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workspace 3');
});

/** A version no segl has had. */
const OTHER_VERSION = '99.0.0';

/**
 * Stand between the page and the server, and change the version the server's
 * `welcome` names, as a server updated while the page was open would. Keep
 * each `welcome` as the server sent it. Call before `goto`.
 */
async function otherVersion(page: Page): Promise<{ welcomes: SocketMessage[]; stop(): void }> {
	let changing = true;
	const welcomes: SocketMessage[] = [];
	await page.routeWebSocket(/\/collab\?slot=\d$/, (route) => {
		const server = route.connectToServer();
		route.onMessage((message) => server.send(message));
		server.onMessage((message) => {
			const parsed = JSON.parse(String(message)) as SocketMessage;
			if (parsed.type !== 'welcome') {
				route.send(message);
				return;
			}
			welcomes.push(parsed);
			route.send(changing ? JSON.stringify({ ...parsed, version: OTHER_VERSION }) : message);
		});
	});
	return {
		welcomes,
		stop() {
			changing = false;
		}
	};
}

/**
 * The page is told of another version: the bar says so, and the page waits.
 * The bar keeps its rules beside the update notice, and About names the
 * page's own version. `Reload` loads it again, and a page told of its own
 * version says nothing.
 */
async function noticeAndReload(
	page: Page,
	open: () => Promise<void>,
	ready: () => Promise<void>
): Promise<void> {
	const socket = await otherVersion(page);
	await open();
	// The server names its version, which is the one this page was built with.
	expect(socket.welcomes.map((welcome) => welcome.version)).toEqual([VERSION]);
	const bar = page.locator('header.segl-bar');

	// The phrase, with its button beside it.
	const notice = bar.getByText(/^segl updated/);
	await expect(notice).toBeVisible();
	await expect(notice).toHaveText(/^segl updated\s*Reload$/);
	expectBarRules(await barLayout(page), '1280 px, beside segl updated');
	const menu = bar.getByRole('button', { name: 'Menu', exact: true });
	await menu.click();
	await expect(bar.getByRole('group', { name: 'About' })).toHaveText(`segl v${VERSION}`);
	await menu.click();
	await expect(bar.getByRole('group', { name: 'About' })).toHaveCount(0);
	// It does not reload by itself: someone may be typing.
	await page.evaluate(() => {
		(window as { seglTest?: string }).seglTest = 'before the reload';
	});
	await page.waitForTimeout(1_000);
	expect(await page.evaluate(() => (window as { seglTest?: string }).seglTest)).toBe(
		'before the reload'
	);

	socket.stop();
	const loaded = page.waitForEvent('load');
	await notice.getByRole('button', { name: 'Reload', exact: true }).click();
	await loaded;
	expect(await page.evaluate(() => (window as { seglTest?: string }).seglTest)).toBeUndefined();
	await ready();
	expect(socket.welcomes).toHaveLength(2);
	await expect(notice).toHaveCount(0);
}

test('a whiteboard told of another version says segl updated, and Reload loads the page again', async ({
	page
}) => {
	await noticeAndReload(
		page,
		() => joinSlot(page, SLOTS.empty),
		async () => {
			await expectEditor(page);
			await expectLive(page);
		}
	);
});

test('Diagram mode told of another version says segl updated, and Reload loads the page again', async ({
	page
}) => {
	await noticeAndReload(
		page,
		() => openDiagram(page),
		() => diagramReady(page)
	);
});
