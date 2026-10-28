import { rm } from "node:fs/promises";

const target = process.env.UAVSHIELD_DATA_DIR;
if (!target) {
  throw new Error("UAVSHIELD_DATA_DIR is required to reset end-to-end data.");
}
await rm(target, { recursive: true, force: true });
