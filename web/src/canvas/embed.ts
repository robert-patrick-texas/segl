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
	'reddit.com',
	'drive.google.com',
	'forms.microsoft.com',
	'instagram.com'
]);

/**
 * The editor's sites that segl draws itself. The editor shows a post on the
 * first four with the site's script, in a page of its own making. Each site
 * also makes a page of a post for a frame, with the site's own origin, and
 * segl frames that one. For val.town the pinned editor gets the address
 * wrong: `https://val.town/v/a.b` becomes a page of `embedal.town`. A form is
 * often longer than its box, and the editor's frame turns off its scrolling.
 */
const DRAWN_BY_SEGL: ReadonlySet<string> = new Set([
	'x.com',
	'twitter.com',
	'reddit.com',
	'gist.github.com',
	'val.town',
	'forms.microsoft.com'
]);

/**
 * What a link to another of the editor's sites may not hold, or the editor
 * could take it for a post on X. It looks for one anywhere in the link. It
 * first decodes character references such as `&#46;`, and drops `&tab;`,
 * `&newline;`, and characters that do not print. So a link with any of these
 * is not read as it is written.
 */
const MAY_RUN_A_SCRIPT =
	/(?:twitter|x)\.com\/|&#|&(?:newline|tab);|[\u0000-\u001f\u007f-\u009f\u2000-\u200d\ufeff]/i;

export const NOT_WEB = 'No page shown; address needs https:// or http://.';
export const OWN_ADDRESS = 'No page shown; this is segl’s own address.';

/** The canvas's theme, which a site's page of a post takes too. */
export type Theme = 'light' | 'dark';

/** What the box of a web embed shows. */
export type EmbedShows =
	/** The editor's own frame. It turns a link to one of its sites into that site's player. */
	| { kind: 'editor' }
	/** This page, in segl's frame. */
	| { kind: 'page'; url: string }
	/** No page, and why. */
	| { kind: 'notice'; text: string };

const notPermitted = (url: URL) => `No page shown; ${url.host} is not a permitted site.`;

function parse(link: string): URL | null {
	try {
		return new URL(link);
	} catch {
		return null;
	}
}

/**
 * Whether the site's list takes an address (`embed_sites`, D2-043). It reads
 * an entry as a browser does in `frame-src`, where the server sends the same
 * list: `*.gov` is every name under gov, and an entry without a port is the
 * usual one. An empty list takes every address.
 */
export function isPermitted(url: URL, sites: readonly string[]): boolean {
	const usual = url.protocol === 'https:' ? '443' : '80';
	return (
		sites.length === 0 ||
		sites.some((site) => {
			const [name = '', port] = site.split(':');
			const host = name.startsWith('*.')
				? url.hostname.endsWith(name.slice(1))
				: url.hostname === name;
			return host && (port === '*' || (port ?? usual) === (url.port || usual));
		})
	);
}

/**
 * The editor's sites with a player: its host, and the paths that the editor
 * frames it for. The editor frames any other page of these sites as it is, and
 * turns off the page's scrolling. So segl draws that one.
 */
const PLAYERS: ReadonlyMap<string, { host: string; paths: RegExp }> = new Map([
	['youtube.com', { host: 'www.youtube.com', paths: /^\/[\w-]/ }],
	['youtu.be', { host: 'www.youtube.com', paths: /^\/[\w-]/ }],
	['vimeo.com', { host: 'player.vimeo.com', paths: /^\/./ }],
	['figma.com', { host: 'www.figma.com', paths: /^/ }],
	['drive.google.com', { host: 'drive.google.com', paths: /^\/(?:file\/d\/[\w-]|(?:open|uc)$)/ }],
	['instagram.com', { host: 'www.instagram.com', paths: /^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/[\w-]/ }]
]);

/** The host name as the editor compares it. */
function bareHost(url: URL): string {
	return url.hostname.replace(/^www\./, '');
}

/** Whether a link is to one of the sites the editor embeds by itself. */
export function isEditorSite(link: string): boolean {
	const url = parse(link);
	if (url === null) return false;
	const host = bareHost(url);
	return EDITOR_SITES.has(host) || EDITOR_SITES.has(host.replace(/^[^.]+/, '*'));
}

