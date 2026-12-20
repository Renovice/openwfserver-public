import { ExportSyndicates, type ISyndicate } from "warframe-public-export-plus";
import { config } from "../services/configService.ts";
import type { TInventoryDatabaseDocument } from "../models/inventoryModels/inventoryModel.ts";
import type { TPrivateServerTuning } from "../services/privateServerTuningService.ts";
import { getSyndicate } from "../services/itemDataService.ts";

export interface IStandardRankCurve {
    R0: number;
    R1: number;
    R2: number;
    R3: number;
    R4: number;
    R5: number;
}

export interface IPlagueStarRankCurve {
    R0: number;
    R1: number;
    R2: number;
    R3: number;
}

export const VANILLA_STANDARD_CURVE: Readonly<IStandardRankCurve> = {
    R0: 5000,
    R1: 22000,
    R2: 44000,
    R3: 70000,
    R4: 99000,
    R5: 132000
};

export const VANILLA_PLAGUE_STAR_CURVE: Readonly<IPlagueStarRankCurve> = {
    R0: 1000,
    R1: 2000,
    R2: 3000,
    R3: 494000
};

export const VANILLA_SIMARIS_MAX_STANDING = 125000;

const positiveIntOr = (value: number | undefined, fallback: number): number => {
    if (typeof value === "number" && Number.isFinite(value)) {
        const rounded = Math.trunc(value);
        if (rounded > 0) {
            return rounded;
        }
    }
    return fallback;
};

export const getConfiguredStandardCurve = (): { enabled: boolean; curve: IStandardRankCurve } => {
    const raw = config.serversideQualityOfLife?.syndicateRankCurve;
    const enabled = Boolean(raw?.enabled);
    return {
        enabled,
        curve: {
            R0: positiveIntOr(raw?.R0, VANILLA_STANDARD_CURVE.R0),
            R1: positiveIntOr(raw?.R1, VANILLA_STANDARD_CURVE.R1),
            R2: positiveIntOr(raw?.R2, VANILLA_STANDARD_CURVE.R2),
            R3: positiveIntOr(raw?.R3, VANILLA_STANDARD_CURVE.R3),
            R4: positiveIntOr(raw?.R4, VANILLA_STANDARD_CURVE.R4),
            R5: positiveIntOr(raw?.R5, VANILLA_STANDARD_CURVE.R5)
        }
    };
};

export const getConfiguredSpecialCurve = (): {
    enabled: boolean;
    plagueStar: IPlagueStarRankCurve;
    simarisMax: number;
} => {
    const raw = config.serversideQualityOfLife?.specialSyndicateRankCurve;
    const enabled = Boolean(raw?.enabled);
    return {
        enabled,
        plagueStar: {
            R0: positiveIntOr(raw?.plagueStar?.R0, VANILLA_PLAGUE_STAR_CURVE.R0),
            R1: positiveIntOr(raw?.plagueStar?.R1, VANILLA_PLAGUE_STAR_CURVE.R1),
            R2: positiveIntOr(raw?.plagueStar?.R2, VANILLA_PLAGUE_STAR_CURVE.R2),
            R3: positiveIntOr(raw?.plagueStar?.R3, VANILLA_PLAGUE_STAR_CURVE.R3)
        },
        simarisMax: positiveIntOr(raw?.simaris?.maxStanding, VANILLA_SIMARIS_MAX_STANDING)
    };
};

export const isNoSyndicateRivalLossEnabled = (): boolean => {
    return Boolean(config.serversideQualityOfLife?.noSyndicateRivalLoss);
};

export const getVanillaDailyStandingCap = (playerLevel: number): number => {
    return 16000 + playerLevel * 500;
};

export const getConfiguredCustomDailyStandingCap = (
    tuning?: TPrivateServerTuning
): { enabled: boolean; cap: number } => {
    const raw = tuning?.customDailyStandingLimit ?? config.privateServerTuning?.customDailyStandingLimit;
    const enabled = Boolean(raw?.enabled) && (tuning !== undefined || Boolean(config.privateServerTuning?.enabled));
    const cap = positiveIntOr(raw?.cap, 100000);
    return { enabled, cap };
};

export const getActiveDailyStandingCap = (playerLevel: number, tuning?: TPrivateServerTuning): number => {
    const custom = getConfiguredCustomDailyStandingCap(tuning);
    return custom.enabled ? custom.cap : getVanillaDailyStandingCap(playerLevel);
};

const isSimarisSyndicate = (syndicate: ISyndicate): boolean => {
    return !syndicate.titles && syndicate.uniqueName == "/Lotus/Syndicates/LibrarySyndicate";
};

const isPlagueStarSyndicate = (syndicate: ISyndicate): boolean => {
    return syndicate.uniqueName == "/Lotus/Syndicates/EventSyndicate";
};

