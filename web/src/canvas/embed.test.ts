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
import { describe, expect, test } from 'vitest';
import { embedRules, embedShows, isEditorSite, NOT_WEB, OWN_ADDRESS } from './embed.ts';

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
		expect(embedShows(link, SEGL)).toEqual({ kind: 'page', url: link });
	});

	test.each([
		['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
		['https://youtu.be/dQw4w9WgXcQ'],
		['https://any.simplepdf.eu/form']
	])('%s stays the editor’s own', (link) => {
		expect(embedShows(link, SEGL)).toEqual({ kind: 'editor' });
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
		expect(embedShows(link, SEGL)).toEqual({ kind: 'notice', text: NOT_WEB });
	});

	test.each([
		['https://dev.example.com/'],
		['https://dev.example.com/board/s/2'],
		['https://DEV.example.com:443/wiki']
	])('%s is on segl’s own origin, and shows no page', (link) => {
		expect(embedShows(link, SEGL)).toEqual({ kind: 'notice', text: OWN_ADDRESS });
	});
});

test('the list of sites is the one in the pinned editor', () => {
	const build = new URL('../../node_modules/@excalidraw/excalidraw/dist/dev/', import.meta.url);
	const lists = readdirSync(build)
		.filter((name) => name.endsWith('.js'))
		.flatMap((name) => [
			...readFileSync(new URL(name, build), 'utf8').matchAll(
				/var ALLOWED_DOMAINS = .*?new Set\((\[[^\]]*\])\)/gs
			)
		])
		.map((found) => JSON.parse(found[1]!) as string[]);

	expect(lists).toHaveLength(1);
	expect(lists[0]).toHaveLength(14);
	for (const site of lists[0]!) expect(site, site).toSatisfy(takenByEditor);
});

function takenByEditor(site: string): boolean {
	return isEditorSite(`https://${site.replace('*', 'any')}/page`);
}

describe('the check the editor asks', () => {
	test('takes every address', () => {
		expect(embedRules().validateEmbeddable()).toBe(true);
	});

	test('leaves pasted text to the editor’s own list, and nothing after it', async () => {
		const { onPaste, validateEmbeddable } = embedRules();
		const asked: (true | undefined)[] = [];

		// As the editor pastes: it awaits `onPaste`, then asks, then draws.
		expect(await onPaste()).toBe(true);
		asked.push(validateEmbeddable());
		await null;
		asked.push(validateEmbeddable());

		expect(asked).toEqual([undefined, true]);
	});
});
