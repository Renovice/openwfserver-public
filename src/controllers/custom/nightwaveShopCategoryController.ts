import type { RequestHandler } from "express";
import {
    getNightwaveShopCategoryState,
    setNightwaveShopCategory
} from "../../services/serversideVendorsService.ts";

export const getNightwaveShopCategoryController: RequestHandler = (_req, res) => {
    res.json(getNightwaveShopCategoryState());
};

export const setNightwaveShopCategoryController: RequestHandler = (req, res) => {
    const body = (req.body ?? {}) as { category?: string; step?: number };
    const queryCategory = typeof req.query.category === "string" ? req.query.category : undefined;
    const queryStep = typeof req.query.step === "string" ? Number(req.query.step) : undefined;

    const category = typeof body.category === "string" ? body.category : queryCategory;
    const step = typeof body.step === "number" && Number.isFinite(body.step)
        ? body.step
        : typeof queryStep === "number" && Number.isFinite(queryStep)
          ? queryStep
          : undefined;

    const result = setNightwaveShopCategory({ category, step });
    res.json(result);
};
