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
 * The Excalidraw editor. Only the files in this folder import the upstream
 * package. The rest of the application talks to this component.
 */
import { Excalidraw, MainMenu } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type {
	AppState,
	ExcalidrawImperativeAPI,
	OnUserFollowedPayload,
	UserToFollow
} from '@excalidraw/excalidraw/types';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type DragEvent,
	type PointerEvent
} from 'react';
import type { Cursor, View } from '../collab/protocol.ts';
import type { SceneEditor } from '../collab/session.ts';
import { dropGoesTo } from '../importing.ts';
import type { LinkKind, State } from '../network/kinds.ts';
import { NetworkPanel } from '../network/NetworkPanel.tsx';
import { selectedObject, type NetworkObject } from '../network/selection.ts';
import type { Theme } from '../theme.ts';
import './canvas.css';
import { makeEditor, removeHtmlBoxes, shortenLines, watchSelection } from './editor.ts';
import { becomesEmbed, embedRules } from './embed.ts';
import { visibleArea } from './fit.ts';
import { clearHandle, publishHandle } from './handle.ts';
import { networkLibrary, renewCopies, setLinkKind, setObjectState } from './network.ts';
import { initialDataFrom } from './scene.ts';
import { webEmbedRenderer } from './WebEmbed.tsx';

export interface CanvasProps {
	/** The slot's stored scene document. Read once, when the canvas mounts. */
	document: unknown;
	/** What the editor calls a file it exports, without the extension. */
	exportName?: string;
	/**
	 * Called with a scene file that was dropped on the canvas. The editor is
	 * not given it: the page imports it, for everyone on the slot.
	 */
	onSceneFile?: (file: File) => void;
	/** True when this browser may look and not edit. */
	viewOnly?: boolean;
	/** The sites the Web Embed tool may show a page of, or none for every site (D2-043). */
	embedSites: readonly string[];
	/** The person's theme (S-026). */
	theme: Theme;
	/** Called with the theme the person picks, in the menu or with its keys. */
	onTheme: (theme: Theme) => void;
	/** Called with the editor once it is mounted, and with null when it goes. */
	onEditor?: (editor: SceneEditor | null) => void;
	/** Called when anything in the editor changed. The elements may be the same. */
	onChange?: () => void;
	/** Called as this browser's pointer moves over the canvas. */
	onCursor?: (cursor: Cursor) => void;
	/** Called with the ids of the selected elements whenever the set changed (T20). */
	onSelection?: (ids: readonly string[]) => void;
	/** Called with the area of the scene the canvas shows, whenever the editor changed (T18). */
	onView?: (view: View) => void;
	/**
	 * Called when the person ended the follow of this connection: they
	 * scrolled, zoomed, pressed the canvas, or pressed the stop in the
	 * editor's sign.
	 */
	onUnfollow?: (connectionId: string) => void;
}

type PointerUpdate = { pointer: { x: number; y: number } };

/**
 * The editor's own ways to open a scene file are off: its menu entry, and
 * Ctrl+O with it. Each would put the file in this browser's canvas alone. The
 * editor's export stays, as its menu has it (S-011, D2-031).
 */
const UI_OPTIONS = { canvasActions: { loadScene: false } };

/**
 * The editor's main menu: its own default items, in its order, without the
 * group of links to Excalidraw's GitHub, X, and Discord. Open is left out, as
 * UI_OPTIONS turns it off.
 */
const MAIN_MENU = (
	<MainMenu>
		<MainMenu.DefaultItems.SaveToActiveFile />
		<MainMenu.DefaultItems.Export />
		<MainMenu.DefaultItems.SaveAsImage />
		<MainMenu.DefaultItems.SearchMenu />
		<MainMenu.DefaultItems.Help />
		<MainMenu.DefaultItems.ClearCanvas />
		<MainMenu.Separator />
		<MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
		<MainMenu.DefaultItems.ChangeCanvasBackground />
	</MainMenu>
);

/**
 * Put the focus in the editor's Help dialog, and keep it there, so that Escape
 * closes the dialog. The editor puts it on one of the dialog's links, and
 * `canvas.css` hides those. What is left is the button that closes the dialog,
 * which the editor shows on a narrow page, or the dialog itself.
 */
