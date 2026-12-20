import {
    ExportArcanes,
    ExportGear,
    ExportRecipes,
    ExportResources,
    ExportSentinels,
    ExportWarframes,
    ExportWeapons
} from "warframe-public-export-plus";
import {
    generatedBundles,
    generatedCosmetics,
    generatedItems,
    type IGeneratedItem
} from "../services/generatedMetadataService.ts";

type TNightwaveAppearancePool =
    | "warframeAppearance"
    | "weaponAppearance"
    | "operatorCompanionVehicleAppearance"
    | "profileEmotesInterface";

type TCosmeticBundleClass = "Appearance" | "Decoration" | "Mixed";

export interface INightwaveDebugCatalog {
    warframeAppearance: string[];
    weaponAppearance: string[];
    operatorCompanionVehicleAppearance: string[];
    profileEmotesInterface: string[];
    decorations: string[];
    arcanes: string[];
    resources: string[];
    warframes: string[];
    weapons: string[];
    companions: string[];
    gear: string[];
    recipes: string[];
    recipesHiddenFromCodex: string[];
    excludedBuiltInCosmetics: string[];
    excludedInternalHelpers: string[];
    excludedAppearanceBundles: string[];
    excludedMixedBundles: string[];
}

const isBuiltInDefaultCosmetic = (item: IGeneratedItem): boolean => {
    const metadata = item.effectiveMetadata;
    if (!metadata) return false;
    if (
        item.productCategory != "WeaponSkins" ||
        metadata.AlwaysAvailable != "1" ||
        metadata.ShowInMarket != "0" ||
        Object.hasOwn(metadata, "PremiumPrice") ||
        Object.hasOwn(metadata, "RegularPrice")
    ) {
        return false;
    }

    const compatibleSlots = Object.hasOwn(metadata, "CompatibleSlots") ? metadata.CompatibleSlots : "";
    return compatibleSlots.includes("BodySkin") || /Helmet$/.test(item.typeName);
};

// These records unlock an animation style internally. The corresponding AgileAnims/NobleAnims
// products are the player-facing appearance entries and remain in the catalog.
const isInternalAnimationUnlock = (typeName: string): boolean => /\/Unlock[^/]*(?:Agile|Noble)$/.test(typeName);

const isProfileEmoteOrInterface = (typeName: string): boolean =>
    /\/AvatarImages\/|\/Titles\/|\/Emotes\/|\/PoseSets\/|\/Interface\/Graphics\/CustomUI\/|ActionFigureDioramas|NotePacks|QuartersWallpapers|ShipScenes|VideoWallSoundscapes/i.test(
        typeName
    );

const isOperatorCompanionOrVehicleAppearance = (typeName: string): boolean =>
    /Operator|Drifter|TOSS_|Kubrow|Catbrow|Kavat|Sentinel|Companion|MoaPet|ZanukaPet|InfestedPet|Hoverboard|Motorcycle|ErsatzHorse|Kaithe|Railjack|CrewShip|LandingCraft|DefaultShip|InsectShip|Necramech|EntratiMech|Vehicle|Kahl|ControllableGrineer/i.test(
        typeName
    );

const isWeaponAppearance = (typeName: string): boolean =>
    /\/Weapons\/|WeaponCustomization|PlayerMeleeWeapon|Lotus(?:Melee|LongSword|DualSword|Heavy|Polearm|Katana|SinglePistol|Pistol|Rifle|Shotgun|Bow)|\/Skins\/(?:Weapons|SteamWorkshop\/(?:Melee|Primary|Secondary)|MeleeDangles|HolsterCustomizations)/i.test(
        typeName
    );

const isWarframeAppearance = (typeName: string): boolean =>
    /PowerSuits|PowerSuit|LotusSuitCustomization|BodySkin|Neckwear|Sigil|SpecialFxSet|AnimationSet|\/Skins\/(?:Armor|Scarves|Effects|Sigils|[A-Z][A-Za-z0-9]+)\//i.test(
        typeName
    );