const isStandardCurveSyndicate = (syndicate: ISyndicate): boolean => {
    if (!syndicate.titles || syndicate.dailyChallenges || isPlagueStarSyndicate(syndicate)) {
        return false;
    }
    const positiveTitles = syndicate.titles.filter(x => x.level > 0);
    if (positiveTitles.length == 0) {
        return false;
    }
    // Exclude 1-point progression tracks like Kahl / Nightcap Journal
    return positiveTitles.every(x => x.maxStanding - x.minStanding > 1);
};

const computeCumulativeSpanBounds = (
    spans: number[],
    title: number,
    hasNegativeRanks: boolean
): { min: number; max: number } => {
    const r0 = spans[0] ?? 5000;
    if (title == 0) {
        return { min: hasNegativeRanks ? -r0 : 0, max: r0 };
    }
    if (title > 0) {
        let min = r0;
        for (let lvl = 1; lvl < title; lvl++) {
            min += spans[lvl] ?? spans[spans.length - 1] ?? 0;
        }
        const span = spans[title] ?? spans[spans.length - 1] ?? 0;
        return { min, max: min + span };
    }
    // Negative titles (-1, -2): mirror r0, r1, r2 downward so Title 0 is centered around 0
    let max = -r0;
    const negDepth = -title; // 1 for -1, 2 for -2
    for (let d = 1; d < negDepth; d++) {
        max -= spans[d] ?? spans[spans.length - 1] ?? 0;
    }
    const span = spans[negDepth] ?? spans[spans.length - 1] ?? 0;
    return { min: max - span, max };
};

export const getVanillaMinStanding = (syndicate: ISyndicate, title: number): number => {
    if (!syndicate.titles) {
        return 0;
    }
    if (title == 0) {
        return syndicate.titles.find(x => x.level == -1)?.maxStanding ?? 0;
    }
    return syndicate.titles.find(x => x.level == title)!.minStanding;
};

export const getVanillaMaxStanding = (syndicate: ISyndicate, title: number): number => {
    if (!syndicate.titles) {
        return VANILLA_SIMARIS_MAX_STANDING;
    }
    if (title == 0) {
        return syndicate.titles.find(x => x.level == 1)!.minStanding;
    }
    return syndicate.titles.find(x => x.level == title)!.maxStanding;
};

export const getVanillaTitleBounds = (
    syndicate: ISyndicate,
    title: number
): { min: number; max: number; base: number } | undefined => {
    if (syndicate.titles && !syndicate.titles.some(x => x.level == (title == 0 ? 1 : title))) {
        return undefined;
    }
    const min = getVanillaMinStanding(syndicate, title);
    const max = getVanillaMaxStanding(syndicate, title);
    return { min, max, base: title > 0 ? min : title < 0 ? max : 0 };
};

const getCustomBoundsForTitle = (
    syndicate: ISyndicate,
    title: number
): { min: number; max: number } | undefined => {
    if (isSimarisSyndicate(syndicate)) {
        const special = getConfiguredSpecialCurve();
        return special.enabled ? { min: 0, max: special.simarisMax } : undefined;
    }
    if (isPlagueStarSyndicate(syndicate)) {
        const special = getConfiguredSpecialCurve();
        if (!special.enabled) {
            return undefined;
        }
        const ps = special.plagueStar;
        return computeCumulativeSpanBounds([ps.R0, ps.R1, ps.R2, ps.R3], title, false);
    }
    if (isStandardCurveSyndicate(syndicate)) {
        const standard = getConfiguredStandardCurve();
        if (!standard.enabled) {
            return undefined;
        }
        const c = standard.curve;
        const hasNegativeRanks = syndicate.titles!.some(x => x.level < 0);
        return computeCumulativeSpanBounds([c.R0, c.R1, c.R2, c.R3, c.R4, c.R5], title, hasNegativeRanks);
    }
    return undefined;
};

export const getMaxStanding = (syndicate: ISyndicate, title: number): number => {
    const custom = getCustomBoundsForTitle(syndicate, title);
    if (custom) {
        return custom.max;
    }
    return getVanillaMaxStanding(syndicate, title);
};

export const getMinStanding = (syndicate: ISyndicate, title: number): number => {
    const custom = getCustomBoundsForTitle(syndicate, title);
    if (custom) {
        return custom.min;
    }
    return getVanillaMinStanding(syndicate, title);
};

export const getMinPossibleStanding = (syndicate: ISyndicate): number => {
    if (!syndicate.titles) {
        return 0;
    }
    const lowestLevel = Math.min(...syndicate.titles.map(x => x.level));
    if (lowestLevel >= 0) {
        return 0;
    }
    return getMinStanding(syndicate, lowestLevel);
};

