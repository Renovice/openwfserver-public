import type { RequestHandler } from "express";
import { getSyndicateConfigPayload } from "../../helpers/syndicateStandingHelper.ts";

export const getSyndicateConfigController: RequestHandler = (_req, res) => {
    res.json(getSyndicateConfigPayload());
};
