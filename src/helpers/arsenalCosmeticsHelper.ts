import { ExportBundles, ExportCustoms, ExportFlavour, ExportWarframes } from "warframe-public-export-plus";
import { config } from "../services/configService.ts";

export interface IArsenalFallbackPrices {
    primeOperatorSuit: number;
    primeSyandanaOrEphemera: number;
    primeArmorOrAccessory: number;
    primeSigilOrGlyph: number;
    heirloomSkin: number;
    heirloomSigna: number;
    warframeSkin: number;
    syandanaOrEphemera: number;
    tennogen: number;
    helmet: number;
    weaponSkin: number;
    operatorSuit: number;
    shipSkin: number;
    armor: number;
    animationOrEmote: number;
    colorPalette: number;
    sigilGlyphEmblem: number;
}

export const DEFAULT_ARSENAL_FALLBACK_PRICES: Readonly<IArsenalFallbackPrices> = {
    primeOperatorSuit: 125,
    primeSyandanaOrEphemera: 175,
    primeArmorOrAccessory: 100,
    primeSigilOrGlyph: 50,
    heirloomSkin: 225,
    heirloomSigna: 100,
    warframeSkin: 165,
    syandanaOrEphemera: 100,
    tennogen: 75,
    helmet: 75,
    weaponSkin: 75,
    operatorSuit: 75,
    shipSkin: 100,
    armor: 50,
    animationOrEmote: 50,
    colorPalette: 75,
    sigilGlyphEmblem: 20
};

/**
 * Explicit parent-skin -> helmet pairs where DE omitted `additionalItems` on the parent skin
 * (PlayStation Renown Obsidian, Xbox Prestige, Steam Rubedo/Phased, Gemini Saryn).
 */
export const EXTRA_SKIN_TO_HELMET_PAIRS: Readonly<Record<string, string>> = {
    "/Lotus/Upgrades/Skins/Archer/ObsidianIvaraSkin": "/Lotus/Upgrades/Skins/Archer/ObsidianIvaraHelmet",
    "/Lotus/Upgrades/Skins/Excalibur/ObsidianExcaliburSkinB": "/Lotus/Upgrades/Skins/Excalibur/ObsidianExcaliburHelmetB",
    "/Lotus/Upgrades/Skins/Promo/Microsoft/ExcaliburXBoneSkin":
        "/Lotus/Upgrades/Skins/Promo/Microsoft/ExcaliburXBoneSkinHelmet",
    "/Lotus/Upgrades/Skins/Sony/ExcaliburPSPlusSkin": "/Lotus/Upgrades/Skins/Sony/ExcaliburPSPlusSkinHelmet",
    "/Lotus/Upgrades/Skins/Rhino/RhinoRubedoSkin": "/Lotus/Upgrades/Skins/Rhino/RhinoRubedoSkinHelmet",
    "/Lotus/Upgrades/Skins/Rhino/ChangYou/CYRhinoRubedoSkin":
        "/Lotus/Upgrades/Skins/Rhino/ChangYou/CYRhinoRubedoSkinHelmet",
    "/Lotus/Upgrades/Skins/Trapper/VaubanVoidSkin": "/Lotus/Upgrades/Skins/Trapper/VaubanVoidSkinHelmet",
    "/Lotus/Upgrades/Skins/Saryn/WF1999SarynSkin": "/Lotus/Upgrades/Skins/Saryn/WF1999SarynHelmet",
    "/Lotus/Upgrades/Skins/Frost/WF1999FrostSkin": "/Lotus/Upgrades/Skins/Frost/WF1999FrostAuxHat",
    "/Lotus/Upgrades/Skins/AntiMatter/WF1999NovaSkin": "/Lotus/Upgrades/Skins/AntiMatter/WF1999NovaAuxHat",
    "/Lotus/Upgrades/Skins/Volt/WF1999VoltSkin": "/Lotus/Upgrades/Skins/Volt/WF1999VoltAuxHat",
    "/Lotus/Upgrades/Skins/Frumentarius/WF1999FrumentariusSkin":
        "/Lotus/Upgrades/Skins/Frumentarius/WF1999FrumentariusAuxHat",
    "/Lotus/Upgrades/Skins/DemonFrame/GeminiDemonFrameSkin":
        "/Lotus/Upgrades/Skins/DemonFrame/GeminiDemonFrameAuxHat"
};

