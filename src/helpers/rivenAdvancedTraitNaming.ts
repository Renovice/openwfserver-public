import { currentRivenContracts } from "../services/currentPublicExportService.ts";

/**
 * Riven Splicing (added with the "Iceblade of Narin" update) introduced "advanced traits" - a new category
 * of Riven stat that only ever appears as a splice result, never from normal rolling. The bundled
 * warframe-riven-info webui tool (static/webui's RivenParser.js, served from node_modules) predates this
 * entirely and has no entries for them, so any unveiled Riven carrying one fails to parse client-side
 * ("[Malformed Riven]" in the mods list, a crash in the standalone riven-tool page).
 *
 * Neither warframe-public-export-plus nor our own generated metadata registry carry Riven flavor-text
 * fragments, so these prefix/suffix name fragments and English display names were read directly from the
 * current client's LanguagesBin (/Lotus/Language/Omega/*Prefix, *Suffix, VerboseTrait_*) via the
 * metadata-editor decoder, the same way Entropic Kuva and the Narin/Nunchasa content gaps were found. The
 * per-category value coefficients come from currentRivenContracts (also current-client-derived).
 */
const advancedTraitNaming: Readonly<Record<string, { prefix: string; suffix: string; verboseName: string }>> = {
    WeaponWeakpointDamage: { prefix: "eni", suffix: "vo", verboseName: "Weak Point Damage" },
    WeaponWeakpointCriticalChance: { prefix: "exiti", suffix: "eus", verboseName: "Weak Point Critical Chance" },
    WeaponAmmoEfficiency: { prefix: "parci", suffix: "pia", verboseName: "Ammo Efficiency" },
    WeaponMagazineReloadHolstered: { prefix: "parci", suffix: "pia", verboseName: "Magazine Reload While Holstered" },
    WeaponStatusDamage: { prefix: "plaga", suffix: "mna", verboseName: "Status Damage" },
    WeaponGasDamageMod: { prefix: "cali", suffix: "fel", verboseName: "Gas Damage" },
    WeaponCorrosiveDamageMod: { prefix: "cori", suffix: "or", verboseName: "Corrosive Damage" },
    WeaponViralDamageMod: { prefix: "cari", suffix: "sco", verboseName: "Viral Damage" },
    WeaponRadiationDamageMod: { prefix: "radi", suffix: "lo", verboseName: "Radiation Damage" },
    WeaponBlastDamageMod: { prefix: "fraga", suffix: "tus", verboseName: "Blast Damage" },
    WeaponMagneticDamageMod: { prefix: "magni", suffix: "bra", verboseName: "Magnetic Damage" },
    WeaponFactionDamageOrokin: { prefix: "effi", suffix: "tas", verboseName: "Damage vs Orokin" },
    WeaponFactionDamageTechrot: { prefix: "muti", suffix: "gia", verboseName: "Damage vs Techrot" },
    WeaponFactionDamageScaldra: { prefix: "exsi", suffix: "llo", verboseName: "Damage vs Scaldra" },
    WeaponMeleeHeavyAttackDamageMod: { prefix: "laci", suffix: "nus", verboseName: "Heavy Attack Damage" },
    WeaponMeleeHeavyAttackChargeMod: { prefix: "laci", suffix: "nus", verboseName: "Heavy Attack Windup Speed" },
    WeaponMeleeParryAngleMod: { prefix: "laci", suffix: "nus", verboseName: "Parry Angle" },
    WeaponMeleeSlamDamageMod: { prefix: "laci", suffix: "nus", verboseName: "Slam Damage" }
};

export interface IRivenTagsEntry {
    tag: string;
    value: number;
    prefix: string;
    suffix: string;
}

/**
 * Builds the missing advanced-trait entries for every Riven category's riven_tags.json-shaped list, keyed
 * by the same short category name (e.g. "LotusRifleRandomModRare") warframe-riven-info uses.
 */
export const buildAdvancedTraitRivenTagsPatch = (): Record<string, IRivenTagsEntry[]> => {
    const patch: Record<string, IRivenTagsEntry[]> = {};
    for (const [typeName, contract] of Object.entries(currentRivenContracts)) {
        const category = typeName.split("/").pop()!;
        const entries: IRivenTagsEntry[] = [];
        for (const entry of contract.entries) {
            if (!entry.isAdvancedTrait) continue;
            const naming = (advancedTraitNaming as Record<string, (typeof advancedTraitNaming)[string] | undefined>)[
                entry.tag
            ];
            if (!naming) throw new Error(`no webui naming known for advanced Riven trait ${entry.tag}`);
            entries.push({
                tag: entry.tag,
                value: entry.upgradeValues[0].value,
                prefix: naming.prefix,
                suffix: naming.suffix
            });
        }
        if (entries.length != 0) patch[category] = entries;
    }
    return patch;
};
