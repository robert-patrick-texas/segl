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
	reconcileElements,
	restoreElements
} from '@excalidraw/excalidraw';
import type {
	ExcalidrawElement,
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
	SocketId
} from '@excalidraw/excalidraw/types';
import { beats, type Stamp, type WireElement } from '../collab/elements.ts';
import type { CanvasFile } from '../collab/files.ts';
import type { Participant } from '../collab/protocol.ts';
import type { CanvasPeer, SceneEditor } from '../collab/session.ts';
import { fitArea } from './fit.ts';
import { isHtmlBox, readable, withKnownFields } from './scene.ts';

type Remote = Parameters<typeof reconcileElements>[1];

/** What a peer without a label is called beside its cursor. */
export const UNNAMED = 'Unnamed';

/**
 * Elements as they came off the socket, made into elements the editor can
 * hold: it checks each one and fills in what an older editor left out. A copy
 * no newer than the canvas's own in `held` is passed over, as the merge would
 * pass it over. A box of HTML is taken as a deleted embed, so every canvas on
 * the slot shows the same: none. An element the editor cannot read is left
 * out, and `refused` names it where the canvas holds an older copy.
 */
function restored(
	elements: readonly WireElement[],
	held: ReadonlyMap<string, Stamp> = new Map()
): { read: Remote; refused: Set<string> } {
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
	const read = restoreElements(taken as unknown as ExcalidrawElement[], null);
	// The package marks elements from elsewhere with a type of their own.
	return { read: read as unknown as Remote, refused };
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
 * Worth sending: every deleted element, since the deletion is the news, and
 * every other one the editor would keep. A shape with no size, left behind by
 * a click, is dropped by the editor itself on load.
 */
function worthSending(element: ExcalidrawElement): boolean {
	return element.isDeleted || !isInvisiblySmallElement(element);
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

export function makeEditor(api: ExcalidrawImperativeAPI): SceneEditor {
	const embeds = holdNewEmbeds();
	embeds.onSlot(api.getSceneElementsIncludingDeleted());
	const ties = serverTies();
	// The text the person is typing in, and all it has said here since they
	// opened it.
	let typing: { id: string; said: Set<unknown> } | null = null;
	// The server's copies of that text, and of the shape it labels, while the
	// canvas cannot show them.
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
			return scene
				.filter((each) => worthSending(each) && embeds.ready(each))
				.map((each) => ties.kept(each as unknown as WireElement, holds));
		},
		reconcile(remote) {
			embeds.onSlot(remote);
			const scene = new Map(api.getSceneElementsIncludingDeleted().map((each) => [each.id, each]));
			const { read, refused } = restored(remote, scene);
			for (const { id } of read) aside.delete(id);
			// The text the person is typing in stays until they leave it, and so
			// does the shape it labels.
			const text = api.getAppState().editingTextElement as ExcalidrawTextElement | null;
			if (text != null) {
				for (const each of remote) {
					const kept = each.id === text.id || each.id === text.containerId;
					if (kept && refused.delete(each.id)) aside.set(each.id, each);
				}
				// Another person changed the words too: the server's copies stand.
				const theirs = remote.find((each) => each.id === text.id);
				if (theirs !== undefined && !typing?.said.has(theirs['originalText'])) {
					for (const [id, copy] of aside) if (beats(copy, scene.get(id)!)) refused.add(id);
					aside.clear();
				}
			}
			// The canvas's own copy of an element it cannot read goes, as on a
			// page that opens later. A tie the editor dropped goes back.
			const held = [...scene.values()]
				.filter((each) => !refused.has(each.id))
				.map((each) => ties.kept(each as unknown as WireElement, (id) => scene.has(id)));
			ties.note(read as unknown as WireElement[]);
			const elements = reconcileElements(
				held as unknown as OrderedExcalidrawElement[],
				read,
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
			const { read } = restored(elements);
			aside.clear();
			ties.clear();
			ties.note(read as unknown as WireElement[]);
			api.updateScene({ elements: read, captureUpdate: CaptureUpdateAction.NEVER });
			// Undo must not reach back into the scene that was replaced.
			api.history.clear();
		},
		showPeers(peers) {
			api.updateScene({ collaborators: collaborators(peers) });
		},
		showFollow(person) {
			api.updateScene({ appState: { userToFollow: followed(person) } });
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
	// When the person leaves a text that was moved to where the canvas cannot
	// show it, their copy goes out if they changed its words, and its shape
	// comes back with it. If not, the server's copy stands.
	api.onChange((scene, { editingTextElement }) => {
		const wordsOf = (id: string) =>
			(scene.find((each) => each.id === id) as ExcalidrawTextElement | undefined)?.originalText;
		const left = typing;
		const id = editingTextElement?.id;
		if (id === undefined) typing = null;
		else {
			if (id !== left?.id) typing = { id, said: new Set() };
			typing?.said.add(wordsOf(id));
		}
		if (left === null || left.id === id || aside.size === 0) return;
		const copies = new Map(aside);
		aside.clear();
		// The shape alone is here when this browser's text was the newer one.
		const theirs = copies.get(left.id);
		const typed = theirs ? theirs['originalText'] !== wordsOf(left.id) : left.said.size > 1;
		if (!typed) return editor.reconcile([...copies.values()]);
		const elements = scene.map((each) => {
			const copy = copies.get(each.id);
			return copy ? { ...each, version: Math.max(each.version, copy.version) + 1 } : each;
		});
		api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
	});
	return editor;
}

/** The editor's record of whom this browser follows. Its badge shows the name. */
function followed(person: Participant | null): { socketId: SocketId; username: string } | null {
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
