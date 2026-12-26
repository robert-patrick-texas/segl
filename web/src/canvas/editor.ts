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
 * The mounted editor as the collaboration session uses it (`SceneEditor` in
 * `collab/session.ts`): read the elements, merge elements from the server,
 * draw the other people's cursors and outline what they have selected (T20),
 * hold the files of images, and follow another browser's view (T18). This is
 * where the package's `reconcileElements` is called (D2-025).
 */
import {
	CaptureUpdateAction,
	isInvisiblySmallElement,
	newElementWith,
	reconcileElements,
	restoreElements
} from '@excalidraw/excalidraw';
import type {
	ExcalidrawArrowElement,
	ExcalidrawElbowArrowElement,
	ExcalidrawElement,
	ExcalidrawLinearElement,
	ExcalidrawTextElement,
	FileId,
	OrderedExcalidrawElement
} from '@excalidraw/excalidraw/element/types';
import type {
	AppState,
	BinaryFileData,
	Collaborator,
	DataURL,
	ExcalidrawImperativeAPI,
	NormalizedZoomValue,
	SocketId,
	UserToFollow
} from '@excalidraw/excalidraw/types';
import { beats, type Stamp, type WireElement } from '../collab/elements.ts';
import type { CanvasFile } from '../collab/files.ts';
import type { Participant } from '../collab/protocol.ts';
import type { CanvasPeer, SceneEditor } from '../collab/session.ts';
import { fitArea } from './fit.ts';
import {
	fitLine,
	isHtmlBox,
	isTooLong,
	readable,
	withKnownFields,
	withTextLabels
} from './scene.ts';

type Remote = Parameters<typeof reconcileElements>[1];

/** What a peer without a label is called beside its cursor. */
export const UNNAMED = 'Unnamed';

/**
 * Elements as they came off the socket, made into elements the editor can
 * hold: it checks each one and fills in what an older editor left out. A copy
 * no newer than the canvas's own in `held` is passed over, as the merge would
 * pass it over. A box of HTML is taken as a deleted embed, so every canvas on
 * the slot shows the same: none. An element the editor cannot read is left
 * out, and `refused` names it where the canvas holds an older copy. `taken` is
 * what the editor read, with the ties as the server holds them. The editor
 * works out an older tie of an arrow from the shape it names, which is one of
 * these or in `held`, and drops one to a shape it does not find.
 */
function restored(
	elements: readonly WireElement[],
	held: Map<string, ExcalidrawElement> = new Map()
): { taken: WireElement[]; read: Remote; refused: Set<string> } {
	const taken: WireElement[] = [];
	const refused = new Set<string>();
	for (const each of elements) {
		const own = held.get(each.id);
		if (own !== undefined && !beats(each, own)) continue;
		const element = readable(
			isHtmlBox(each) ? { ...each, type: 'embeddable', isDeleted: true } : each
		);
		if (element !== null) taken.push(element);
		else if (own !== undefined) refused.add(each.id);
	}
	const came = new Map(taken.map((each) => [each.id, each]));
	const read = restoreElements(taken as unknown as ExcalidrawElement[], held).map((each) => {
		// The editor mends a sticky note that somebody is still drawing, and
		// counts that as a new version. The note is still their copy.
		const { index, version, versionNonce } = came.get(each.id) ?? each;
		return each.version !== version && each.index === index
			? { ...each, version, versionNonce }
			: each;
	});
	// The package marks elements from elsewhere with a type of their own.
	return { taken, read: read as unknown as Remote, refused };
}

/**
 * The fields by which an element names another, as the editor lists them
 * (`bindingProperties`). An arrow names the shape at each end, and a label
 * names its shape. A shape names its arrows and label, and an element names
 * its frame.
 */
const TIES = ['boundElements', 'containerId', 'endBinding', 'frameId', 'startBinding'] as const;

/** The ties of one copy of an element, with that copy's stamp. */
type Ties = Stamp & { [field in (typeof TIES)[number]]?: unknown };

/** The id of the element that a tie names, or undefined. */
function tieId(tie: unknown): string | undefined {
	if (typeof tie === 'string') return tie;
	const id = (tie as { elementId?: unknown } | null)?.elementId;
	return typeof id === 'string' ? id : undefined;
}

/** Whether two copies hold the same value in each tie, not a copy of it. */
function sameTies(a: Record<string, unknown>, b: Ties): boolean {
	// Each field by name: the editor checks this for every element at every edit.
	return (
		a['boundElements'] === b.boundElements &&
		a['containerId'] === b.containerId &&
		a['endBinding'] === b.endBinding &&
		a['frameId'] === b.frameId &&
		a['startBinding'] === b.startBinding
	);
}

