import type { RequestHandler } from "express";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { getInventory2 } from "../../services/inventoryService.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import type { TIndifferenceReaction } from "../../types/inventoryTypes/inventoryTypes.ts";
import { logger } from "../../utils/logger.ts";

interface IUpdateReactionRequest {
    reaction?: string | number;
}

const parseIndifferenceReaction = (value: unknown): TIndifferenceReaction | undefined => {
    if (value === "IR_LOVE" || value === 0) {
        return "IR_LOVE";
    }
    if (value === "IR_HATE" || value === 1) {
        return "IR_HATE";
    }
    return undefined;
};

// Update 45: Tau — LotusGame::IndifferenceReaction persistence.
// Client sends POST /api/updateReaction.php with {"reaction":"IR_LOVE"|"IR_HATE"}
// and parses the HTTP 200 JSON response {"reaction":"IR_LOVE"|"IR_HATE"}.
export const updateReactionController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const body = getJSONfromString<IUpdateReactionRequest>(String(req.body ?? "{}"));
    const reaction = parseIndifferenceReaction(body.reaction);
    if (!reaction) {
        logger.warn(`POST /api/updateReaction.php received invalid reaction: ${String(req.body ?? "")}`);
        res.status(400).end();
        return;
    }
    const inventory = await getInventory2(accountId, "IndifferenceReaction");
    inventory.IndifferenceReaction = reaction;
    await inventory.save();
    res.json({ reaction: inventory.IndifferenceReaction });
};
