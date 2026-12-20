import type { RequestHandler } from "express";
import {
    getArsenalCosmeticsConfigPayload,
    getArsenalExcludedBasenames,
    getArsenalPlatBundleOnlyBasenames
} from "../../helpers/arsenalCosmeticsHelper.ts";

export const getArsenalCosmeticsConfigController: RequestHandler = (_req, res) => {
    res.json(getArsenalCosmeticsConfigPayload());
};

export const getArsenalCosmeticsExcludedController: RequestHandler = (_req, res) => {
    const excluded = getArsenalExcludedBasenames();
    const bundleOnly = getArsenalPlatBundleOnlyBasenames();
    res.type("text/plain").send(excluded.join("\n") + "\n---\n" + bundleOnly.join("\n"));
};
