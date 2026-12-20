import { Types } from "mongoose";
import { ExportUpgrades, type IUpgrade } from "warframe-public-export-plus";
import { Inventory } from "../models/inventoryModels/inventoryModel.ts";
import { getInventory } from "./inventoryService.ts";
import {
    getRivenSpliceRecipes,
    spliceRiven,
    validateSpliceFingerprint,
    RIVEN_SPLICER,
    RIVEN_SPLICE_COST,
    type SpliceRecipe
} from "../helpers/rivenSpliceHelper.ts";
import type { IUnveiledRivenFingerprint } from "../helpers/rivenHelper.ts";

export interface IRivenSpliceTarget {
    upgradeId: Types.ObjectId;
    inventoryId: Types.ObjectId;
    meta: IUpgrade;
    fingerprint: IUnveiledRivenFingerprint;
    before: string;
    ownedSplicers: number;
}

export class RivenSpliceError extends Error {
    readonly status: 400 | 404 | 409;
    constructor(status: 400 | 404 | 409, message: string) {
        super(message);
        this.status = status;
    }
}

// Loads an owned, unveiled Riven with no pending reroll and a legal trait layout.
export const loadRivenSpliceTarget = async (accountId: string, itemId: string): Promise<IRivenSpliceTarget> => {
    if (!/^[0-9a-f]{24}$/i.test(itemId)) throw new RivenSpliceError(400, "Expected an owned Riven ItemId");
    const inventory = await getInventory(accountId, "Upgrades MiscItems");
    const upgrade = inventory.Upgrades.id(itemId);
    if (!upgrade?.UpgradeFingerprint || !Object.hasOwn(ExportUpgrades, upgrade.ItemType)) {
        throw new RivenSpliceError(404, "Riven not owned");
    }
    if (upgrade.PendingRerollFingerprint !== undefined) {
        throw new RivenSpliceError(409, "Resolve the pending reroll before splicing");
    }
    const meta = ExportUpgrades[upgrade.ItemType];
    let fingerprint: IUnveiledRivenFingerprint;
    try {
        fingerprint = JSON.parse(upgrade.UpgradeFingerprint) as IUnveiledRivenFingerprint;
        validateSpliceFingerprint(meta, fingerprint);
    } catch (error) {
        throw new RivenSpliceError(400, error instanceof Error ? error.message : "Invalid Riven");
    }
    const splicers = inventory.MiscItems.filter(item => item.ItemType === RIVEN_SPLICER);
    return {
        upgradeId: upgrade._id,
        inventoryId: inventory._id,
        meta,
        fingerprint,
        before: upgrade.UpgradeFingerprint,
        ownedSplicers: splicers.length === 1 ? splicers[0].ItemCount : 0
    };
};

// The recipe whose two ingredients are exactly this pair, in either order. Every pair has one result per Riven class.
export const findSpliceRecipeForPair = (
    meta: IUpgrade,
    firstTag: string,
    secondTag: string
): SpliceRecipe | undefined =>
    getRivenSpliceRecipes(meta).find(
        r =>
            (r.primaryIngredient === firstTag && r.secondaryIngredient === secondTag) ||
            (r.primaryIngredient === secondTag && r.secondaryIngredient === firstTag)
    );

// Splices and charges one Riven Splicer in a single conditional document update: concurrent or replayed requests
// cannot spend a second Splicer or overwrite a newer fingerprint or pending reroll. Returns the new fingerprint.
export const commitRivenSplice = async (
    accountId: string,
    target: IRivenSpliceTarget,
    recipeId: string
): Promise<string> => {
    if (!Number.isInteger(target.ownedSplicers) || target.ownedSplicers < RIVEN_SPLICE_COST) {
        throw new RivenSpliceError(409, "Insufficient Riven Splicers");
    }
    let next: IUnveiledRivenFingerprint;
    try {
        next = spliceRiven(target.meta, target.fingerprint, recipeId);
    } catch (error) {
        throw new RivenSpliceError(400, error instanceof Error ? error.message : "Invalid splice");
    }
    const after = JSON.stringify(next);
    const result = await Inventory.updateOne(
        {
            _id: target.inventoryId,
            accountOwnerId: new Types.ObjectId(accountId),
            Upgrades: {
                $elemMatch: {
                    _id: target.upgradeId,
                    UpgradeFingerprint: target.before,
                    PendingRerollFingerprint: { $exists: false }
                }
            },
            MiscItems: { $elemMatch: { ItemType: RIVEN_SPLICER, ItemCount: { $gte: RIVEN_SPLICE_COST } } }
        },
        {
            $set: { "Upgrades.$[riven].UpgradeFingerprint": after },
            $inc: { "MiscItems.$[splicer].ItemCount": -RIVEN_SPLICE_COST }
        },
        { arrayFilters: [{ "riven._id": target.upgradeId }, { "splicer.ItemType": RIVEN_SPLICER }] }
    );
    if (result.modifiedCount !== 1) throw new RivenSpliceError(409, "Inventory changed; no splice was applied");
    return after;
};