const OPERATOR_TWIN_PREFIXES = [
    "/Lotus/Upgrades/Skins/Operator/BodySuits/BodySuit",
    "/Lotus/Upgrades/Skins/Operator/Hoods/Hood",
    "/Lotus/Upgrades/Skins/Operator/Sleeves/Sleeves",
    "/Lotus/Upgrades/Skins/Operator/Leggings/Leggings",
    "/Lotus/Upgrades/Skins/Operator/Waistbands/Waistband",
    "/Lotus/Upgrades/Skins/Operator/Skirts/Skirt"
] as const;

/**
 * Returns paired companion cosmetic items to auto-grant when acquiring `typeName`:
 *  1. Console/Promo/Gemini parent skins -> their paired helmet (never sold separately).
 *  2. Operator <-> Drifter `Adult` suit twins so buying once always unlocks BOTH Operator & Drifter.
 */
export const getPairedExtraCosmeticItems = (typeName: string): string[] => {
    const extras: string[] = [];

    const pairedHelmet = EXTRA_SKIN_TO_HELMET_PAIRS[typeName];
    if (pairedHelmet && pairedHelmet in ExportCustoms) {
        extras.push(pairedHelmet);
    }

    for (const prefix of OPERATOR_TWIN_PREFIXES) {
        if (!typeName.startsWith(prefix)) continue;
        const suffix = typeName.slice(prefix.length);
        if (suffix.startsWith("Adult")) {
            const operatorCandidate = prefix + suffix.slice("Adult".length);
            if (operatorCandidate in ExportCustoms) {
                extras.push(operatorCandidate);
            }
        } else {
            const adultCandidate = prefix + "Adult" + suffix;
            if (adultCandidate in ExportCustoms) {
                extras.push(adultCandidate);
            }
        }
        break;
    }

    return extras;
};

const positiveIntOr = (value: number | undefined, fallback: number): number => {
    if (typeof value === "number" && Number.isFinite(value)) {
        const rounded = Math.trunc(value);
        if (rounded > 0) return rounded;
    }
    return fallback;
};

export interface IArsenalCosmeticsConfigPayload {
    unlockTennoGen: boolean;
    showAllCosmeticsInArsenal: boolean;
    allowPlatBundleLinks: boolean;
    primeOperatorSuit: number;
    primeSyandanaOrEphemera: number;
    primeArmorOrAccessory: number;
    primeSigilOrGlyph: number;
    heirloomSkin: number;
    heirloomSigna: number;
    warframeSkin: number;
    syandanaOrEphemera: number;
    tennogen: number;
    helmet: number;
    weaponSkin: number;
    operatorSuit: number;
    shipSkin: number;
    armor: number;
    animationOrEmote: number;
    colorPalette: number;
    sigilGlyphEmblem: number;
}

