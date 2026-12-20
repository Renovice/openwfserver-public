import type { RequestHandler } from "express";
import { getAccountForRequest, isAdministrator } from "../../services/loginService.ts";
import {
    getLastModLoadErrors,
    getServerModStatusSummaries,
    pluckAllMods,
    pluckMod,
    reloadAndReconcileServerMods,
    toggleServerMod
} from "../../services/modContentService.ts";
import { sendWsBroadcastToGame, sendWsBroadcastToWebui } from "../../services/wsService.ts";

const notifyInventoryChanged = (): void => {
    sendWsBroadcastToWebui({ update_inventory: true });
    sendWsBroadcastToGame(undefined, { sync_inventory: true });
};

export const getServerModsController: RequestHandler = async (req, res) => {
    const account = await getAccountForRequest(req);
    if (!isAdministrator(account)) {
        res.status(401).end();
        return;
    }

    const mods = await getServerModStatusSummaries();
    res.json({
        collection: "mod_inventories",
        mods,
        errors: getLastModLoadErrors()
    });
};

export const toggleServerModController: RequestHandler = async (req, res) => {
    const account = await getAccountForRequest(req);
    if (!isAdministrator(account)) {
        res.status(401).end();
        return;
    }

    const body = (req.body ?? {}) as { modId?: unknown; enabled?: unknown };
    if (typeof body.modId != "string" || typeof body.enabled != "boolean") {
        res.status(400).json({ error: "modId (string) and enabled (boolean) are required" });
        return;
    }

    try {
        const result = await toggleServerMod(body.modId, body.enabled);
        notifyInventoryChanged();
        res.json(result);
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : String(error) });
    }
};

export const pluckServerModController: RequestHandler = async (req, res) => {
    const account = await getAccountForRequest(req);
    if (!isAdministrator(account)) {
        res.status(401).end();
        return;
    }

    const body = (req.body ?? {}) as { modId?: unknown; all?: unknown; disableManifest?: unknown };
    const disableManifest = body.disableManifest !== false;

    if (body.all === true) {
        const results = await pluckAllMods({ disableManifests: disableManifest });
        notifyInventoryChanged();
        res.json({ plucked: results });
        return;
    }

    if (typeof body.modId != "string" || body.modId.trim().length == 0) {
        res.status(400).json({ error: "Provide modId (string) or all: true" });
        return;
    }

    const result = await pluckMod(body.modId.trim(), { disableManifest });
    notifyInventoryChanged();
    res.json(result);
};

export const reloadServerModsController: RequestHandler = async (req, res) => {
    const account = await getAccountForRequest(req);
    if (!isAdministrator(account)) {
        res.status(401).end();
        return;
    }

    const result = await reloadAndReconcileServerMods();
    notifyInventoryChanged();
    res.json(result);
};
