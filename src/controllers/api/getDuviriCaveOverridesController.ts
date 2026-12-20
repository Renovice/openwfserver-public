import type { RequestHandler } from "express";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import { logger } from "../../utils/logger.ts";

// Update 45: Tau compatibility handler (gated to "dev"/"test" builds at 0xEDA830).
// Client calls GET via 0x16E6E20 (0x145CD40 -> cb 0xB553A0) and parses the HTTP 200 body as JSON.
export const getDuviriCaveOverridesController: RequestHandler = async (req, res) => {
    const accountId = await getAccountIdForRequest(req);
    logger.info(`[u45-compat] GET /api/getDuviriCaveOverrides.php account=${accountId} query=${JSON.stringify(req.query)}`);
    res.json({});
};
