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

import { expect, test, vi } from 'vitest';
import emptyScene from '../../../src/segl/empty_scene.json' with { type: 'json' };
import { initialDataFrom } from './scene.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). These stand for
// what its code does with an element it cannot read, at each of the two steps.
vi.mock('@excalidraw/excalidraw', () => {
	const refuse = (field: string) => (elements: Record<string, unknown>[]) => {
		if (elements.some((each) => each[field] === 'wrong')) throw new TypeError(field);
		return elements;
	};
	const [restore, order, measure] = [refuse('points'), refuse('index'), refuse('pressures')];
	return {
		restoreElements: (elements: Record<string, unknown>[]) => order(restore(elements)),
		getCommonBounds: (elements: Record<string, unknown>[]) =>
			measure(elements).some((each) => each['pressures'] === 'no numbers')
				? [0, 0, NaN, 0]
				: [0, 0, 1, 1]
	};
});

test('the bootstrap fixture gives its elements and its app state', () => {
	expect(initialDataFrom(emptyScene)).toEqual({
		elements: [],
		appState: emptyScene.appState
	});
});

test('a drawn scene keeps its elements, app state, and files', () => {
	const elements = [{ id: 'a', type: 'rectangle', version: 3 }];
	const appState = { viewBackgroundColor: '#fff' };
	const files = { f1: { id: 'f1', mimeType: 'image/png' } };

	expect(initialDataFrom({ type: 'excalidraw', elements, appState, files })).toEqual({
		elements,
		appState,
		files
	});
});

test('a box of HTML is left out of the canvas, and a web page stays', () => {
	const shape = { id: 'a', type: 'rectangle' };
	const page = { id: 'b', type: 'embeddable', link: 'https://wiki.example.com/' };
	const html = { id: 'c', type: 'iframe', customData: { generationData: { status: 'done' } } };

	expect(initialDataFrom({ elements: [shape, html, page] })).toEqual({ elements: [shape, page] });
});

test('the placeholder from before the fixture is an empty canvas', () => {
	expect(initialDataFrom({ elements: [] })).toEqual({ elements: [] });
});

test.each([null, undefined, 'text', 7, [], { elements: 'x', appState: [], files: 3 }])(
	'%j is an empty canvas, not an error',
	(document) => {
		expect(initialDataFrom(document)).toEqual({ elements: [] });
	}
);

test.each([
	{ kind: 'a number', link: 5 },
	{ kind: 'a list', link: ['https://example.com/'] },
	{ kind: 'an object', link: { url: 'https://example.com/' } },
	{ kind: 'true', link: true },
	{ kind: '0', link: 0 },
	{ kind: 'false', link: false }
])('a link that is $kind is no link, and the element stays', ({ link }) => {
	const element = { id: 'a', type: 'rectangle', link };

	expect(initialDataFrom({ elements: [element] })).toEqual({
		elements: [{ ...element, link: null }]
	});
});

test.each([
	['x', 'a'],
	['y', {}],
	['width', '80'],
	['height', [5]],
	['angle', true],
	['strokeWidth', 'a'],
	['roughness', 'a'],
	['opacity', {}],
	['seed', 'a'],
	['name', {}],
	['originalText', 5],
	['index', 5],
	['index', 'a~'],
	['index', ''],
	['index', '0'],
	['index', `A${'0'.repeat(25)}1`],
	['groupIds', 'a'],
	['boundElementIds', 5],
	['boundElements', 5],
	['boundElements', [null]],
	['lineHeight', {}],
	['startBinding', 5],
	['startBinding', { elementId: 5, focus: 0, gap: 1 }],
	['endBinding', { elementId: 'b', focus: 'a', gap: 1 }],
	['endBinding', { elementId: 'b', focus: 0, gap: 1, fixedPoint: 5 }]
])('%s that is %j is none, and the element stays', (field, value) => {
	const element = { id: 'a', type: 'rectangle', link: 'https://example.com/', [field]: value };

	expect(initialDataFrom({ elements: [element] })).toEqual({
		elements: [{ ...element, [field]: null }]
	});
});

test.each(['a', null, undefined, {}, 0, -5])(
	'a text of size %j gets the size of a new one',
	(fontSize) => {
		const text = { id: 'a', type: 'text', text: 'router', fontSize };

		expect(initialDataFrom({ elements: [text] })).toEqual({
			elements: [{ ...text, fontSize: 20 }]
		});
	}
);

test('an old text has its size in `font`, and its size is that number too', () => {
	const text = { id: 'a', type: 'text', text: 'router', font: '36px Virgil' };

	expect(initialDataFrom({ elements: [text] })).toEqual({ elements: [{ ...text, fontSize: 36 }] });
});

test.each(['a', '', 5, null, '0px Virgil'])('a `font` that is %j is left off', (font) => {
	const text = { id: 'a', type: 'text', text: 'router' };
	const elements = [
		{ ...text, font },
		{ ...text, font, fontSize: 28 }
	];

	expect(initialDataFrom({ elements })).toStrictEqual({
		elements: [
			{ ...text, fontSize: 20 },
			{ ...text, fontSize: 28 }
		]
	});
});

test('what is not an element is left out', () => {
	expect(initialDataFrom({ elements: [null, 5, 'a', []] })).toEqual({ elements: [] });
});

test('an element with every field of the right kind is handed on as it is', () => {
	const element = {
		...{ id: 'a', type: 'frame', name: 'Site A', index: 'a1V', link: null, seed: 1 },
		...{ x: 0, y: -5.5, width: 80, height: 50, angle: 0, strokeWidth: 1, roughness: 0 },
		...{ opacity: 100, groupIds: [], boundElements: [{ id: 'b', type: 'arrow' }] },
		...{ originalText: '', customData: { other: { tool: 5 } }, fontSize: 20, lineHeight: 1.25 },
		startBinding: { elementId: 'b', focus: -0.2, gap: 1, fixedPoint: [0.5, 1] },
		endBinding: { elementId: 'c', focus: 0, gap: 5, fixedPoint: null }
	};

	expect(initialDataFrom({ elements: [element] }).elements![0]).toBe(element);
});

test('a link that is text, null, or left out stays as it is', () => {
	const elements = [
		{ id: 'a', type: 'rectangle', link: 'https://wiki.example.com/' },
		{ id: 'b', type: 'rectangle', link: null },
		{ id: 'c', type: 'rectangle' }
	];

	expect(initialDataFrom({ elements })).toEqual({ elements });
});

test('an element the editor cannot restore or measure is left out, and the others stay', () => {
	const shape = { id: 'a', type: 'rectangle' };
	const unrestored = { id: 'b', type: 'line', points: 'wrong' };
	const unmeasured = { id: 'c', type: 'freedraw', pressures: 'wrong' };
	const unnumbered = { id: 'e', type: 'freedraw', pressures: 'no numbers' };
	const last = { id: 'd', type: 'ellipse' };
	const elements = [shape, unrestored, unmeasured, unnumbered, last];

	expect(initialDataFrom({ elements })).toEqual({
		elements: [shape, last]
	});
});

test('an element with an index the editor cannot use stays, with none', () => {
	const shape = { id: 'a', type: 'rectangle', index: 'a0' };
	const misplaced = { id: 'b', type: 'rectangle', index: 'wrong', x: 5 };

	expect(initialDataFrom({ elements: [shape, misplaced] })).toEqual({
		elements: [shape, { ...misplaced, index: null }]
	});
});
