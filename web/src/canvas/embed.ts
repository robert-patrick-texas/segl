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
 * Web pages on a whiteboard (D2-042): what the editor's Web Embed tool may
 * put there, and what its box shows. No React and no editor here.
 *
 * The editor embeds a short list of sites, and tells a person who names any
 * other to ask its project on GitHub. segl takes every web address but its
 * own, so it gives the editor a check that refuses nothing, and says in the
 * box itself why an address shows no page.
 */

/**
 * The sites the pinned editor embeds by itself, as it compares them: the host
 * name without `www.`, and `*.` for any one name in front. `embed.test.ts`
 * holds the list to the editor's build.
 */
const EDITOR_SITES: ReadonlySet<string> = new Set([
	'youtube.com',
	'youtu.be',
	'vimeo.com',
	'player.vimeo.com',
	'figma.com',
	'link.excalidraw.com',
	'gist.github.com',
	'twitter.com',
	'x.com',
	'*.simplepdf.eu',
	'stackblitz.com',
	'val.town',
	'giphy.com',
	'reddit.com'
]);

export const NOT_WEB = 'No page shown; address needs https:// or http://.';
export const OWN_ADDRESS = 'No page shown; this is segl’s own address.';

/** What the box of a web embed shows. */
export type EmbedShows =
	/** The editor's own frame. It turns a link to one of its sites into that site's player. */
	| { kind: 'editor' }
	/** This page, in segl's frame. */
	| { kind: 'page'; url: string }
	/** No page, and why. */
	| { kind: 'notice'; text: string };

function parse(link: string): URL | null {
	try {
		return new URL(link);
	} catch {
		return null;
	}
}

/** Whether a link is to one of the sites the editor embeds by itself. */
export function isEditorSite(link: string): boolean {
	const host = parse(link)?.hostname.replace(/^www\./, '');
	if (host === undefined) return false;
	return EDITOR_SITES.has(host) || EDITOR_SITES.has(host.replace(/^[^.]+/, '*'));
}

/**
 * Decide what the box of an embed shows. `origin` is the origin of segl's page.
 *
 * segl's frame lets a page keep its own origin, which its storage, its
 * cookies, and its requests to its own server need. A page of segl's origin
 * in such a frame could reach segl's page and leave the frame, so it is the
 * one web address that is refused. Only the address is checked here: a page
 * may still send its own frame on to segl's origin (docs/SECURITY.md).
 */
export function embedShows(link: string | null, origin: string): EmbedShows {
	const url = parse(link ?? '');
	if (url === null || !/^https?:$/.test(url.protocol)) return { kind: 'notice', text: NOT_WEB };
	if (url.origin === origin) return { kind: 'notice', text: OWN_ADDRESS };
	return isEditorSite(url.href) ? { kind: 'editor' } : { kind: 'page', url: url.href };
}

/**
 * The editor's `validateEmbeddable` and `onPaste`.
 *
 * The check takes every address, so the tool never shows the editor's message
 * about GitHub. The editor also asks it about pasted text, and would turn
 * every pasted web address into an embed. For that one question the check
 * says nothing, which leaves the answer to the editor's own list, as before:
 * a link to YouTube becomes a player, and any other stays text.
 *
 * The editor awaits `onPaste` and asks in its next step, the first microtask
 * queued after `onPaste` returns. The second step queued here runs right
 * after that one. So nothing else is checked in between: no embed from
 * another browser, and no copy of an embed, which is drawn later.
 */
export function embedRules(): {
	validateEmbeddable: () => true | undefined;
	onPaste: () => true;
} {
	let pasting = false;
	return {
		validateEmbeddable: () => (pasting ? undefined : true),
		onPaste() {
			pasting = true;
			queueMicrotask(() =>
				queueMicrotask(() => {
					pasting = false;
				})
			);
			return true;
		}
	};
}
