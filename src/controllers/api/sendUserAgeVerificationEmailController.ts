import type { RequestHandler } from "express";
import { getAccountIdForRequest } from "../../services/loginService.ts";
import { logger } from "../../utils/logger.ts";

// Update 45: Tau compatibility handler (no-op on local offline server).
// Client calls POST via 0xF31680 (0x2C0800 -> cb 0x180680).
export const sendUserAgeVerificationEmailController: RequestHandler = async (req, res) => {
    const accountId = typeof req.query.accountId === "string" ? await getAccountIdForRequest(req) : "unauthenticated";
    logger.info(`[u45-compat] POST /api/sendUserAgeVerificationEmail.php account=${accountId}`);
    res.json({});
};
