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
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';
import {
	becomesEmbed,
	embedRules,
	embedShows,
	isEditorSite,
	isPermitted,
	NOT_WEB,
	OWN_ADDRESS
} from './embed.ts';

const SEGL = 'https://dev.example.com';

describe('what the box of a web embed shows', () => {
	test.each([
		['https://wiki.example.com/runbooks?id=4#top'],
		['http://10.0.0.1/'],
		['https://dev.example.com:8443/status'],
		// Another scheme is another origin.
		['http://dev.example.com/wiki'],
		// Not the site itself, so not the editor's to handle.
		['https://youtube.com.example.com/watch'],
		['https://docs.figma.com/']
	])('%s shows its page', (link) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'page', url: link });
	});

	test.each([
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
		['https://youtu.be/dQw4w9WgXcQ'],
		['https://any.simplepdf.eu/form']
	])('%s stays the editor’s own', (link) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'editor' });
	});

	// The editor would run the site's script for each of these.
	test.each([
		['https://x.com/a/status/20', 'https://platform.twitter.com/embed/Tweet.html?dnt=true&id=20'],
		[
			'https://www.twitter.com/a/status/20?s=46',
			'https://platform.twitter.com/embed/Tweet.html?dnt=true&id=20'
		],
		[
			'https://www.reddit.com/r/networking/comments/1abc/a_title/?utm=1',
			'https://embed.reddit.com/r/networking/comments/1abc/a_title/?embed=true'
		]
	])('%s shows the page its site makes of the post, in the canvas’s theme', (link, page) => {
		expect(embedShows(link, SEGL, 'dark', [])).toEqual({ kind: 'page', url: `${page}&theme=dark` });
	});

	test('a gist shows the page its site makes of it', () => {
		expect(embedShows('https://gist.github.com/someone/01ab#file-a-py', SEGL, 'light', [])).toEqual(
			{
				kind: 'page',
				url: 'https://gist.github.com/someone/01ab.pibb'
			}
		);
	});

	test.each([['https://val.town/v/someone.thing'], ['https://www.val.town/embed/someone.thing']])(
		'%s shows the page val.town makes of it',
		(link) => {
			expect(embedShows(link, SEGL, 'light', [])).toEqual({
				kind: 'page',
				url: 'https://www.val.town/embed/someone.thing'
			});
		}
	);

	test.each([
		['https://forms.microsoft.com/r/01ab', 'https://forms.microsoft.com/r/01ab?embed=true'],
		[
			'https://forms.microsoft.com/Pages/ResponsePage.aspx?id=01ab#top',
			'https://forms.microsoft.com/Pages/ResponsePage.aspx?id=01ab&embed=true#top'
		],
		[
			'https://forms.microsoft.com/r/01ab?embed=true',
			'https://forms.microsoft.com/r/01ab?embed=true'
		]
	])('%s shows the form as Microsoft makes it for a frame', (link, page) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'page', url: page });
	});

	test.each([
		['https://x.com/someone'],
		['https://www.reddit.com/r/networking/'],
		['https://gist.github.com/someone']
	])('%s is no post, and shows its page', (link) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'page', url: link });
	});

	test.each([
		[null],
		[''],
		['wiki.example.com'],
		['/wiki'],
		['about:blank'],
		['javascript:alert(1)'],
		['data:text/html,<p>page</p>'],
		['file:///etc/hosts'],
		['ftp://files.example.com/']
	])('%s shows no page, and says what an address needs', (link) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'notice', text: NOT_WEB });
	});

	test.each([
		['https://dev.example.com/'],
		['https://dev.example.com/board/s/2'],
		['https://DEV.example.com:443/wiki']
	])('%s is on segl’s own origin, and shows no page', (link) => {
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'notice', text: OWN_ADDRESS });
	});
});

