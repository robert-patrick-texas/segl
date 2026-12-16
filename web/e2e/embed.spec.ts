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
 * Web pages on a whiteboard (S-024, D2-042; docs/TEST-PLAN.md T-033): the
 * Web Embed tool takes any web address but segl's own, everyone on the slot
 * sees the page, and it works there as on its own. A pasted or a dropped link
 * does what it did before.
 *
 * No test leaves the machine: the browser is given the pages here.
 */
import { readFileSync } from 'node:fs';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
	connectionStatus,
	drawRectangle,
	dropFile,
	expectLive,
	expectSaved,
	joinSlot,
	sceneDocument,
	SLOTS,
	socketSwitch,
	test,
	type SceneElement
} from './pages.ts';
import { drawEmbed, enter, paste } from './web-embed.ts';

const WIKI = 'https://wiki.example.com/runbook';
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const GIST = 'https://gist.github.com/someone/0123456789abcdef';
/** A site the editor frames, and gives no origin of its own. */
const GIF = 'https://giphy.com/embed/abc';
const EMPTY_SCENE = readFileSync(
	new URL('../../src/segl/empty_scene.json', import.meta.url),
	'utf8'
);

/**
 * An internal page that uses its storage, its cookies, and its own server,
 * says what came of each, and has a button. It is taller than its box.
 */
const PAGE = `<!doctype html><title>Runbook</title><h1>Runbook</h1>
<button onclick="this.textContent = 'Pressed'">Press</button><p id="works"></p>
<div style="height: 3000px"></div><script>
(async () => {
	const works = [];
	try { localStorage.setItem('a', 'storage'); works.push(localStorage.getItem('a')); } catch {}
	try { if (document.cookie.includes('session=')) works.push('cookie'); } catch {}
	try { works.push(await (await fetch('/data')).text()); } catch {}
	document.getElementById('works').textContent = works.join(' ');
})();
</script>`;

type Drawn = SceneElement & { link: string | null; text?: string };

/** Give a page's browser the sites, with a login to the wiki in a cookie. */
async function serveSites(page: Page): Promise<void> {
	const context = page.context();
	await context.route('https://wiki.example.com/**', (route) =>
		new URL(route.request().url()).pathname === '/data'
			? route.fulfill({
					contentType: 'text/plain',
					// For the site's own pages alone. Playwright would otherwise let any page read it.
					headers: { 'access-control-allow-origin': 'https://wiki.example.com' },
					body: 'server'
				})
			: route.fulfill({ contentType: 'text/html', body: PAGE })
	);
	await context.route('https://www.youtube.com/**', (route) =>
		route.fulfill({ contentType: 'text/html', body: '<h1>Player</h1>' })
	);
	// Each of these says whose page it runs in: a page in its own, a script in the page that asks.
	const says = 'document.write(`<h1>${self.origin}</h1>`)';
	for (const site of [
		'platform.twitter.com',
		'embed.reddit.com',
		'gist.github.com',
		'stackblitz.com',
		'giphy.com'
	]) {
		await context.route(`https://${site}/**`, (route) =>
			new URL(route.request().url()).pathname.endsWith('.js')
				? route.fulfill({ contentType: 'text/javascript', body: says })
				: route.fulfill({ contentType: 'text/html', body: `<script>${says}</script>` })
		);
	}
	await context.addCookies([
		{
			name: 'session',
			value: '1',
			url: 'https://wiki.example.com/',
			sameSite: 'None',
			secure: true
		}
	]);
}

/** Put a scene in place of the slot's: an empty one, or one with these elements. */
async function clear(request: APIRequestContext, elements?: object[]): Promise<void> {
	const reply = await request.post(`api/v1/slots/${SLOTS.importing}/import`, {
		headers: { 'Content-Type': 'application/json' },
		data: elements === undefined ? EMPTY_SCENE : sceneOf(elements)
	});
	expect(reply.status(), await reply.text()).toBe(200);
}