/** The arrows and label a shape names, each with an `id`. */
function boundOf(element: { boundElements?: unknown }): { id: string }[] {
	const bound = element.boundElements;
	return Array.isArray(bound) ? bound.filter((each) => typeof each?.id === 'string') : [];
}

/**
 * Return `element` with its lost ties put back: each tie of `server`, the
 * server's copy, to an element this canvas does not hold. The editor drops a
 * tie to an element it cannot find, when it loads a scene and at many edits.
 * Here that element is left out, or not sent yet, so the editor cannot judge
 * the tie.
 */
function keptTies<T extends object>(
	element: T,
	server: Ties | undefined,
	holds: (id: string) => boolean
): T {
	const own = element as Record<string, unknown>;
	// The usual case: the canvas's copy has the server's ties as they are.
	if (server === undefined || sameTies(own, server)) return element;
	const kept: Record<string, unknown> = {};
	for (const field of ['containerId', 'endBinding', 'frameId', 'startBinding'] as const) {
		const id = tieId(server[field]);
		if (id !== undefined && own[field] == null && !holds(id)) kept[field] = server[field];
	}
	const bound = boundOf(own);
	const lost = boundOf(server).filter(
		({ id }) => !bound.some((each) => each.id === id) && !holds(id)
	);
	if (lost.length > 0) kept['boundElements'] = [...bound, ...lost];
	return Object.keys(kept).length === 0 ? element : { ...element, ...kept };
}

/**
 * What the server holds of each element's ties, as far as this canvas knows.
 * The canvas learns them from the scene it loaded, the copies it took, and
 * the copies it holds.
 */
function serverTies() {
	const known = new Map<string, Ties>();
	/** Keep the ties of this copy, unless the one kept is newer or the same. */
	function note(element: WireElement, kept = known.get(element.id)): void {
		// The editor keeps its own older copy of an element the person is
		// changing, and the server keeps the newer one. The same ties need no
		// new object at each edit.
		if (kept !== undefined && (beats(kept, element) || sameTies(element, kept))) return;
		const { id, version, versionNonce } = element;
		if (TIES.some((field) => element[field] != null)) {
			known.set(id, {
				version,
				versionNonce,
				...Object.fromEntries(TIES.map((f) => [f, element[f]]))
			});
		} else known.delete(id);
	}
	return {
		/** Copies the server holds. */
		note: (elements: readonly WireElement[]) => elements.forEach((each) => note(each)),
		/** The canvas's copy, with each tie put back that it cannot judge. */
		kept(element: WireElement, holds: (id: string) => boolean): WireElement {
			const server = known.get(element.id);
			const copy = keptTies(element, server, holds);
			note(copy, server);
			return copy;
		},
		clear: () => known.clear()
	};
}

/**
 * Return the elements with the ties this canvas can use. `here` is what it
 * holds, by id. A label that is not a text goes (`withTextLabels`). An arrow's
 * end on a shape that is not here is free: the editor's arrow keys move no arrow
 * with an end on a shape that is not selected, so such an arrow would stay
 * behind the rest. What the browser sends has that tie (`keptTies`).
 */
function withUsableTies<T extends ExcalidrawElement>(
	elements: readonly T[],
	here: ReadonlyMap<string, ExcalidrawElement>
): T[] {
	return withTextLabels(elements, here).map((element) => {
		const { startBinding, endBinding } = element as Partial<ExcalidrawArrowElement>;
		const isFree = (tie: typeof startBinding) => !!tie?.mode && !here.has(tie.elementId);
		if (!isFree(startBinding) && !isFree(endBinding)) return element;
		return {
			...element,
			startBinding: isFree(startBinding) ? null : startBinding,
			endBinding: isFree(endBinding) ? null : endBinding
		};
	});
}

/**
 * Take every box of HTML off the canvas, and say whether there was one. The
 * editor puts one there itself from a paste, or from a picture that holds a
 * drawing. Call this from the editor's `onChange`: the box is then gone in
 * the same step, before the browser has loaded its HTML.
 */
export function removeHtmlBoxes(
	api: ExcalidrawImperativeAPI,
	elements: readonly OrderedExcalidrawElement[]
): boolean {
	const kept = elements.filter((each) => !isHtmlBox(each));
	if (kept.length === elements.length) return false;
	api.updateScene({ elements: kept, captureUpdate: CaptureUpdateAction.NEVER });
	return true;
}

