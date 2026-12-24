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
 * Export and import as the page words them (S-011, D2-031, D2-044): which
 * file a slot takes, which dropped file is a scene to import, what an
 * exported file is called, and what to say when an import waits or is
 * refused. No React and no editor here.
 *
 * The export is the editor's own, in its menu. The import is segl's: the file
 * goes to `POST api/v1/slots/{n}/import`, and the server puts its scene, or
 * its diagram, in place of the slot's for everyone.
 */
import { isEditorSite } from './canvas/embed.ts';
import { IMAGE_TYPES } from './collab/files.ts';
import { isDiagramSlot } from './slots.ts';

/** What the control says where a viewer would find the way to import. */
export const IMPORT_NEEDS_CODE = 'Importing needs an access code.';

/** What the control says on a diagram slot while another connection holds the pen. */
export const IMPORT_NEEDS_PEN = 'Importing needs the pen.';

/** What the control says while this browser is not in the slot's room. */
export const IMPORT_NEEDS_CONNECTION = 'Importing waits for the connection.';

export interface ImportFacts {
	/** This browser may edit. */
	canImport: boolean;
	/** Another connection holds the diagram slot's pen: only the holder imports. */
	penHeld: boolean;
	/** This browser is in the slot's room, and would see the import. */
	connected: boolean;
}

/** Return why this browser cannot import now, or null when it can. */
export function importNote({ canImport, penHeld, connected }: ImportFacts): string | null {
	if (!canImport) return IMPORT_NEEDS_CODE;
	if (penHeld) return IMPORT_NEEDS_PEN;
	if (!connected) return IMPORT_NEEDS_CONNECTION;
	return null;
}

/** What an import takes and replaces, on one kind of slot. */
export interface ImportKind {
	/** What it replaces for everyone, in words. */
	replaces: string;
	/** The file it takes, in words. */
	file: string;
	/** The files the browser's dialog offers. */
	accept: string;
	/** The type the request gives the file. */
	mediaType: string;
}

const WHITEBOARD: ImportKind = {
	replaces: 'canvas',
	file: 'an Excalidraw file',
	accept: '.excalidraw,.json,application/json',
	mediaType: 'application/json'
};

const DIAGRAM: ImportKind = {
	replaces: 'diagram',
	file: 'a drawio file',
	accept: '.drawio,.xml',
	mediaType: 'application/xml'
};

/** Return what an import takes and replaces on this slot. */
export function importKind(slot: number): ImportKind {
	return isDiagramSlot(slot) ? DIAGRAM : WHITEBOARD;
}

/** The name and the type of a file, as a `File` has them. */
export interface FileLike {
	name: string;
	type: string;
}

const LIBRARY_TYPE = 'application/vnd.excalidrawlib+json';

/**
 * How the files of the editor's image types are named. A browser gives a
 * file no type when the system does not know its extension, and the editor
 * then tells an image by its first bytes. A drop is decided before the file
 * can be read, so here the name has to do.
 */
const IMAGE_NAME = /\.(png|jpe?g|jfif|gif|webp|svg|bmp|ico|avif)$/;

/**
 * Whether a file dropped on the canvas goes to the import, and not to the
 * editor. The editor would open a scene file in this browser's canvas alone,
 * which on a shared slot shows one person a drawing nobody else has.
 *
 * The editor keeps two kinds: an image, which it places on the canvas, and a
 * library of shapes, which it adds to this browser's library. Anything else
 * is taken for a scene, and the server says so when it is not one.
 */
export function goesToImport(file: FileLike): boolean {
	const type = file.type.toLowerCase();
	const name = file.name.toLowerCase();
	if (IMAGE_TYPES.has(type) || (type === '' && IMAGE_NAME.test(name))) return false;
	return type !== LIBRARY_TYPE && !name.endsWith('.excalidrawlib');
}

/** Where something dropped on the canvas goes. */
export type DropGoesTo = 'editor' | 'import' | 'nowhere';

/**
 * Decide a drop on the canvas, before the editor is given it. `file` is the
 * first file of the drop, or null when it carries none, as a dragged link or
 * a shape from the library does. `text` is the drop's plain text: the address
 * of a dragged link, and empty for a shape.
 *
 * A scene file goes to the import whoever drops it: the Import control then
 * tells a viewer that importing needs an access code. Everything else is the
 * editor's, unless this browser is view-only. The editor's own drop handler
 * does not ask about its view mode, and would place an image, or a link, on
 * a canvas that then shows one person a drawing nobody else has (S-008).
 *
 * Dropped text does nothing unless it is a link to a site the editor embeds
 * by itself. The editor would embed any other web address too, since segl
 * lets its Web Embed tool take them all (D2-042). `embeds` says which do, and
 * the canvas's also asks the site's list (D2-043).
 */
export function dropGoesTo(
	file: FileLike | null,
	viewOnly: boolean,
	text = '',
	embeds: (link: string) => boolean = isEditorSite
): DropGoesTo {
	if (file !== null && goesToImport(file)) return 'import';
	if (file === null && text !== '' && !embeds(text)) return 'nowhere';
	return viewOnly ? 'nowhere' : 'editor';
}

/** Characters a file name does not have on one system or another, and controls. */
const NOT_IN_A_NAME = /[<>:"/\\|?*\p{Cc}]+/gu;

/**
 * Return the name the editor gives an exported file, without its extension:
 * the slot's title, or `slot-4` while the title is not known or has nothing a
 * file name can keep. The editor's own default is `Untitled` and the date,
 * the same for every slot.
 */
export function exportName(title: string | undefined, slot: number): string {
	const name = (title ?? '')
		.replace(NOT_IN_A_NAME, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		// A name that starts with a dot is hidden, and one that ends with one
		// loses it on Windows.
		.replace(/^[.\s]+|[.\s]+$/g, '');
	return name === '' ? `slot-${slot}` : name;
}

/**
 * Return a display name as the `X-Segl-Display-Name` header carries it. A
 * header is ASCII and a name is not, so it is percent-encoded.
 */
export function nameHeader(displayName: string): string {
	return encodeURIComponent(displayName);
}

/**
 * Return what to tell a person whose import failed. `error` is what the call
 * threw: an `ApiError` carries the server's code.
 */
export function importProblem(error: unknown, kind: ImportKind): string {
	const code =
		typeof error === 'object' && error !== null && 'code' in error
			? (error as { code: unknown }).code
			: null;
	if (code === 'view_only') return IMPORT_NEEDS_CODE;
	// Someone else took the diagram slot's pen since the file was chosen.
	if (code === 'pen_held') return IMPORT_NEEDS_PEN;
	if (code === 'payload_too_large') return 'That file is larger than this segl takes.';
	if (code === 'invalid_document' || code === 'bad_request') {
		return `That is not ${kind.file}.`;
	}
	if (error instanceof Error && error.message !== '') return error.message;
	return 'segl could not import that file.';
}
