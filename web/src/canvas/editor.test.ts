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
	shortenLines,
	UNNAMED,
	watchSelection
} from './editor.ts';

// The editor's package cannot load here (docs/DEVELOPMENT.md). What is tested
// calls none of it, but for the scene handed over: these pass it on as it is,
// refuse an element whose `points` are wrong, and measure one, as the editor's
// code does. A merge takes the server's copy of an element in place of the
// canvas's.
vi.mock('@excalidraw/excalidraw', () => ({
	CaptureUpdateAction: { NEVER: 'NEVER', EVENTUALLY: 'EVENTUALLY' },
	isInvisiblySmallElement: () => false,
	newElementWith: (element: { version: number }, update: object) => ({
		...element,
		...update,
		version: element.version + 1
	}),
	restoreElements(elements: Record<string, unknown>[]) {
		if (elements.some((each) => each['points'] === 'wrong')) throw new TypeError('points');
		return elements;
	},
	getCommonBounds: ([{ x = 0, y = 0, width = 0 }]: [Record<string, number>]) => [
		x,
		y,
		x + width,
		y
	],
	reconcileElements: (local: { id: string }[], remote: { id: string }[]) => [
		...new Map([...local, ...remote].map((each) => [each.id, each])).values()
	]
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

	test('one the slot holds only as deleted waits for its address', () => {
		const { onSlot, ready } = holdNewEmbeds();

		// Its deletion went out and came back, and an undo brought it back empty.
		onSlot([{ id: 'e1', isDeleted: true }]);
		expect(ready(embed(null))).toBe(false);
		expect(ready(embed('https://wiki.example.com/'))).toBe(true);
	});

	test('a deleted one, and any other shape, goes out at once', () => {
		const { ready } = holdNewEmbeds();

		expect(ready(embed(null, true))).toBe(true);
		expect(ready({ id: 'r1', type: 'rectangle', link: null, isDeleted: false })).toBe(true);
	});
});

/** A mounted editor that holds these elements, and the call that changes its scene. */
function canvas(elements: object[]) {
	let scene = elements;
	const updateScene = vi.fn((update: { elements?: object[] }) => {
		scene = update.elements ?? scene;
	});
	let editingTextElement: object | null = null;
	let changed: (elements: object[], appState: object) => void = () => {};
	const api = {
		getSceneElementsIncludingDeleted: () => scene,
		getAppState: () => ({ editingTextElement }),
		history: { clear: vi.fn() },
		onChange: (told: typeof changed) => {
			changed = told;
		},
		updateScene
	};
	/** The person changed the canvas: the editor holds these now. */
	const edit = (elements: object[]) => {
		scene = elements;
	};
	/** The person opened this text to type in it, or left the text: null. */
	const open = (text: object | null) => {
		editingTextElement = text;
		changed(scene, { editingTextElement });
	};
	return { api: api as unknown as Parameters<typeof makeEditor>[0], updateScene, edit, open };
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

test('shapes that this person locked together go out with no group of the lock', () => {
	const shape = {
		id: 'a',
		type: 'rectangle',
		version: 1,
		versionNonce: 1,
		groupIds: ['own', 'lock']
	};
	const other = { ...shape, id: 'b', groupIds: ['own'] };
	const { api } = canvas([shape, other]);
	const editor = makeEditor({
		...api,
		getAppState: () => ({ lockedMultiSelections: { lock: true } })
	} as unknown as typeof api);

	expect(editor.elements()).toEqual([{ ...shape, groupIds: ['own'] }, other]);
});

describe('a line that is too long', () => {
	const line = {
		...{ id: 'a', type: 'line', version: 3, versionNonce: 1, x: 5, width: 150_000, height: 30_000 },
		points: [
			[0, 0],
			[-60_000, 0],
			[90_000, 30_000]
		]
	};
	const good = { ...line, id: 'b', type: 'arrow', width: 75_000, height: 75_000 };
	const box = { ...line, id: 'c', type: 'rectangle' };
	const gone = { ...line, id: 'd', isDeleted: true };
	const idle = { cursorButton: 'up', newElement: null, multiElement: null };
	const shorten = (api: Parameters<typeof makeEditor>[0], elements: object[], state: object) =>
		shortenLines(
			api,
			elements as Parameters<typeof shortenLines>[1],
			{ ...idle, ...state } as Parameters<typeof shortenLines>[2]
		);

	test('is made to fit, with its start in place, and nothing else is touched', () => {
		const { api, updateScene } = canvas([]);

		expect(shorten(api, [good, box, gone], {})).toBe(false);
		expect(updateScene).not.toHaveBeenCalled();
		for (const type of ['line', 'arrow']) {
			expect(shorten(api, [good, { ...line, type }, box, gone], {})).toBe(true);
			const { elements } = updateScene.mock.lastCall![0] as { elements: (typeof line)[] };
			const [first, short, ...rest] = elements;
			expect([first, ...rest]).toEqual([good, box, gone]);
			expect(short).toMatchObject({ x: 5, version: 4, width: 74_999, height: 30_000 });
			// The start and the points near it stay.
			expect(short!.points).toEqual([
				[0, 0],
				[-60_000, 0],
				[14_999, 30_000]
			]);
		}
		// One that is too high only.
		expect(shorten(api, [{ ...line, width: 0, height: 75_001 }], {})).toBe(true);
	});

	test('of an elbow arrow keeps the part a person fixed, unless that part had to move', () => {
		const elbow = (at: number) => ({
			...{ ...line, type: 'arrow', width: 90_000, height: 140 },
			points: [
				[0, 0],
				[at, 0],
				[at, 140],
				[90_000, 140]
			],
			fixedSegments: [{ index: 2, start: [at, 0], end: [at, 140] }]
		});
		const { api, updateScene } = canvas([]);
		const fixedAfter = (at: number) => {
			expect(shorten(api, [elbow(at)], {})).toBe(true);
			return (updateScene.mock.lastCall![0] as { elements: { fixedSegments: unknown }[] })
				.elements[0]!.fixedSegments;
		};

		expect(fixedAfter(100)).toEqual(elbow(100).fixedSegments);
		expect(fixedAfter(89_900)).toBeNull();
	});

	test.each([{ cursorButton: 'down' }, { newElement: line }, { multiElement: line }])(
		'waits while the person still draws or drags',
		(state) => {
			const { api, updateScene } = canvas([]);

			expect(shorten(api, [line], state)).toBe(false);
			expect(updateScene).not.toHaveBeenCalled();
		}
	);

	test('is not sent, and its deletion is', () => {
		const { api } = canvas([line, good, box, gone]);

		expect(
			makeEditor(api)
				.elements()
				.map(({ id }) => id)
		).toEqual(['b', 'c', 'd']);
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

	test('takes the older copy off the canvas in a merge, so the canvas never sends it', () => {
		const { api, updateScene } = canvas([line, shape]);
		const editor = makeEditor(api);

		editor.reconcile([wrong]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: [shape], captureUpdate: 'NEVER' });
		expect(editor.elements()).toEqual([shape]);
	});

	test('clears the undo list when a merge takes a copy off the canvas', () => {
		const { api } = canvas([line, shape]);
		const editor = makeEditor(api);

		editor.reconcile([shape]);
		expect(api.history.clear).not.toHaveBeenCalled();
		editor.reconcile([wrong]);
		expect(api.history.clear).toHaveBeenCalledOnce();
	});

	test('leaves a newer copy on the canvas as it is', () => {
		const newer = { ...line, version: 3 };
		const { api, updateScene } = canvas([newer]);
		const editor = makeEditor(api);

		editor.reconcile([wrong]);
		expect(updateScene).toHaveBeenLastCalledWith({ elements: [newer], captureUpdate: 'NEVER' });
	});
});

describe('a text the person is typing in, deleted or moved to where the canvas cannot show it', () => {
	const stamp = { version: 1, versionNonce: 1, x: 0, y: 0 };
	const shape = { id: 's', type: 'rectangle', ...stamp };
	const words = { originalText: 'a', fontSize: 20, containerId: 's' };
	const text = { id: 't', type: 'text', ...stamp, ...words };
	const typed = { ...text, version: 2, originalText: 'ab' };
	const far = [shape, text].map((each) => ({ ...each, version: 9, points: 'wrong' }));

	test('stays with its shape, and both go out past the server’s copies', () => {
		const { api, updateScene, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile(far);
		expect(editor.elements()).toEqual([shape, text]);
		edit([shape, typed]);
		open(typed);
		expect(editor.elements()).toEqual([shape, typed]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...shape, version: 10 },
			{ ...typed, version: 10 }
		]);
		expect(api.history.clear).not.toHaveBeenCalled();
		// None of it is a step that the person's undo takes back.
		for (const [update] of updateScene.mock.calls) {
			expect(update).toMatchObject({ captureUpdate: 'NEVER' });
		}

		// From then on it is any other text.
		const again = [
			{ ...shape, version: 10 },
			{ ...typed, version: 11, originalText: 'abc' }
		];
		open(typed);
		edit(again);
		open(null);
		expect(editor.elements()).toEqual(again);
	});

	test.each([
		['nothing', text, 'a by another'],
		['words that the other then added to', typed, 'ab by another']
	])('goes when another person changed the words last, and this one typed %s', (_, own, theirs) => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		edit([shape, own]);
		open(own);
		editor.reconcile([far[0]!, { ...far[1]!, originalText: theirs }]);
		open(null);
		expect(editor.elements()).toEqual([]);
	});

	test('keeps its shape when a later copy moves the shape alone', () => {
		const { api, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile(far);
		editor.reconcile([{ ...far[0]!, version: 12 }]);
		expect(editor.elements()).toEqual([shape, text]);
	});

	test('goes out when another person moved it with words this one had typed by then', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		edit([shape, typed]);
		open(typed);
		editor.reconcile(far.map((each) => ({ ...each, originalText: 'ab' })));
		edit([shape, { ...typed, version: 3, originalText: 'abc' }]);
		open(null);
		expect(editor.elements()[1]).toEqual({ ...typed, version: 10, originalText: 'abc' });
	});

	test('goes at once when another person changed the words too', () => {
		const { api, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile([far[0]!, { ...far[1]!, originalText: 'a by another' }]);
		// The editor closes its text box over a text that is gone.
		expect(editor.elements()).toEqual([]);
		open(null);
		expect(editor.elements()).toEqual([]);
	});

	test('is newer than the copy that came, and its shape stays and comes back', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const newer = { ...typed, version: 12 };

		open(text);
		edit([shape, newer]);
		open(newer);
		editor.reconcile(far);
		expect(editor.elements()).toEqual([shape, newer]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...shape, version: 10 },
			{ ...newer, version: 13 }
		]);
	});

	test('stays with its shape when the other person’s words came in an older copy', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const newer = { ...typed, version: 30 };

		open(text);
		editor.reconcile(far);
		edit([shape, newer]);
		open(newer);
		editor.reconcile([{ ...far[1]!, version: 20, originalText: 'a by another' }]);
		expect(editor.elements()).toEqual([shape, newer]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...shape, version: 10 },
			{ ...newer, version: 31 }
		]);
	});

	test.each([
		['left it as it was', text, { ...text, version: 2, isDeleted: true }],
		['typed in it', typed, { ...typed, version: 3 }]
	])(
		'leaves its shape as it is when the server’s copy of that is older, and the person %s',
		(_, own, end) => {
			// The person colored the shape while the network was gone, and another
			// deleted it.
			const colored = { ...shape, version: 4 };
			const { api, edit, open } = canvas([colored, text]);
			const editor = makeEditor(api);

			open(text);
			editor.reconcile([shape, text].map((each) => ({ ...each, version: 2, isDeleted: true })));
			edit([colored, own]);
			open(null);
			expect(editor.elements()).toEqual([colored, end]);
		}
	);

	test('steps past its own copy when that is the newer one', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile(far);
		edit([shape, { ...typed, version: 12 }]);
		open(null);
		expect(editor.elements()[1]).toEqual({ ...typed, version: 13 });
	});

	test('goes when the person leaves it as it was', () => {
		const { api, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile(far);
		open(null);
		expect(editor.elements()).toEqual([]);
	});

	test('is any other text again once it is moved back', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const back = [shape, text].map((each) => ({ ...each, version: 11 }));

		open(text);
		editor.reconcile(far);
		editor.reconcile(back);
		open(null);
		expect(editor.elements()).toEqual(back);
	});

	test('waits with its shape when only the shape is past the bound', () => {
		const { api, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const moved = { ...text, version: 9, x: 40 };

		open(text);
		editor.reconcile([far[0]!, moved]);
		expect(editor.elements()).toEqual([shape, text]);
		open(null);
		expect(editor.elements()).toEqual([moved]);
	});

	/** Open a label. Its shape is then dragged past the bound in steps, and the canvas shows the first. */
	function atTheEdge() {
		const start = [
			{ ...shape, x: 999_700, y: 200 },
			{ ...text, x: 999_710, y: 210 }
		];
		const edge = [
			{ ...shape, version: 5, x: 999_900, y: 280 },
			{ ...text, version: 5, x: 999_910, y: 290 }
		];
		const { api, edit, open } = canvas(start);
		const editor = makeEditor(api);
		open(text);
		editor.reconcile(edge);
		editor.reconcile(far);
		return { editor, edit, open, edge };
	}

	test.each([
		['their words reach past the bound', 95, {}, 10],
		['their words do, and its shape grew with them', 95, { version: 12 }, 13],
		['its shape grew past the bound', 60, { version: 12, width: 101 }, 13]
	])(
		'goes back with its shape to where the person opened it when %s',
		(_, width, grown, version) => {
			const { editor, edit, open, edge } = atTheEdge();
			const longer = { ...edge[1]!, version: 12, originalText: 'a long text', width };

			edit([{ ...edge[0]!, ...grown }, longer]);
			open(longer);
			// Somebody draws elsewhere.
			editor.reconcile([]);
			open(null);
			expect(editor.elements()).toEqual([
				{ ...edge[0], ...grown, version, x: 999_700, y: 200 },
				{ ...longer, version: 13, x: 999_710, y: 210 }
			]);
		}
	);

	test('stays at the edge with its shape when their words fit there', () => {
		const { editor, edit, open, edge } = atTheEdge();
		const longer = { ...edge[1]!, version: 6, originalText: 'ab', width: 60 };

		edit([edge[0]!, longer]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...edge[0], version: 10 },
			{ ...longer, version: 10 }
		]);
	});

	test('stays when another person deleted it, and comes back with its shape once it was typed in', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		// The other person moved the two first. They stay where they were moved to.
		const moved = [shape, text].map((each) => ({ ...each, version: 2, x: 60, y: 80 }));
		const gone = moved.map((each) => ({ ...each, version: 3, isDeleted: true }));

		open(text);
		editor.reconcile(moved);
		editor.reconcile(gone);
		expect(editor.elements()).toEqual(moved);
		edit([moved[0]!, { ...moved[1]!, version: 3, originalText: 'ab' }]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...moved[0], version: 4 },
			{ ...moved[1], version: 4, originalText: 'ab' }
		]);
	});

	test('stays deleted with its shape when the person erased all its words', () => {
		const { api, edit, open, updateScene } = canvas([shape, text]);
		const editor = makeEditor(api);
		const gone = [shape, text].map((each) => ({ ...each, version: 2, isDeleted: true }));

		open(text);
		editor.reconcile(gone);
		// The editor deletes a text with no words.
		edit([shape, { ...text, version: 5, originalText: '', isDeleted: true }]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...gone[0], version: 3 },
			{ ...gone[1], version: 6, originalText: '' }
		]);
		// With the step before it, so that an undo brings the words back.
		expect(updateScene.mock.lastCall![0]).toMatchObject({ captureUpdate: 'EVENTUALLY' });
	});

	test('is deleted when the person leaves it as it was, and their undo list stays', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const gone = [shape, text].map((each) => ({ ...each, version: 2, isDeleted: true }));

		open(text);
		editor.reconcile(gone);
		// The editor makes an arrow newer as the person leaves its label.
		edit([{ ...shape, version: 3 }, text]);
		open(null);
		expect(editor.elements()).toEqual(gone);
		expect(api.history.clear).not.toHaveBeenCalled();
	});

	test('stays when it was typed in and says the same again, since the server has that newer copy', () => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);
		const gone = [shape, text].map((each) => ({ ...each, version: 2, isDeleted: true }));

		open(text);
		editor.reconcile(gone);
		edit([shape, typed]);
		open(typed);
		edit([shape, { ...text, version: 3 }]);
		open(null);
		expect(editor.elements()).toEqual([
			{ ...shape, version: 3 },
			{ ...text, version: 4 }
		]);
	});

	test.each([
		['typed in it', typed, { version: 10 }],
		['left it as it was', text, null]
	])('is the label of an arrow that moved without it, and the person %s', (_, own, back) => {
		const { api, edit, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile([far[0]!]);
		edit([shape, own]);
		open(own);
		open(null);
		const arrow = editor.elements().filter(({ id }) => id === 's');
		expect(arrow).toEqual(back ? [{ ...shape, ...back }] : []);
	});

	test('does not come back after a restore', () => {
		const { api, open } = canvas([shape, text]);
		const editor = makeEditor(api);

		open(text);
		editor.reconcile(far);
		editor.replace([shape]);
		open(null);
		expect(editor.elements()).toEqual([shape]);
	});
});

