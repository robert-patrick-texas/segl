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
 * The box of a web embed, as segl draws it (D2-042). The editor calls what
 * this makes for each embed on the canvas, and draws its own frame for a null.
 */
import type { ReactElement } from 'react';
import { embedShows, type EmbedShows, type Theme } from './embed.ts';

/**
 * What a page may do in segl's frame. `allow-same-origin` lets it use its own
 * storage, cookies, and server: the editor gives that only to some of its own
 * sites. The rest is as in the editor's frame, and still keeps a page from
 * moving segl's page to another address. Unlike the editor's, segl's frame
 * lets the page scroll, and leaves what the site is told of segl's address to
 * the `Referrer-Policy` of segl's page.
 */
const SANDBOX =
	'allow-same-origin allow-scripts allow-forms allow-popups ' +
	'allow-popups-to-escape-sandbox allow-presentation allow-downloads';

/** Return the editor's `renderEmbeddable`. `sites` is the site's list (D2-043). */
export function webEmbedRenderer(sites: readonly string[]) {
	return (element: { link: string | null }, { theme }: { theme: Theme }) =>
		drawWebEmbed(embedShows(element.link, window.location.origin, theme, sites));
}

function drawWebEmbed(shows: EmbedShows): ReactElement | null {
	if (shows.kind === 'editor') return null;
	if (shows.kind === 'notice') return <p className="segl-embed-notice">{shows.text}</p>;
	return (
		<iframe
			// A frame of its own, and never the editor's with a new address.
			key="segl"
			className="excalidraw__embeddable segl-embed-page"
			src={shows.url}
			title="Web page"
			allow="autoplay; clipboard-write; encrypted-media; picture-in-picture"
			allowFullScreen
			sandbox={SANDBOX}
		/>
	);
}