const classifyNightwaveAppearance = (item: IGeneratedItem): TNightwaveAppearancePool => {
    const typeName = item.typeName;
    const metadata = item.effectiveMetadata ?? {};
    const evidence = [
        typeName,
        item.categorySourcePath,
        Object.hasOwn(metadata, "Compatible") ? metadata.Compatible : "",
        Object.hasOwn(metadata, "CompatibleSlots") ? metadata.CompatibleSlots : ""
    ].join("|");

    // Test specific path families before the broad FlavourItems fallback. Operator and vehicle
    // appearances, for example, are FlavourItems but belong in their own player-facing switch.
    if (isProfileEmoteOrInterface(evidence)) return "profileEmotesInterface";
    if (isOperatorCompanionOrVehicleAppearance(evidence)) return "operatorCompanionVehicleAppearance";
    if (item.productCategory == "FlavourItems") return "profileEmotesInterface";
    if (isWeaponAppearance(evidence)) return "weaponAppearance";
    if (isWarframeAppearance(evidence)) return "warframeAppearance";

    throw new Error(`generated cosmetic ${typeName} has no verified Nightwave appearance category`);
};

const appearancePools: Record<TNightwaveAppearancePool, string[]> = {
    warframeAppearance: [],
    weaponAppearance: [],
    operatorCompanionVehicleAppearance: [],
    profileEmotesInterface: []
};
const decorations: string[] = [];
const excludedBuiltInCosmetics: string[] = [];
const excludedInternalHelpers: string[] = [];
const excludedAppearanceBundles: string[] = [];
const excludedMixedBundles: string[] = [];

for (const [typeName, cosmetic] of Object.entries(generatedCosmetics)) {
    if (!Object.hasOwn(generatedItems, typeName)) {
        throw new Error(`generated cosmetic ${typeName} has no generated item record`);
    }
    const item = generatedItems[typeName];

    if (cosmetic.productCategory == "ShipDecorations") {
        decorations.push(typeName);
    } else if (isBuiltInDefaultCosmetic(item)) {
        excludedBuiltInCosmetics.push(typeName);
    } else if (isInternalAnimationUnlock(typeName)) {
        excludedInternalHelpers.push(typeName);
    } else {
        appearancePools[classifyNightwaveAppearance(item)].push(typeName);
    }
}

const generatedItemByStoreItem = new Map(Object.values(generatedItems).map(item => [item.storeItem, item] as const));
const bundleClassCache = new Map<string, TCosmeticBundleClass>();
const classifyCosmeticBundle = (typeName: string, parents: Set<string> = new Set()): TCosmeticBundleClass => {
    const cached = bundleClassCache.get(typeName);
    if (cached) return cached;
    if (parents.has(typeName)) throw new Error(`cyclic generated cosmetic bundle ${typeName}`);
    if (!Object.hasOwn(generatedBundles, typeName)) {
        throw new Error(`missing generated cosmetic bundle ${typeName}`);
    }

    const bundle = generatedBundles[typeName];
    if (!bundle.isCosmetic) throw new Error(`cannot classify non-cosmetic generated bundle ${typeName}`);
    const nextParents = new Set(parents).add(typeName);
    const classes = new Set<Exclude<TCosmeticBundleClass, "Mixed">>();
    for (const component of bundle.components) {
        if (component.typeName.startsWith("/Lotus/Types/StoreItems/Packages/")) {
            const nestedClass = classifyCosmeticBundle(component.typeName, nextParents);
            if (nestedClass == "Mixed") {
                classes.add("Appearance");
                classes.add("Decoration");
            } else {
                classes.add(nestedClass);
            }
            continue;
        }

        const item = generatedItemByStoreItem.get(component.typeName);
        if (!item || !Object.hasOwn(generatedCosmetics, item.typeName)) {
            throw new Error(`generated cosmetic bundle ${typeName} has unclassified component ${component.typeName}`);
        }
        classes.add(item.productCategory == "ShipDecorations" ? "Decoration" : "Appearance");
    }

    if (classes.size == 0) throw new Error(`generated cosmetic bundle ${typeName} has no classifiable components`);
    const bundleClass: TCosmeticBundleClass = classes.size == 1 ? [...classes][0] : "Mixed";
    bundleClassCache.set(typeName, bundleClass);
    return bundleClass;
};

