import { describeStoreContract } from "./contract";
import { MemoryUserStore, MemoryWorldStore } from "./memory";

describeStoreContract("memory", () => ({
  users: new MemoryUserStore(),
  world: new MemoryWorldStore(),
}));
