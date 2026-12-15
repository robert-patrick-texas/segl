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

import { describe, expect, test, vi } from 'vitest';
import type { CanvasPeer } from '../collab/session.ts';
import {
	collaborators,
	holdNewEmbeds,
	imageFiles,
	makeEditor,
	removeHtmlBoxes,
	UNNAMED,
	watchSelection
} from './editor.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). What is tested
// calls none of it, but for the scene handed over: these pass it on as it is,
// and refuse an element whose `points` are wrong, as the editor's code does.
vi.mock('@excalidraw/excalidraw', () => ({
	CaptureUpdateAction: { NEVER: 'NEVER' },
	restoreElements(elements: Record<string, unknown>[]) {
		if (elements.some((each) => each['points'] === 'wrong')) throw new TypeError('points');
		return elements;
	},
	getCommonBounds: () => [0, 0, 0, 0],
	reconcileElements: (local: unknown[], remote: unknown[]) => [...local, ...remote]
}));

const ALPHA: CanvasPeer = {
	connectionId: 'c1',
	displayName: 'Alpha1',
	cursor: null,
	selection: null
};

test('each peer’s selection is its selectedElementIds, as the editor holds a selection (T20)', () => {
	const shown = collaborators([
		{ ...ALPHA, selection: ['a', 'b'] },
		{ connectionId: 'c2', displayName: null, cursor: { x: 1, y: 2 }, selection: ['z'] }
	]);

	expect([...shown.entries()]).toEqual([
		[
			'c1',
			{ id: 'c1', socketId: 'c1', username: 'Alpha1', selectedElementIds: { a: true, b: true } }
		],
		[
			'c2',
			{
				id: 'c2',
				socketId: 'c2',
				username: UNNAMED,
				pointer: { x: 1, y: 2, tool: 'pointer' },
				selectedElementIds: { z: true }
			}
		]
	]);
});

test('a peer with nothing selected has no selectedElementIds, and no color either way', () => {
	const shown = collaborators([ALPHA]).get('c1' as never);

	expect(shown).toEqual({ id: 'c1', socketId: 'c1', username: 'Alpha1' });
	expect(shown).not.toHaveProperty('selectedElementIds');
	expect(shown).not.toHaveProperty('color');
});

test('the selection is reported when its set changes, and not otherwise (T20)', () => {
	const changed = watchSelection();

	// Nothing selected, as at the start: nothing changed.
	expect(changed({})).toBeNull();
	expect(changed({ a: true })).toEqual(['a']);
	expect(changed({ a: true })).toBeNull();
	expect(changed({ a: true, b: true })).toEqual(['a', 'b']);
	// The same set in another order is the same selection.
	expect(changed({ b: true, a: true })).toBeNull();
	expect(changed({ b: true, c: true })).toEqual(['b', 'c']);
	expect(changed({ c: true })).toEqual(['c']);
	expect(changed({})).toEqual([]);
	expect(changed({})).toBeNull();
});

test('each check keeps its own last set', () => {
	const first = watchSelection();
	const second = watchSelection();

	expect(first({ a: true })).toEqual(['a']);
	expect(second({ a: true })).toEqual(['a']);
});

describe('a web embed waits for its address', () => {
	const embed = (link: string | null, isDeleted = false) =>
		({ id: 'e1', type: 'embeddable', link, isDeleted }) as const;

	test('a new one goes out once it has an address, and from then on without one', () => {
		const { ready } = holdNewEmbeds();

		expect(ready(embed(null))).toBe(false);
		expect(ready(embed(''))).toBe(false);
		expect(ready(embed('https://wiki.example.com/'))).toBe(true);
		expect(ready(embed(null))).toBe(true);
	});

	test('one the slot already has goes out without an address', () => {
		const { onSlot, ready } = holdNewEmbeds();

		onSlot([{ id: 'e1' }]);
		expect(ready(embed(null))).toBe(true);
	});

	test('a deleted one, and any other shape, goes out at once', () => {
		const { ready } = holdNewEmbeds();

		expect(ready(embed(null, true))).toBe(true);
		expect(ready({ id: 'r1', type: 'rectangle', link: null, isDeleted: false })).toBe(true);
	});
});