for (const [typeName, bundle] of Object.entries(generatedBundles)) {
    if (!bundle.isCosmetic) continue;
    switch (classifyCosmeticBundle(typeName)) {
        case "Appearance":
            // Appearance package products duplicate their individually offered leaves and make the
            // client render hundreds of extra cards.
            excludedAppearanceBundles.push(typeName);
            break;
        case "Decoration":
            decorations.push(typeName);
            break;
        case "Mixed":
            // Each usable leaf is already offered by its matching appearance or decoration switch.
            excludedMixedBundles.push(typeName);
            break;
    }
}

for (const pool of Object.values(appearancePools)) pool.sort();
decorations.sort();
excludedBuiltInCosmetics.sort();
excludedInternalHelpers.sort();
excludedAppearanceBundles.sort();
excludedMixedBundles.sort();

// DE splits farmable resources across several unrelated base classes, not just one. Found by enumerating every
// parentName in ExportResources that isn't itself a key in the table (i.e. every root class actually in use) and
// checking each root against the wiki's resource list:
//  - ResourceItem: Kuva, Nano Spores, virtually every ordinary farmable material.
//  - MiscItemBase: also carries real drops (boss/Zariman/Entrati materials like the Juggernaut "Bile Sac" parts,
//    syndicate dog tags, Last Wish crystal fragments, event/rep currencies like Nora's or Granum Bucks)
//    alongside unrelated non-resource things (Kubrow egg hatchers, pet collars, trait prints, Library Scanner
//    upgrades, ship-feature unlocks, quest keys). A rarity tier is NOT a reliable signal on its own - plenty of
//    real, farmable MiscItemBase resources (dog tags, crystal fragments, event currencies) carry no rarity at
//    all, same as Forma/Catalyst/Reactor already did. So every MiscItemBase descendant is admitted by default,
//    and only two things are carved back out: the entire WeaponParts recipe-ingredient family (Prime/Vandal/
//    Wraith component parts - hundreds of items, a different category entirely, kept out on purpose) and a
//    short, explicit list of one-time account unlocks/keys/trackers that were individually confirmed as not
//    being resources (see miscItemBaseExclusions below).
//  - GemItem: Plains/Vallis mining ores and gems (Auron, Pyrol, Veridos, ...).
//  - FishPartItem: fish parts (meat/oil/scales) from open-world fishing.
//  - DuviriBaseResourceItem: Duviri's own resource set (Aggristone, Kovnik, Rune Marrow, ...).
//  - RailjackMiscItems/BaseRailjackItem: Railjack materials (Carbides, Titanium, Aucrux Capacitors, ...).
//  - Research/SampleBase: Dojo/Clan research samples (Detonite Ampule, Fieldron Sample, Mutagen Sample).
//  - Eidolon/Resources/SentientShards/SentientShardBaseItem: Sentient Cores.
// Every other root class in ExportResources (ShipDecoItem, WarframeComponentItem, PhotoboothTile*, SongItem,
// lore cards, fish trophies, ...) is confirmed NOT a resource and deliberately left out.
// The 1999 calendar's "Gifts" share the ResourceItem base class but are excludeFromCodex, same as the arcanes
// filter above. Many real resources sit several inheritance levels down rather than as a direct child of their
// root (e.g. EclipseVoidWraithItem -> VoidWraithItem -> ResourceItem) - walk the full parentName chain instead
// of exact-matching the immediate parent, or those get silently dropped.
const makeAncestryChecker = (roots: ReadonlySet<string>): ((typeName: string, seen?: Set<string>) => boolean) => {
    const cache = new Map<string, boolean>();
    const isDescendant = (typeName: string, seen: Set<string> = new Set()): boolean => {
        if (roots.has(typeName)) return true;
        const cached = cache.get(typeName);
        if (cached !== undefined) return cached;
        if (seen.has(typeName)) return false; // cyclic parentName chain - treat as a non-match rather than loop
        seen.add(typeName);
        // A parentName can point outside ExportResources entirely (e.g. a non-resource base class) - that's a
        // dead end for this walk, not a crash.
        const result =
            Object.hasOwn(ExportResources, typeName) && isDescendant(ExportResources[typeName].parentName, seen);
        cache.set(typeName, result);
        return result;
    };
    return isDescendant;
};
const isResourceItemDescendant = makeAncestryChecker(new Set(["/Lotus/Types/Items/MiscItems/ResourceItem"]));
const isMiscItemBaseDescendant = makeAncestryChecker(new Set(["/Lotus/Types/Items/MiscItems/MiscItemBase"]));
const isUngatedResourceRootDescendant = makeAncestryChecker(
    new Set([
        "/Lotus/Types/Items/Gems/GemItem",
        "/Lotus/Types/Items/Fish/FishPartItem",
        "/Lotus/Types/Gameplay/Duviri/Resource/DuviriBaseResourceItem",
        "/Lotus/Types/Items/RailjackMiscItems/BaseRailjackItem",
        "/Lotus/Types/Items/Research/SampleBase",
        "/Lotus/Types/Gameplay/Eidolon/Resources/SentientShards/SentientShardBaseItem",
        "/Lotus/Types/Items/MiscItems/DojoColorResearchIngredient", // Pigment
        "/Lotus/Types/Items/FusionTreasure", // Ayatan Stars
        "/Lotus/Types/Items/FusionTreasures/FusionOrnament" // Ayatan Sculptures - a separate root, not FusionTreasure's child
    ])
);

