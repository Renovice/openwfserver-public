import type { RequestHandler } from "express";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import { RIVEN_SPLICER, RIVEN_SPLICE_COST } from "../../helpers/rivenSpliceHelper.ts";
import {
    commitRivenSplice,
    findSpliceRecipeForPair,
    loadRivenSpliceTarget,
    RivenSpliceError
} from "../../services/rivenSpliceService.ts";
import { logger } from "../../utils/logger.ts";

// Riven Splicing, native 44.1 menu (Lotus/Interface/RivenEvolution ConfirmEvolveMod). Live request 2026-10-08:
// POST /api/mergeRandomUpgrades.php {"ItemId":"<24 hex>","FirstTag":"WeaponToxinDamageMod","SecondTag":"WeaponFireDamageMod"}.
// The menu's OnEvolveMod handler JSON-decodes the reply and stores .NewFingerprint as the Riven's fingerprint string.
// The client's native reply parser (44.1.1 0xd591da) reads only NewFingerprint and MiscItemCosts: the spent Splicer is
// reported as a positive MiscItemCosts row (like focus.php ConvertShard), which the client subtracts at once.
// A non-200 status is a failure for the client; nothing is changed then.
export const mergeRandomUpgradesController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const request = getJSONfromString<IMergeRandomUpgradesRequest>(String(req.body));
    try {
        if (
            typeof request.ItemId != "string" ||
            typeof request.FirstTag != "string" ||
            typeof request.SecondTag != "string"
        ) {
            throw new RivenSpliceError(400, "Expected ItemId, FirstTag and SecondTag");
        }
        const target = await loadRivenSpliceTarget(accountId, request.ItemId);
        const recipe = findSpliceRecipeForPair(target.meta, request.FirstTag, request.SecondTag);
        if (!recipe) throw new RivenSpliceError(400, `No splice for ${request.FirstTag} + ${request.SecondTag}`);
        const newFingerprint = await commitRivenSplice(accountId, target, recipe.id);
        logger.info(`Riven splice ${request.ItemId}: ${recipe.id}`);
        res.json({
            NewFingerprint: newFingerprint,
            MiscItemCosts: [{ ItemType: RIVEN_SPLICER, ItemCount: RIVEN_SPLICE_COST }]
        });
    } catch (error) {
        if (!(error instanceof RivenSpliceError)) throw error;
        logger.warn(`Riven splice ${String(request.ItemId)} rejected: ${error.message}`);
        res.status(error.status).json({ error: error.message });
    }
};

interface IMergeRandomUpgradesRequest {
    ItemId: string;
    FirstTag: string;
    SecondTag: string;
}
