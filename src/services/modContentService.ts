import fs from "fs";
import path from "path";
import { Types } from "mongoose";
import {
    ExportCustoms,
    ExportFlavour,
    ExportResources,
    ExportSentinels,
    ExportWarframes,
    ExportWeapons
} from "warframe-public-export-plus";
import { repoDir } from "../helpers/pathHelper.ts";
import { fromOid, toOid2 } from "../helpers/inventoryHelpers.ts";
import { logger } from "../utils/logger.ts";
import { Inventory } from "../models/inventoryModels/inventoryModel.ts";
import {
    ModInventory,
    type IModEquippedOverrideDatabase,
    type TModItemCategory
} from "../models/modContentModel.ts";
import {
    equipmentKeys,
    type IInventoryClient,
    type TEquipmentKey
} from "../types/inventoryTypes/inventoryTypes.ts";
import type { IItemConfig } from "../types/inventoryTypes/commonInventoryTypes.ts";

export type TModItemSlot =
    | "BodySkin"
    | "Helmet"
    | "Auxiliary"
    | "Syandana"
    | "Armor"
    | "WeaponSkin"
    | "Flavour"
    | "Misc"
    | "Decoration";

export interface IServerModItemManifest {
    itemType: string;
    category: TModItemCategory;
    name: string;
    slot?: TModItemSlot;
    compatibleWarframe?: string;
    count?: number;
    description?: string;
}

export interface IServerModManifest {
    schemaVersion: 1;
    modId: string;
    name: string;
    version: string;
    description?: string;
    enabled: boolean;
    autoGrant: boolean;
    items: IServerModItemManifest[];
}

export interface ILoadedServerMod {
    manifest: IServerModManifest;
    filePath: string;
    fileName: string;
}

export interface IModPluckResult {
    modId: string;
    deletedModDocs: number;
    scrubbedVanillaAccounts: number;
    removedItemTypes: string[];
    manifestDisabled: boolean;
}

export interface IModStatusSummary {
    modId: string;
    name: string;
    version: string;
    description?: string;
    enabled: boolean;
    autoGrant: boolean;
    orphaned: boolean;
    fileName?: string;
    items: IServerModItemManifest[];
    dbAccountCount: number;
    dbItemCount: number;
    dbEquippedCount: number;
}

export interface IModReloadResult {
    loadedMods: number;
    enabledMods: number;
    enabledItems: number;
    pluckedMods: IModPluckResult[];
    errors: { fileName: string; error: string }[];
}

export interface IPendingModEquippedUpdate {
    equipmentKey: TEquipmentKey;
    equipmentId: Types.ObjectId;
    configIndex: number;
    modEntries: { modId: string; skinSlotIndex: number; itemType: string }[];
}

const serverModsDir = path.join(repoDir, "mods");
const modIdPattern = /^[a-z0-9][a-z0-9._-]{1,127}$/;
const validCategories = new Set<TModItemCategory>(["WeaponSkins", "FlavourItems", "MiscItems", "ShipDecorations"]);
const validSlots = new Set<TModItemSlot>([
    "BodySkin",
    "Helmet",
    "Auxiliary",
    "Syandana",
    "Armor",
    "WeaponSkin",
    "Flavour",
    "Misc",
    "Decoration"
]);
const allowedManifestKeys = new Set([
    "schemaVersion",
    "modId",
    "name",
    "version",
    "description",
    "enabled",
    "autoGrant",
    "items"
]);
const allowedItemKeys = new Set([
    "itemType",
    "category",
    "name",
    "slot",
    "compatibleWarframe",
    "count",
    "description"
]);

