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
import type { WireElement } from '../collab/elements.ts';
import type { CanvasFile } from '../collab/files.ts';
import type { Participant } from '../collab/protocol.ts';
import type { CanvasPeer, SceneEditor } from '../collab/session.ts';
import { fitArea } from './fit.ts';
import { isHtmlBox, readable } from './scene.ts';

type Remote = Parameters<typeof reconcileElements>[1];

/** What a peer without a label is called beside its cursor. */
export const UNNAMED = 'Unnamed';

/**
 * Elements as they came off the socket, made into elements the editor can
 * hold: it checks each one and fills in what an older editor left out. A box
 * of HTML is taken as a deleted embed, so every canvas on the slot shows the
 * same: none. An element the editor cannot read is left out. Where `held`, the
 * canvas's own elements, has a copy of it, that copy is taken as deleted.
 */
function restored(
	elements: readonly WireElement[],
	held: readonly ExcalidrawElement[] = []
): Remote {
	const taken: WireElement[] = [];
	const gone: ExcalidrawElement[] = [];
	for (const each of elements) {
		const { id, version, versionNonce } = each;
		const element = readable(
			isHtmlBox(each) ? { ...each, type: 'embeddable', isDeleted: true } : each
		);
		if (element !== null) {
			taken.push(element);
			continue;
		}
		const own = held.find((mine) => mine.id === id);
		if (own) gone.push({ ...own, version, versionNonce, isDeleted: true });
	}
	// `gone` is not restored: its places in the drawing order are the canvas's
	// own, and among the new ones they would move other elements.
	const read = restoreElements(taken as unknown as ExcalidrawElement[], null);
	// The package marks elements from elsewhere with a type of their own.
	return [...read, ...gone] as unknown as Remote;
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
 * address away too.
 */
export function holdNewEmbeds(): {
	onSlot(elements: readonly Pick<ExcalidrawElement, 'id'>[]): void;
	ready(element: Pick<ExcalidrawElement, 'id' | 'type' | 'link' | 'isDeleted'>): boolean;
} {
	const shared = new Set<string>();
	return {
		onSlot(elements) {
			for (const { id } of elements) shared.add(id);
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

export function makeEditor(api: ExcalidrawImperativeAPI): SceneEditor {
	const embeds = holdNewEmbeds();
	embeds.onSlot(api.getSceneElementsIncludingDeleted());
	return {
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
		elements: () =>
			api
				.getSceneElementsIncludingDeleted()
				.filter((each) => worthSending(each) && embeds.ready(each)) as unknown as WireElement[],
		reconcile(remote) {
			embeds.onSlot(remote);
			const held = api.getSceneElementsIncludingDeleted();
			const elements = reconcileElements(held, restored(remote, held), api.getAppState());
			// NEVER: someone else's edit is not on this browser's undo stack.
			api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
		},
		replace(elements) {
			embeds.onSlot(elements);
			api.updateScene({ elements: restored(elements), captureUpdate: CaptureUpdateAction.NEVER });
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
