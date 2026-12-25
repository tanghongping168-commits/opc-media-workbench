import type { Tx } from "./jobs";
export async function ensureVideoCategory(tx: Tx, ownerId: string, name: string) {
  const last = await tx.videoCategory.aggregate({ where: { ownerId }, _max: { position: true } });
  return tx.videoCategory.upsert({
    where: { ownerId_name: { ownerId, name } },
    create: { ownerId, name, position: (last._max.position ?? 0) + 1 }, update: {},
  });
}