/**
 * Shorten each line and arrow that is too long (`isTooLong`), and say whether
 * there was one. The editor sets no limit as a person draws. Call this from the
 * editor's `onChange`. A line that the person still draws, or that follows a
 * shape they still drag, waits until they let go.
 */
export function shortenLines(
	api: ExcalidrawImperativeAPI,
	elements: readonly OrderedExcalidrawElement[],
	{ cursorButton, newElement, multiElement }: AppState
): boolean {
	const isLong = (each: ExcalidrawElement) => !each.isDeleted && isTooLong(each);
	if (cursorButton === 'down' || newElement || multiElement || !elements.some(isLong)) return false;
	const shorten = (line: ExcalidrawLinearElement) => {
		const fitted = fitLine(line.points);
		const isMoved = (i: number) => String(fitted.points[i]) !== String(line.points[i]);
		// The editor cannot keep a part of an elbow arrow in the place a person
		// gave it once that part had to move. It then routes the arrow itself.
		const { fixedSegments } = line as Partial<ExcalidrawElbowArrowElement>;
		const isLost = fixedSegments?.some(({ index }) => isMoved(index - 1) || isMoved(index));
		const more = isLost ? { fixedSegments: null } : {};
		return newElementWith(line, { ...fitted, ...more });
	};
	api.updateScene({
		elements: elements.map((each) =>
			isLong(each) ? (shorten(each as ExcalidrawLinearElement) as typeof each) : each
		),
		captureUpdate: CaptureUpdateAction.NEVER
	});
	return true;
}

/**
 * Worth sending: every deleted element, since the deletion is the news, and
 * every other one the editor would keep. A shape with no size, left behind by
 * a click, is dropped by the editor itself on load, and so is a line that is
 * too long.
 */
function worthSending(element: ExcalidrawElement): boolean {
	return element.isDeleted || (!isInvisiblySmallElement(element) && !isTooLong(element));
}

/**
 * Return a check that holds back a new web embed until it has its address
 * (D2-042). Another browser's editor decides once whether an embed shows its
 * page, when the embed first reaches it, and one that came with no address
 * would stay an empty box there until a reload. `onSlot` names elements the
 * slot already has: every later edit of those goes out, one that takes the
 * address away too. A deleted copy does not count: no editor checks a deleted
 * embed.
 */
export function holdNewEmbeds(): {
	onSlot(elements: readonly { id: string; isDeleted?: unknown }[]): void;
	ready(element: Pick<ExcalidrawElement, 'id' | 'type' | 'link' | 'isDeleted'>): boolean;
} {
	const shared = new Set<string>();
	return {
		onSlot(elements) {
			for (const { id, isDeleted } of elements) if (!isDeleted) shared.add(id);
		},
		ready({ id, type, link, isDeleted }) {
			if (type !== 'embeddable') return true;
			if (link) shared.add(id);
			return isDeleted || shared.has(id);
		}
	};
}

/**
 * Return a check of the editor's selected element ids: it gives the ids when
 * they are not the set it saw last, and null when they are. The editor
 * reports every change, and most leave the selection as it was (T20).
 */
export function watchSelection(): (
	selectedElementIds: AppState['selectedElementIds']
) => string[] | null {
	let seen: ReadonlySet<string> = new Set();
	return (selectedElementIds) => {
		const ids = Object.keys(selectedElementIds);
		if (ids.length === seen.size && ids.every((id) => seen.has(id))) return null;
		seen = new Set(ids);
		return ids;
	};
}

/** Element ids as the editor holds a selection: each id a key, and `true`. */
function selectedIds(ids: readonly string[]): AppState['selectedElementIds'] {
	return Object.fromEntries(ids.map((id) => [id, true as const]));
}

export function collaborators(peers: readonly CanvasPeer[]): Map<SocketId, Collaborator> {
	return new Map(
		peers.map((peer) => [
			peer.connectionId as SocketId,
			{
				id: peer.connectionId,
				socketId: peer.connectionId as SocketId,
				// No color: the editor takes one from `id`, and no other. It
				// outlines the selection in the same color as the cursor.
				username: peer.displayName ?? UNNAMED,
				...(peer.cursor ? { pointer: { ...peer.cursor, tool: 'pointer' as const } } : {}),
				...(peer.selection ? { selectedElementIds: selectedIds(peer.selection) } : {})
			}
		])
	);
}

/**
 * The file of every image on the canvas that is not deleted (D2-028). The
 * editor keeps an image's bytes apart from its element, under the `fileId`
 * the element names, and an image can be on the canvas before its file is.
 */