export const getArsenalCosmeticsConfigPayload = (): IArsenalCosmeticsConfigPayload => {
    const tuningEnabled = Boolean(config.privateServerTuning?.enabled);
    const market = tuningEnabled ? config.privateServerTuning?.market : undefined;
    const ac = market?.arsenalCosmetics;
    const fp = ac?.fallbackPrices;
    const tgDefault = positiveIntOr(market?.tennogenPlatinumPrice, DEFAULT_ARSENAL_FALLBACK_PRICES.tennogen);

    return {
        unlockTennoGen: Boolean(ac?.unlockTennoGen),
        showAllCosmeticsInArsenal: Boolean(ac?.showAllCosmeticsInArsenal),
        allowPlatBundleLinks: Boolean(ac?.allowPlatBundleLinks),
        primeOperatorSuit: positiveIntOr(fp?.primeOperatorSuit, DEFAULT_ARSENAL_FALLBACK_PRICES.primeOperatorSuit),
        primeSyandanaOrEphemera: positiveIntOr(
            fp?.primeSyandanaOrEphemera,
            DEFAULT_ARSENAL_FALLBACK_PRICES.primeSyandanaOrEphemera
        ),
        primeArmorOrAccessory: positiveIntOr(
            fp?.primeArmorOrAccessory,
            DEFAULT_ARSENAL_FALLBACK_PRICES.primeArmorOrAccessory
        ),
        primeSigilOrGlyph: positiveIntOr(fp?.primeSigilOrGlyph, DEFAULT_ARSENAL_FALLBACK_PRICES.primeSigilOrGlyph),
        heirloomSkin: positiveIntOr(fp?.heirloomSkin, DEFAULT_ARSENAL_FALLBACK_PRICES.heirloomSkin),
        heirloomSigna: positiveIntOr(fp?.heirloomSigna, DEFAULT_ARSENAL_FALLBACK_PRICES.heirloomSigna),
        warframeSkin: positiveIntOr(fp?.warframeSkin, DEFAULT_ARSENAL_FALLBACK_PRICES.warframeSkin),
        syandanaOrEphemera: positiveIntOr(
            fp?.syandanaOrEphemera,
            DEFAULT_ARSENAL_FALLBACK_PRICES.syandanaOrEphemera
        ),
        tennogen: positiveIntOr(fp?.tennogen, tgDefault),
        helmet: positiveIntOr(fp?.helmet, DEFAULT_ARSENAL_FALLBACK_PRICES.helmet),
        weaponSkin: positiveIntOr(fp?.weaponSkin, DEFAULT_ARSENAL_FALLBACK_PRICES.weaponSkin),
        operatorSuit: positiveIntOr(fp?.operatorSuit, DEFAULT_ARSENAL_FALLBACK_PRICES.operatorSuit),
        shipSkin: positiveIntOr(fp?.shipSkin, DEFAULT_ARSENAL_FALLBACK_PRICES.shipSkin),
        armor: positiveIntOr(fp?.armor, DEFAULT_ARSENAL_FALLBACK_PRICES.armor),
        animationOrEmote: positiveIntOr(fp?.animationOrEmote, DEFAULT_ARSENAL_FALLBACK_PRICES.animationOrEmote),
        colorPalette: positiveIntOr(fp?.colorPalette, DEFAULT_ARSENAL_FALLBACK_PRICES.colorPalette),
        sigilGlyphEmblem: positiveIntOr(fp?.sigilGlyphEmblem, DEFAULT_ARSENAL_FALLBACK_PRICES.sigilGlyphEmblem)
    };
};