// The Prime/Vandal/Wraith weapon-component-part recipe ingredients are all MiscItemBase too, but they're a
// different, much larger category (hundreds of items, one set per weapon) kept deliberately out of resources.
const isWeaponPartTypeName = (typeName: string): boolean =>
    typeName.startsWith("/Lotus/Types/Recipes/Weapons/WeaponParts/");

// Individually confirmed (via the live client, not guessed from the name) as one-time account feature
// unlocks, scanner upgrades, quest keys/puzzle pieces, or Nightwave challenge trackers - MiscItemBase
// descendants, but not resources under any normal definition.
const miscItemBaseExclusions = new Set<string>([
    "/Lotus/Types/Game/KubrowPet/BlankTraitPrint",
    "/Lotus/Types/Game/KubrowPet/EggHatcher",
    "/Lotus/Types/Game/KubrowPet/KubrowPetCollarItem",
    "/Lotus/Types/Items/MiscItems/DangerRoomKey",
    "/Lotus/Types/Items/MiscItems/FoilModUnlocker",
    "/Lotus/Types/Items/MiscItems/LibraryScannerDoubleScanUpgrade",
    "/Lotus/Types/Items/MiscItems/LibraryScannerEnemyWeaknessUpgrade",
    "/Lotus/Types/Items/MiscItems/LibraryScannerRechargeUpgrade",
    "/Lotus/Types/Items/MiscItems/LibraryScannerScanSpeedUpgrade",
    "/Lotus/Types/Items/MiscItems/LibraryScannerUpgrade",
    "/Lotus/Types/Items/MiscItems/SchismKey",
    "/Lotus/Types/Items/ShipFeatureItems/ArsenalFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/FoundryVesselUpgradeFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/GeneticFoundryCatbrowUpgradeFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/GeneticFoundryFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/GeneticFoundryUpgradeFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/ModsFusionFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/ModsTransmuteFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/PersonalQuartersFeatureItem",
    "/Lotus/Types/Items/ShipFeatureItems/RailjackCephalonShipFeatureItem",
    "/Lotus/Types/Keys/BardQuest/BardQuestSequencerItem",
    "/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartA",
    "/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartB",
    "/Lotus/Types/Keys/BardQuest/BardQuestSequencerPartC",
    "/Lotus/Types/PickUps/Nightwave/CephalonFissureTimePointItem"
]);