/** The text of each script of the pinned editor's build that its embeds are in. */
function editorScripts(): string[] {
	return ['element', 'common'].flatMap((name) => {
		const build = new URL(`../../node_modules/@excalidraw/${name}/dist/dev/`, import.meta.url);
		return readdirSync(build)
			.filter((file) => file.endsWith('.js'))
			.map((file) => readFileSync(new URL(file, build), 'utf8'));
	});
}

test('the list of sites is the one in the pinned editor', () => {
	const lists = editorScripts()
		.flatMap((text) => [...text.matchAll(/var ALLOWED_DOMAINS = .*?new Set\((\[[^\]]*\])\)/gs)])
		.map((found) => JSON.parse(found[1]!) as string[]);

	expect(lists).toHaveLength(1);
	expect(lists[0]).toHaveLength(17);
	for (const site of lists[0]!) expect(site, site).toSatisfy(takenByEditor);
});

function takenByEditor(site: string): boolean {
	return isEditorSite(`https://${site.replace('*', 'any')}/page`);
}

/**
 * What the pinned editor's own code makes of a link when it draws the box:
 * the address of its frame, or `document`, a page of its own making that runs
 * the site's script.
 */
function editorMakes(): (link: string) => { type: string; link?: string } {
	const scripts = editorScripts();
	const part = (file: string) => {
		const text = scripts.find((each) => each.includes(`\n// ${file}\n`)) ?? '';
		const from = text.indexOf(`\n// ${file}\n`);
		expect(from, file).toBeGreaterThan(-1);
		return text.slice(from, text.indexOf('\n// ', from + 5)).replace(/^import [^;]*;$/gm, '');
	};
	const { sanitizeUrl } = createRequire(import.meta.url)('@braintree/sanitize-url');
	const quotes = /var escapeDoubleQuotes = .*?\n\};/s.exec(scripts.join('\n'))![0];
	const make = new Function(
		'require_dist',
		'__toESM',
		'init_define_import_meta_env',
		'location',
		`${quotes}${part('src/url.ts')}${part('src/embeddable.ts')}
		return (link) => getEmbedLink(toValidURL(link));`
	);
	const same = (each: unknown) => each;
	return make(
		() => ({ sanitizeUrl }),
		same,
		() => undefined,
		{
			origin: SEGL
		}
	) as ReturnType<typeof editorMakes>;
}

describe('the editor draws no page of its own with a site’s script', () => {
	const makes = editorMakes();

	// Each of these does make the editor run one, so segl must draw it.
	test.each([
		['https://x.com/a/status/20'],
		['https://twitter.com/a/status/20'],
		['https://www.reddit.com/r/networking/comments/1abc/a_title/'],
		['https://gist.github.com/someone/01ab'],
		// Another site's link, with one to X in it.
		['https://stackblitz.com/?q=x.com/a/status/20'],
		['https://giphy.com/netflix.com/a/status/20'],
		['https://www.youtube.com/@someone?x.com/a/status/20'],
		['https://any.simplepdf.eu/x.com/a/status/20'],
		['https://drive.google.com/drive/folders/01ab?x.com/a/status/20'],
		['https://forms.microsoft.com/r/01ab?x.com/a/status/20'],
		['https://www.instagram.com/someone/?x.com/a/status/20'],
		// And written so that only the editor reads it as one.
		['https://stackblitz.com/?q=x&#46;com/a/status/20'],
		['https://stackblitz.com/?q=x.com&#47;a/status/20'],
		['https://stackblitz.com/?q=x&tab;.com/a/status/20'],
		['https://stackblitz.com/?q=x\u200b.com/a/status/20'],
		['https://stackblitz.com/?q=x\n.com/a/status/20'],
		['https://vimeo.com/1&#32;2?x.com/a/status/20'],
		['https://vimeo.com/1 2?x.com/a/status/20']
	])('%j', (link) => {
		expect(makes(link).type).toBe('document');
		expect(embedShows(link, SEGL, 'light', []).kind).toBe('page');
	});

	test.each([
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s&pp=ygUD%3D%3D', 'video'],
		['https://youtu.be/dQw4w9WgXcQ?si=abc', 'video'],
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=30s', 'video'],
		['https://vimeo.com/76979871', 'video'],
		['https://www.figma.com/design/abc/Überblick', 'generic'],
		['https://www.figma.com/design/abc/Network map', 'generic'],
		['https://www.figma.com/design/abc/A-name?node-id=0-1&t=abc-1', 'generic'],
		['https://stackblitz.com/edit/vite?file=main.ts', 'generic'],
		['https://giphy.com/embed/abc', 'generic'],
		['https://drive.google.com/file/d/01ab/view?usp=sharing', 'video'],
		['https://drive.google.com/open?id=01ab', 'video'],
		['https://drive.google.com/uc?id=01ab', 'video'],
		['https://www.instagram.com/p/01ab/?igsh=abc', 'generic'],
		['https://www.instagram.com/some.one/reel/01ab/', 'generic']
	])('%s stays the editor’s own', (link, type) => {
		expect(makes(link).type).toBe(type);
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'editor' });
	});

	test('the editor makes such a page for three sites, and no more', () => {
		const text = editorScripts().find((each) => each.includes('var getEmbedLink = '))!;
		const from = text.indexOf('var getEmbedLink = ');
		const code = text.slice(from, text.indexOf('\nvar ', from + 1));
		expect(code.match(/type: "document"/g)).toHaveLength(3);
	});
});

