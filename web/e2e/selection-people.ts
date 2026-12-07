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
 * People for the selection tests: each a browser on a slot, with the
 * connection id the server gave it and the color the editor gives that id.
 * `selection.spec.ts` and `selection-diagram.spec.ts` share them.
 *
 * The editor has 36 colors, so two people now and then get the same one. A
 * test that tells people apart by color opens the page again until each has
 * a color of their own (T21).
 */
import { expect, type Page } from '@playwright/test';
import { watchConnectionId, type Rgb } from './pages.ts';

/**
 * The color the pinned editor gives a collaborator, for its cursor and its
 * selection: a hue from its id, `hsl(hue, 100%, 83%)` (`getClientColor` in
 * the editor's `clients.ts`). segl's collaborator id is the connection id.
 * Slot 9 draws the others' cursors and selections in the same color.
 */
export function editorColor(id: string): Rgb {
	let hash = 0;
	for (let index = 0; index < id.length; index += 1) {
		hash = (hash << 5) - hash + id.charCodeAt(index);
	}
	const hue = (Math.abs(hash) % 37) * 10;
	const lightness = 0.83;
	const chroma = 1 - Math.abs(2 * lightness - 1);
	const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
	// The hue runs to 360, which is 0 again.
	const sector = Math.floor((hue % 360) / 60);
	const [red, green, blue] = (
		[
			[chroma, second, 0],
			[second, chroma, 0],
			[0, chroma, second],
			[0, second, chroma],
			[second, 0, chroma],
			[chroma, 0, second]
		] as const
	)[sector]!;
	const channel = (part: number) => Math.round((part + lightness - chroma / 2) * 255);
	return [channel(red), channel(green), channel(blue)];
}

/** A browser on a slot, as one person. */
export interface Person {
	name: string;
	page: Page;
	/** Its connection id, from the server's `welcome`. */
	id: string;
	/** The color the editor gives that id. */
	color: Rgb;
}

/** How often a person's page is opened at most, to get a color of its own. */
const TRIES = 5;

/**
 * Open a page as `name` with `open`, and return it once its color is none of
 * `others`'. A page whose color another has is closed, and a new one opened.
 */
export async function arrive(
	person: (name: string) => Promise<Page>,
	name: string,
	open: (page: Page) => Promise<void>,
	others: readonly Person[]
): Promise<Person> {
	for (let tries = 1; ; tries += 1) {
		const page = await person(name);
		const welcome = watchConnectionId(page);
		await open(page);
		const id = await welcome();
		const color = editorColor(id);
		const same = others.find((other) => other.color.every((part, at) => part === color[at]));
		if (same === undefined) return { name, page, id, color };
		expect(tries, `${name} has a color that ${same.name} does not`).toBeLessThan(TRIES);
		await page.close();
	}
}
