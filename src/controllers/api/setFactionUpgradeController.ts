import type { RequestHandler } from "express";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { getInventory2 } from "../../services/inventoryService.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import type { IFactionUpgradeSelection } from "../../types/inventoryTypes/inventoryTypes.ts";
import { logger } from "../../utils/logger.ts";

interface ISetFactionUpgradeRequest {
    Factions?: IFactionUpgradeSelection[];
}

// Update 45: Tau — TauFornax faction upgrade node selection persistence.
// Client sends POST /api/setFactionUpgrade.php with {"Factions":[{"faction":"...","nodes":[{"id":"...","selection":N}]}]}
// and commits locally on HTTP 200 (0x140455780). Persisted under inventory.FactionUpgrades.
export const setFactionUpgradeController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const body = getJSONfromString<ISetFactionUpgradeRequest>(String(req.body ?? "{}"));
    if (!Array.isArray(body.Factions)) {
        logger.warn(`POST /api/setFactionUpgrade.php received invalid payload: ${String(req.body ?? "")}`);
        res.status(400).end();
        return;
    }

    const inventory = await getInventory2(accountId, "FactionUpgrades");
    const existing: IFactionUpgradeSelection[] = inventory.FactionUpgrades
        ? inventory.FactionUpgrades.map(entry => ({
              faction: entry.faction,
              nodes: entry.nodes.map(node => ({ id: node.id, selection: node.selection }))
          }))
        : [];

    for (const incoming of body.Factions) {
        if (!incoming || typeof incoming.faction !== "string" || !Array.isArray(incoming.nodes)) {
            continue;
        }
        let targetFaction = existing.find(f => f.faction === incoming.faction);
        if (!targetFaction) {
            targetFaction = { faction: incoming.faction, nodes: [] };
            existing.push(targetFaction);
        }
        for (const node of incoming.nodes) {
            if (!node || typeof node.id !== "string" || typeof node.selection !== "number") {
                continue;
            }
            const existingNode = targetFaction.nodes.find(n => n.id === node.id);
            if (existingNode) {
                existingNode.selection = node.selection;
            } else {
                targetFaction.nodes.push({ id: node.id, selection: node.selection });
            }
        }
    }

    inventory.FactionUpgrades = existing;
    await inventory.save();
    res.json({});
};
