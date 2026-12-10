/**
 * Who can see which players, and telling them when that changes.
 *
 * "Nearby" reuses the column subscriptions: you see a player when their
 * camera is in a column you're subscribed to. That's the area you have
 * loaded anyway, so no separate distance setting is needed.
 *
 * For every player we remember who has been told about them ("watchers").
 * Each event compares who *should* see the player with who already does:
 *   newly in view    -> player:join (with the current pose)
 *   still in view    -> player:pose
 *   no longer in view -> player:leave
 *
 * Events: a player moves (pose), someone subscribes to / unsubscribes from a
 * column, and someone disconnects. Generic over the member type so it can be
 * tested without real sessions.
 */
import { columnKey, voxelToColumn } from "@/shared/chunks";
import type { Pose, ServerMessage } from "@/shared/protocol";
import type { Rooms } from "./rooms";

interface Player<M> {
  id: number;
  username: string;
  pose: Pose;
  /** Column key of the player's camera. */
  column: string;
  /** Members that were sent player:join for this player (and no leave since). */
  watchers: Set<M>;
}

export type Send<M> = (to: M, data: string) => void;

/** The column a pose is in. */
export function poseColumn(pose: Pose): string {
  return columnKey(voxelToColumn({ x: Math.floor(pose.position.x), z: Math.floor(pose.position.z) }));
}

export class Presence<M> {
  readonly #players = new Map<M, Player<M>>();
  /** Column key -> players whose camera is in it. */
  readonly #byColumn = new Map<string, Set<M>>();
  /** Member -> players it is watching (reverse of `watchers`). */
  readonly #watching = new Map<M, Set<M>>();

  constructor(
    private readonly rooms: Rooms<M>,
    private readonly send: Send<M>,
  ) {}

  /** Number of players with a known position (for tests and stats). */
  get playerCount() {
    return this.#players.size;
  }

  /** A player sent a new pose. */
  move(member: M, who: { id: number; username: string }, pose: Pose) {
    let player = this.#players.get(member);
    const column = poseColumn(pose);
    if (!player) {
      player = { ...who, pose, column, watchers: new Set() };
      this.#players.set(member, player);
      this.#index(member, column);
    } else {
      player.pose = pose;
      if (player.column !== column) {
        this.#unindex(member, player.column);
        player.column = column;
        this.#index(member, column);
      }
    }

    const shouldWatch = new Set(this.rooms.members(column));
    shouldWatch.delete(member); // you don't watch yourself

    for (const watcher of player.watchers) {
      if (!shouldWatch.has(watcher)) this.#leave(watcher, member, player);
    }
    const poseData = JSON.stringify({ type: "player:pose", id: player.id, pose } satisfies ServerMessage);
    for (const watcher of shouldWatch) {
      if (player.watchers.has(watcher)) this.send(watcher, poseData);
      else this.#join(watcher, member, player);
    }
  }

  /** `member` just subscribed to a column: show it the players already there. */
  subscribed(member: M, column: string) {
    for (const other of this.#byColumn.get(column) ?? []) {
      const player = this.#players.get(other)!;
      if (other !== member && !player.watchers.has(member)) this.#join(member, other, player);
    }
  }

  /** `member` unsubscribed from a column: hide the players that are in it. */
  unsubscribed(member: M, column: string) {
    for (const other of this.#byColumn.get(column) ?? []) {
      const player = this.#players.get(other)!;
      if (player.watchers.has(member)) this.#leave(member, other, player);
    }
  }

  /** `member` disconnected: it leaves everyone's view and stops watching. */
  remove(member: M) {
    const player = this.#players.get(member);
    if (player) {
      for (const watcher of [...player.watchers]) this.#leave(watcher, member, player);
      this.#unindex(member, player.column);
      this.#players.delete(member);
    }
    for (const other of this.#watching.get(member) ?? []) this.#players.get(other)?.watchers.delete(member);
    this.#watching.delete(member);
  }

  // --- internals ----------------------------------------------------------------

  #join(watcher: M, member: M, player: Player<M>) {
    player.watchers.add(watcher);
    let set = this.#watching.get(watcher);
    if (!set) this.#watching.set(watcher, (set = new Set()));
    set.add(member);
    const message: ServerMessage = { type: "player:join", id: player.id, username: player.username, pose: player.pose };
    this.send(watcher, JSON.stringify(message));
  }

  #leave(watcher: M, member: M, player: Player<M>) {
    player.watchers.delete(watcher);
    const set = this.#watching.get(watcher);
    set?.delete(member);
    if (set?.size === 0) this.#watching.delete(watcher);
    const message: ServerMessage = { type: "player:leave", id: player.id };
    this.send(watcher, JSON.stringify(message));
  }

  #index(member: M, column: string) {
    let set = this.#byColumn.get(column);
    if (!set) this.#byColumn.set(column, (set = new Set()));
    set.add(member);
  }

  #unindex(member: M, column: string) {
    const set = this.#byColumn.get(column);
    set?.delete(member);
    if (set?.size === 0) this.#byColumn.delete(column);
  }
}
