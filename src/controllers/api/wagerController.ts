import type { RequestHandler } from "express";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { addMiscItem, getInventory2 } from "../../services/inventoryService.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import type { IInventoryChanges } from "../../types/purchaseTypes.ts";
import { logger } from "../../utils/logger.ts";

const TAU_CHIPS_ITEM = "/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResourceChips";

interface IWagerTierConfig {
    resource: string;
    amount: number;
    atLeast?: number;
    reward?: number;
}

// Mirrors /Lotus/Interface/Libs/WagerLib (0-indexed to match StartWager's `Index` wire field).
const WAGER_CONFIGS: Record<string, readonly IWagerTierConfig[]> = {
    TauPoker: [
        { resource: TAU_CHIPS_ITEM, amount: 10000 },
        { resource: TAU_CHIPS_ITEM, amount: 15000 },
        { resource: TAU_CHIPS_ITEM, amount: 0, reward: 50000 },
        { resource: TAU_CHIPS_ITEM, atLeast: 1, amount: 30000, reward: 0 }
    ],
    TauRoulette: [
        { resource: TAU_CHIPS_ITEM, amount: 100 },
        { resource: TAU_CHIPS_ITEM, amount: 500 },
        { resource: TAU_CHIPS_ITEM, amount: 1000 },
        { resource: TAU_CHIPS_ITEM, amount: 5000 }
    ]
};

interface IActiveWager {
    resource: string;
    stake: number;
    reward: number;
    createdAt: number;
}

interface IStartWagerRequest {
    Id?: string;
    Category?: string;
    Index?: number;
}

interface ISettleWagerRequest {
    Id?: string;
    Outcome?: string;
}

const activeWagers = new Map<string, IActiveWager>();
const MAX_ACTIVE_WAGERS = 2048;

const computePayout = (wager: IActiveWager, outcome: string): number => {
    switch (outcome) {
        case "LOSS":
            return 0;
        case "TIE":
            return wager.stake;
        case "WIN":
            return wager.reward > 0 ? wager.stake + wager.reward : wager.stake * 2;
        case "WIN_X1":
            return wager.stake * 2;
        case "WIN_X2":
            return wager.stake * 3;
        case "WIN_X3":
            return wager.stake * 4;
        case "WIN_X1_TIMES_2":
            return wager.stake * 4;
        case "WIN_X2_TIMES_2":
            return wager.stake * 6;
        case "WIN_X3_TIMES_2":
            return wager.stake * 8;
        default:
            return wager.stake;
    }
};

// Update 45: Tau — Portau minigame wagering (TauPoker / TauRoulette).
// StartWager (0x1409cafe0 -> cb 0x14153cdb0): POST /api/wager.php?...&mode=start {"Id","Category","Index"} -> {"InventoryChanges"}
// SettleWager (0x1406ee5e0 -> cb 0x140e5a5f0): POST /api/wager.php?...&mode=settle {"Id","Outcome"} -> {"InventoryChanges"}
export const wagerController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const mode = String(req.query.mode ?? "");

    if (mode === "start") {
        const body = getJSONfromString<IStartWagerRequest>(String(req.body ?? "{}"));
        const id = typeof body.Id === "string" ? body.Id : "";
        const category = typeof body.Category === "string" ? body.Category : "";
        const index = typeof body.Index === "number" ? body.Index : -1;
        const tiers = WAGER_CONFIGS[category];
        const tier = tiers && index >= 0 && index < tiers.length ? tiers[index] : undefined;
        if (!id || !tier) {
            logger.warn(`POST /api/wager.php?mode=start invalid payload: ${String(req.body ?? "")}`);
            res.status(400).end();
            return;
        }

        const inventory = await getInventory2(accountId, "MiscItems");
        const balance = inventory.MiscItems.find(m => m.ItemType === tier.resource)?.ItemCount ?? 0;
        const minRequired = tier.atLeast !== undefined ? Math.max(0, Math.min(tier.atLeast, tier.amount)) : tier.amount;
        if (balance < minRequired) {
            res.status(400).end();
            return;
        }
        const stake = tier.atLeast !== undefined ? Math.min(tier.amount, balance) : tier.amount;
        const inventoryChanges: IInventoryChanges = {};
        if (stake > 0) {
            addMiscItem(inventory, tier.resource, -stake, inventoryChanges);
            await inventory.save();
        }

        if (activeWagers.size >= MAX_ACTIVE_WAGERS) {
            const oldestKey = activeWagers.keys().next().value;
            if (oldestKey !== undefined) activeWagers.delete(oldestKey);
        }
        activeWagers.set(`${accountId}:${id}`, {
            resource: tier.resource,
            stake,
            reward: tier.reward ?? 0,
            createdAt: Date.now()
        });
        res.json({ InventoryChanges: inventoryChanges });
        return;
    }

    if (mode === "settle") {
        const body = getJSONfromString<ISettleWagerRequest>(String(req.body ?? "{}"));
        const id = typeof body.Id === "string" ? body.Id : "";
        const outcome = typeof body.Outcome === "string" ? body.Outcome : "";
        const key = `${accountId}:${id}`;
        const wager = activeWagers.get(key);
        const inventoryChanges: IInventoryChanges = {};
        if (wager) {
            activeWagers.delete(key);
            const payout = computePayout(wager, outcome);
            if (payout > 0) {
                const inventory = await getInventory2(accountId, "MiscItems");
                addMiscItem(inventory, wager.resource, payout, inventoryChanges);
                await inventory.save();
            }
        }
        res.json({ InventoryChanges: inventoryChanges });
        return;
    }

    logger.warn(`POST /api/wager.php unexpected mode=${mode} body=${String(req.body ?? "")}`);
    res.status(400).end();
};
