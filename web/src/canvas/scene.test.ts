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
import { initialDataFrom, readable } from './scene.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). These stand for
// what its code does with an element it cannot read, at each of the two steps.
// It drops an element of a type it does not know, such as `hexagon`. As it loads
// a scene it deletes one of no size, and one that is `too long` at any time. It
// gives an element with no pen or fill its own.
vi.mock('@excalidraw/excalidraw', () => {
	const refuse = (field: string) => (elements: Record<string, unknown>[]) => {
		if (elements.some((each) => each[field] === 'wrong')) throw new TypeError(field);
		return elements;
	};
	const [restore, order, measure] = [refuse('points'), refuse('index'), refuse('pressures')];
	return {
		isInvisiblySmallElement: (element: Record<string, unknown>) =>
			element['type'] === 'arrow'
				? (element['points'] as unknown[]).length < 2
				: element['width'] === 0 && element['height'] === 0,
		restoreElements: (elements: Record<string, unknown>[]) =>
			order(restore(elements))
				.filter((each) => each['type'] !== 'hexagon')
				.map((each) => ({
					...each,
					isDeleted: each['isDeleted'] || each['points'] === 'too long',
					strokeWidth: each['strokeWidth'] || 2,
					fillStyle: each['fillStyle'] || 'solid'
				})),
		getCommonBounds: (elements: Record<string, unknown>[]) => {
			const sides = measure(elements).map((element) => {
				if (element['fillStyle'] !== 'solid') throw new Error('its pattern was drawn');
				if (element['pressures'] === 'no numbers') return [0, 0, NaN, 0] as const;
				const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((field) =>
					Number(element[field] ?? 0)
				) as [number, number, number, number];
				return [x, y, x + width, y + height] as const;
			});
			return [
				Math.min(...sides.map(([left]) => left)),
				Math.min(...sides.map(([, top]) => top)),
				Math.max(...sides.map(([, , right]) => right)),
				Math.max(...sides.map(([, , , bottom]) => bottom))
			];
		}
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
	['strokeWidth', 1001],
	['strokeWidth', -1],
	['roughness', 'a'],
	['roughness', 101],
	['roughness', -1],
	['roundness', { type: 3, value: -1 }],
	['roundness', { type: 3, value: 'a' }],
	['fillStyle', 5],
	['fillStyle', 'dots'],
	['opacity', {}],
	['name', {}],
	['originalText', 5],
	['index', 5],
	['index', 'a~'],
	['index', ''],
	['index', '0'],
	['index', `A${'0'.repeat(25)}1`],
	['groupIds', 'a'],
	['groupIds', [5]],
	['groupIds', ['g', null]],
	['fontFamily', 'toString'],
	['fontFamily', {}],
	['startArrowhead', {}],
	['endArrowhead', 5],
	['boundElementIds', 5],
	['boundElements', 5],
	['boundElements', [null]],
	['lineHeight', {}],
	['lineHeight', 10.5],
	['lineHeight', -1],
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

test.each(['a', null, undefined, {}, 0, -5, 100_001, 1e300])(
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

test.each(['a', '', 5, null, '0px Virgil', '1e300px Virgil'])(
	'a `font` that is %j is left off',
	(font) => {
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
	}
);

test('what is not an element is left out', () => {
	expect(initialDataFrom({ elements: [null, 5, 'a', []] })).toEqual({ elements: [] });
});

test('an element with every field of the right kind is handed on as it is', () => {
	const element = {
		...{ id: 'a', type: 'frame', name: 'Site A', index: 'a1V', link: null, seed: 1 },
		...{ x: 0, y: -5.5, width: 80, height: 50, angle: 0, strokeWidth: 1, roughness: 0 },
		...{ opacity: 100, groupIds: ['g'], boundElements: [{ id: 'b', type: 'arrow' }] },
		...{ fontFamily: 'google:Kalam', startArrowhead: null, endArrowhead: 'arrow' },
		...{ fillStyle: 'cross-hatch', roundness: { type: 3, value: 32 } },
		...{ originalText: '', customData: { other: { tool: 5 } }, fontSize: 20, lineHeight: 1.25 },
		startBinding: { elementId: 'b', focus: -0.2, gap: 1, fixedPoint: null },
		endBinding: { elementId: 'c', mode: 'orbit', fixedPoint: [0.5, 1] }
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

test('an arrow with no points, which would stop the editor from loading, is left out', () => {
	const shape = { id: 'a', type: 'rectangle' };

	expect(initialDataFrom({ elements: [{ id: 'b', type: 'arrow' }, shape] })).toEqual({
		elements: [shape]
	});
});

test.each([{ text: '' }, { text: null }, {}, { text: 5 }])(
	'a text with no words is left out of the scene the editor loads: %j',
	(fields) => {
		const text = { id: 'a', type: 'text', fontSize: 20, ...fields };
		const gone = { ...text, text: '', isDeleted: true };

		expect(initialDataFrom({ elements: [text] })).toEqual({ elements: [] });
		expect(initialDataFrom({ elements: [gone] })).toEqual({ elements: [gone] });
	}
);

test('a text with no words is still read when it comes from the server', () => {
	const text = { id: 'a', type: 'text', text: '', fontSize: 20 };

	expect(readable(text)).toBe(text);
	expect(readable({ ...text, text: 5 })).toBeNull();
});

test.each([{ type: 'hexagon' }, { width: 0, height: 0 }, { points: 'too long' }])(
	'an element the editor drops or deletes is left out: %j',
	(fields) => {
		const shape = { id: 'a', type: 'rectangle' };

		expect(initialDataFrom({ elements: [shape, { id: 'b', type: 'ellipse', ...fields }] })).toEqual(
			{
				elements: [shape]
			}
		);
	}
);

test.each([
	{ type: 'arrow', points: [[0, 0]] },
	{ type: 'rectangle', width: 0, height: 0 }
])(
	'a deleted element of no size is read, and left out of the scene the editor loads: %j',
	(fields) => {
		const gone = { id: 'a', isDeleted: true, ...fields };

		expect(readable(gone)).toBe(gone);
		expect(readable({ ...gone, isDeleted: false })).toBeNull();
		expect(initialDataFrom({ elements: [gone] })).toEqual({ elements: [] });
	}
);

test('a label that is not a text is taken off its shape, and both elements stay', () => {
	const label = (id: string) => ({ id, type: 'text' });
	const arrow = { id: 'b', type: 'arrow' };
	const wrong = { id: 'a', type: 'rectangle', boundElements: [arrow, label('b'), label('a')] };
	const other = { id: 'b', type: 'diamond', boundElements: [label('c'), label('gone'), arrow] };
	const text = { id: 'c', type: 'text', text: 'router', fontSize: 20 };

	const { elements } = initialDataFrom({ elements: [wrong, other, text] });

	expect(elements).toEqual([{ ...wrong, boundElements: [arrow] }, other, text]);
	expect(elements![1]).toBe(other);
});

test('an element with an index the editor cannot use stays, with none', () => {
	const shape = { id: 'a', type: 'rectangle', index: 'a0' };
	const misplaced = { id: 'b', type: 'rectangle', index: 'wrong', x: 5 };

	expect(initialDataFrom({ elements: [shape, misplaced] })).toEqual({
		elements: [shape, { ...misplaced, index: null }]
	});
});

test.each([
	{ x: 1_000_001 },
	{ x: -1_000_001 },
	{ y: 1e300 },
	{ x: 999_990, width: 20 },
	{ y: -999_990, height: -20 },
	{ width: 1e308 }
])('an element that reaches past the bound is left out: %j', (place) => {
	const shape = { id: 'a', type: 'rectangle' };

	expect(initialDataFrom({ elements: [shape, { id: 'b', type: 'ellipse', ...place }] })).toEqual({
		elements: [shape]
	});
});

test('an element that reaches the bound and no further stays as it is', () => {
	const wide = { x: -1_000_000, y: 999_950, width: 2_000_000, height: 50, fillStyle: 'solid' };
	const element = { id: 'a', type: 'rectangle', ...wide };

	expect(initialDataFrom({ elements: [element] })).toEqual({ elements: [element] });
});

test.each([{ type: 3 }, { type: 2, value: null }, { type: 3, value: 0 }])(
	'rounded corners stay as they are: %j',
	(roundness) => {
		const element = { id: 'a', type: 'rectangle', roundness };

		expect(initialDataFrom({ elements: [element] }).elements![0]).toBe(element);
	}
);

test('a small shape far from the origin keeps its pattern', () => {
	const place = { x: 999_000, y: -999_000, width: 80, height: 50, strokeWidth: 1 };
	const element = { id: 'a', type: 'rectangle', fillStyle: 'hachure', ...place };

	expect(initialDataFrom({ elements: [element] }).elements![0]).toBe(element);
});

test.each([
	{ strokeWidth: 1, most: 100_000 },
	{ strokeWidth: 4, most: 400_000 },
	{ strokeWidth: 0.001, most: 2_500 },
	// The editor's own pen, for an element that names none.
	{ strokeWidth: null, most: 200_000 }
])(
	'a pattern over a shape $most wide and high together stays, and over a larger one is solid',
	({ strokeWidth, most }) => {
		const shape = { id: 'a', type: 'line', fillStyle: 'hachure', strokeWidth, height: most / 4 };
		const full = { ...shape, width: most - most / 4 };
		const over = { ...shape, width: full.width + 1 };

		expect(initialDataFrom({ elements: [full] }).elements![0]).toBe(full);
		expect(initialDataFrom({ elements: [over] })).toEqual({
			elements: [{ ...over, fillStyle: 'solid' }]
		});
	}
);
