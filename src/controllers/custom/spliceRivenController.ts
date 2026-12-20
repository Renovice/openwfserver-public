import type { RequestHandler } from "express";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import { getRivenSpliceRecipes, RIVEN_SPLICER, RIVEN_SPLICE_COST } from "../../helpers/rivenSpliceHelper.ts";
import { commitRivenSplice, loadRivenSpliceTarget, RivenSpliceError } from "../../services/rivenSpliceService.ts";

// Custom preview/commit contract (tools and tests). The game's own Riven Splicing menu uses
// /api/mergeRandomUpgrades.php; both share rivenSpliceService.
export const spliceRivenController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const request = req.body as
        | { action?: string; itemId?: string; recipeId?: string; expectedFingerprint?: string }
        | undefined;
    if (!request || !["preview", "commit"].includes(request.action ?? "") || typeof request.itemId !== "string") {
        res.status(400).json({ error: "Expected preview/commit action and owned Riven itemId" });
        return;
    }
    try {
        const target = await loadRivenSpliceTarget(accountId, request.itemId);
        if (request.action === "preview") {
            const ownedTags = new Set([...target.fingerprint.buffs, ...target.fingerprint.curses].map(s => s.Tag));
            res.json({
                itemId: request.itemId,
                expectedFingerprint: target.before,
                recipes: getRivenSpliceRecipes(target.meta).map(r => ({
                    ...r,
                    eligible: r.available && ownedTags.has(r.primaryIngredient) && ownedTags.has(r.secondaryIngredient)
                })),
                cost: { ItemType: RIVEN_SPLICER, ItemCount: RIVEN_SPLICE_COST },
                ownedSplicers: target.ownedSplicers,
                qualityPolicy: "higher-grade-of-consumed-traits",
                nativeMenuWired: true
            });
            return;
        }
        if (request.expectedFingerprint !== target.before) {
            throw new RivenSpliceError(409, "Riven changed; request a new preview");
        }
        const after = await commitRivenSplice(accountId, target, request.recipeId ?? "");
        res.json({
            itemId: request.itemId,
            UpgradeFingerprint: after,
            cost: { ItemType: RIVEN_SPLICER, ItemCount: RIVEN_SPLICE_COST }
        });
    } catch (error) {
        if (!(error instanceof RivenSpliceError)) throw error;
        res.status(error.status).json({ error: error.message });
    }
};
