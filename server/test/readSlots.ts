import { runFullRead } from "@/server/api/readSlot";

/** Keeps `n` complete reads busy, like those of other accounts (#658), until `release()`. */
export function holdReads(n: number) {
  let end!: () => void;
  const held = new Promise<void>((resolve) => (end = resolve));
  const reads = Promise.all(Array.from({ length: n }, () => runFullRead(() => held)));
  return {
    async release() {
      end();
      await reads;
    },
  };
}

/** Whether the request is still waiting after the others had time to finish. */
export async function isWaiting(request: Promise<unknown>): Promise<boolean> {
  const later = new Promise((resolve) => setTimeout(() => resolve("waiting"), 100));
  return (await Promise.race([request, later])) === "waiting";
}