// Built-in Warframe/Prime/Companion base skins & helmets whose ExportWarframes entry omits additionalItems
const EXTRA_DEFAULT_WARFRAME_COSMETICS = new Set<string>([
    "/Lotus/Upgrades/Skins/Devourer/GrendelPrimeHelmet",
    "/Lotus/Upgrades/Skins/Devourer/GrendelPrimeSkin",
    "/Lotus/Upgrades/Skins/Gyre/GyrePrimeHelmet",
    "/Lotus/Upgrades/Skins/Gyre/GyrePrimeSkin",
    "/Lotus/Upgrades/Skins/Hoplite/StyanaxPrimeHelmet",
    "/Lotus/Upgrades/Skins/Hoplite/StyanaxPrimeHelmetNoCloth",
    "/Lotus/Upgrades/Skins/Hoplite/StyanaxPrimeSkin",
    "/Lotus/Upgrades/Skins/Sentient/CalibanPrimeHelmet",
    "/Lotus/Upgrades/Skins/Sentient/CalibanPrimeSkin",
    "/Lotus/Upgrades/Skins/Sentient/SentientSkin",
    "/Lotus/Upgrades/Skins/Werewolf/VorunaPrimeHelmet",
    "/Lotus/Upgrades/Skins/Werewolf/VorunaPrimeSkin",
    "/Lotus/Upgrades/Skins/Oraxia/OraxiaHelmet",
    "/Lotus/Upgrades/Skins/Oraxia/OraxiaSkin",
    "/Lotus/Upgrades/Skins/Inkblot/InkblotHelmet",
    "/Lotus/Upgrades/Skins/Inkblot/InkblotSkin",
    "/Lotus/Upgrades/Skins/Wraith/ReaperHelmet",
    "/Lotus/Upgrades/Skins/Wraith/ReaperSkin",
    "/Lotus/Upgrades/Skins/Wraith/WraithSkin",
    "/Lotus/Upgrades/Skins/Wraith/SevagothPrimeShadowHelmet",
    "/Lotus/Upgrades/Skins/Wraith/SevagothPrimeShadowSkin",
    "/Lotus/Upgrades/Skins/Wraith/SevagothPrimeShadowClawsSkin",
    "/Lotus/Upgrades/Skins/Archwing/TitaniaPrimeArchwingSkin",
    "/Lotus/Upgrades/Skins/Pacifist/PacifistHelmet",
    "/Lotus/Upgrades/Skins/Pacifist/PacifistSkin",
    "/Lotus/Upgrades/Skins/Lotus/LotusHelmet",
    "/Lotus/Upgrades/Skins/Umbra/UmbraAltHelmet",
    "/Lotus/Upgrades/Skins/Umbra/UmbraSkin",
    "/Lotus/Upgrades/Skins/Priest/HarrowGeminiHelmetForHat",
    "/Lotus/Upgrades/Skins/Khora/VenariSkin",
    "/Lotus/Upgrades/Skins/Khora/VenariPrimeSkin",
    "/Lotus/Upgrades/Skins/Garuda/GarudaClawsSkin",
    "/Lotus/Upgrades/Skins/Garuda/GarudaSkin",
    "/Lotus/Upgrades/Skins/Geode/GeodeSkin",
    "/Lotus/Upgrades/Skins/Gyre/GyreSkin",
    "/Lotus/Upgrades/Skins/Hoplite/HopliteSkin",
    "/Lotus/Upgrades/Skins/IronFrame/IronFrameSkin",
    "/Lotus/Upgrades/Skins/Khora/KhoraSkin",
    "/Lotus/Upgrades/Skins/Revenant/RevenantSkin",
    "/Lotus/Upgrades/Skins/Runner/RunnerSkin",
    "/Lotus/Upgrades/Skins/Wisp/WispSkin",
    "/Lotus/Upgrades/Skins/Yareli/YareliSkin",
    "/Lotus/Upgrades/Skins/Devourer/DevourerSkin",
    "/Lotus/Upgrades/Skins/Tengu/ZephyrPrimeAlternateSkin",
    "/Lotus/Upgrades/Skins/SiriusOrion/OrionSkin",
    "/Lotus/Upgrades/Skins/SiriusOrion/SiriusSkin",
    "/Lotus/Upgrades/Skins/Operator/OperatorCustomization",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/BaseOperatorAnims",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/MaduraiAnims",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/NaramonAnims",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/UnairuAnims",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/VazarinAnims",
    "/Lotus/Upgrades/Skins/Operator/AnimationSets/ZenurikAnims",
    // Internal empty-name engine coat meshes & bogus unlocalized attachments
    "/Lotus/Upgrades/Skins/Frost/FrostPrimeBodyCoat",
    "/Lotus/Upgrades/Skins/Frost/FrostPrimeLegsCoat",
    "/Lotus/Upgrades/Skins/Liset/MITWShipAttachmentItem",
    "/Lotus/Types/Items/Emotes/BarterEmote",
    "/Lotus/Upgrades/Skins/Liset/LisetSkinFlavourItemDefault",
    "/Lotus/Types/Items/Ships/DefaultShip",
    // Built-in Gemini Skin toggleable Aux hats missing alwaysAvailable in ExportCustoms
    "/Lotus/Upgrades/Skins/AntiMatter/WF1999NovaAuxHat",
    "/Lotus/Upgrades/Skins/DemonFrame/GeminiDemonFrameAuxHat",
    "/Lotus/Upgrades/Skins/Frost/WF1999FrostAuxHat",
    "/Lotus/Upgrades/Skins/Frumentarius/WF1999FrumentariusAuxHat",
    "/Lotus/Upgrades/Skins/Volt/WF1999VoltAuxHat",
    // Live U45.0.2 Packages.bin AdditionalItems paired sub-pieces omitted or sentinel-priced in ExportCustoms
    "/Lotus/Upgrades/Skins/Decree/BansheeDeluxeBArmLeftArmor",
    "/Lotus/Upgrades/Skins/Decree/BansheeDeluxeBHelmet",
    "/Lotus/Upgrades/Skins/Brysko/BryskoChimeraHelmet",
    "/Lotus/Types/Items/Emotes/LegendaryBryskoEmote",
    "/Lotus/Upgrades/Skins/Necramech/EvilBaroNecramechHelmet",
    "/Lotus/Upgrades/Skins/Koumei/KoumeiDeluxeAux",
    "/Lotus/Upgrades/Skins/Koumei/KoumeiDeluxeHelmet",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/KullervoPrimeShoulderWristArmor",
    "/Lotus/Upgrades/Skins/ConcreteFrame/QorvexDeluxeHelmet",
    "/Lotus/Upgrades/Skins/Choir/SWCovenJadeHelmet",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/SWShinwaVorunaArmArmor",
    "/Lotus/Upgrades/Skins/Werewolf/SWShinwaVorunaHelmet",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/SWShinwasVorunaLegAux",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/SWVorunaDemionnaLegAux",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/SWVorunaKuvaelLegAux",
    "/Lotus/Upgrades/Skins/Operator/Skirts/SkirtAdultOperatorCatulast",
    "/Lotus/Upgrades/Skins/Horse/SumpDaxHorseTail",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/VorunaDeluxeLegAux",
    "/Lotus/Upgrades/Skins/Armor/WarframeDefaults/VorunaVoidshellLegAux",
    // Unlocalized pet eye color swatches (no Compatible=, empty LocalizeTag)
    "CatbrowPetColorEyesA",
    "CatbrowPetColorEyesB",
    "CatbrowPetColorEyesC",
    "CatbrowPetColorEyesD",
    "CatbrowPetColorEyesE",
    "CatbrowPetColorEyesF",
    "CatbrowPetColorEyesG",
    "CatbrowPetColorEyesH",
    "CatbrowPetColorEyesI",
    "CatbrowPetColorEyesJ",
    "CatbrowPetColorEyesK",
    "CatbrowPetColorEyesL",
    "CatbrowPetColorEyesM",
    "CatbrowPetColorEyesN",
    "CatbrowPetColorEyesVamp",
    "CatbrowPetColorEyesVampRare",
    "CatbrowPetColorEyesVampUncommon",
    "KubrowPetColorEyesA",
    "KubrowPetColorEyesB",
    "KubrowPetColorEyesC",
    "KubrowPetColorEyesD",
    "KubrowPetColorEyesE",
    "KubrowPetColorEyesF",
    "KubrowPetColorEyesG",
    "KubrowPetColorEyesH",
    "KubrowPetColorEyesI",
    "KubrowPetColorEyesK"
]);

