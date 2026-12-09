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
 * The segl bar. It sits above the canvas, outside it. It holds the slot
 * buttons, the shared title (S-003), and who is on the slot (S-010). It holds
 * the state of the connection (S-013), the slot's history (S-005), and JSON
 * import (S-011). It holds this browser's display name (S-009), and a notice
 * of where it stands with the edit gate (S-016). A browser that may not edit
 * gets the way to the access page (S-008). On slot 9, Diagram mode, it shows
 * the pen beside History, in place of Import (D2-039), and whom this browser
 * follows (T18). On every slot it says for a few seconds why a follow did not
 * start. It also says that segl was updated while the page was open, with a
 * button that reloads it (T19). After the name, a menu button opens About,
 * which names segl's version.
 */
import { useRef } from 'react';
import { Link, NavLink } from 'react-router';
import type { Participant } from '../collab/protocol.ts';
import type { CameFrom } from '../access.ts';
import type { ConnectionStatus } from '../collab/session.ts';
import type { RevisionInfo } from '../history.ts';
import { SLOT_NUMBERS } from '../slots.ts';
import './bar.css';
import { useFitBar } from './fitBar.ts';
import { HistoryControl } from './HistoryControl.tsx';
import { ImportControl } from './ImportControl.tsx';
import { MenuControl } from './MenuControl.tsx';
import { NameControl } from './NameControl.tsx';
import { PenControl } from './PenControl.tsx';
import { ENTER_CODE, offersAccess, sharedNotice, type Editing } from './notice.ts';
import { FollowingControl, PresenceControl } from './PresenceControl.tsx';
import { CANNOT_FOLLOW, UNNAMED } from './presence.ts';
import { statusLabel } from './status.ts';
import { TitleControl } from './TitleControl.tsx';
import { isUpdated, RELOAD, UPDATED } from './update.ts';

export interface SeglBarProps {
	slot: number;
	/** Titles by slot number. Empty until the slot list has loaded. */
	titles: ReadonlyMap<number, string>;
	/** Whether this browser may edit, and why not when it may not (S-016). */
	editing: Editing;
	/** The version this page was built with. */
	version: string;
	/** The server's version, as `welcome` said, or null when it said none. */
	serverVersion: string | null;
	/** This browser's display name, or null until the server has assigned one. */
	displayName: string | null;
	/** Store a name the person typed. Returns it as stored, or null when it is not usable. */
	onRename: (text: string) => string | null;
	/** The connection to the slot's room. */
	status: ConnectionStatus;
	/** Every connection on the slot, this one included. Empty when not live. */
	participants: readonly Participant[];
	/** This browser's own connection. */
	self: string | null;
	/** The connection whose view this browser follows, or null (T18). */
	following: string | null;
	/** Follow this connection's view, or stop: null. */
	onFollow: (connectionId: string | null) => void;
	/** The server refused a follow a moment ago. */
	followRefused: boolean;
	/** False for a browser that may look and not edit. */
	canEdit: boolean;
	/** Store a new title for this slot on the server. */
	onRetitle: (title: string) => Promise<void>;
	/** The epoch of the scene on the canvas, or null until the server has sent it. */
	epoch: number | null;
	/** Read this slot's revisions from the server, newest first. */
	onLoadHistory: (signal: AbortSignal) => Promise<RevisionInfo[]>;
	/** Put one of this slot's revisions in place of its scene, for everyone. */
	onRestore: (revision: number) => Promise<void>;
	/** The exported file that waits to be imported, or null. */
	importFile: File | null;
	/** Take a file to import, or let go of the one that waits. */
	onChooseImport: (file: File | null) => void;
	/** Put the scene of an exported file in place of this slot's, for everyone. */
	onImport: (file: File) => Promise<void>;
	/**
	 * Slot 9's pen: who holds it, by display name or null, and whether this
	 * browser does. `freed`: the server freed it from this browser for being idle.
	 */
	diagram?: {
		holder: string | null;
		mine: boolean;
		freed: boolean;
		onPen: (take: boolean) => void;
	};
}