/** A mounted editor that holds these elements, and the call that changes its scene. */
function canvas(elements: object[]) {
	const updateScene = vi.fn();
	const api = {
		getSceneElementsIncludingDeleted: () => elements,
		getAppState: () => ({}),
		history: { clear: vi.fn() },
		updateScene
	};
	return { api: api as unknown as Parameters<typeof makeEditor>[0], updateScene };
}

describe('a box of HTML', () => {
	const shape = { id: 'a', type: 'rectangle', version: 1, versionNonce: 1 };
	const own = { id: 'b', type: 'embeddable', version: 1, versionNonce: 1 };
	const html = { id: 'c', type: 'iframe', version: 1, versionNonce: 1 };
	const gone = { ...html, type: 'embeddable', isDeleted: true };

	test('from the server is taken as a deleted embed', () => {
		const { api, updateScene } = canvas([own]);
		const editor = makeEditor(api);

		editor.reconcile([html, shape]);
		expect(updateScene).toHaveBeenLastCalledWith({
			elements: [own, gone, shape],
			captureUpdate: 'NEVER'
		});
		editor.replace([html, shape]);
		expect(updateScene).toHaveBeenLastCalledWith({
			elements: [gone, shape],
			captureUpdate: 'NEVER'
		});
	});

	test('that the editor put on the canvas is taken off, and nothing else is touched', () => {
		const { api, updateScene } = canvas([]);
		const remove = (elements: object[]) =>
			removeHtmlBoxes(api, elements as Parameters<typeof removeHtmlBoxes>[1]);

		expect(remove([shape, own])).toBe(false);
		expect(updateScene).not.toHaveBeenCalled();
		expect(remove([shape, html])).toBe(true);
		expect(updateScene).toHaveBeenCalledExactlyOnceWith({
			elements: [shape],
			captureUpdate: 'NEVER'
		});
	});
});

describe('a link that is not text', () => {
	const text = {
		id: 'a',
		type: 'rectangle',
		version: 1,
		versionNonce: 1,
		link: 'https://x.example/'
	};
	const number = { id: 'b', type: 'rectangle', version: 1, versionNonce: 1, link: 5 };
	const html = { id: 'c', type: 'iframe', version: 1, versionNonce: 1, link: { url: 'x' } };

	test('from the server is taken as none, by a merge and by a replace', () => {
		const { api, updateScene } = canvas([]);
		const editor = makeEditor(api);
		const taken = [
			text,
			{ ...number, link: null },
			{ ...html, type: 'embeddable', isDeleted: true, link: null }
		];

		editor.reconcile([text, number, html]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: taken, captureUpdate: 'NEVER' });
		editor.replace([text, number, html]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: taken, captureUpdate: 'NEVER' });
	});
});

describe('an element the editor cannot read', () => {
	const shape = { id: 'a', type: 'rectangle', version: 1, versionNonce: 1 };
	const line = { id: 'b', type: 'line', version: 1, versionNonce: 1, points: [[0, 0]] };
	const wrong = { ...line, version: 2, versionNonce: 7, points: 'wrong' };

	test('is left out of a merge and of a replace', () => {
		const { api, updateScene } = canvas([]);
		const editor = makeEditor(api);

		editor.reconcile([wrong, shape]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: [shape], captureUpdate: 'NEVER' });
		editor.replace([wrong, shape]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: [shape], captureUpdate: 'NEVER' });
	});

	test('deletes the older copy on the canvas in a merge', () => {
		const { api, updateScene } = canvas([line]);
		const editor = makeEditor(api);

		editor.reconcile([wrong]);
		expect(updateScene).toHaveBeenLastCalledWith({
			elements: [line, { ...line, version: 2, versionNonce: 7, isDeleted: true }],
			captureUpdate: 'NEVER'
		});
	});
});

test('an image whose file id is a name every object has is an image with no file', () => {
	const image = { id: 'a', type: 'image', isDeleted: false, fileId: '__proto__' };
	const api = { getFiles: () => ({}), getSceneElementsIncludingDeleted: () => [image] };

	const files = imageFiles(api as unknown as Parameters<typeof imageFiles>[0]);

	expect([...files]).toEqual([['__proto__', null]]);
});
