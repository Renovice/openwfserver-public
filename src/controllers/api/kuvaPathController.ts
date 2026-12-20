import type { RequestHandler, Response } from "express";
import { Types } from "mongoose";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { toOid } from "../../helpers/inventoryHelpers.ts";
import { Inventory } from "../../models/inventoryModels/inventoryModel.ts";
import { getInventory } from "../../services/inventoryService.ts";
import {
    createKuvaKeysRewards,
    KUVA_KEY_ITEM_TYPE,
    KUVA_KEYS_MAX_OWNED,
    toKuvaKeysRewardsClient
} from "../../services/kuvaKeysService.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import type { IKuvaKeyClient, IKuvaKeysRewardsDatabase } from "../../types/inventoryTypes/inventoryTypes.ts";
import type { IInventoryChanges } from "../../types/purchaseTypes.ts";
import { logger } from "../../utils/logger.ts";

// Icebind Cryobells: POST /api/kuvaPath.php, one endpoint, the body's Mode selects the operation.
// Every success reply carries KuvaKeysRewards: the client replaces its offers with whatever the reply holds, and a
// reply without it wipes them (PROTOCOL.md section 2.1). Rejections use a non-200 status, which the client treats as
// a failure without touching its state.
export const kuvaPathController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const payload = getJSONfromString<IKuvaPathRequest>(String(req.body));
    switch (payload.Mode) {
        case "r": {
            if (payload.ItemType !== undefined && payload.ItemType !== KUVA_KEY_ITEM_TYPE) {
                logger.debug(`kuvaPath refresh asked for ${payload.ItemType}; offers are always ${KUVA_KEY_ITEM_TYPE}`);
            }
            const rewards = await ensureKuvaKeysRewards(accountId, payload.Force === true);
            res.json({ KuvaKeysRewards: toKuvaKeysRewardsClient(rewards) });
            return;
        }
        case "a": {
            const inventory = await getInventory(accountId, "KuvaKeysRewards KuvaKeys");
            const rewards = inventory.KuvaKeysRewards;
            const index = payload.Index;
            const now = Date.now();
            const rejection = !rewards
                ? "no Cryobell offers"
                : !Number.isInteger(index) || index < 0 || index >= rewards.Choices.length
                  ? "invalid index"
                  : rewards.Expiry.getTime() <= now
                    ? "offers expired"
                    : rewards.Choices[index].Claimed
                      ? "already claimed"
                      : (inventory.KuvaKeys?.length ?? 0) >= KUVA_KEYS_MAX_OWNED
                        ? "Cryobell inventory is full"
                        : undefined;
            if (rejection) {
                rejectClaim(res, index, rejection, rewards);
                return;
            }
            const choice = rewards!.Choices[index];

            // One conditional update: concurrent or repeated claims cannot claim twice or exceed the cap.
            const keyId = new Types.ObjectId();
            const updated = await Inventory.findOneAndUpdate(
                {
                    _id: inventory._id,
                    "KuvaKeysRewards.Expiry": { $gt: new Date(now) },
                    [`KuvaKeysRewards.Choices.${index}.Seed`]: choice.Seed,
                    [`KuvaKeysRewards.Choices.${index}.Claimed`]: { $ne: true },
                    [`KuvaKeys.${KUVA_KEYS_MAX_OWNED - 1}`]: { $exists: false }
                },
                {
                    $set: { [`KuvaKeysRewards.Choices.${index}.Claimed`]: true },
                    $push: { KuvaKeys: { _id: keyId, ItemType: choice.ItemType, Seed: choice.Seed } }
                },
                { returnDocument: "after", projection: "KuvaKeysRewards" }
            );
            if (!updated?.KuvaKeysRewards) {
                rejectClaim(
                    res,
                    index,
                    "concurrent claim",
                    (await getInventory(accountId, "KuvaKeysRewards")).KuvaKeysRewards
                );
                return;
            }

            const key: IKuvaKeyClient = { ItemType: choice.ItemType, ItemId: toOid(keyId), Seed: choice.Seed };
            logger.info(`kuvaPath claim ${index}: Cryobell ${keyId.toString()} seed ${choice.Seed}`);
            res.json({
                KuvaKeysRewards: toKuvaKeysRewardsClient(updated.KuvaKeysRewards),
                InventoryChanges: { KuvaKeys: [key] } satisfies IInventoryChanges
            });
            return;
        }
        case "c": {
            // Only the client's ImGui debug button sends this. KuvaKeysConsumeKeyCommand's response parser (0xfef590)
            // reads InventoryChanges only and applies it as a delta; RemovedIdItems is the shared removal list of that
            // visitor (mRemovedIdItems). A rejection is a non-200 status: the client logs it and changes nothing.
            const itemId = payload.ItemId;
            const owned =
                typeof itemId == "string" &&
                /^[0-9a-fA-F]{24}$/.test(itemId) &&
                (await Inventory.updateOne(
                    { accountOwnerId: accountId, "KuvaKeys._id": new Types.ObjectId(itemId) },
                    { $pull: { KuvaKeys: { _id: new Types.ObjectId(itemId) } } }
                ).then(result => result.modifiedCount == 1));
            if (!owned) {
                logger.warn(`kuvaPath consume rejected: Cryobell ${String(itemId)} is not owned`);
                res.status(400).json({ error: "Cryobell not owned" });
                return;
            }
            logger.info(`kuvaPath consume: Cryobell ${itemId} removed`);
            res.json({
                InventoryChanges: { RemovedIdItems: [{ ItemId: { $oid: itemId } }] } satisfies IInventoryChanges
            });
            return;
        }
        default:
            logger.debug(`data provided to ${req.path}: ${String(req.body)}`);
            throw new Error(`unexpected kuvaPath mode: ${String((payload as { Mode?: unknown }).Mode)}`);
    }
};

const rejectClaim = (
    res: Response,
    index: unknown,
    error: string,
    rewards: IKuvaKeysRewardsDatabase | undefined
): void => {
    logger.warn(`kuvaPath claim ${String(index)} rejected: ${error}`);
    res.status(400).json({ error, ...(rewards ? { KuvaKeysRewards: toKuvaKeysRewardsClient(rewards) } : {}) });
};

// Weekly offers are created only when missing or expired, in one conditional update, so a Force refresh or two
// overlapping refreshes cannot reroll offers that are still valid.
const ensureKuvaKeysRewards = async (accountId: string, force: boolean): Promise<IKuvaKeysRewardsDatabase> => {
    const now = Date.now();
    const regenerated = await Inventory.findOneAndUpdate(
        {
            accountOwnerId: accountId,
            $or: [{ KuvaKeysRewards: { $exists: false } }, { "KuvaKeysRewards.Expiry": { $lte: new Date(now) } }]
        },
        { $set: { KuvaKeysRewards: createKuvaKeysRewards(now) } },
        { returnDocument: "after", projection: "KuvaKeysRewards" }
    );
    if (regenerated?.KuvaKeysRewards) {
        logger.info(`kuvaPath: new Cryobell offers until ${regenerated.KuvaKeysRewards.Expiry.toISOString()}`);
        return regenerated.KuvaKeysRewards;
    }
    if (force) logger.info(`kuvaPath: Force refresh ignored, current offers are still valid`);
    const inventory = await getInventory(accountId, "KuvaKeysRewards");
    return inventory.KuvaKeysRewards!;
};

type IKuvaPathRequest =
    | { Mode: "r"; ItemType?: string; Force?: boolean }
    | { Mode: "a"; Index: number }
    | { Mode: "c"; ItemId: string };