const isBuiltInDefaultCosmetic = (
    typeName: string,
    item: {
        name?: string;
        description?: string;
        platinumCost?: number;
        excludeFromMarket?: boolean;
        alwaysAvailable?: boolean;
    }
): boolean => {
    if (!item.excludeFromMarket) {
        return false;
    }
    const name = item.name ?? "";
    const desc = item.description ?? "";
    const bn = typeName.slice(typeName.lastIndexOf("/") + 1);

    // Built-in free / requirement-gated items (Warframe Agile/Noble anims, default Operator face meshes)
    if (item.alwaysAvailable) {
        return true;
    }
    // Unlocalized / empty-tag engine templates (Lotus*Customization, OperatorCustomization,
    // ProjectileSkin swaps, raw Operator head/body meshes, GenericSuitCustomizationDesc)
    if (!name.startsWith("/") || desc === "/Lotus/Language/Items/GenericSuitCustomizationDesc") {
        return true;
    }
    // Retired 2013 stat-giving Arcane Helmets (replaced by *Statless alt helmets)
    if (/HelmetAltB?$/.test(typeName) || /\/(Anti|Asp|Decree)AltHelmetB?$/.test(typeName)) {
        return true;
    }
    // WarframeDefaults armors, Kahl camp cosmetics, Pet BodyTypes, Default skins
    if (
        typeName.includes("/WarframeDefaults/") ||
        typeName.startsWith("/Lotus/Upgrades/Skins/Kahl/") ||
        typeName.includes("/BodyTypes/") ||
        typeName.includes("/Defaults/") ||
        /Default(?:Archwing|Skin|Helmet|Pattern)|PatternDefault$/.test(typeName) ||
        /DefaultSkin|DefaultHelmet|DefaultArchwing|GenericSuitCustomizationName/i.test(name)
    ) {
        return true;
    }
    // Non-cosmetic Railjack equipment components (Engines/HullMaterials/Reactor/ShieldArray) live under
    // /Upgrades/Skins/RailJack/ alongside real hull skins like RailjackGhostSkin; exclude all non-skins.
    if (typeName.startsWith("/Lotus/Upgrades/Skins/RailJack/") && !/Skin$/.test(bn)) {
        return true;
    }
    // Built-in Prime Warframe/Companion default skins (excluding weapon skins like CandyCaneReaperPrimeSkin)
    if (
        /PrimeSkin$/.test(bn) &&
        !/CandyCane|Weapon|Rifle|Pistol|Sword|Blade|Scythe|Staff|Hammer|Bow|Shotgun/i.test(bn)
    ) {
        return true;
    }
    // Built-in Operator/Drifter base face/albedo/head/voice presets with no price
    if (
        (!item.platinumCost || item.platinumCost <= 0) &&
        /\/Skins\/Operator\/(Heads|Faces|Eyes|Mouth|Brows|Voices)\//.test(typeName)
    ) {
        return true;
    }
    return false;
};

