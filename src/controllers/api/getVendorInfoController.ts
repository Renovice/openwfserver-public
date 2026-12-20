import type { RequestHandler } from "express";
import { applyStandingToVendorManifest, getVendorManifestByTypeName } from "../../services/serversideVendorsService.ts";
import { getInventory } from "../../services/inventoryService.ts";
import { getAccountForRequest, getBuildVersion } from "../../services/loginService.ts";
import { config } from "../../services/configService.ts";
import { toMongoDate } from "../../helpers/inventoryHelpers.ts";
import gameToBuildVersionInt from "../../constants/gameToBuildVersionInt.ts";
import { BV_LATEST } from "../../constants/gameVersions.ts";

export const getVendorInfoController: RequestHandler = async (req, res) => {
    let buildVersion: number;
    let accountId: string | undefined;

    if (req.query.accountId) {
        const account = await getAccountForRequest(req);
        buildVersion = getBuildVersion(req, account);
        accountId = account._id.toString();
    } else {
        buildVersion = BV_LATEST;
    }

    let manifest = getVendorManifestByTypeName(req.query.vendor as string, undefined, buildVersion);
    if (!manifest) {
        throw new Error(`Unknown vendor: ${req.query.vendor as string}`);
    }

    const teshinWeeklyRotation = config.dev?.teshinWeeklyRotation;
    if (
        teshinWeeklyRotation &&
        req.query.vendor == "/Lotus/Types/Game/VendorManifests/Hubs/TeshinHardModeVendorManifest"
    ) {
        // Copy instead of mutating: the manifest object is shared with the vendor cache.
        const items = manifest.VendorInfo.ItemManifest;
        const weekly = items.filter(item => item.RotatedWeekly);
        const shift = ((teshinWeeklyRotation % weekly.length) + weekly.length) % weekly.length;
        const rotated = [...weekly.slice(shift), ...weekly.slice(0, shift)];
        let next = 0;
        manifest = {
            ...manifest,
            VendorInfo: {
                ...manifest.VendorInfo,
                ItemManifest: items.map(item => (item.RotatedWeekly ? rotated[next++] : item))
            }
        };
    }

    // For testing purposes, authenticating with this endpoint is optional here, but would be required on live.
    if (accountId) {
        const inventory = await getInventory(accountId, "Affiliations");
        manifest = applyStandingToVendorManifest(manifest, inventory.Affiliations);
        if (config.dev?.keepVendorsExpired) {
            manifest = {
                VendorInfo: {
                    ...manifest.VendorInfo,
                    Expiry: toMongoDate(new Date(Date.now() + 5000)) // Giving 5 seconds because tenet/coda shop boots you with "Shopping session expired" at expiry
                }
            };
        }

        if (buildVersion < gameToBuildVersionInt["42.0.0"]) {
            // Coda shop breaks if an item is unknown.
            manifest.VendorInfo.ItemManifest = manifest.VendorInfo.ItemManifest.filter(
                item =>
                    item.StoreItem !=
                    "/Lotus/StoreItems/Weapons/Infested/InfestedLich/LongGuns/CodaBubonico/CodaBubonicoCannon"
            );
        }
    }

    res.json(manifest);
};