/** A scene file with these elements. */
function sceneOf(elements: object[]): string {
	return JSON.stringify({ type: 'excalidraw', version: 2, source: 'test', elements, appState: {} });
}

/** An element as a file or another client may hold one, 200 by 100. */
function element(type: string, id: string, more: object = {}): object {
	const place = { x: 400, y: 200, width: 200, height: 100, angle: 0 };
	const look = { strokeColor: '#1e1e1e', backgroundColor: 'transparent', opacity: 100 };
	const stamps = { version: 5, versionNonce: 5, isDeleted: false, seed: 1, groupIds: [] };
	return { id, type, ...place, ...look, ...stamps, link: null, ...more };
}

/** An image that nothing but the HTML of a box below asks for. */
const ASKED = 'https://wiki.example.com/in-the-html.png';

/** The editor's box of HTML, as its AI tools make one. */
const htmlBox = (id: string) =>
	element('iframe', id, {
		customData: { generationData: { status: 'done', html: `<img src="${ASKED}">` } }
	});

/** A picture that holds a drawing, as the editor exports one with the scene in it. */
function pictureOf(elements: object[]): Buffer {
	const scene = Buffer.from(sceneOf(elements)).toString('base64');
	const held = `payload-type:application/vnd.excalidraw+json --><!-- payload-version:1 -->`;
	return Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><!-- ${held}` +
			`<!-- payload-start -->${scene}<!-- payload-end --></svg>`
	);
}

const frames = (page: Page) => page.locator('iframe.excalidraw__embeddable');
const wiki = (page: Page) => page.frameLocator('iframe[title="Web page"]');

/** What is on the canvas: each element's type, with its link or its text. */
async function onCanvas(page: Page): Promise<string[]> {
	const elements = (await sceneDocument(page)).elements as Drawn[];
	return elements.map(({ type, link, text }) => [type, link ?? text].join(' ').trim());
}

/** Drop a link on the canvas, as a person drags one in from another window. */
async function dropLink(page: Page, link: string): Promise<void> {
	const dataTransfer = await page.evaluateHandle((text) => {
		const transfer = new DataTransfer();
		transfer.setData('text/plain', text);
		return transfer;
	}, link);
	await page
		.locator('.excalidraw canvas.interactive')
		.dispatchEvent('drop', { dataTransfer, clientX: 600, clientY: 400 });
}

test.beforeEach(async ({ page, request }) => {
	await clear(request);
	await serveSites(page);
	await joinSlot(page, SLOTS.importing);
});

test.afterEach(async ({ request }) => clear(request));

test('a page added with the Web Embed tool shows for everyone, and works as on its own', async ({
	page,
	person
}) => {
	const other = await person('Bea');
	await serveSites(other);
	await joinSlot(other, SLOTS.importing);

	// The box reaches nobody before it has its address. A shape drawn after
	// it would pass it on the way, and shows the other browser is up to date.
	const address = await drawEmbed(page);
	await page.keyboard.press('Escape');
	await page.locator('[data-testid="toolbar-rectangle"]').click({ force: true });
	await page.mouse.move(900, 300);
	await page.mouse.down();
	await page.mouse.move(1000, 400, { steps: 5 });
	await page.mouse.up();
	await expect.poll(() => onCanvas(other)).toEqual(['rectangle']);

	// Back to the box, by its edge, and its address.
	await page.mouse.click(400, 425);
	await page.keyboard.press('Control+k');
	await enter(address, WIKI);
	for (const each of [page, other]) {
		await expect(wiki(each).getByRole('heading')).toHaveText('Runbook');
		await expect(wiki(each).locator('#works')).toHaveText('storage cookie server');
	}
	await expect(page.locator('.Toast')).toHaveCount(0);
	// A page with no background of its own is on white, as on its own, in the dark theme too.
	await expect(frames(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)');

	// The editor hands the page the pointer a moment after a click on its middle.
	await other.mouse.click(600, 425);
	await expect(other.locator('.excalidraw__embeddable-container__inner')).toHaveCSS(
		'pointer-events',
		'all'
	);
	await wiki(other).getByRole('button').click();
	await expect(wiki(other).getByRole('button')).toHaveText('Pressed');
	await other.mouse.move(600, 425);
	await other.mouse.wheel(0, 400);
	await expect(wiki(other).getByRole('heading')).not.toBeInViewport();

	// A browser that comes later has it too.
	await expectSaved(page);
	const later = await person('Cyd');
	await serveSites(later);
	await joinSlot(later, SLOTS.importing);
	await expect(wiki(later).getByRole('heading')).toHaveText('Runbook');
});

test('a box deleted and brought back by undo waits for its address, also after a reconnect', async ({
	page,
	person
}) => {
	const drawer = await person('Ann');
	const network = await socketSwitch(drawer);
	await serveSites(drawer);
	await joinSlot(drawer, SLOTS.importing);

	// A box with no address, deleted, and brought back by undo. Only the deletion goes out.
	const address = await drawEmbed(drawer);
	await drawer.keyboard.press('Escape');
	await drawer.mouse.click(400, 425);
	await drawer.keyboard.press('Delete');
	await expectSaved(drawer);
	await drawer.keyboard.press('Control+z');
	await expect.poll(() => onCanvas(drawer)).toEqual(['embeddable']);

	// The socket drops and comes back. The scene it gets holds the deleted box.
	await network.kill();
	await expect(connectionStatus(drawer)).toHaveAttribute('data-state', 'disconnected');
	network.restore();
	await expectLive(drawer);

	// A shape drawn after the box would pass it on the way.
	await drawRectangle(drawer, 400, -100);
	await expect.poll(() => onCanvas(page)).toEqual(['rectangle']);

	// With its address, both show the page.
	await drawer.mouse.click(400, 425);
	await drawer.keyboard.press('Control+k');
	await enter(address, WIKI);
	for (const each of [drawer, page]) {
		await expect(wiki(each).getByRole('heading')).toHaveText('Runbook');
	}
});

test('an address with no page to show says why in the box, and names no project on GitHub', async ({
	page,
	baseURL
}) => {
	const notice = page.locator('.segl-embed-notice');
	const edit = page.locator('.excalidraw-hyperlinkContainer--edit');
	const address = await drawEmbed(page);

	await enter(address, 'wiki.example.com');
	await expect(notice).toHaveText('No page shown; address needs https:// or http://.');
	await expect(page.locator('.Toast')).toHaveCount(0);

	await edit.click();
	await enter(address, new URL('s/1', baseURL).href);
	await expect(notice).toHaveText('No page shown; this is segl’s own address.');
	await expect(page.locator('.Toast')).toHaveCount(0);
	await expect(frames(page)).toHaveCount(0);

	await edit.click();
	await enter(address, WIKI);
	await expect(wiki(page).getByRole('heading')).toHaveText('Runbook');
	await expect(notice).toHaveCount(0);
});

test('a box whose address moves to and from one of the editor’s sites starts a new frame', async ({
	page
}) => {
	const edit = page.locator('.excalidraw-hyperlinkContainer--edit');
	const gif = page.frameLocator('iframe[title="Excalidraw Embedded Content"]');
	const address = await drawEmbed(page);

	// The editor gives this site no origin of its own. The next page has one.
	await enter(address, GIF);
	await expect(gif.getByRole('heading')).toHaveText('null');
	await edit.click();
	await enter(address, WIKI);
	await expect(wiki(page).locator('#works')).toHaveText('storage cookie server');

	// And the first has none again.
	await edit.click();
	await enter(address, GIF);
	await expect(gif.getByRole('heading')).toHaveText('null');
});

test('a post on X, Reddit, or Gist shows in its site’s own page, and no script of a site runs in segl’s', async ({
	page
}) => {
	const scripts: string[] = [];
	page.context().on('request', (sent) => {
		if (/\.js$/.test(new URL(sent.url()).pathname) && sent.frame() !== page.mainFrame()) {
			scripts.push(sent.url());
		}
	});
	const edit = page.locator('.excalidraw-hyperlinkContainer--edit');
	const address = await drawEmbed(page);

	// First a video, whose frame the editor draws and lets use an origin.
	await enter(address, VIDEO);
	await expect(page.frameLocator('iframe').getByRole('heading')).toHaveText('Player');
	for (const [link, origin] of [
		[GIST, 'https://gist.github.com'],
		['https://x.com/someone/status/20', 'https://platform.twitter.com'],
		['https://www.reddit.com/r/sub/comments/1abc/a_title/', 'https://embed.reddit.com'],
		// Not X's, but the editor takes it for a post there.
		['https://stackblitz.com/?q=x.com/someone/status/20', 'https://stackblitz.com']
	] as const) {
		await edit.click();
		await enter(address, link);
		await expect(wiki(page).getByRole('heading'), link).toHaveText(origin);
	}
	expect(scripts).toEqual([]);
});

test('a pasted or a dropped link does what it did before, and a copied page stays a page', async ({
	page
}) => {
	await paste(page, WIKI);
	await expect.poll(() => onCanvas(page)).toEqual([`text ${WIKI}`]);
	// The first link does nothing, and the second becomes the site's player.
	await dropLink(page, WIKI);
	await dropLink(page, VIDEO);
	await expect.poll(() => onCanvas(page)).toEqual([`text ${WIKI}`, `embeddable ${VIDEO}`]);
	await paste(page, VIDEO);
	await expect(frames(page)).toHaveCount(2);
	await expect(page.frameLocator('iframe').first().getByRole('heading')).toHaveText('Player');

	// A copy of a page, as the editor puts one on the clipboard.
	await enter(await drawEmbed(page), WIKI);
	await expect(wiki(page).getByRole('heading')).toHaveText('Runbook');
	const elements = (await sceneDocument(page)).elements as Drawn[];
	const embed = elements.filter(({ type, link }) => type === 'embeddable' && link === WIKI);
	await page.keyboard.press('Escape');
	await paste(page, JSON.stringify({ type: 'excalidraw/clipboard', elements: embed, files: {} }));
	await expect(page.locator('iframe[title="Web page"]')).toHaveCount(2);
	await expect(page.locator('.segl-embed-notice')).toHaveCount(0);
});

test('a whiteboard shows no box of HTML, however one comes', async ({ page, request }) => {
	const asked: string[] = [];
	page.context().on('request', (sent) => asked.push(sent.url()));
	const shape = (id: string) => element('rectangle', id);
	const shown = async () => (await sceneDocument(page)).elements.map(({ type, id }) => [type, id]);

	// With the slot: an import while the page is open, and then a load.
	await clear(request, [htmlBox('h1'), shape('r1')]);
	await expect.poll(shown).toEqual([['rectangle', 'r1']]);
	await page.reload();
	await expect.poll(shown).toEqual([['rectangle', 'r1']]);

	// By this person: a paste, and a picture that holds a drawing.
	await paste(
		page,
		JSON.stringify({ type: 'excalidraw/clipboard', elements: [htmlBox('h3'), shape('r3')] })
	);
	await expect.poll(shown).toHaveLength(2);
	expect((await shown()).map(([type]) => type)).not.toContain('iframe');
	const bytes = pictureOf([htmlBox('h4'), shape('r4')]);
	await dropFile(page, { name: 'drawing.svg', type: 'image/svg+xml', bytes }, 600, 400);
	await expect.poll(shown).toEqual([['rectangle', 'r4']]);
	await expect(frames(page)).toHaveCount(0);

	// None ran its HTML. A page drawn now asks for its own address, after any image.
	await enter(await drawEmbed(page), WIKI);
	await expect(wiki(page).getByRole('heading')).toHaveText('Runbook');
	expect(asked).toContain(WIKI);
	expect(asked).not.toContain(ASKED);
});