/** Whether the editor may draw the frame of a link: one of its sites, and never with a script. */
function editorDraws(link: string, url: URL): boolean {
	return (
		isEditorSite(url.href) &&
		!DRAWN_BY_SEGL.has(bareHost(url)) &&
		(PLAYERS.get(bareHost(url))?.paths.test(url.pathname) ?? true) &&
		!MAY_RUN_A_SCRIPT.test(link.trim())
	);
}

/** The page a site makes of one post, val, or form for a frame. Null for any other page of it. */
function postPage(url: URL, theme: Theme): string | null {
	const part = (path: RegExp) => path.exec(url.pathname)?.[1];
	switch (bareHost(url)) {
		case 'x.com':
		case 'twitter.com': {
			const id = part(/^\/[^/]+\/status\/(\d+)/);
			if (id === undefined) return null;
			return `https://platform.twitter.com/embed/Tweet.html?dnt=true&id=${id}&theme=${theme}`;
		}
		case 'reddit.com': {
			const post = part(/^(\/r\/\w+\/comments\/\w+(?:\/[\w%-]+)?)/);
			if (post === undefined) return null;
			return `https://embed.reddit.com${post}/?embed=true&theme=${theme}`;
		}
		case 'gist.github.com': {
			const gist = part(/^(\/[\w-]+\/[\w-]+)/);
			return gist === undefined ? null : `https://gist.github.com${gist}.pibb`;
		}
		case 'val.town': {
			const val = part(/^\/(?:v|embed)\/([\w$]+\.[\w$]+)/);
			return val === undefined ? null : `https://www.val.town/embed/${val}`;
		}
		case 'forms.microsoft.com': {
			const form = new URL(url);
			form.searchParams.set('embed', 'true');
			return form.href;
		}
		default:
			return null;
	}
}

/**
 * Decide what the box of an embed shows. `origin` is the origin of segl's page.
 *
 * segl's frame lets a page keep its own origin, which its storage, its
 * cookies, and its requests to its own server need. A page of segl's origin
 * in such a frame could reach segl's page and leave the frame, so it is the
 * one web address that is refused. Only the address is checked here: a page
 * may still send its own frame on to segl's origin (docs/SECURITY.md).
 *
 * `sites` is the site's list. It is asked about the page in the frame, as the
 * browser asks it: a link to youtu.be is a page of www.youtube.com.
 */
export function embedShows(
	link: string | null,
	origin: string,
	theme: Theme,
	sites: readonly string[]
): EmbedShows {
	const given = link ?? '';
	const url = parse(given);
	if (url === null || !/^https?:$/.test(url.protocol)) return { kind: 'notice', text: NOT_WEB };
	if (url.origin === origin) return { kind: 'notice', text: OWN_ADDRESS };
	const byEditor = editorDraws(given, url);
	const player = byEditor ? PLAYERS.get(bareHost(url)) : undefined;
	const page = player ? `https://${player.host}/` : (postPage(url, theme) ?? url.href);
	if (!isPermitted(new URL(page), sites)) {
		return { kind: 'notice', text: notPermitted(new URL(page)) };
	}
	return byEditor ? { kind: 'editor' } : { kind: 'page', url: page };
}

/**
 * Whether a pasted or a dropped link becomes an embed: one to a site the
 * editor embeds by itself, where the site's list takes its page.
 */
export function becomesEmbed(link: string, origin: string, sites: readonly string[]): boolean {
	return isEditorSite(link) && embedShows(link, origin, 'light', sites).kind !== 'notice';
}

/**
 * The editor's `validateEmbeddable` and `onPaste`.
 *
 * The check takes every address, so the tool never shows the editor's message
 * about GitHub. The editor also asks it about pasted text, and would turn
 * every pasted web address into an embed. That one question has the answer a
 * dropped link has (`becomesEmbed`): a link to YouTube becomes a player, and
 * any other stays text.
 *
 * The editor awaits `onPaste` and asks in its next step, the first microtask
 * queued after `onPaste` returns. The second step queued here runs right
 * after that one. So nothing else is checked in between: no embed from
 * another browser, and no copy of an embed, which is drawn later.
 */
export function embedRules(
	origin: string,
	sites: readonly string[]
): {
	validateEmbeddable: (link: string) => boolean;
	onPaste: () => true;
} {
	let pasting = false;
	return {
		validateEmbeddable: (link) => !pasting || becomesEmbed(link, origin, sites),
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
