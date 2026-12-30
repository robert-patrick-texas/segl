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
 * T-039, how a slot opens (S-027): the editor's code comes with the slot's
 * data, and a browser that has drawio's files asks for none of them again.
 * The tests draw nothing. They hold an answer back, or count the requests, so
 * none of them depends on how fast the machine is.
 */
import { expect, type Page } from '@playwright/test';
import { diagramReady, drawioFolder, openDiagram } from './diagram.ts';
import { expectLive, mountOf, SLOTS, test } from './pages.ts';

/** Every line the page shows while it loads, in order. */
async function watchLines(page: Page): Promise<() => Promise<string[]>> {
	await page.addInitScript(() => {
		const seen: string[] = [];
		Object.assign(window, { linesSeen: seen });
		new MutationObserver(() => {
			const line = [
				document.querySelector('.segl__status')?.textContent,
				document.querySelector('iframe') ? ' over drawio' : ''
			].join('');
			if (line && seen.at(-1) !== line) seen.push(line);
		}).observe(document, { childList: true, subtree: true, characterData: true });
	});
	return () => page.evaluate(() => (window as unknown as { linesSeen: string[] }).linesSeen);
}

/** Hold back every answer from an address, until the function this returns is called. */
async function hold(page: Page, address: RegExp): Promise<() => void> {
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(address, async (route) => {
		await held;
		await route.continue();
	});
	return release;
}

const CODE = {
	whiteboard: { slot: SLOTS.empty, file: /\/assets\/Canvas-[^/]+\.js$/ },
	diagram: { slot: SLOTS.diagram, file: /\/assets\/DiagramPane-[^/]+\.js$/ }
} as const;

/** Wait until the editor of this kind is there, and its room is live. */
async function expectOpen(page: Page, kind: keyof typeof CODE): Promise<void> {
	if (kind === 'diagram') await diagramReady(page);
	else await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
	await expectLive(page);
}

for (const kind of ['whiteboard', 'diagram'] as const) {
	const { slot, file } = CODE[kind];
	test(`a ${kind} asks for its editor and its data together`, async ({ page }) => {
		const data = /\/api\/v1\/slots\/\d\/scene$/;
		const release = [await hold(page, data), await hold(page, file)];
		const asked = [page.waitForRequest(data), page.waitForRequest(file)];
		await page.goto(`s/${slot}`);
		// Neither has an answer yet, and the page has asked for both.
		await Promise.all(asked);
		await expect(page.getByText(`Loading slot ${slot}…`)).toBeVisible();
		for (const go of release) go();
		await expectOpen(page, kind);
	});
}

for (const [from, to] of [
	['whiteboard', 'diagram'],
	['diagram', 'whiteboard']
] as const) {
	test(`the late editor of a ${from} leaves the ${to} the person moved to alone`, async ({
		page
	}) => {
		const release = await hold(page, CODE[from].file);
		const asked = page.waitForRequest(CODE[from].file);
		const data = page.waitForResponse(new RegExp(`/slots/${CODE[from].slot}/scene$`));
		await page.goto(`s/${CODE[from].slot}`);
		const late = (await asked).url();
		await (await data).finished();
		await page.getByRole('link', { name: `Slot ${CODE[to].slot}:` }).click();
		await expectOpen(page, to);

		release();
		// The page's own module: it is here once it has run. Then the page draws.
		await page.evaluate(async (url) => {
			await import(url);
			for (let n = 0; n < 2; n += 1) await new Promise((done) => requestAnimationFrame(done));
		}, late);
		await expect(page.getByText(/^Loading slot/)).toHaveCount(0);
		await expectOpen(page, to);
	});
}

test('the slots’ names are there before the editor is', async ({ page }) => {
	const release = await hold(page, CODE.whiteboard.file);
	await page.goto(`s/${SLOTS.empty}`);
	await expect(page.locator('.segl-bar')).toContainText(`Workspace ${SLOTS.empty}`);
	await expect(page.getByText(`Loading slot ${SLOTS.empty}…`)).toBeVisible();
	release();
	await expectOpen(page, 'whiteboard');
});

test('a whiteboard opens straight from the line that names its slot', async ({ page }) => {
	const lines = await watchLines(page);
	await page.goto(`s/${SLOTS.empty}`);
	await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
	// A second line is a Suspense fallback, which React holds for 300 ms.
	expect(await lines()).toEqual([`Loading slot ${SLOTS.empty}…`]);
});

test('a diagram opens the same way, with drawio starting under its own line', async ({ page }) => {
	const lines = await watchLines(page);
	await openDiagram(page);
	expect((await lines()).slice(0, 2)).toEqual([
		`Loading slot ${SLOTS.diagram}…`,
		'Loading the editor… over drawio'
	]);
});

test('an editor that does not load says so, and what to do', async ({ page }) => {
	await page.route(/\/assets\/DiagramPane-[^/]+\.js$/, (route) => route.abort());
	await page.goto(`s/${SLOTS.diagram}`);
	await expect(page.getByRole('alert')).toContainText(
		`segl could not load slot ${SLOTS.diagram}: its editor did not load. Reload the page.`
	);
	// The bar still works, and a whiteboard opens.
	await page.getByRole('link', { name: `Slot ${SLOTS.empty}:` }).click();
	await expect(page.locator('.excalidraw canvas.interactive')).toBeVisible();
});

test('all of drawio comes from the folder that names its files, and a browser keeps it', async ({
	page,
	baseURL
}) => {
	const { origin, basePath } = mountOf(baseURL);
	const answers = new Map<string, string | undefined>();
	page.on('response', (response) => {
		const url = new URL(response.url());
		if (url.origin === origin && url.pathname.startsWith(`${basePath}drawio/`)) {
			answers.set(url.pathname, response.headers()['cache-control']);
		}
	});
	await openDiagram(page);
	await page.waitForLoadState('networkidle');

	const folder = await drawioFolder(page);
	expect(folder).toMatch(/^drawio\/[0-9a-f]{16}\/$/);
	// Its page, its scripts, and its styles, at the least.
	expect(answers.size).toBeGreaterThan(10);
	// Its page alone is asked for each time: it is what an update changes first.
	const page0 = `${basePath}${folder}index.html`;
	expect(answers.get(page0)).toBe('no-cache');
	const others = [...answers].filter(
		([path, kept]) =>
			path !== page0 &&
			(!path.startsWith(`${basePath}${folder}`) || kept !== 'max-age=31536000, immutable')
	);
	expect(others).toEqual([]);
});

test('a page from before an update opens the drawio that is there', async ({ page, baseURL }) => {
	// The page names a drawio that is gone, as one left open across an update does.
	const { basePath } = mountOf(baseURL);
	await page.addInitScript(() => {
		let config: object | undefined;
		Object.defineProperty(window, 'SEGL_CONFIG', {
			get: () => config,
			set: (given: object) => (config = { ...given, drawio: 'drawio/00000000000000aa/' })
		});
	});
	const paths: string[] = [];
	page.on('request', (request) => paths.push(new URL(request.url()).pathname));
	await page.goto(`s/${SLOTS.diagram}`);
	await diagramReady(page);

	const old = paths.filter((path) => path.startsWith(`${basePath}drawio/00000000000000aa/`));
	expect(old).toEqual([`${basePath}drawio/00000000000000aa/index.html`]);
});
