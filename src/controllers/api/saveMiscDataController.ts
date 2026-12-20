import { getAccountIdForRequest } from "../../services/loginService.ts";
import { getJSONfromString } from "../../helpers/stringHelpers.ts";
import { getInventory } from "../../services/inventoryService.ts";
import type { RequestHandler } from "express";
import type { IMiscAccountData, ITennoCon2026Cust } from "../../types/inventoryTypes/inventoryTypes.ts";

export const saveMiscDataController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    const payload = getJSONfromString<IMiscAccountData>(String(req.body));
    const inventory = await getInventory(accountId, "MiscAccountData VesselCustomization");
    if (payload.PropertyName == "TennoCon2026Cust") {
        // A pre-44.0.0 client only ever carries IsMale + pricol here; merge into any existing Customization instead
        // of replacing it outright, so a value a newer client already saved under the same account is kept.
        const { VesselBodyMale, pricol } = JSON.parse(payload.Json) as ITennoCon2026Cust;
        inventory.VesselCustomization = {
            IsMale: VesselBodyMale ?? true,
            Customization: { ...inventory.VesselCustomization?.Customization, pricol }
        };
        if (inventory.MiscAccountData) {
            inventory.MiscAccountData = inventory.MiscAccountData.filter(d => d.PropertyName != "TennoCon2026Cust");
        }
    } else {
        inventory.MiscAccountData ??= [];
        const index = inventory.MiscAccountData.findIndex(d => d.PropertyName == payload.PropertyName);
        if (index !== -1) {
            inventory.MiscAccountData[index].Json = payload.Json;
        } else {
            inventory.MiscAccountData.push(payload);
        }
    }
    await inventory.save();
    res.json({});
};
