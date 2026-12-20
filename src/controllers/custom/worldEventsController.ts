import type { RequestHandler } from "express";
import { config } from "../../services/configService.ts";
import { saveConfig } from "../../services/configWriterService.ts";
import { sendWsBroadcast } from "../../services/wsService.ts";

const TOGGLEABLE_WORLD_EVENT_KEYS = [
    "plagueStarOverride",
    "naberusNightsOverride",
    "starDaysOverride",
    "dogDaysOverride",
    "xmasOverride",
    "saintPatrickOverride",
    "qtccAlerts",
    "ghoulEmergenceOverride",
    "gargoylesCry",
    "scarletSpear",
    "orphixVenom",
    "bellyOfTheBeast",
    "eightClaw",
    "operationAtramentum",
    "epochOperationTaubound",
    "baroTennoConRelay",
    "tennoLiveRelay",
    "hallowedFlame",
    "hallowedNightmares",
    "longShadow",
    "proxyRebellion",
    "snowdayShowdown",
    "breedingGrounds"
] as const;

type TWorldEventKey = (typeof TOGGLEABLE_WORLD_EVENT_KEYS)[number];

const getWorldEventsSnapshot = (): Record<TWorldEventKey, boolean> => {
    const ws = config.worldState ?? {};
    const snapshot = {} as Record<TWorldEventKey, boolean>;
    for (const key of TOGGLEABLE_WORLD_EVENT_KEYS) {
        snapshot[key] = Boolean(ws[key]);
    }
    return snapshot;
};

export const getWorldEventsController: RequestHandler = (_req, res) => {
    res.json(getWorldEventsSnapshot());
};

export const setWorldEventsController: RequestHandler = async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    config.worldState ??= {};
    let changed = false;

    for (const key of TOGGLEABLE_WORLD_EVENT_KEYS) {
        if (typeof body[key] === "boolean") {
            if (Boolean(config.worldState[key]) !== body[key]) {
                config.worldState[key] = body[key];
                changed = true;
            }
        }
    }

    if (changed) {
        await saveConfig();
        sendWsBroadcast({ sync_world_state: true });
    }

    res.json({ changed, events: getWorldEventsSnapshot() });
};