export function imageFiles(api: ExcalidrawImperativeAPI): Map<string, CanvasFile | null> {
	const held = api.getFiles();
	const named = new Map<string, CanvasFile | null>();
	for (const element of api.getSceneElementsIncludingDeleted()) {
		if (element.type !== 'image' || element.isDeleted || !element.fileId) continue;
		const file = Object.hasOwn(held, element.fileId) ? held[element.fileId] : undefined;
		named.set(
			element.fileId,
			file ? { id: file.id, mimeType: file.mimeType, dataURL: file.dataURL } : null
		);
	}
	return named;
}

/** A check of whether this canvas holds an element by its id, deleted or not. */
function holder(elements: readonly ExcalidrawElement[]): (id: string) => boolean {
	let ids: ReadonlySet<string> | undefined;
	return (id) => (ids ??= new Set(elements.map((each) => each.id))).has(id);
}

export function makeEditor(
	api: ExcalidrawImperativeAPI,
	follow: (person: UserToFollow | null) => void = () => undefined
): SceneEditor {
	const embeds = holdNewEmbeds();
	embeds.onSlot(api.getSceneElementsIncludingDeleted());
	const ties = serverTies();
	// The text the person is typing in, all it has said here since they opened
	// it, and where it was then. A label is where its shape is.
	let typing: { id: string; said: Set<unknown>; from: { x?: number; y?: number } } | null = null;
	// The server's copies of that text, and of the shape it labels, that would
	// take them off the canvas: deleted, or moved past the bound.
	const aside = new Map<string, WireElement>();
	const editor: SceneEditor = {
		images: () => imageFiles(api),
		addFiles(files) {
			// The editor loads each into its image cache and paints the elements
			// that were waiting for it. One it already holds is left as it is.
			api.addFiles(
				files.map((file) => ({
					id: file.id as FileId,
					mimeType: file.mimeType as BinaryFileData['mimeType'],
					dataURL: file.dataURL as DataURL,
					created: Date.now()
				}))
			);
		},
		loaded(elements) {
			// The ties as the server holds them: the editor's load drops each
			// one it cannot follow. A field of the wrong kind is none here too.
			ties.note(elements.map(withKnownFields) as WireElement[]);
		},
		elements() {
			const scene = api.getSceneElementsIncludingDeleted();
			const holds = holder(scene);
			// The editor groups shapes that a person locks together, and only this
			// page knows that an unlock ends the group. So the others get no group.
			const locks = api.getAppState().lockedMultiSelections ?? {};
			const isLock = (id: string) => Object.hasOwn(locks, id);
			return scene
				.filter((each) => worthSending(each) && embeds.ready(each))
				.map((each) =>
					each.groupIds?.some(isLock)
						? { ...each, groupIds: each.groupIds.filter((id) => !isLock(id)) }
						: each
				)
				.map((each) => ties.kept(each as unknown as WireElement, holds));
		},
		reconcile(update) {
			embeds.onSlot(update);
			const scene = new Map(api.getSceneElementsIncludingDeleted().map((each) => [each.id, each]));
			// What was set aside is judged again, or a newer copy in its place.
			const remote = new Map([...aside, ...update.map((each) => [each.id, each] as const)]);
			aside.clear();
			// The text the person is typing in stays until they leave it, and so does
			// the shape it labels. If another person changed the words too, theirs stand.
			// A copy of the shape that is older than the canvas's own is passed over,
			// as in a merge. One of the text is not: the text may still have to go back.
			const isNewer = (each: WireElement) => beats(each, scene.get(each.id));
			const text = api.getAppState().editingTextElement as ExcalidrawTextElement | null;
			const theirs = remote.get(text?.id ?? '');
			const shape = remote.get(text?.containerId ?? '');
			const both = [theirs, shape && isNewer(shape) ? shape : null].filter((each) => each != null);
			if (
				both.some((each) => each['isDeleted'] || readable(each) === null) &&
				(!theirs || !isNewer(theirs) || typing?.said.has(theirs['originalText']))
			) {
				for (const each of both) {
					remote.delete(each.id);
					aside.set(each.id, each);
				}
			}
			const { taken, read, refused } = restored([...remote.values()], scene);
			// The canvas's own copy of an element it cannot read goes, as on a
			// page that opens later.
			const own = [...scene.values()].filter((each) => !refused.has(each.id));
			const here = new Map([...own, ...read].map((each) => [each.id, each]));
			// A tie the editor dropped goes back once the element it names is here.
			// The editor works out an older tie from the arrow and the shape.
			const held = own.map((each) => {
				const copy = ties.kept(each as unknown as WireElement, (id) => scene.has(id));
				if ((copy as unknown) === each) return each;
				return restoreElements([copy as unknown as ExcalidrawElement], read)[0]!;
			});
			ties.note(taken);
			const elements = reconcileElements(
				withUsableTies(held, here) as unknown as OrderedExcalidrawElement[],
				withUsableTies(read, here) as Remote,
				api.getAppState()
			);
			// NEVER: someone else's edit is not on this browser's undo stack.
			api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
			// The editor's own record keeps each copy taken off, as deleted. An
			// undo or a redo could put it back one version newer, and the canvas
			// would send it.
			if (refused.size > 0) api.history.clear();
		},
		replace(elements) {
			embeds.onSlot(elements);
			const { taken, read } = restored(elements);
			aside.clear();
			ties.clear();
			ties.note(taken);
			const here = new Map(read.map((each) => [each.id, each]));
			api.updateScene({
				elements: withUsableTies(read, here),
				captureUpdate: CaptureUpdateAction.NEVER
			});
			// Undo must not reach back into the scene that was replaced.
			api.history.clear();
		},
		showPeers(peers) {
			api.updateScene({ collaborators: collaborators(peers) });
		},
		showFollow(person) {
			follow(followed(person));
		},
		showView(view) {
			const { width, height } = api.getAppState();
			const { scrollX, scrollY, zoom } = fitArea(view, width, height);
			// Set straight, not through the editor's own scroll, which would end the follow.
			api.updateScene({
				appState: { scrollX, scrollY, zoom: { value: zoom as NormalizedZoomValue } },
				captureUpdate: CaptureUpdateAction.NEVER
			});
		}
	};
	// The person leaves a text with a copy set aside. If they changed its words,
	// theirs goes out with its shape, one version newer. If they changed nothing,
	// the server's copy stands.
	api.onChange((scene, { editingTextElement }) => {
		const find = (id: unknown) =>
			scene.find((each) => each.id === id) as ExcalidrawTextElement | undefined;
		const placeOf = (id: string) => find(find(id)?.containerId) ?? find(id);
		const left = typing;
		const id = editingTextElement?.id;
		if (id === undefined) typing = null;
		else {
			if (id !== left?.id) typing = { id, said: new Set(), from: { ...placeOf(id) } };
			typing?.said.add(find(id)?.originalText);
		}
		if (left === null || left.id === id || aside.size === 0) return;
		// An arrow comes without its label when another person moves it.
		const [own, theirs] = [find(left.id), aside.get(left.id)];
		const typed = theirs
			? theirs['originalText'] !== own?.originalText || beats(own!, theirs)
			: left.said.size > 1;
		if (!typed) {
			// The editor makes an arrow newer as the person leaves its label.
			const elements = scene.map((each) => (aside.has(each.id) ? { ...each, version: 0 } : each));
			api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
			return editor.reconcile([]);
		}
		// At the edge, their words can reach past the bound. The text then goes back
		// with its shape to where they opened it.
		const both = [own, find(own?.containerId)].filter((each) => each !== undefined);
		const isPast = both.some((each) => readable(each) === null);
		const now = placeOf(left.id);
		const back = (side: 'x' | 'y') => (isPast ? (left.from[side] ?? 0) - (now?.[side] ?? 0) : 0);
		const elements = scene.map((each) => {
			const copy = aside.get(each.id);
			if (!copy && !(isPast && both.some(({ id }) => id === each.id))) return each;
			const version = Math.max(each.version, copy?.version ?? 0) + 1;
			// The person erased all the words: a shape that another deleted stays so.
			if (own?.isDeleted && copy?.['isDeleted']) return { ...each, version, isDeleted: true };
			return { ...each, x: each.x + back('x'), y: each.y + back('y'), version };
		});
		aside.clear();
		api.updateScene({
			elements,
			captureUpdate: own?.isDeleted ? CaptureUpdateAction.EVENTUALLY : CaptureUpdateAction.NEVER
		});
	});
	return editor;
}

/** The editor's record of whom this browser follows. Its badge shows the name. */
function followed(person: Participant | null): UserToFollow | null {
	if (person === null) return null;
	return { socketId: person.connectionId as SocketId, username: person.displayName ?? UNNAMED };
}

/**
 * Reconcile two lists of elements with the package's helper, for the browser
 * test that holds it to `tests/reconcile_cases.json`.
 */
export function reconcileWith(
	api: ExcalidrawImperativeAPI,
	local: readonly WireElement[],
	remote: readonly WireElement[]
): WireElement[] {
	return reconcileElements(
		local as unknown as OrderedExcalidrawElement[],
		remote as unknown as Remote,
		api.getAppState()
	) as unknown as WireElement[];
}