describe('a tie to an element the canvas does not hold', () => {
	const stamp = { version: 1, versionNonce: 1 };
	const binding = { elementId: 'gone', focus: 0, gap: 1 };
	const ties = [
		['startBinding', binding, null],
		['endBinding', binding, null],
		['containerId', 'gone', null],
		['frameId', 'gone', null],
		[
			'boundElements',
			[
				{ id: 'kept', type: 'arrow' },
				{ id: 'gone', type: 'text' }
			],
			[{ id: 'kept', type: 'arrow' }]
		]
	] as const;

	test.each(ties)('%s goes back where the editor dropped it', (field, tie, dropped) => {
		const server = { id: 'a', type: 'arrow', ...stamp, [field]: tie };
		const kept = { id: 'kept', type: 'arrow', ...stamp };
		// The editor's load drops the tie.
		const loaded = { ...server, [field]: dropped };
		const { api, updateScene, edit } = canvas([loaded, kept]);
		const editor = makeEditor(api);
		editor.loaded([server, kept]);

		expect(editor.elements()).toEqual([server, kept]);
		editor.reconcile([]);
		expect(updateScene).toHaveBeenLastCalledWith({
			elements: [server, kept],
			captureUpdate: 'NEVER'
		});
		// The person moves it, and the editor drops the tie again.
		const moved = { ...loaded, version: 2, x: 5 };
		edit([moved, kept]);
		expect(editor.elements()).toEqual([{ ...moved, [field]: tie }, kept]);
	});

	test('a tie the editor drops to an element the canvas holds stays dropped', () => {
		const shape = { id: 'gone', type: 'rectangle', ...stamp };
		const arrow = { id: 'a', type: 'arrow', ...stamp, startBinding: binding };
		const { api } = canvas([{ ...arrow, version: 2, startBinding: null }, shape]);
		const editor = makeEditor(api);
		editor.loaded([arrow, shape]);

		expect(editor.elements()[0]).toMatchObject({ startBinding: null });
	});

	test('a tie the person made to another element stays', () => {
		const other = { elementId: 'other', focus: 0, gap: 1 };
		const arrow = { id: 'a', type: 'arrow', ...stamp, startBinding: binding };
		const shape = { id: 'other', type: 'rectangle', ...stamp };
		const { api } = canvas([{ ...arrow, version: 2, startBinding: other }, shape]);
		const editor = makeEditor(api);
		editor.loaded([arrow, shape]);

		expect(editor.elements()[0]).toMatchObject({ startBinding: other });
	});

	test('a restore forgets the ties of the scene it replaced', () => {
		const arrow = { id: 'a', type: 'arrow', ...stamp, version: 5, startBinding: binding };
		const { api, edit } = canvas([arrow]);
		const editor = makeEditor(api);
		editor.loaded([arrow]);

		const older = { ...arrow, version: 2, startBinding: null };
		editor.replace([older]);
		edit([{ ...older, version: 3, x: 5 }]);
		expect(editor.elements()[0]).toMatchObject({ startBinding: null });
	});

	test('a tie the server took away is not put back', () => {
		const arrow = { id: 'a', type: 'arrow', ...stamp, startBinding: binding };
		const untied = { ...arrow, version: 2, startBinding: null };
		const { api } = canvas([arrow]);
		const editor = makeEditor(api);
		editor.loaded([arrow]);

		editor.reconcile([untied]);
		expect(editor.elements()).toEqual([untied]);
	});

	test("an older copy the editor keeps does not replace the server's ties", () => {
		// The editor keeps its own copy of an element the person is changing.
		const arrow = { id: 'a', type: 'arrow', ...stamp, startBinding: binding };
		const newer = { ...arrow, version: 3, startBinding: { ...binding, elementId: 'far' } };
		const { api, edit } = canvas([arrow]);
		const editor = makeEditor(api);

		editor.reconcile([newer]);
		edit([arrow]);
		expect(editor.elements()).toEqual([arrow]);
		// The change ends, and the editor drops the tie.
		edit([{ ...arrow, version: 4, startBinding: null }]);
		expect(editor.elements()[0]).toMatchObject({ startBinding: newer.startBinding });
	});

	test('a tie the canvas cannot read is not put back', () => {
		const arrow = {
			id: 'a',
			type: 'arrow',
			...stamp,
			startBinding: { elementId: 'gone', focus: 'a' }
		};
		const { api } = canvas([{ ...arrow, startBinding: null }]);
		const editor = makeEditor(api);
		editor.loaded([arrow]);

		expect(editor.elements()[0]).toMatchObject({ startBinding: null });
	});
});

test('an image whose file id is a name every object has is an image with no file', () => {
	const image = { id: 'a', type: 'image', isDeleted: false, fileId: '__proto__' };
	const api = { getFiles: () => ({}), getSceneElementsIncludingDeleted: () => [image] };

	const files = imageFiles(api as unknown as Parameters<typeof imageFiles>[0]);

	expect([...files]).toEqual([['__proto__', null]]);
});