const resources: string[] = [
    ...Object.entries(ExportResources)
        .filter(([typeName, resource]) => {
            if (resource.excludeFromCodex) return false;
            return (
                isResourceItemDescendant(typeName) ||
                isUngatedResourceRootDescendant(typeName) ||
                (isMiscItemBaseDescendant(typeName) &&
                    !isWeaponPartTypeName(typeName) &&
                    !miscItemBaseExclusions.has(typeName))
            );
        })
        .map(([typeName]) => typeName),
    // Not yet present in warframe-public-export-plus at all (confirmed absent from every export table) despite
    // being a real, currently-droppable Zariman resource - this fork already knows its exact typeName from
    // privateServerTuningService.ts's own reward-multiplier handling for it.
    "/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem",
    // The rest below were found the same way as Entropic Kuva: decoding the live client's raw Packages.bin and
    // walking the same ResourceItem/MiscItemBase/ungated-root ancestry this file already uses, then diffing
    // against every key in warframe-public-export-plus's ExportResources. All are real, current,
    // non-deprecated items (recipe ingredients or Diorama-referenced drops) that the npm package simply hasn't
    // caught up to yet.
    "/Lotus/Types/Items/MiscItems/OldWorldSalvage", // Old World Salvage (Duviri)
    "/Lotus/Types/Items/MiscItems/RivenSplicer",
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemA", // Eidolon Lure crafting components
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemB",
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemC",
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemD",
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemE",
    "/Lotus/Types/Items/Trapping/EidolonTrappingItemF",
    "/Lotus/Types/Items/Trapping/VenusTrappingItemA", // Vallis trapping/lure crafting components
    "/Lotus/Types/Items/Trapping/VenusTrappingItemB",
    "/Lotus/Types/Items/Trapping/VenusTrappingItemC",
    "/Lotus/Types/Items/Trapping/VenusTrappingItemD",
    "/Lotus/Types/Items/Trapping/VenusTrappingItemE",
    "/Lotus/Types/Items/Trapping/VenusTrappingItemF",
    // Nunchasa (Narin's bow, "Iceblade of Narin" update) weapon-part recipe ingredients - current content,
    // not yet in warframe-public-export-plus at all (not even the weapon itself is exported yet).
    "/Lotus/Types/Recipes/Weapons/WeaponParts/DuelistBowGrip",
    "/Lotus/Types/Recipes/Weapons/WeaponParts/DuelistBowLowerLimb",
    "/Lotus/Types/Recipes/Weapons/WeaponParts/DuelistBowString",
    "/Lotus/Types/Recipes/Weapons/WeaponParts/DuelistBowUpperLimb",
    // These two ARE present in ExportResources (unlike everything else above), but the ancestry walk still
    // can't admit them: their parentName chain is RedCrystal/BlueCrystal -> CrystalBase ->
    // /Lotus/Types/Items/MiscItems/LastWishItems/MiscItemBase - a quest-namespaced duplicate of MiscItemBase
    // under a different full path than the canonical root this file checks, and CrystalBase itself isn't a
    // key in ExportResources, so isMiscItemBaseDescendant can't even walk that far. They also carry no
    // rarity field, same gap as Forma/Catalyst/Reactor above.
    "/Lotus/Types/Items/MiscItems/LastWishItems/RedCrystal", // Rania Crystal Fragment (Citrine/Last Wish)
    "/Lotus/Types/Items/MiscItems/LastWishItems/BlueCrystal"
].sort();