function focusHelp(): void {
	const dialog = document.querySelector<HTMLElement>('.HelpDialog');
	const close = dialog?.querySelector<HTMLElement>('.Dialog__close');
	(close ?? dialog?.querySelector<HTMLElement>('.Modal__content'))?.focus();
	dialog?.addEventListener('keydown', (event) => {
		if (event.key === 'Tab') event.preventDefault();
	});
}

/** How far the editor's open panels reach in from the canvas's right edge, in pixels. */
function widthAtRight(canvas: HTMLElement | null): number {
	const editor = canvas?.querySelector('.excalidraw');
	if (!editor) return 0;
	const { right } = editor.getBoundingClientRect();
	const panels = [...editor.querySelectorAll('.sidebar, .exc-stats')];
	return right - Math.min(right, ...panels.map((each) => each.getBoundingClientRect().left));
}

/** Whether the panel would show the same thing for both. */
function sameObject(a: NetworkObject | null, b: NetworkObject | null): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

export default function Canvas({
	document,
	exportName,
	onSceneFile,
	viewOnly = false,
	embedSites,
	theme,
	onTheme,
	onEditor,
	onChange,
	onCursor,
	onSelection,
	onView,
	onUnfollow
}: CanvasProps) {
	// segl's network library, which the editor merges with the person's own.
	const initialData = useMemo(
		() => ({ ...initialDataFrom(document), libraryItems: networkLibrary() }),
		[document]
	);
	// Which web pages the editor embeds, what a pasted link becomes, and what a box shows.
	const embeds = useMemo(
		() => ({
			...embedRules(window.location.origin, embedSites),
			draw: webEmbedRenderer(embedSites)
		}),
		[embedSites]
	);
	const wrapper = useRef<HTMLDivElement>(null);
	const [picked, setPicked] = useState<NetworkObject | null>(null);
	const [atRight, setAtRight] = useState(0);
	const [help, setHelp] = useState(false);
	// The editor hands out its API from its constructor: during a render, and
	// before it has mounted or loaded the scene. In development React constructs
	// the editor twice and mounts one of the two. So the APIs are only kept
	// here, and the first change the editor reports picks the one whose editor
	// has loaded, which the one that was thrown away never does.
	const offered = useRef<ExcalidrawImperativeAPI[]>([]);
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	const keepApi = useCallback((given: ExcalidrawImperativeAPI | null) => {
		if (given !== null) offered.current.push(given);
	}, []);
	const selectionChanged = useMemo(watchSelection, []);
	const changed = useCallback(
		(elements: readonly OrderedExcalidrawElement[], appState: AppState) => {
			if (offered.current.length > 0) {
				const mounted = offered.current.find((each) => !each.getAppState().isLoading);
				if (mounted !== undefined) {
					offered.current = [];
					setApi(mounted);
				}
			}
			// Nothing else sees the box: taking it off is a change of its own, and comes here again.
			if (api !== null && removeHtmlBoxes(api, elements)) return;
			// The same for a line that is too long: it comes here again at its new length.
			if (api !== null && shortenLines(api, elements, appState)) return;
			const next = selectedObject(elements, new Set(Object.keys(appState.selectedElementIds)));
			setPicked((before) => (sameObject(before, next) ? before : next));
			const selected = selectionChanged(appState.selectedElementIds);
			if (selected !== null) onSelection?.(selected);
			// The panel moves left of the library, and of the editor's Properties, while one is open.
			const open = appState.openSidebar !== null || appState.stats.open;
			setAtRight(open ? widthAtRight(wrapper.current) : 0);
			setHelp(appState.openDialog?.name === 'help');
			onView?.(
				visibleArea({
					scrollX: appState.scrollX,
					scrollY: appState.scrollY,
					zoom: appState.zoom.value,
					width: appState.width,
					height: appState.height
				})
			);
			onChange?.();
		},
		[api, onChange, onSelection, onView, selectionChanged]
	);

	// Whom this browser follows. The page holds it and the editor shows it. The
	// editor never ends a follow itself: it says that the person looked away.
	const [following, setFollowing] = useState<UserToFollow | null>(null);
	const endFollow = useCallback(
		({ socketId }: UserToFollow) => {
			setFollowing(null);
			onUnfollow?.(socketId);
		},
		[onUnfollow]
	);
	const followAsked = useCallback(
		({ userToFollow, action }: OnUserFollowedPayload) => {
			// Only an end matters: a follow starts from segl's bar.
			if (action === 'UNFOLLOW') endFollow(userToFollow);
		},
		[endFollow]
	);
	// The editor lets a follower point with its laser. Every press ends a follow
	// here (S-021). The editor's own report of a press leaves some out, so this
	// hears each one on its way to the canvas, or to a frame's name over it.
	const pressed = useCallback(
		({ target }: PointerEvent) => {
			const onCanvas = (target as Element).closest('canvas.interactive, .frame-name') !== null;
			if (onCanvas && following !== null) endFollow(following);
		},
		[endFollow, following]
	);

	const setState = useCallback(
		(state: State) => {
			if (api !== null && picked !== null) setObjectState(api, picked.objectId, state);
		},
		[api, picked]
	);
	const setKind = useCallback(
		(kind: LinkKind) => {
			if (api !== null && picked !== null) setLinkKind(api, picked.objectId, kind);
		},
		[api, picked]
	);

	useEffect(() => {
		if (api === null) return;
		publishHandle(api);
		onEditor?.(makeEditor(api, setFollowing));
		return () => {
			clearHandle();
			onEditor?.(null);
		};
	}, [api, onEditor]);

	useEffect(() => {
		if (help) focusHelp();
	}, [help]);

	const pointerMoved = useCallback(
		({ pointer }: PointerUpdate) => onCursor?.({ x: pointer.x, y: pointer.y }),
		[onCursor]
	);

	// The menu has no choice of the computer's setting, so `system` never comes.
	const themePicked = useCallback(
		(picked: Theme | 'system') => {
			if (picked !== 'system') onTheme(picked);
		},
		[onTheme]
	);

	// On the way down to the editor, which would open a dropped scene file
	// itself, and would place an image on a viewer's canvas. For an editor, an
	// image or a library of shapes goes on to it.
	const dropped = useCallback(
		(event: DragEvent<HTMLDivElement>) => {
			const file = event.dataTransfer.files.item(0);
			const text = event.dataTransfer.getData('text/plain');
			const goesTo = dropGoesTo(file, viewOnly, text, (link) =>
				becomesEmbed(link, window.location.origin, embedSites)
			);
			if (goesTo === 'editor') return;
			event.preventDefault();
			event.stopPropagation();
			if (goesTo === 'import' && file !== null) onSceneFile?.(file);
		},
		[embedSites, onSceneFile, viewOnly]
	);

	return (
		<div
			className="segl-canvas"
			ref={wrapper}
			onDropCapture={dropped}
			onPointerDownCapture={pressed}
			style={{ '--segl-at-right': `${atRight}px` } as CSSProperties}
		>
			<Excalidraw
				initialData={initialData}
				theme={theme}
				onThemeChange={themePicked}
				onExcalidrawAPI={keepApi}
				userToFollow={following}
				onUserFollow={followAsked}
				viewportStatusFrame={
					following
						? {
								border: 'var(--color-primary)',
								label: {
									label: `Following ${following.username}`,
									onClose: () => endFollow(following)
								}
							}
						: null
				}
				name={exportName}
				UIOptions={UI_OPTIONS}
				viewModeEnabled={viewOnly}
				onChange={changed}
				onPointerUpdate={pointerMoved}
				onDuplicate={renewCopies}
				validateEmbeddable={embeds.validateEmbeddable}
				onPaste={embeds.onPaste}
				renderEmbeddable={embeds.draw}
			>
				{MAIN_MENU}
			</Excalidraw>
			{picked !== null && api !== null && !viewOnly && (
				<NetworkPanel object={picked} onState={setState} onKind={setKind} />
			)}
		</div>
	);
}
