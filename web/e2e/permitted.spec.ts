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
 * The sites a whiteboard may show (S-025, D2-043; docs/TEST-PLAN.md T-034):
 * with `embed_sites` set, a box shows a page of those sites alone, and the
 * browser keeps its frame on them.
 *
 * This spec is in the `restart` project, since its segl has a setting of its
 * own (`server.ts`). No test leaves the machine: the browser is given the
 * pages here.
 */
import { expect, type Page } from '@playwright/test';
import { openDiagram, shapes } from './diagram.ts';
import { joinSlot, sceneDocument, SLOTS, test as base } from './pages.ts';
import { RestartableServer } from './server.ts';
import { drawEmbed, enter, paste } from './web-embed.ts';

const test = base.extend<{ server: RestartableServer }>({
	server: async ({ baseURL }, use) => {
		const server = new RestartableServer(baseURL!, [
			'embed_sites = ["*.example.com", "www.youtube.com", "www.instagram.com"]'
		]);
		try {
			await server.start();
			await use(server);
		} finally {
			await server.remove();
		}
	}
});

const WIKI = 'https://wiki.example.com/runbook';
const LEAVES = 'https://wiki.example.com/leaves';
const OUTSIDE = 'https://outside.example.net/';

/** Give the page's browser every site, and return the addresses it asks for. */
async function serveSites(page: Page): Promise<string[]> {
	const asked: string[] = [];
	await page.context().route(/^https:/, (route) => {
		const url = route.request().url();
		asked.push(url);
		const leaves = `<script>location.href = ${JSON.stringify(OUTSIDE)}</script>`;
		const host = new URL(url).hostname;
		return route.fulfill({
			contentType: 'text/html',
			body: `<h1>${host}</h1>${url === LEAVES ? leaves : ''}`
		});
	});
	return asked;
}

test('a box shows a page of a permitted site alone, and says which site is not', async ({
	page,
	server
}) => {
	void server;
	const asked = await serveSites(page);
	await joinSlot(page, SLOTS.importing);
	const edit = page.locator('.excalidraw-hyperlinkContainer--edit');
	const notice = page.locator('.segl-embed-notice');
	const shown = page.frameLocator('iframe.excalidraw__embeddable').getByRole('heading');
	const address = await drawEmbed(page);

	await enter(address, WIKI);
	await expect(shown).toHaveText('wiki.example.com');
	for (const [link, site] of [
		[OUTSIDE, 'outside.example.net'],
		['https://example.com/', 'example.com'],
		['https://x.com/someone/status/20', 'platform.twitter.com'],
		['https://vimeo.com/76979871', 'player.vimeo.com'],
		// The editor frames a post from the listed name, and any other page from the link's own.
		['https://instagram.com/someone', 'instagram.com']
	] as const) {
		await edit.click();
		await enter(address, link);
		await expect(notice).toHaveText(`No page shown; ${site} is not a permitted site.`);
	}
	await expect(page.locator('iframe.excalidraw__embeddable')).toHaveCount(0);

	// The editor's own site, by the name its player has.
	await edit.click();
	await enter(address, 'https://youtu.be/dQw4w9WgXcQ');
	await expect(shown).toHaveText('www.youtube.com');

	// A pasted link that would be a player elsewhere stays text here.
	await page.keyboard.press('Escape');
	await paste(page, 'https://vimeo.com/76979871');
	await expect
		.poll(async () => (await sceneDocument(page)).elements.map(({ type }) => type))
		.toEqual(['embeddable', 'text']);
	expect(new Set(asked.map((url) => new URL(url).hostname))).toEqual(
		new Set(['wiki.example.com', 'www.youtube.com'])
	);
});

test('the browser keeps a permitted page’s frame on the list, and slot 9 still has its editor', async ({
	page,
	server
}) => {
	void server;
	const asked = await serveSites(page);
	await joinSlot(page, SLOTS.importing);
	const refused = page.evaluate(
		() =>
			new Promise<string>((found) => {
				document.addEventListener('securitypolicyviolation', (event) =>
					found(`${event.effectiveDirective} ${event.blockedURI}`)
				);
			})
	);

	// The page sends its own frame on to a site that is not on the list.
	await enter(await drawEmbed(page), LEAVES);
	expect(await refused).toBe(`frame-src ${new URL(OUTSIDE).origin}`);
	expect(asked).toContain(LEAVES);
	expect(asked).not.toContain(OUTSIDE);

	// drawio is a frame too, on segl's own origin.
	await openDiagram(page);
	await expect(shapes(page).first()).toBeVisible();
});
