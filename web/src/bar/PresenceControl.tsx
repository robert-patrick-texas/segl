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
 * Who is on this slot (S-010). The number is the WebSocket connections the
 * server counts on the slot, this one included, so two tabs of one browser
 * count twice. Pressing it lists their labels. Pressing another person's
 * name follows their view, and pressing it again stops (T18).
 */
import { useId, useRef, useState } from 'react';
import type { Participant } from '../collab/protocol.ts';
import { presenceLabel, UNNAMED } from './presence.ts';
import { useDismiss } from './useDismiss.ts';

export interface PresenceControlProps {
	/** Every connection on the slot, in the order they joined. Empty when not live. */
	participants: readonly Participant[];
	/** This browser's own connection, marked in the list. */
	self: string | null;
	/** The connection whose view this browser follows, or null. */
	following: string | null;
	/** Follow this connection, or stop: null. */
	onFollow: (connectionId: string | null) => void;
}

export function PresenceControl({ participants, self, following, onFollow }: PresenceControlProps) {
	const [open, setOpen] = useState(false);
	const wrapper = useRef<HTMLDivElement>(null);
	const list = useId();
	const count = participants.length;

	useDismiss(open, wrapper, () => setOpen(false));

	return (
		<div ref={wrapper} className="segl-bar__presence" data-testid="presence">
			{/* Nothing while the socket is down: this browser is not on the slot then. */}
			{count > 0 && (
				<button
					type="button"
					className="segl-bar__count"
					aria-label={`${presenceLabel(count)}. Show who`}
					aria-expanded={open}
					aria-controls={open ? list : undefined}
					title={presenceLabel(count)}
					onClick={() => setOpen((shown) => !shown)}
				>
					<span className="segl-bar__count-icon" aria-hidden="true" />
					<span data-testid="presence-count">{count}</span>
				</button>
			)}
			{open && count > 0 && (
				<ul id={list} className="segl-bar__people" aria-label="On this slot">
					{participants.map((person) => {
						const name = person.displayName ?? UNNAMED;
						const followed = person.connectionId === following;
						return (
							<li key={person.connectionId} className="segl-bar__person">
								{person.connectionId === self ? (
									<>
										<span className="segl-bar__person-name">{name}</span>
										<span className="segl-bar__person-tag">you</span>
									</>
								) : (
									<button
										type="button"
										className="segl-bar__person-button"
										aria-pressed={followed}
										title={followed ? `Stop following ${name}` : `Follow ${name}`}
										onClick={() => {
											onFollow(followed ? null : person.connectionId);
											setOpen(false);
										}}
									>
										<span className="segl-bar__person-name">{name}</span>
										{followed && <span className="segl-bar__person-tag">following</span>}
									</button>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}

export interface FollowingControlProps {
	/** The display name of the one followed. */
	name: string;
	onStop: () => void;
}

/**
 * Whom this browser follows, and the way to stop, on a diagram slot (T18).
 * drawio has no sign of its own, as the whiteboards' editor has.
 */
export function FollowingControl({ name, onStop }: FollowingControlProps) {
	return (
		<button
			type="button"
			className="segl-bar__following"
			aria-label={`Following ${name}. Stop`}
			title="Stop following"
			onClick={onStop}
		>
			<span className="segl-bar__following-name">Following {name}</span>
			<span className="segl-bar__following-stop" aria-hidden="true">
				×
			</span>
		</button>
	);
}
