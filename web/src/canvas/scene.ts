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

/** From a stored scene document to what the editor takes as `initialData`. */

import { getCommonBounds, isInvisiblySmallElement, restoreElements } from '@excalidraw/excalidraw';
import type {
	BoundElement,
	ExcalidrawElement,
	ExcalidrawLinearElement
} from '@excalidraw/excalidraw/element/types';
import type { ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether an element is the editor's box of HTML, its type `iframe`. The
 * editor's AI tools make one, and segl has none of them. Its HTML is whatever
 * a file or another browser put there, so segl shows none on a whiteboard, by
 * any way in (D2-042): the scene it loads, what the server sends, and what
 * the editor itself opens (`Canvas.tsx`).
 */
export function isHtmlBox(element: unknown): boolean {
	return isRecord(element) && element['type'] === 'iframe';
}

type Fits = (value: unknown) => boolean;
const isText: Fits = (value) => typeof value === 'string';
const isNumber: Fits = (value) => typeof value === 'number';
/** The fills the editor has: one color, and three patterns of lines. */
const isFill: Fits = (value) =>
	['solid', 'hachure', 'cross-hatch', 'zigzag'].includes(value as string);
/** A number from 0 to `most`. */
const isUpTo =
	(most: number): Fits =>
	(value) =>
		isNumber(value) && Number(value) >= 0 && Number(value) <= most;
/** Rounded corners. A shape may set a radius of its own, `value`. */
const isRoundness: Fits = (value) =>
	!isRecord(value) || value['value'] == null || isUpTo(Infinity)(value['value']);
/** One end of an arrow, on a shape. The editor fills in what it has not. */
const isBinding: Fits = (value) => {
	if (!isRecord(value)) return false;
	const { elementId, focus, gap, fixedPoint } = value;
	return (
		isText(elementId) &&
		[focus, gap].every((each) => each == null || isNumber(each)) &&
		(fixedPoint == null ||
			(Array.isArray(fixedPoint) && fixedPoint.length === 2 && fixedPoint.every(isNumber)))
	);
};
/**
 * A font: a number for each of the editor's own, or a text that says where the
 * font comes from, such as `google:Kalam`. The editor cannot take some other
 * texts, such as `toString`, for the name of a font.
 */
const isFont: Fits = (value) => isNumber(value) || (isText(value) && String(value).includes(':'));

/** What the editor reads each of these fields as. It can do without each: null is no fault. */
const FIELDS: Record<string, Fits> = {
	x: isNumber,
	y: isNumber,
	width: isNumber,
	height: isNumber,
	angle: isNumber,
	// The editor offers 0.5 to 4.
	strokeWidth: isUpTo(1000),
	// How uneven a line is drawn. The editor offers 0, 1, and 2.
	roughness: isUpTo(100),
	roundness: isRoundness,
	fillStyle: isFill,
	opacity: isNumber,
	// A part of the text's size: 1.25 in a new text.
	lineHeight: isUpTo(10),
	fontFamily: isFont,
	link: isText,
	name: isText,
	originalText: isText,
	// A key of the drawing order has these characters and no other, a letter
	// first. The ones under A are the smallest: the editor may find no room
	// before them, and no drawing gets that far.
	index: (value) => typeof value === 'string' && /^[B-Za-z][0-9A-Za-z]*$/.test(value),
	groupIds: (value) => Array.isArray(value) && value.every(isText),
	boundElementIds: Array.isArray,
	boundElements: (value) => Array.isArray(value) && value.every(isRecord),
	startBinding: isBinding,
	endBinding: isBinding,
	startArrowhead: isText,
	endArrowhead: isText
};

/** An element with each of `FIELDS` that is of another kind made null. */
export function withKnownFields(element: Record<string, unknown>): Record<string, unknown> {
	const wrong = Object.entries(FIELDS).filter(
		([field, fits]) => element[field] != null && !fits(element[field])
	);
	if (wrong.length === 0) return element;
	return { ...element, ...Object.fromEntries(wrong.map(([field]) => [field, null])) };
}

/** The size the editor starts a new text with. */
const FONT_SIZE = 20;
/** The editor makes a shape larger to fit its label, so a size has a bound too. */
const isSize = (value: unknown): value is number =>
	isNumber(value) && Number(value) > 0 && Number(value) <= 100_000;

/**
 * A text with a size the editor can read, since it has none of its own for a
 * stored text. An old text has its size in `font`, such as `20px Virgil`, and
 * the editor takes it from there. It works out the line height from
 * `fontSize`, so that gets the same number. A `font` with no size is left off.
 */
function withTextSize(text: Record<string, unknown>): Record<string, unknown> {
	const { font, ...rest } = text;
	const old = isText(font) ? parseFloat(String(font)) : undefined;
	if (isSize(old)) return { ...text, fontSize: old };
	if (!('font' in text) && isSize(text['fontSize'])) return text;
	return { ...rest, fontSize: isSize(text['fontSize']) ? text['fontSize'] : FONT_SIZE };
}

/**
 * How far from the canvas's origin an element may reach, on every side. The
 * pinned editor names the same bound: it calls a new element past it too large.
 */
const FARTHEST = 1_000_000;

/**
 * The most a line or an arrow may measure, in width and in height. The editor
 * takes off a longer one as it reads it, and shows it only to the person who
 * draws it.
 */
const LONGEST = 75_000;

/** Whether an element is a line or an arrow that is too long. */
export function isTooLong({
	type,
	width,
	height
}: Pick<ExcalidrawElement, 'type' | 'width' | 'height'>): boolean {
	return (type === 'line' || type === 'arrow') && Math.max(width, height) > LONGEST;
}

/**
 * The points of a line, made to fit, and their size. A point too far to one
 * side comes back to the most a line may measure on that side. The start, which
 * is at 0, and every nearer point stay. A turned line can still shift, since the
 * editor turns it about its middle.
 */
export function fitLine(points: ExcalidrawLinearElement['points']) {
	const fitted = [0, 1].map((side) => {
		const all = points.map((point) => point[side]!);
		// One less, since a sum can come out a little too large.
		const low = Math.max(Math.min(...all), 1 - LONGEST);
		return all.map((each) => Math.min(Math.max(each, low), low + LONGEST - 1));
	});
	const [width, height] = fitted.map((all) => Math.max(...all) - Math.min(...all));
	return {
		width: width!,
		height: height!,
		points: points.map((_, i) => [fitted[0]![i], fitted[1]![i]]) as unknown as typeof points
	};
}

/** The most lines in the pattern of one shape. The editor draws each of them again at each zoom. */
const MOST_LINES = 25_000;

/** About how many lines a pattern over a shape of this size has. */
function patternLines(width: number, height: number, strokeWidth: number): number {
	return (width + height) / Math.max(4 * strokeWidth, 0.1);
}

/** A shape with no place in the drawing order. The editor gives it the one after its neighbor's. */
const NEIGHBOR = { id: 'neighbor', type: 'rectangle', width: 1, height: 1 };

/**
 * Return an element as the editor can read it, or null for one it cannot. The
 * server keeps an element as it came, from a file, a socket, or the stored
 * scene. Here a field of the wrong kind is made null (`FIELDS`), and a text with
 * no size gets one. Then the editor's own code is the judge: it restores the
 * element, beside another so that it reads the element's `index` too, and
 * measures it in numbers, none of them past `FARTHEST`. The editor drops an
 * element of a type it does not know, or one of no size that is not deleted, and
 * so does this. The result is thrown away. An element whose `index` alone is at
 * fault loses it, and the editor gives it a new place in the drawing order. A
 * pattern of more than `MOST_LINES` is made a solid fill.
 */
export function readable<T>(element: T): T | null {
	if (!isRecord(element)) return null;
	const fields = withKnownFields(element);
	const known = fields['type'] === 'text' ? withTextSize(fields) : fields;
	if (known['type'] === 'text' && known['text'] != null && !isText(known['text'])) return null;
	for (const each of [known, { ...known, index: null }]) {
		try {
			// The editor asks this of each element before it restores it, and a
			// throw there stops the page from loading its slot. A deleted element
			// may have no size: a line that a person cancels has one point left.
			const isSmall = isInvisiblySmallElement(each as unknown as ExcalidrawElement);
			if (isSmall && !each['isDeleted']) return null;
			// Measured with a solid fill: the editor draws a line, with its
			// pattern, to measure it. And with no ties, since the elements they
			// name are not here.
			const alone = { ...each, fillStyle: 'solid', startBinding: null, endBinding: null };
			const pair = [alone, NEIGHBOR] as unknown as ExcalidrawElement[];
			const [own, neighbor] = restoreElements(pair, null, { repairBindings: true });
			if (neighbor === undefined) return null;
			if (own!.isDeleted && !each['isDeleted']) return null;
			const bounds = getCommonBounds([own!]);
			if (!bounds.every((side) => Math.abs(side) <= FARTHEST)) continue;
			const [left, top, right, bottom] = bounds;
			const lines = patternLines(right - left, bottom - top, own!.strokeWidth);
			return (lines > MOST_LINES ? { ...each, fillStyle: 'solid' } : each) as T;
		} catch {
			// Not in this form.
		}
	}
	return null;
}

/**
 * Whether an element is a text with no words, such as one that somebody has
 * emptied to type in it again. The editor deletes it from the scene it loads,
 * and the page would send that, so the person's text would go.
 */
function isEmptyText(element: unknown): boolean {
	return (
		isRecord(element) && element['type'] === 'text' && !element['text'] && !element['isDeleted']
	);
}

/**
 * Return the elements, with each label that is not a text taken off the shape
 * that names it. The editor reads the words of whatever a shape names as its
 * label, and stops the page where there are none, as at a Duplicate. `here` is
 * what the canvas holds, by id. A label that is not there stays named.
 */
export function withTextLabels<T extends Pick<ExcalidrawElement, 'boundElements'>>(
	elements: readonly T[],
	here: ReadonlyMap<string, Pick<ExcalidrawElement, 'type'>>
): T[] {
	const isWrong = ({ id, type }: BoundElement) =>
		type === 'text' && here.has(id) && here.get(id)!.type !== 'text';
	return elements.map((element) =>
		element.boundElements?.some(isWrong)
			? { ...element, boundElements: element.boundElements.filter((each) => !isWrong(each)) }
			: element
	);
}

/**
 * Pick the parts of a stored document the editor restores: its elements, less
 * any box of HTML, any text with no words, and any element the editor cannot
 * read, the app state it saved, and its files. A deleted element of no size
 * stays out too: the editor would delete it again, one version newer, and the
 * page would send that. Anything else, such as a document that is not an
 * object, gives an empty canvas, not an error.
 */
export function initialDataFrom(document: unknown): ExcalidrawInitialDataState {
	if (!isRecord(document)) return { elements: [] };
	const { elements, appState, files } = document;
	const read: ExcalidrawElement[] = (Array.isArray(elements) ? elements : [])
		.filter((each) => !isHtmlBox(each) && !isEmptyText(each))
		.map((each) => readable(each))
		.filter((each) => each !== null && !isInvisiblySmallElement(each));
	return {
		elements: withTextLabels(read, new Map(read.map((each) => [each.id, each]))),
		...(isRecord(appState) ? { appState } : {}),
		...(isRecord(files) ? { files: files as ExcalidrawInitialDataState['files'] } : {})
	};
}