let loadedModsById = new Map<string, ILoadedServerMod>();
let enabledItemToMod = new Map<string, { mod: ILoadedServerMod; item: IServerModItemManifest }>();
let allManifestItemToMod = new Map<string, { mod: ILoadedServerMod; item: IServerModItemManifest }>();
let lastLoadErrors: { fileName: string; error: string }[] = [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value == "object" && value != null && !Array.isArray(value);

const isVanillaPublicExportItem = (itemType: string): boolean => {
    return (
        Object.hasOwn(ExportCustoms, itemType) ||
        Object.hasOwn(ExportFlavour, itemType) ||
        Object.hasOwn(ExportResources, itemType) ||
        Object.hasOwn(ExportWarframes, itemType) ||
        Object.hasOwn(ExportWeapons, itemType) ||
        Object.hasOwn(ExportSentinels, itemType)
    );
};

export const validateServerModManifest = (raw: unknown, fileLabel = "mod.json"): IServerModManifest => {
    if (!isRecord(raw)) {
        throw new Error(`${fileLabel}: manifest root must be a JSON object`);
    }
    const unknownKeys = Object.keys(raw).filter(k => !allowedManifestKeys.has(k));
    if (unknownKeys.length > 0) {
        throw new Error(`${fileLabel}: unsupported manifest field(s): ${unknownKeys.join(", ")}`);
    }
    if (raw.schemaVersion !== 1) {
        throw new Error(`${fileLabel}: schemaVersion must be 1`);
    }
    if (typeof raw.modId != "string" || !modIdPattern.test(raw.modId)) {
        throw new Error(`${fileLabel}: modId must be 2-128 lowercase letters, digits, dots, underscores, or hyphens`);
    }
    if (typeof raw.name != "string" || raw.name.trim().length == 0 || raw.name.length > 160) {
        throw new Error(`${fileLabel}: name must be a non-empty string (<= 160 chars)`);
    }
    if (typeof raw.version != "string" || raw.version.trim().length == 0 || raw.version.length > 64) {
        throw new Error(`${fileLabel}: version must be a non-empty string (<= 64 chars)`);
    }
    if (raw.description !== undefined && (typeof raw.description != "string" || raw.description.length > 512)) {
        throw new Error(`${fileLabel}: description must be a string (<= 512 chars)`);
    }
    if (typeof raw.enabled != "boolean") {
        throw new Error(`${fileLabel}: enabled must be a boolean`);
    }
    const autoGrant = raw.autoGrant === undefined ? true : raw.autoGrant;
    if (typeof autoGrant != "boolean") {
        throw new Error(`${fileLabel}: autoGrant must be a boolean`);
    }
    if (!Array.isArray(raw.items) || raw.items.length == 0) {
        throw new Error(`${fileLabel}: items must be a non-empty array`);
    }

    const seenTypes = new Set<string>();
    const items: IServerModItemManifest[] = [];
    for (const [index, rawItem] of raw.items.entries()) {
        if (!isRecord(rawItem)) {
            throw new Error(`${fileLabel}: items[${index}] must be an object`);
        }
        const unknownItemKeys = Object.keys(rawItem).filter(k => !allowedItemKeys.has(k));
        if (unknownItemKeys.length > 0) {
            throw new Error(`${fileLabel}: items[${index}] has unsupported field(s): ${unknownItemKeys.join(", ")}`);
        }
        if (typeof rawItem.itemType != "string" || !rawItem.itemType.startsWith("/Lotus/") || rawItem.itemType.length > 256) {
            throw new Error(`${fileLabel}: items[${index}].itemType must start with /Lotus/`);
        }
        if (seenTypes.has(rawItem.itemType)) {
            throw new Error(`${fileLabel}: duplicate itemType ${rawItem.itemType}`);
        }
        if (isVanillaPublicExportItem(rawItem.itemType)) {
            throw new Error(
                `${fileLabel}: itemType ${rawItem.itemType} already exists in vanilla Public Export; refusing to shadow vanilla items`
            );
        }
        if (typeof rawItem.category != "string" || !validCategories.has(rawItem.category as TModItemCategory)) {
            throw new Error(`${fileLabel}: items[${index}].category must be one of ${[...validCategories].join(", ")}`);
        }
        if (typeof rawItem.name != "string" || rawItem.name.trim().length == 0 || rawItem.name.length > 160) {
            throw new Error(`${fileLabel}: items[${index}].name must be a non-empty string`);
        }
        if (rawItem.slot !== undefined && (typeof rawItem.slot != "string" || !validSlots.has(rawItem.slot as TModItemSlot))) {
            throw new Error(`${fileLabel}: items[${index}].slot is invalid`);
        }
        if (
            rawItem.compatibleWarframe !== undefined &&
            (typeof rawItem.compatibleWarframe != "string" || !rawItem.compatibleWarframe.startsWith("/Lotus/"))
        ) {
            throw new Error(`${fileLabel}: items[${index}].compatibleWarframe must start with /Lotus/`);
        }
        let count = 1;
        if (rawItem.count !== undefined) {
            if (!Number.isInteger(rawItem.count) || (rawItem.count as number) < 1 || (rawItem.count as number) > 999_999) {
                throw new Error(`${fileLabel}: items[${index}].count must be an integer between 1 and 999999`);
            }
            count = rawItem.count as number;
        }
        if (rawItem.description !== undefined && typeof rawItem.description != "string") {
            throw new Error(`${fileLabel}: items[${index}].description must be a string`);
        }
        seenTypes.add(rawItem.itemType);
        items.push({
            itemType: rawItem.itemType,
            category: rawItem.category as TModItemCategory,
            name: rawItem.name,
            slot: rawItem.slot as TModItemSlot | undefined,
            compatibleWarframe: rawItem.compatibleWarframe,
            count,
            description: rawItem.description
        });
    }

    return {
        schemaVersion: 1,
        modId: raw.modId,
        name: raw.name,
        version: raw.version,
        description: raw.description,
        enabled: raw.enabled,
        autoGrant,
        items
    };
};

export const loadServerModManifestsFromDisk = (modsRoot = serverModsDir): {
    mods: ILoadedServerMod[];
    errors: { fileName: string; error: string }[];
} => {
    fs.mkdirSync(modsRoot, { recursive: true });
    const entries = fs
        .readdirSync(modsRoot, { withFileTypes: true })
        .filter(e => e.isFile() && e.name.endsWith(".json") && !e.name.startsWith("."))
        .map(e => e.name)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const mods: ILoadedServerMod[] = [];
    const errors: { fileName: string; error: string }[] = [];
    const seenModIds = new Map<string, string>();
    const claimedItemTypes = new Map<string, string>();

    for (const fileName of entries) {
        const filePath = path.join(modsRoot, fileName);
        try {
            const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
            const manifest = validateServerModManifest(raw, fileName);
            const prevModFile = seenModIds.get(manifest.modId);
            if (prevModFile) {
                throw new Error(`duplicate modId "${manifest.modId}" (already defined in ${prevModFile})`);
            }
            for (const item of manifest.items) {
                const prevOwner = claimedItemTypes.get(item.itemType);
                if (prevOwner) {
                    throw new Error(`itemType ${item.itemType} conflicts with mod "${prevOwner}"`);
                }
            }
            seenModIds.set(manifest.modId, fileName);
            for (const item of manifest.items) {
                claimedItemTypes.set(item.itemType, manifest.modId);
            }
            mods.push({ manifest, filePath, fileName });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.error(`[ServerMods] Skipping invalid mod manifest ${fileName}: ${message}`);
            errors.push({ fileName, error: message });
        }
    }

    return { mods, errors };
};

const rebuildInMemoryRegistry = (mods: ILoadedServerMod[], errors: { fileName: string; error: string }[]): void => {
    const nextById = new Map<string, ILoadedServerMod>();
    const nextEnabledItems = new Map<string, { mod: ILoadedServerMod; item: IServerModItemManifest }>();
    const nextAllItems = new Map<string, { mod: ILoadedServerMod; item: IServerModItemManifest }>();

    for (const loaded of mods) {
        nextById.set(loaded.manifest.modId, loaded);
        for (const item of loaded.manifest.items) {
            nextAllItems.set(item.itemType, { mod: loaded, item });
            if (loaded.manifest.enabled) {
                nextEnabledItems.set(item.itemType, { mod: loaded, item });
            }
        }
    }

    loadedModsById = nextById;
    enabledItemToMod = nextEnabledItems;
    allManifestItemToMod = nextAllItems;
    lastLoadErrors = errors;
};

export const getEnabledModCatalog = (): { modId: string; modName: string; item: IServerModItemManifest }[] => {
    const out: { modId: string; modName: string; item: IServerModItemManifest }[] = [];
    for (const loaded of loadedModsById.values()) {
        if (!loaded.manifest.enabled) continue;
        for (const item of loaded.manifest.items) {
            out.push({ modId: loaded.manifest.modId, modName: loaded.manifest.name, item });
        }
    }
    return out;
};

export const getLastModLoadErrors = (): { fileName: string; error: string }[] => [...lastLoadErrors];

const scrubItemTypesFromVanillaInventories = async (itemTypes: readonly string[]): Promise<number> => {
    if (itemTypes.length == 0) return 0;
    const itemTypeSet = new Set(itemTypes);
    const orClauses: Record<string, unknown>[] = [
        { "WeaponSkins.ItemType": { $in: itemTypes } },
        { "FlavourItems.ItemType": { $in: itemTypes } },
        { "MiscItems.ItemType": { $in: itemTypes } },
        { "ShipDecorations.ItemType": { $in: itemTypes } },
        ...equipmentKeys.map(key => ({ [`${key}.Configs.Skins`]: { $in: itemTypes } }))
    ];

    const inventories = await Inventory.find({ $or: orClauses });
    let scrubbedAccounts = 0;

    for (const inv of inventories) {
        let modified = false;

        for (let i = inv.WeaponSkins.length - 1; i >= 0; --i) {
            if (itemTypeSet.has(inv.WeaponSkins[i].ItemType)) {
                inv.WeaponSkins.splice(i, 1);
                modified = true;
            }
        }
        for (let i = inv.FlavourItems.length - 1; i >= 0; --i) {
            if (itemTypeSet.has(inv.FlavourItems[i].ItemType)) {
                inv.FlavourItems.splice(i, 1);
                modified = true;
            }
        }
        for (let i = inv.MiscItems.length - 1; i >= 0; --i) {
            if (itemTypeSet.has(inv.MiscItems[i].ItemType)) {
                inv.MiscItems.splice(i, 1);
                modified = true;
            }
        }
        for (let i = inv.ShipDecorations.length - 1; i >= 0; --i) {
            if (itemTypeSet.has(inv.ShipDecorations[i].ItemType)) {
                inv.ShipDecorations.splice(i, 1);
                modified = true;
            }
        }
        for (const eqKey of equipmentKeys) {
            for (const eq of inv[eqKey]) {
                for (const cfg of eq.Configs) {
                    if (!cfg.Skins) continue;
                    for (let s = 0; s < cfg.Skins.length; ++s) {
                        if (itemTypeSet.has(cfg.Skins[s])) {
                            cfg.Skins[s] = "";
                            modified = true;
                        }
                    }
                }
            }
        }

        if (modified) {
            await inv.save();
            ++scrubbedAccounts;
        }
    }

    return scrubbedAccounts;
};

const pruneStaleItemsForEnabledMod = async (loaded: ILoadedServerMod): Promise<number> => {
    const activeTypes = new Set(loaded.manifest.items.map(i => i.itemType));
    const docs = await ModInventory.find({ modId: loaded.manifest.modId });
    const removedTypes = new Set<string>();

    for (const doc of docs) {
        let changed = false;
        for (let i = doc.items.length - 1; i >= 0; --i) {
            if (!activeTypes.has(doc.items[i].itemType)) {
                removedTypes.add(doc.items[i].itemType);
                doc.items.splice(i, 1);
                changed = true;
            }
        }
        for (let i = doc.equippedOverrides.length - 1; i >= 0; --i) {
            if (!activeTypes.has(doc.equippedOverrides[i].itemType)) {
                removedTypes.add(doc.equippedOverrides[i].itemType);
                doc.equippedOverrides.splice(i, 1);
                changed = true;
            }
        }
        if (changed) {
            doc.updatedAt = new Date();
            await doc.save();
        }
    }

    if (removedTypes.size > 0) {
        await scrubItemTypesFromVanillaInventories([...removedTypes]);
    }
    return removedTypes.size;
};

export const pluckMod = async (
    modId: string,
    options?: { disableManifest?: boolean }
): Promise<IModPluckResult> => {
    const itemTypes = new Set<string>();
    const loaded = loadedModsById.get(modId);
    if (loaded) {
        for (const item of loaded.manifest.items) {
            itemTypes.add(item.itemType);
        }
    }

    const dbDocs = await ModInventory.find({ modId });
    for (const doc of dbDocs) {
        for (const t of doc.knownItemTypes) itemTypes.add(t);
        for (const item of doc.items) itemTypes.add(item.itemType);
        for (const eq of doc.equippedOverrides) itemTypes.add(eq.itemType);
    }

    const deleteResult = await ModInventory.deleteMany({ modId });
    const removedItemTypes = [...itemTypes].sort();
    const scrubbedVanillaAccounts = await scrubItemTypesFromVanillaInventories(removedItemTypes);

    let manifestDisabled = false;
    if (options?.disableManifest && loaded && fs.existsSync(loaded.filePath)) {
        const updated: IServerModManifest = { ...loaded.manifest, enabled: false };
        fs.writeFileSync(loaded.filePath, JSON.stringify(updated, null, 2) + "\n", "utf8");
        manifestDisabled = true;
        const { mods, errors } = loadServerModManifestsFromDisk();
        rebuildInMemoryRegistry(mods, errors);
    }

    logger.info(
        `[ServerMods] Plucked mod "${modId}": deleted ${deleteResult.deletedCount} mod_inventories doc(s), scrubbed ${scrubbedVanillaAccounts} vanilla account(s), ${removedItemTypes.length} itemType(s)`
    );

    return {
        modId,
        deletedModDocs: deleteResult.deletedCount,
        scrubbedVanillaAccounts,
        removedItemTypes,
        manifestDisabled
    };
};

export const pluckAllMods = async (options?: { disableManifests?: boolean }): Promise<IModPluckResult[]> => {
    const distinctDbModIds = (await ModInventory.distinct("modId")).filter((id): id is string => typeof id == "string");
    const modIds = new Set<string>([...loadedModsById.keys(), ...distinctDbModIds]);
    const results: IModPluckResult[] = [];
    for (const modId of [...modIds].sort()) {
        results.push(await pluckMod(modId, { disableManifest: options?.disableManifests }));
    }
    return results;
};

export const toggleServerMod = async (
    modId: string,
    enabled: boolean
): Promise<{ modId: string; enabled: boolean; pluck?: IModPluckResult }> => {
    const loaded = loadedModsById.get(modId);
    if (!loaded || !fs.existsSync(loaded.filePath)) {
        throw new Error(`Mod manifest "${modId}" was not found in mods/`);
    }

    const updated: IServerModManifest = { ...loaded.manifest, enabled };
    fs.writeFileSync(loaded.filePath, JSON.stringify(updated, null, 2) + "\n", "utf8");

    const { mods, errors } = loadServerModManifestsFromDisk();
    rebuildInMemoryRegistry(mods, errors);

    if (!enabled) {
        const pluck = await pluckMod(modId, { disableManifest: false });
        return { modId, enabled: false, pluck };
    }

    return { modId, enabled: true };
};

export const reloadAndReconcileServerMods = async (): Promise<IModReloadResult> => {
    const { mods, errors } = loadServerModManifestsFromDisk();
    rebuildInMemoryRegistry(mods, errors);

    const dbModIds = (await ModInventory.distinct("modId")).filter((id): id is string => typeof id == "string");
    const pluckedMods: IModPluckResult[] = [];

    for (const dbModId of dbModIds) {
        const loaded = loadedModsById.get(dbModId);
        if (!loaded || !loaded.manifest.enabled) {
            pluckedMods.push(await pluckMod(dbModId, { disableManifest: false }));
        }
    }

    for (const loaded of loadedModsById.values()) {
        if (loaded.manifest.enabled) {
            await pruneStaleItemsForEnabledMod(loaded);
        }
    }

    const enabledMods = mods.filter(m => m.manifest.enabled);
    const enabledItems = enabledMods.reduce((sum, m) => sum + m.manifest.items.length, 0);

    logger.info(
        `[ServerMods] Loaded ${enabledMods.length}/${mods.length} enabled server mod(s) (${enabledItems} non-vanilla item(s)); auto-plucked ${pluckedMods.length} disabled/removed mod(s)`
    );

    return {
        loadedMods: mods.length,
        enabledMods: enabledMods.length,
        enabledItems,
        pluckedMods,
        errors
    };
};

export const getServerModStatusSummaries = async (): Promise<IModStatusSummary[]> => {
    const dbStats = await ModInventory.aggregate<{
        _id: string;
        accountCount: number;
        itemCount: number;
        equippedCount: number;
        knownItemTypes: string[][];
    }>([
        {
            $group: {
                _id: "$modId",
                accountCount: { $sum: 1 },
                itemCount: { $sum: { $size: "$items" } },
                equippedCount: { $sum: { $size: "$equippedOverrides" } },
                knownItemTypes: { $push: "$knownItemTypes" }
            }
        }
    ]);
    const statsByModId = new Map(dbStats.map(s => [s._id, s]));
    const summaries: IModStatusSummary[] = [];

    for (const loaded of loadedModsById.values()) {
        const stat = statsByModId.get(loaded.manifest.modId);
        summaries.push({
            modId: loaded.manifest.modId,
            name: loaded.manifest.name,
            version: loaded.manifest.version,
            description: loaded.manifest.description,
            enabled: loaded.manifest.enabled,
            autoGrant: loaded.manifest.autoGrant,
            orphaned: false,
            fileName: loaded.fileName,
            items: loaded.manifest.items,
            dbAccountCount: stat?.accountCount ?? 0,
            dbItemCount: stat?.itemCount ?? 0,
            dbEquippedCount: stat?.equippedCount ?? 0
        });
        statsByModId.delete(loaded.manifest.modId);
    }

    for (const [orphanModId, stat] of statsByModId.entries()) {
        const uniqueTypes = [...new Set(stat.knownItemTypes.flat())].sort();
        summaries.push({
            modId: orphanModId,
            name: `${orphanModId} (orphaned DB entries)`,
            version: "unknown",
            enabled: false,
            autoGrant: false,
            orphaned: true,
            items: uniqueTypes.map(itemType => ({
                itemType,
                category: "WeaponSkins",
                name: itemType.split("/").pop() ?? itemType
            })),
            dbAccountCount: stat.accountCount,
            dbItemCount: stat.itemCount,
            dbEquippedCount: stat.equippedCount
        });
    }

    return summaries.sort((a, b) => a.modId.localeCompare(b.modId));
};

const ensureAutoGrantedModsForAccount = async (accountId: Types.ObjectId): Promise<void> => {
    const autoGrantMods = [...loadedModsById.values()].filter(m => m.manifest.enabled && m.manifest.autoGrant);
    if (autoGrantMods.length == 0) return;

    const existingDocs = await ModInventory.find({
        accountOwnerId: accountId,
        modId: { $in: autoGrantMods.map(m => m.manifest.modId) }
    });
    const docByModId = new Map(existingDocs.map(d => [d.modId, d]));

    for (const loaded of autoGrantMods) {
        const { modId, items } = loaded.manifest;
        const doc = docByModId.get(modId);
        const manifestTypes = items.map(i => i.itemType);

        if (!doc) {
            await ModInventory.create({
                accountOwnerId: accountId,
                modId,
                items: items.map(item => ({
                    _id: new Types.ObjectId(),
                    itemType: item.itemType,
                    category: item.category,
                    count: item.count ?? 1,
                    isNewItem: true
                })),
                equippedOverrides: [],
                knownItemTypes: manifestTypes,
                updatedAt: new Date()
            });
            continue;
        }

        let changed = false;
        const existingTypes = new Set(doc.items.map(i => i.itemType));
        const knownSet = new Set(doc.knownItemTypes);

        for (const item of items) {
            if (!existingTypes.has(item.itemType)) {
                doc.items.push({
                    _id: new Types.ObjectId(),
                    itemType: item.itemType,
                    category: item.category,
                    count: item.count ?? 1,
                    isNewItem: true
                });
                changed = true;
            }
            if (!knownSet.has(item.itemType)) {
                doc.knownItemTypes.push(item.itemType);
                knownSet.add(item.itemType);
                changed = true;
            }
        }

        if (changed) {
            doc.updatedAt = new Date();
            await doc.save();
        }
    }
};

export const overlayModContentsOnInventoryResponse = async (
    accountId: Types.ObjectId,
    inventoryResponse: IInventoryClient,
    buildVersion: number
): Promise<void> => {
    const enabledModIds = [...loadedModsById.values()]
        .filter(m => m.manifest.enabled)
        .map(m => m.manifest.modId);
    if (enabledModIds.length == 0) return;

    await ensureAutoGrantedModsForAccount(accountId);

    const modDocs = await ModInventory.find({
        accountOwnerId: accountId,
        modId: { $in: enabledModIds }
    });
    if (modDocs.length == 0) return;

    const existingWeaponSkins = new Set(inventoryResponse.WeaponSkins.map(s => s.ItemType));
    const existingFlavour = new Set(inventoryResponse.FlavourItems.map(f => f.ItemType));

    for (const doc of modDocs) {
        for (const item of doc.items) {
            if (!enabledItemToMod.has(item.itemType)) continue;
            switch (item.category) {
                case "WeaponSkins":
                    if (!existingWeaponSkins.has(item.itemType)) {
                        inventoryResponse.WeaponSkins.push({
                            ItemType: item.itemType,
                            ItemId: toOid2(item._id, buildVersion),
                            ...(item.favorite ? { Favorite: true } : {}),
                            ...(item.isNewItem ? { IsNew: true } : {})
                        });
                        existingWeaponSkins.add(item.itemType);
                    }
                    break;
                case "FlavourItems":
                    if (!existingFlavour.has(item.itemType)) {
                        inventoryResponse.FlavourItems.push({ ItemType: item.itemType });
                        existingFlavour.add(item.itemType);
                    }
                    break;
                case "MiscItems": {
                    const existing = inventoryResponse.MiscItems.find(x => x.ItemType == item.itemType);
                    if (existing) {
                        existing.ItemCount += item.count;
                    } else {
                        inventoryResponse.MiscItems.push({ ItemType: item.itemType, ItemCount: item.count });
                    }
                    break;
                }
                case "ShipDecorations": {
                    const existing = inventoryResponse.ShipDecorations.find(x => x.ItemType == item.itemType);
                    if (existing) {
                        existing.ItemCount += item.count;
                    } else {
                        inventoryResponse.ShipDecorations.push({ ItemType: item.itemType, ItemCount: item.count });
                    }
                    break;
                }
            }
        }

        for (const ov of doc.equippedOverrides) {
            if (!enabledItemToMod.has(ov.itemType)) continue;
            const list = inventoryResponse[ov.equipmentKey];
            const targetId = ov.equipmentId.toString();
            const equipment = list.find(eq => fromOid(eq.ItemId) == targetId);
            if (!equipment) continue;
            const cfg = equipment.Configs[ov.configIndex] as IItemConfig | undefined;
            if (!cfg) continue;
            cfg.Skins ??= [];
            while (cfg.Skins.length <= ov.skinSlotIndex) {
                cfg.Skins.push("");
            }
            cfg.Skins[ov.skinSlotIndex] = ov.itemType;
        }
    }
};

/**
 * Strips any non-vanilla modded skin ItemTypes out of a Config before it is written to the vanilla
 * `inventories` collection, returning the isolated `mod_inventories` override payload to persist.
 */
export const extractModdedSkinsFromConfig = (
    equipmentKey: TEquipmentKey,
    equipmentId: Types.ObjectId,
    configIndex: number,
    config: IItemConfig
): IPendingModEquippedUpdate | undefined => {
    if (!config.Skins) return undefined;

    const modEntries: { modId: string; skinSlotIndex: number; itemType: string }[] = [];
    for (let slotIndex = 0; slotIndex < config.Skins.length; ++slotIndex) {
        const skinType = config.Skins[slotIndex];
        if (!skinType) continue;
        const enabledMatch = enabledItemToMod.get(skinType);
        if (enabledMatch) {
            modEntries.push({
                modId: enabledMatch.mod.manifest.modId,
                skinSlotIndex: slotIndex,
                itemType: skinType
            });
            // Keep vanilla inventories 100% pure: store empty slot in vanilla DB
            config.Skins[slotIndex] = "";
        } else if (allManifestItemToMod.has(skinType)) {
            // Disabled mod skin still lingering on client cache: strip it cleanly
            config.Skins[slotIndex] = "";
        }
    }

    return {
        equipmentKey,
        equipmentId,
        configIndex,
        modEntries
    };
};

export const commitPendingModEquippedUpdates = async (
    accountId: string | Types.ObjectId,
    updates: readonly IPendingModEquippedUpdate[]
): Promise<void> => {
    if (updates.length == 0) return;
    const ownerOid = typeof accountId == "string" ? new Types.ObjectId(accountId) : accountId;

    const docs = await ModInventory.find({ accountOwnerId: ownerOid });
    if (docs.length == 0 && updates.every(u => u.modEntries.length == 0)) return;

    const docByModId = new Map(docs.map(d => [d.modId, d]));
    const touchedDocs = new Set<string>();

    for (const update of updates) {
        const eqIdStr = update.equipmentId.toString();

        // Remove any prior overrides for this (equipmentKey, equipmentId, configIndex) across all mods
        for (const doc of docByModId.values()) {
            const before = doc.equippedOverrides.length;
            for (let i = doc.equippedOverrides.length - 1; i >= 0; --i) {
                const ov = doc.equippedOverrides[i];
                if (
                    ov.equipmentKey == update.equipmentKey &&
                    ov.equipmentId.toString() == eqIdStr &&
                    ov.configIndex == update.configIndex
                ) {
                    doc.equippedOverrides.splice(i, 1);
                }
            }
            if (doc.equippedOverrides.length != before) {
                touchedDocs.add(doc.modId);
            }
        }

        // Write new active mod overrides into their owning mod_inventories document
        for (const entry of update.modEntries) {
            let doc = docByModId.get(entry.modId);
            if (!doc) {
                const loaded = loadedModsById.get(entry.modId);
                if (!loaded) continue;
                doc = await ModInventory.create({
                    accountOwnerId: ownerOid,
                    modId: entry.modId,
                    items: loaded.manifest.items.map(i => ({
                        _id: new Types.ObjectId(),
                        itemType: i.itemType,
                        category: i.category,
                        count: i.count ?? 1
                    })),
                    equippedOverrides: [],
                    knownItemTypes: loaded.manifest.items.map(i => i.itemType),
                    updatedAt: new Date()
                });
                docByModId.set(entry.modId, doc);
            }
            const override: IModEquippedOverrideDatabase = {
                equipmentKey: update.equipmentKey,
                equipmentId: update.equipmentId,
                configIndex: update.configIndex,
                skinSlotIndex: entry.skinSlotIndex,
                itemType: entry.itemType
            };
            doc.equippedOverrides.push(override);
            if (!doc.knownItemTypes.includes(entry.itemType)) {
                doc.knownItemTypes.push(entry.itemType);
            }
            touchedDocs.add(entry.modId);
        }
    }

    for (const modId of touchedDocs) {
        const doc = docByModId.get(modId);
        if (doc) {
            doc.updatedAt = new Date();
            await doc.save();
        }
    }
};

export const updateModWeaponSkinFlags = async (
    accountId: string | Types.ObjectId,
    itemId: string,
    changes: { Favorite?: boolean; IsNew?: boolean }
): Promise<boolean> => {
    if (!Types.ObjectId.isValid(itemId)) return false;
    const ownerOid = typeof accountId == "string" ? new Types.ObjectId(accountId) : accountId;
    const doc = await ModInventory.findOne({ accountOwnerId: ownerOid, "items._id": new Types.ObjectId(itemId) });
    if (!doc) return false;
    const item = doc.items.id(itemId);
    if (!item) return false;

    if ("Favorite" in changes) {
        item.favorite = changes.Favorite;
    }
    if ("IsNew" in changes) {
        item.isNewItem = changes.IsNew;
    }
    doc.updatedAt = new Date();
    await doc.save();
    return true;
};

export const selfTestModContent = (): boolean => {
    try {
        const valid = validateServerModManifest(
            {
                schemaVersion: 1,
                modId: "test-custom-skin",
                name: "Test Custom Skin",
                version: "1.0.0",
                enabled: true,
                autoGrant: true,
                items: [
                    {
                        itemType: "/Lotus/Upgrades/Skins/Excalibur/RenoviceSelfTestNonVanillaSkin",
                        category: "WeaponSkins",
                        name: "Test Non-Vanilla Skin",
                        slot: "BodySkin",
                        compatibleWarframe: "/Lotus/Powersuits/Excalibur/ExcaliburBaseSuit"
                    }
                ]
            },
            "selftest.json"
        );
        if (valid.items.length != 1) return false;

        // Must reject vanilla Public Export collisions so vanilla items can never be shadowed or plucked
        for (const invalid of [
            {
                schemaVersion: 1,
                modId: "bad-vanilla-shadow",
                name: "Bad",
                version: "1.0.0",
                enabled: true,
                items: [
                    {
                        itemType: "/Lotus/Upgrades/Skins/Excalibur/ExcaliburDeluxeSkin",
                        category: "WeaponSkins",
                        name: "Shadow"
                    }
                ]
            },
            {
                schemaVersion: 2,
                modId: "bad-schema",
                name: "Bad",
                version: "1.0.0",
                enabled: true,
                items: [{ itemType: "/Lotus/Upgrades/Skins/Excalibur/FakeX", category: "WeaponSkins", name: "X" }]
            },
            {
                schemaVersion: 1,
                modId: "INVALID ID",
                name: "Bad",
                version: "1.0.0",
                enabled: true,
                items: [{ itemType: "/Lotus/Upgrades/Skins/Excalibur/FakeY", category: "WeaponSkins", name: "Y" }]
            }
        ]) {
            try {
                validateServerModManifest(invalid, "invalid.json");
                return false;
            } catch {
                // expected
            }
        }

        // Verify extraction keeps vanilla Skins[] pure while capturing the modded slot override
        const prevById = loadedModsById;
        const prevEnabled = enabledItemToMod;
        const prevAll = allManifestItemToMod;
        try {
            const loaded: ILoadedServerMod = {
                manifest: valid,
                filePath: "selftest.json",
                fileName: "selftest.json"
            };
            rebuildInMemoryRegistry([loaded], []);
            const cfg: IItemConfig = {
                Skins: [
                    "/Lotus/Upgrades/Skins/Excalibur/ExcaliburHelmet",
                    "/Lotus/Upgrades/Skins/Excalibur/RenoviceSelfTestNonVanillaSkin"
                ]
            };
            const extracted = extractModdedSkinsFromConfig("Suits", new Types.ObjectId(), 0, cfg);
            if (!extracted || extracted.modEntries.length != 1) return false;
            if (cfg.Skins![0] != "/Lotus/Upgrades/Skins/Excalibur/ExcaliburHelmet") return false;
            if (cfg.Skins![1] != "") return false;
            if (extracted.modEntries[0].skinSlotIndex != 1) return false;
            if (extracted.modEntries[0].modId != "test-custom-skin") return false;
        } finally {
            loadedModsById = prevById;
            enabledItemToMod = prevEnabled;
            allManifestItemToMod = prevAll;
        }

        return true;
    } catch {
        return false;
    }
};
