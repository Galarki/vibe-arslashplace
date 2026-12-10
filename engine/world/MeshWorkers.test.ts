import { afterEach, describe, expect, it, vi } from "vitest";
import { meshChunk, PADDED_VOLUME, paddedIndex } from "./mesher";
import { WorkerMesher, type MeshRequest } from "./MeshWorkers";

/** Stand-in for a Worker: records messages, test decides when to reply. */
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  received: MeshRequest[] = [];
  terminated = false;
  postMessage(msg: MeshRequest) {
    this.received.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply(i = 0) {
    const [req] = this.received.splice(i, 1);
    this.onmessage?.({ data: { id: req.id, mesh: meshChunk(req.padded) } } as MessageEvent);
  }
  crash() {
    this.onerror?.({ message: "boom" } as ErrorEvent);
  }
}

function lone() {
  const p = new Uint8Array(PADDED_VOLUME);
  p[paddedIndex(1, 1, 1)] = 1;
  return p;
}

function pool(n: number) {
  const workers: FakeWorker[] = [];
  const mesher = new WorkerMesher(n, () => {
    const w = new FakeWorker();
    workers.push(w);
    return w as unknown as Worker;
  });
  return { mesher, workers };
}

afterEach(() => vi.restoreAllMocks());

describe("WorkerMesher", () => {
  it("spreads jobs over the least busy workers", () => {
    const { mesher, workers } = pool(2);
    void mesher.mesh(lone());
    void mesher.mesh(lone());
    void mesher.mesh(lone());
    expect(workers.map((w) => w.received.length)).toEqual([2, 1]);
    expect(mesher.busy).toBe(3);
    expect(mesher.capacity).toBe(6);
  });

  it("resolves each job with its own result, even out of order", async () => {
    const { mesher, workers } = pool(1);
    const empty = new Uint8Array(PADDED_VOLUME);
    const a = mesher.mesh(lone());
    const b = mesher.mesh(empty);
    workers[0].reply(1); // b first
    workers[0].reply(0);
    expect((await a).indices.length).toBe(36);
    expect((await b).indices.length).toBe(0);
    expect(mesher.busy).toBe(0);
  });

  it("finishes outstanding and future jobs on the main thread after a crash", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { mesher, workers } = pool(2);
    const pending = mesher.mesh(lone());
    workers[0].crash();
    expect((await pending).indices.length).toBe(36);
    expect(workers.every((w) => w.terminated)).toBe(true);
    expect((await mesher.mesh(lone())).indices.length).toBe(36);
    expect(mesher.busy).toBe(0);
  });

  it("rejects outstanding jobs on dispose and terminates workers", async () => {
    const { mesher, workers } = pool(1);
    const pending = mesher.mesh(lone());
    mesher.dispose();
    await expect(pending).rejects.toThrow("disposed");
    expect(workers[0].terminated).toBe(true);
  });
});
