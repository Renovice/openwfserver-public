# SpaceNinjaServer `config.json` Reference

`config.json` is organized into 10 gameplay-first sections. Every key is hydrated transparently by `src/helpers/configLayoutHelper.ts` into SpaceNinjaServer's runtime `IConfig` structure (`worldState`, `serversideQualityOfLife`, `privateServerTuning`, and top-level server settings), and `saveConfig()` writes updates back into the same 10-section layout while preserving all section titles and `_vanilla` hints.

## 1. `resourcesAndRewards`
- **Global Boosters (`creditBoostMultiplier`, `affinityBoostMultiplier`, `resourceBoostMultiplier`):** Client-visible global event boosters (vanilla: `0` = OFF, `2` = DE event strength, `3+` = stronger; do not use `1`). Sole owners of ordinary credits, affinity, and live resource pickups.
- **`missionTypeRewardMultipliers`:** Exact DE mission-type owners (`MT_SURVIVAL`, `MT_DEFENSE`, `MT_TAU_WAR`, `MT_HIGHWAY` [Ringway], `MT_NIGHT_WALK` [Black Rain], `MT_RACKET`, `MT_MAYHEM`, `MT_CONVOY_DEFENSE`, etc.) for server-generated node reward rows. Dedicated systems below take priority and never stack; unknown future mission types default to `1`.
- **Spy & Caches:** `spyVaultRewardMultiplier` (`VaultsCracked`) and `enemyCacheRewardMultiplier` (`EnemyCachesFound`).
- **Railjack:** `railjackMissionRewardMultiplier` (main deck + Pontis Talents + SP Steel Essence), `railjackMandatoryObjectiveRewardMultiplier` (POI Rot A), `railjackOptionalObjectiveRewardMultiplier` (POI Rot B), `railjackEndOfMissionBonusResourceBundleMultiplier` (faction resource bundles / CrewBattleNode560-561 Arcane roll), `railjackVoidStormRewardMultiplier` (Void Storm + Granum Bucks).
- **Mission Systems:** `bountyRewardMultiplier`, `alertRewardMultiplier`, `sortieRewardMultiplier`, `archonHuntRewardMultiplier`, `eventMissionRewardMultiplier`, `questMissionRewardMultiplier`, `periodicMissionRewardMultiplier` (SP Incursions, Arbitrations, Nightmare, Kuva Siphon/Flood, Invasions, Orokin Vaults, Purgatory).
- **Endgame Modes:** `netracellRewardMultiplier`, `deepArchimedeaMultiplier`, `temporalArchimedeaMultiplier`, `descendiaMultiplier`, `icebindRewardMultiplier` (guaranteed Riven Splicer + Silver/Gold chests; Cryobell Sumdali never scaled), `invasionBattlePayMultiplier`.
- **Duviri & 1999 Calendar:** `duviriMissionRewardMultiplier`, `circuitRewardMultiplier`, `circuitProgressMultiplier`, `calendar1999RewardMultiplier`.
- **Currencies & Relics:** `entropicKuvaRewardMultiplier` (`0` = follow source, `1` = always vanilla, `2+` = override without stacking), `missionPlatinumReward`, `missionRegalAyaReward`, `relicRewards` (`mode: "rolled"` vanilla or `"allOfRefinementRarity"`).

## 2. `syndicates`
- `standingRewardMultiplier` (vanilla `1`), `noDailyStandingLimits` (vanilla `false`), `customDailyStandingLimit` (`enabled: false`, `cap`), `noSyndicateRivalLoss` (vanilla `false` — keeps Allied `+50%`, skips Opposed `-50%` and Enemy `-100%`).
- `syndicateRankCurve`: per-rank capacity spans (`R0..R5`, vanilla `5000 / 22000 / 44000 / 70000 / 99000 / 132000`). Changing caps losslessly rebases saves and preserves overflow if a cap is lowered.
- `specialSyndicateRankCurve`: custom spans for Plague Star (`R0..R3`) and Cephalon Simaris (`maxStanding`, vanilla `125000`).

## 3. `marketAndCosmetics`
- `arsenalCosmetics`: `unlockTennoGen`, `showAllCosmeticsInArsenal`, `allowPlatBundleLinks`, and `fallbackPrices` (used only for unpriced/sentinel hidden cosmetics outside genuine Platinum bundles). Set all three booleans to `false` for 100% vanilla Market & Arsenal.

## 4. `vendorsAndRelays`
- Controls Baro Ki'Teer, TennoCon/TennoLive Relays, Varzia, Darvo, and `fullyStockedVendors`.

## 5. `eventsAndOperations`
- Major Operations (`gargoylesCry`, `scarletSpear`, `orphixVenom`, `bellyOfTheBeast`, `eightClaw`, `operationAtramentum`, `epochOperationTaubound`, `breedingGrounds`, `thermiaFracturesOverride`), Seasonal Events, Tactical/Special Alerts, and Event Progress shortcuts (`grantCompletedEventRewards`, `soloEventMilestoneRewards`, `oneMissionPersonalEventCompletion`, `oneMissionCommunityEventCompletion`, `personalEventProgressMultiplier`, `communityEventProgressMultiplier`).
- The 23 primary event/operation/relay switches can also be toggled live in-game via `ESC -> SCRIPT SETTINGS -> World Events`.

## 6. `nemesis`
- `nemesisAlwaysGiveEphemera`, `nemesisWeaponFromLoadout`, `nemesisHenchmenKillsMultiplier`, `nemesisHintProgressMultiplier`, `nemesisAntivirusGainMultiplier`.

## 7. `nightwave`
- `nightwaveOverride`, `nightwaveEpisode`, `nightwaveStandingMultiplier`, and `nightwaveDebugShop*` category toggles.

## 8. `worldCyclesAndResets`
- `nextRotationOnCompletion` (instant refresh on Archon Hunt, Circuit, Calendar, Sorties, EDA, ETA, Cryobells), open-world cycle overrides (`eidolonOverride`, `vallisOverride`, `duviriOverride`), `allTheFissures`, `circuitGameModes`, `communitySynthesis*`.

## 9. `progressionAndQol`
- `instantFoundryBuilds`, `helminthSubsumeHours` (vanilla `24`), `twentythreeHourMasteryRankCooldown` (vanilla `true` = 23h, `false` = 24h), `doubleDailySynthesisEndoReward` (vanilla `true`), `noDailyFocusLimit`, `unlockAllSimulacrumScans`, `skipTutorial`, `skipClanKeyCrafting`, `grantFounderItems`/`founderRank`, `dailyLoginMultiplier`, `dailyTributeCatchup`, `unfaithfulBugFixes`.

## 10. `server`
- Asset streaming (`Stream Assets from DE`), MongoDB, logger, ports/TLS, IRC, hub servers, admin names, WebUI permissions, `inventoryDefaults`, `tunables`, and `dev`.