let cachedExcludedBasenames: string[] | undefined;
let cachedPlatBundleOnlyBasenames: string[] | undefined;

const fromStorePath = (p: string): string =>
    p.startsWith("/Lotus/StoreItems/") ? "/Lotus/" + p.slice("/Lotus/StoreItems/".length) : p;

/**
 * Computes the complete set of non-standalone cosmetic item basenames that must NEVER be offered
 * for individual purchase in the Arsenal (built-in Warframe/Prime defaults, full-skin sub-pieces
 * in additionalItems, paired console/promo helmets, retired 2013 stat-Arcane helmets, China
 * ChangYou duplicates, Kahl camp items, alwaysAvailable base items, and Drifter `Adult` twins).
 */
export const getArsenalExcludedBasenames = (): string[] => {
    if (cachedExcludedBasenames) {
        return cachedExcludedBasenames;
    }

    const excludedFull = new Set<string>(EXTRA_DEFAULT_WARFRAME_COSMETICS);

    for (const helmet of Object.values(EXTRA_SKIN_TO_HELMET_PAIRS)) {
        excludedFull.add(helmet);
    }

    for (const wf of Object.values(ExportWarframes)) {
        if (wf.additionalItems) {
            for (const ai of wf.additionalItems) {
                excludedFull.add(ai);
            }
        }
    }

    for (const [typeName, item] of Object.entries(ExportCustoms)) {
        if (item.additionalItems) {
            for (const ai of item.additionalItems) {
                const sub = ExportCustoms[ai];
                // Exclude sub-items that are not independently sold in the public Market
                if (
                    !sub ||
                    sub.excludeFromMarket ||
                    !sub.platinumCost ||
                    sub.platinumCost <= 1 ||
                    sub.platinumCost >= 1000
                ) {
                    excludedFull.add(ai);
                }
            }
        }
        if (isBuiltInDefaultCosmetic(typeName, item)) {
            excludedFull.add(typeName);
        }
        // Hidden Operator/Drifter `Adult` twin meshes that have a non-Adult Operator parent
        // (even if DE baked a placeholder price alongside excludeFromMarket: true — buying the
        // Operator version auto-grants the Drifter Adult twin via getPairedExtraCosmeticItems).
        for (const prefix of OPERATOR_TWIN_PREFIXES) {
            if (typeName.startsWith(prefix + "Adult")) {
                const opTwin = prefix + typeName.slice((prefix + "Adult").length);
                if (opTwin in ExportCustoms && (item.excludeFromMarket || !item.platinumCost || item.platinumCost <= 0)) {
                    excludedFull.add(typeName);
                }
                break;
            }
        }
    }

    for (const [typeName, item] of Object.entries(ExportFlavour)) {
        const name = item.name ?? "";
        if (
            /Default$/.test(typeName) ||
            (item.excludeFromMarket && (item.alwaysAvailable || !name.startsWith("/")))
        ) {
            excludedFull.add(typeName);
        }
    }

    const basenames = new Set<string>();
    for (const fullPath of excludedFull) {
        const idx = fullPath.lastIndexOf("/");
        basenames.add(idx >= 0 ? fullPath.slice(idx + 1) : fullPath);
    }

    cachedExcludedBasenames = [...basenames].sort();
    return cachedExcludedBasenames;
};