describe('the site’s list', () => {
	// What Chromium takes for the same entry in `frame-src`, measured 2026-12-14.
	test.each([
		['*.gov', 'https://agency.gov/', true],
		['*.gov', 'https://a.b.agency.gov/page?x=1', true],
		['*.gov', 'https://gov/', false],
		['*.gov', 'https://agency.gov.example.net/', false],
		['*.gov', 'https://example.net/?agency.gov', false],
		['*.gov', 'https://agency.gov./', false],
		['*.gov', 'https://agency.gov:8443/', false],
		['*.gov:8443', 'https://agency.gov:8443/', true],
		['*.gov:*', 'https://agency.gov:8443/', true],
		['*.example.com', 'https://example.com/', false],
		['*.example.com', 'https://notexample.com/', false],
		['wiki.example.com', 'https://WIKI.example.com/', true],
		['wiki.example.com', 'https://a.wiki.example.com/', false],
		['wiki', 'http://wiki/', true],
		['10.0.0.5', 'http://10.0.0.5/', true],
		['10.0.0.5', 'http://10.0.0.5:8443/', false],
		['10.0.0.5:80', 'http://10.0.0.5/', true]
	])('%s and %s: %s', (site, link, taken) => {
		expect(isPermitted(new URL(link), [site])).toBe(taken);
		// Any one entry is enough.
		expect(isPermitted(new URL(link), ['other.example.org', site])).toBe(taken);
	});

	test('with nothing in it takes every site', () => {
		expect(isPermitted(new URL('http://anything.example.net:81/'), [])).toBe(true);
	});

	test('an address outside it shows no page, and the notice names the site', () => {
		const shows = (link: string) => embedShows(link, SEGL, 'light', ['*.gov']);

		expect(shows('https://agency.gov/a')).toEqual({ kind: 'page', url: 'https://agency.gov/a' });
		expect(shows('https://wiki.example.com:8443/a')).toEqual({
			kind: 'notice',
			text: 'No page shown; wiki.example.com:8443 is not a permitted site.'
		});
	});

	const makes = editorMakes();

	// The page in the frame is what the list is asked about, as the browser asks it.
	test.each([
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'www.youtube.com'],
		['https://youtu.be/dQw4w9WgXcQ', 'www.youtube.com'],
		['https://vimeo.com/76979871', 'player.vimeo.com'],
		['https://player.vimeo.com/video/76979871', 'player.vimeo.com'],
		['https://figma.com/design/abc/A-name', 'www.figma.com'],
		['https://stackblitz.com/edit/vite', 'stackblitz.com'],
		['https://giphy.com/embed/abc', 'giphy.com'],
		['https://any.simplepdf.eu/form', 'any.simplepdf.eu'],
		['https://link.excalidraw.com/readonly/abc', 'link.excalidraw.com'],
		['https://drive.google.com/file/d/01ab/view', 'drive.google.com'],
		['https://instagram.com/p/01ab/', 'www.instagram.com']
	])('%s needs %s', (link, host) => {
		expect(new URL(makes(link).link!).hostname).toBe(host);
		expect(embedShows(link, SEGL, 'light', [host])).toEqual({ kind: 'editor' });
		expect(embedShows(link, SEGL, 'light', ['*.gov'])).toEqual({
			kind: 'notice',
			text: `No page shown; ${host} is not a permitted site.`
		});
	});

	// The editor frames each of these as it is, and turns off its scrolling.
	test.each([
		['https://youtube.com/@someone'],
		['https://youtu.be/'],
		['https://vimeo.com/'],
		['https://instagram.com/someone'],
		['https://www.instagram.com/stories/someone/01ab'],
		['https://drive.google.com/drive/folders/01ab']
	])('%s is no video, file, or post: segl draws it, and it needs its own name', (link) => {
		expect(makes(link).link).toBe(link);
		expect(embedShows(link, SEGL, 'light', [])).toEqual({ kind: 'page', url: link });
		expect(embedShows(link, SEGL, 'light', ['*.gov'])).toEqual({
			kind: 'notice',
			text: `No page shown; ${new URL(link).host} is not a permitted site.`
		});
	});

	test.each([
		['https://x.com/a/status/20', 'platform.twitter.com'],
		['https://www.reddit.com/r/networking/comments/1abc/a_title/', 'embed.reddit.com'],
		['https://gist.github.com/someone/01ab', 'gist.github.com'],
		['https://val.town/v/someone.thing', 'www.val.town'],
		['https://forms.microsoft.com/r/01ab', 'forms.microsoft.com']
	])('%s needs %s, whose page of the post it shows', (link, host) => {
		expect(embedShows(link, SEGL, 'light', [host]).kind).toBe('page');
		expect(embedShows(link, SEGL, 'light', ['x.com', 'www.reddit.com'])).toEqual({
			kind: 'notice',
			text: `No page shown; ${host} is not a permitted site.`
		});
	});

	test('a pasted or a dropped link outside it becomes no embed', () => {
		const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

		expect(becomesEmbed(video, SEGL, [])).toBe(true);
		expect(becomesEmbed(video, SEGL, ['www.youtube.com'])).toBe(true);
		expect(becomesEmbed(video, SEGL, ['*.gov'])).toBe(false);
		expect(becomesEmbed('https://agency.gov/', SEGL, ['*.gov'])).toBe(false);
		expect(becomesEmbed('some words', SEGL, [])).toBe(false);
	});
});

describe('the check the editor asks', () => {
	const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
	const WIKI = 'https://wiki.example.com/';

	test('takes every address', () => {
		expect(embedRules(SEGL, ['*.gov']).validateEmbeddable(WIKI)).toBe(true);
	});

	test('takes a pasted link to one of the editor’s own sites alone, and after it every address', async () => {
		for (const [link, taken] of [
			[VIDEO, true],
			[WIKI, false]
		] as const) {
			const { onPaste, validateEmbeddable } = embedRules(SEGL, []);
			const asked: boolean[] = [];

			// As the editor pastes: it awaits `onPaste`, then asks, then draws.
			expect(await onPaste()).toBe(true);
			asked.push(validateEmbeddable(link));
			await null;
			asked.push(validateEmbeddable(link));

			expect(asked).toEqual([taken, true]);
		}
	});

	test('takes no pasted link outside the site’s list', async () => {
		const { onPaste, validateEmbeddable } = embedRules(SEGL, ['*.gov']);
		await onPaste();
		expect(validateEmbeddable(VIDEO)).toBe(false);
	});
});