export function SeglBar({
	slot,
	titles,
	editing,
	version,
	serverVersion,
	displayName,
	onRename,
	status,
	participants,
	self,
	following,
	onFollow,
	followRefused,
	canEdit,
	onRetitle,
	epoch,
	onLoadHistory,
	onRestore,
	importFile,
	onChooseImport,
	onImport,
	diagram
}: SeglBarProps) {
	// In the slot's room: a restore or an import reaches this canvas over the socket.
	const connected = status === 'live' || status === 'saving' || status === 'saved';
	const notice = sharedNotice(editing);
	// Where the access page sends the person back to.
	const cameFrom: CameFrom = { slot };
	const leader = participants.find((person) => person.connectionId === following);
	// Slot 9's pen is someone else's: only its holder restores.
	const penHeld = diagram !== undefined && diagram.holder !== null && !diagram.mine;
	const noticePart = useRef<HTMLParagraphElement>(null);
	useFitBar(noticePart);
	return (
		<header className="segl-bar">
			<nav className="segl-bar__slots" aria-label="Slots">
				{SLOT_NUMBERS.map((number) => {
					const title = titles.get(number) ?? `Slot ${number}`;
					return (
						<NavLink
							key={number}
							to={`/s/${number}`}
							className="segl-bar__slot"
							title={title}
							aria-label={`Slot ${number}: ${title}`}
						>
							{number}
						</NavLink>
					);
				})}
			</nav>
			{/* Keyed by the slot, so a field left open does not follow to the next one. */}
			<TitleControl
				key={slot}
				title={titles.get(slot) ?? ''}
				editable={canEdit}
				onRetitle={onRetitle}
			/>
			<PresenceControl
				key={`people-${slot}`}
				participants={participants}
				self={self}
				following={following}
				onFollow={onFollow}
			/>
			{followRefused && (
				<span className="segl-bar__refused" role="status">
					{CANNOT_FOLLOW}
				</span>
			)}
			{/* The status, and after it the room the widest of Live, Saving…, and Saved needs. */}
			<span className="segl-bar__status-room">
				<span className="segl-bar__status" data-state={status} role="status">
					{statusLabel(status)}
				</span>
			</span>
			{diagram !== undefined && (
				<PenControl
					holder={diagram.holder}
					mine={diagram.mine}
					freed={diagram.freed}
					canTake={canEdit && connected}
					onPen={diagram.onPen}
				/>
			)}
			{/* Keyed by the slot too: an open list is of the slot it was opened on. */}
			<HistoryControl
				key={`history-${slot}`}
				epoch={epoch}
				canRestore={canEdit}
				penHeld={penHeld}
				diagram={diagram !== undefined}
				connected={connected}
				onLoad={onLoadHistory}
				onRestore={onRestore}
			/>
			{diagram !== undefined && leader !== undefined && (
				<FollowingControl name={leader.displayName ?? UNNAMED} onStop={() => onFollow(null)} />
			)}
			{/* Not on slot 9 yet: an import there would replace the diagram for everyone. */}
			{diagram === undefined && (
				<ImportControl
					key={`import-${slot}`}
					file={importFile}
					onChoose={onChooseImport}
					canImport={canEdit}
					connected={connected}
					onImport={onImport}
				/>
			)}
			{/* The menu is in the name's part, so the bar never puts it on a row of its own. */}
			<div className="segl-bar__you">
				{/* The button's own label says the same to a screen reader. */}
				<span aria-hidden="true">You:</span>
				<NameControl name={displayName} onRename={onRename} />
				{/* Keyed by the slot, as History and who is here are: a move to another slot closes it. */}
				<MenuControl key={`menu-${slot}`} version={version} />
			</div>
			<p ref={noticePart} className="segl-bar__notice" role="note" data-editing={editing}>
				{notice}
				{offersAccess(editing) && (
					<>
						{' '}
						<Link className="segl-bar__access" to="/access" state={cameFrom}>
							{ENTER_CODE}
						</Link>
					</>
				)}
			</p>
			{isUpdated(serverVersion, version) && (
				<span className="segl-bar__updated" role="status">
					{UPDATED}
					<button
						type="button"
						className="segl-bar__updated-button"
						onClick={() => window.location.reload()}
					>
						{RELOAD}
					</button>
				</span>
			)}
		</header>
	);
}