/**
 * Returns basenames of hidden cosmetics (`excludeFromMarket: true`) that belong to at least one
 * genuine Platinum bundle (`10 <= platinumCost < 2000`, no Platinum/Regal Aya currency payout,
 * non-TennoGen). The client leaves these as native `BUNDLE ONLY` links to their real Platinum
 * bundle (Deluxe, Voidshell, Seasonal, Color/Pet packs) instead of inventing a loose price.
 */
export const getArsenalPlatBundleOnlyBasenames = (): string[] => {
    if (cachedPlatBundleOnlyBasenames) {
        return cachedPlatBundleOnlyBasenames;
    }

    const excludedSet = new Set(getArsenalExcludedBasenames());
    const inGenuinePlatBundle = new Set<string>();

    for (const [bundleKey, bundle] of Object.entries(ExportBundles)) {
        const plat = bundle.platinumCost ?? 0;
        if (plat < 10 || plat >= 2000) continue;
        if (/TennoGen|SteamWorkshop/i.test(bundleKey)) continue;
        const comps = bundle.components ?? [];
        const hasCurrencyPayout = comps.some(
            c =>
                c.typeName.includes("Platinum") ||
                c.typeName.includes("PrimeToken") ||
                c.typeName.includes("Currency")
        );
        if (hasCurrencyPayout) continue;
        for (const c of comps) {
            inGenuinePlatBundle.add(fromStorePath(c.typeName));
        }
    }

    const bundleOnly = new Set<string>();
    const checkTable = (
        table: Record<string, { name?: string; excludeFromMarket?: boolean; platinumCost?: number }>
    ) => {
        for (const [typeName, item] of Object.entries(table)) {
            if (!item.excludeFromMarket) continue;
            const idx = typeName.lastIndexOf("/");
            const bn = idx >= 0 ? typeName.slice(idx + 1) : typeName;
            if (excludedSet.has(bn)) continue;
            if (/^SW|SteamWorkshop/i.test(bn) || /SteamWorkshop/i.test(item.name ?? "")) continue;
            if (inGenuinePlatBundle.has(typeName)) {
                bundleOnly.add(bn);
            }
        }
    };

    checkTable(ExportCustoms);
    checkTable(ExportFlavour);

    cachedPlatBundleOnlyBasenames = [...bundleOnly].sort();
    return cachedPlatBundleOnlyBasenames;
};