export const getTitleBounds = (
    syndicate: ISyndicate,
    title: number
): { min: number; max: number; base: number } | undefined => {
    if (syndicate.titles && !syndicate.titles.some(x => x.level == (title == 0 ? 1 : title))) {
        return undefined;
    }
    const min = getMinStanding(syndicate, title);
    const max = getMaxStanding(syndicate, title);
    return { min, max, base: title > 0 ? min : title < 0 ? max : 0 };
};

export const recordSyndicateCurveBase = (
    inventory: TInventoryDatabaseDocument,
    tag: string,
    syndicate: ISyndicate,
    title: number
): void => {
    if (!isStandardCurveSyndicate(syndicate) && !isPlagueStarSyndicate(syndicate) && !isSimarisSyndicate(syndicate)) {
        return;
    }
    const bounds = getTitleBounds(syndicate, title);
    if (!bounds) {
        return;
    }
    const bases = { ...(inventory.syndicateCurveBases ?? {}) };
    bases[tag] = { title, base: bounds.base };
    inventory.syndicateCurveBases = bases;
    inventory.markModified("syndicateCurveBases");
};

/**
 * Lossless save-file protection: when a rank curve changes in config.json, shifts each affiliation's
 * cumulative Standing onto the new rank floor while keeping its exact Rank (Title) and spendable
 * standing intact (including over-cap overflow if a cap was lowered).
 */
export const reconcileInventorySyndicateCurves = async (
    inventory: TInventoryDatabaseDocument,
    buildVersion: number
): Promise<boolean> => {
    let changed = false;
    const bases = { ...(inventory.syndicateCurveBases ?? {}) };
    let basesChanged = false;

    for (const affiliation of inventory.Affiliations) {
        const syndicate =
            (await getSyndicate(affiliation.Tag, buildVersion)) ??
            (ExportSyndicates as Record<string, ISyndicate | undefined>)[affiliation.Tag];
        if (
            !syndicate ||
            (!isStandardCurveSyndicate(syndicate) && !isPlagueStarSyndicate(syndicate) && !isSimarisSyndicate(syndicate))
        ) {
            continue;
        }
        const title = affiliation.Title ?? 0;
        const currentBounds = getTitleBounds(syndicate, title);
        if (!currentBounds) {
            continue;
        }
        const stored = bases[affiliation.Tag];
        let prevBase: number;
        if (stored && stored.title == title && Number.isFinite(stored.base)) {
            prevBase = stored.base;
        } else {
            const vanillaBounds = getVanillaTitleBounds(syndicate, title);
            prevBase = vanillaBounds ? vanillaBounds.base : currentBounds.base;
        }

        if (prevBase !== currentBounds.base) {
            const spendable = affiliation.Standing - prevBase;
            affiliation.Standing = currentBounds.base + spendable;
            changed = true;
        }

        if (!stored || stored.title !== title || stored.base !== currentBounds.base) {
            bases[affiliation.Tag] = { title, base: currentBounds.base };
            basesChanged = true;
        }
    }

    if (basesChanged) {
        inventory.syndicateCurveBases = bases;
        inventory.markModified("syndicateCurveBases");
        changed = true;
    }
    return changed;
};

export interface ISyndicateConfigPayload {
    dailyUnlimited: boolean;
    dailyCapEnabled: boolean;
    dailyCap: number;
    noRivalLoss: boolean;
    curveEnabled: boolean;
    r0: number;
    r1: number;
    r2: number;
    r3: number;
    r4: number;
    r5: number;
    specialEnabled: boolean;
    plagueStarR0: number;
    plagueStarR1: number;
    plagueStarR2: number;
    plagueStarR3: number;
    simarisMax: number;
}

export const getSyndicateConfigPayload = (): ISyndicateConfigPayload => {
    const tuningEnabled = Boolean(config.privateServerTuning?.enabled);
    const dailyUnlimited = tuningEnabled && Boolean(config.privateServerTuning?.noDailyStandingLimits);
    const customDaily = getConfiguredCustomDailyStandingCap(tuningEnabled ? config.privateServerTuning : undefined);
    const standard = getConfiguredStandardCurve();
    const special = getConfiguredSpecialCurve();

    return {
        dailyUnlimited,
        dailyCapEnabled: !dailyUnlimited && customDaily.enabled,
        dailyCap: customDaily.cap,
        noRivalLoss: isNoSyndicateRivalLossEnabled(),
        curveEnabled: standard.enabled,
        r0: standard.curve.R0,
        r1: standard.curve.R1,
        r2: standard.curve.R2,
        r3: standard.curve.R3,
        r4: standard.curve.R4,
        r5: standard.curve.R5,
        specialEnabled: special.enabled,
        plagueStarR0: special.plagueStar.R0,
        plagueStarR1: special.plagueStar.R1,
        plagueStarR2: special.plagueStar.R2,
        plagueStarR3: special.plagueStar.R3,
        simarisMax: special.simarisMax
    };
};
