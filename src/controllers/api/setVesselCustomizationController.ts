import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { getInventory } from "../../services/inventoryService.ts";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import type { RequestHandler } from "express";

export const setVesselCustomizationController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const upload = getJSONfromString<{ IsMale?: unknown; Customization?: unknown }>(String(req.body));
    const { IsMale, Customization } = upload;
    if (
        typeof IsMale != "boolean" ||
        typeof Customization != "object" ||
        Customization === null ||
        Array.isArray(Customization)
    ) {
        res.status(400).json({ error: "expected { IsMale: boolean, Customization: object }" });
        return;
    }
    const inventory = await getInventory(accountId, "VesselCustomization");
    inventory.VesselCustomization = { IsMale, Customization: Customization as Record<string, unknown> };
    await inventory.save();
    res.end();
};
