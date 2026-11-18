/**
 * Rooms: who is subscribed to what. A tiny version of Socket.IO's rooms.
 * Here a room is a chunk column key, and its members are client sessions.
 */
export class Rooms<Member> {
  #rooms = new Map<string, Set<Member>>();

  join(room: string, member: Member): void {
    let members = this.#rooms.get(room);
    if (!members) {
      members = new Set();
      this.#rooms.set(room, members);
    }
    members.add(member);
  }

  leave(room: string, member: Member): void {
    const members = this.#rooms.get(room);
    if (!members) return;
    members.delete(member);
    if (members.size === 0) this.#rooms.delete(room); // don't leak empty rooms
  }

  members(room: string): ReadonlySet<Member> {
    return this.#rooms.get(room) ?? new Set();
  }

  /** Number of non-empty rooms (for tests and stats). */
  get size(): number {
    return this.#rooms.size;
  }
}