// These are the actual unlocks (a new Warframe/Weapon/Companion/etc.), not their cosmetic appearance - those
// are already covered by the appearance pools above. Filters mirror getItemListsController.ts's established
// conventions for walking these same export tables.
//
// Both lists also merge in the generated item registry (same source the cosmetics pools above already use)
// for anything with zero warframe-public-export-plus backing at all, like Narin/Duelist (the current
// "Iceblade of Narin" update): the registry already carries its exact typeName and productCategory from the
// live client, so a brand-new unexported Warframe or weapon shows up here automatically on the next metadata
// regen instead of needing a hand-typed exception.
const warframeProductCategories = new Set(["SpaceSuits", "Suits", "MechSuits"]);
const warframes: string[] = [
    ...Object.entries(ExportWarframes)
        .filter(([, item]) => item.productCategory != "SpecialItems")
        .map(([typeName]) => typeName),
    ...Object.values(generatedItems)
        .filter(
            item =>
                warframeProductCategories.has(item.productCategory) && !Object.hasOwn(ExportWarframes, item.typeName)
        )
        .map(item => item.typeName)
].sort();

const weaponProductCategories = new Set([
    "LongGuns",
    "Pistols",
    "Melee",
    "SpaceGuns",
    "SpaceMelee",
    "SentinelWeapons",
    "OperatorAmps"
]);
const weapons: string[] = [
    ...Object.entries(ExportWeapons)
        .filter(
            ([, item]) => !item.partType && item.totalDamage !== 0 && weaponProductCategories.has(item.productCategory)
        )
        .map(([typeName]) => typeName),
    // The generated registry has no totalDamage/partType fields to re-check (it only ever admits whole
    // weapons under these categories - component parts are classified MiscItems there, same as the resources
    // ancestry walk above establishes), so productCategory alone is the correct and sufficient filter here.
    ...Object.values(generatedItems)
        .filter(
            item => weaponProductCategories.has(item.productCategory) && !Object.hasOwn(ExportWeapons, item.typeName)
        )
        .map(item => item.typeName)
].sort();

const companions: string[] = Object.entries(ExportSentinels)
    .filter(
        ([, item]) =>
            item.productCategory == "Sentinels" ||
            item.productCategory == "KubrowPets" ||
            item.productCategory == "MoaPets"
    )
    .map(([typeName]) => typeName)
    .sort();

const gear: string[] = Object.keys(ExportGear).sort();

const recipes: string[] = [
    ...Object.entries(ExportRecipes)
        .filter(([, recipe]) => !recipe.excludeFromCodex)
        .map(([typeName]) => typeName),
    // Same npm-package staleness as the resources and warframes/weapons lists above - current, real
    // blueprints (Narin's Warframe/Nunchasa/Duelist Pistols and their component blueprints) with zero
    // ExportRecipes backing at all. Pulled generically from the generated item registry instead of
    // hand-listing every blueprint of every future unexported update.
    ...Object.values(generatedItems)
        .filter(item => item.productCategory == "Recipes" && !Object.hasOwn(ExportRecipes, item.typeName))
        .map(item => item.typeName)
].sort();

// excludeFromCodex here is a mixed bag: internal quest-key items and non-item Railjack/Helminth "feature"
// progress markers, but also a few legitimate Codex-hidden rewards (Umbra Forma, fish trophies). Kept
// separate so the main recipes toggle stays clean by default and this noisier set is opt-in.
const recipesHiddenFromCodex: string[] = Object.entries(ExportRecipes)
    .filter(([, recipe]) => recipe.excludeFromCodex)
    .map(([typeName]) => typeName)
    .sort();

export const nightwaveDebugCatalog: INightwaveDebugCatalog = {
    ...appearancePools,
    decorations,
    arcanes: Object.entries(ExportArcanes)
        .filter(([, arcane]) => !arcane.excludeFromCodex)
        .map(([typeName]) => typeName)
        .sort(),
    resources,
    warframes,
    weapons,
    companions,
    gear,
    recipes,
    recipesHiddenFromCodex,
    excludedBuiltInCosmetics,
    excludedInternalHelpers,
    excludedAppearanceBundles,
    excludedMixedBundles
};
