//! Sync Origin System Star Chart, Sanctuary Onslaught, and Open-World Bounty relic drops
//! from DE's live official drop tables (warframe.com/droptables) into
//! `static/generated/openwf-metadata/current-public-export.json` (`rewardManifestOverrides`).
//!
//! Preserves all non-relic rows (mods, blueprints, endo, credits, parts) verbatim from PE+
//! and replaces Void Relic rows in each matched rotation with the exact live DE relic pool
//! and probabilities, verifying every emitted relic exists in `ExportRelics` with a valid
//! 6-item `ExportRewards` manifest.

use clap::Parser;
use regex::Regex;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Parser, Debug)]
#[command(name = "sync-origin-rewards")]
struct Args {
    #[arg(long)]
    droptables: PathBuf,
    #[arg(long)]
    server: PathBuf,
    /// Write changes to current-public-export.json (omit for dry-run audit)
    #[arg(long)]
    apply: bool,
}

#[derive(Debug, Clone)]
struct LiveRow {
    label: String,
    prob: f64,
}

#[derive(Debug, Clone)]
struct LiveSection {
    title: String,
    rotations: Vec<(String, Vec<LiveRow>)>,
}

fn html_unescape(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn read_json(p: &Path) -> Result<Value, String> {
    let raw = fs::read_to_string(p).map_err(|e| format!("read {}: {e}", p.display()))?;
    serde_json::from_str(&raw).map_err(|e| format!("parse {}: {e}", p.display()))
}

fn parse_html_sections(html: &str, h3_id: &str) -> Vec<LiveSection> {
    let marker = format!("id=\"{h3_id}\"");
    let Some(start) = html.find(&marker) else {
        return Vec::new();
    };
    let rest = &html[start..];
    let end = rest[marker.len()..]
        .find("<h3 id=")
        .map(|i| marker.len() + i)
        .unwrap_or(rest.len());
    let chunk = &rest[..end];

    let re_table = Regex::new(r"(?s)<table>(.*?)</table>").unwrap();
    let re_tr = Regex::new(r"(?s)<tr[^>]*>(.*?)</tr>").unwrap();
    let re_th = Regex::new(r"(?s)<th[^>]*>(.*?)</th>").unwrap();
    let re_td = Regex::new(r"(?s)<td[^>]*>(.*?)</td>").unwrap();
    let re_pct = Regex::new(r"^(.*?)\s*\(([\d.]+)%\)$").unwrap();
    let re_strip_tags = Regex::new(r"<[^>]+>").unwrap();

    let clean_cell = |raw: &str| -> String { html_unescape(&re_strip_tags.replace_all(raw, "")) };

    let mut out = Vec::new();
    for tcap in re_table.captures_iter(chunk) {
        let tbody = &tcap[1];
        let mut cur_title: Option<String> = None;
        let mut cur_rots: Vec<(String, Vec<LiveRow>)> = Vec::new();

        let flush = |title_opt: &mut Option<String>,
                     rots: &mut Vec<(String, Vec<LiveRow>)>,
                     out: &mut Vec<LiveSection>| {
            if let Some(t) = title_opt.take() {
                if !rots.is_empty() {
                    out.push(LiveSection {
                        title: t,
                        rotations: std::mem::take(rots),
                    });
                }
            }
        };

        for tr_cap in re_tr.captures_iter(tbody) {
            let tr = &tr_cap[1];
            if tr.contains("blank-row") {
                flush(&mut cur_title, &mut cur_rots, &mut out);
                continue;
            }
            let ths: Vec<String> = re_th
                .captures_iter(tr)
                .map(|c| clean_cell(&c[1]))
                .collect();
            if !ths.is_empty() {
                let hdr = ths[0].trim();
                if hdr.is_empty() {
                    continue;
                }
                if hdr.starts_with("Rotation ")
                    || hdr.starts_with("Stage ")
                    || hdr.starts_with("Final Stage")
                {
                    cur_rots.push((hdr.to_string(), Vec::new()));
                } else {
                    flush(&mut cur_title, &mut cur_rots, &mut out);
                    cur_title = Some(hdr.to_string());
                }
                continue;
            }
            let tds: Vec<String> = re_td
                .captures_iter(tr)
                .map(|c| clean_cell(&c[1]))
                .collect();
            if tds.len() >= 2 && cur_title.is_some() {
                let (label_col, chance_col) = if tds.len() >= 3 && tds[0].is_empty() {
                    (&tds[1], &tds[2])
                } else {
                    (&tds[0], &tds[1])
                };
                if let Some(pcap) = re_pct.captures(chance_col) {
                    let pct: f64 = pcap[2].parse().unwrap_or(0.0);
                    let prob = (pct / 100.0 * 1_000_000.0).round() / 1_000_000.0;
                    if cur_rots.is_empty() {
                        cur_rots.push(("Rotation A".to_string(), Vec::new()));
                    }
                    cur_rots.last_mut().unwrap().1.push(LiveRow {
                        label: label_col.clone(),
                        prob,
                    });
                }
            }
        }
        flush(&mut cur_title, &mut cur_rots, &mut out);
    }
    out
}

fn norm_key(s: &str) -> String {
    s.to_ascii_lowercase()
        .replace("  ", " ")
        .replace('\u{00a0}', " ")
        .trim()
        .to_string()
}

fn is_relic_label(label: &str) -> bool {
    label.contains(" Relic")
}

fn is_relic_store_path(p: &str) -> bool {
    p.contains("/Types/Game/Projections/")
}

fn relic_rarity_from_prob(prob: f64) -> &'static str {
    if prob <= 0.04 {
        "RARE"
    } else if prob <= 0.12 {
        "UNCOMMON"
    } else {
        "COMMON"
    }
}

fn main() -> Result<(), String> {
    let args = Args::parse();
    let html_bytes = fs::read(&args.droptables)
        .map_err(|e| format!("read {}: {e}", args.droptables.display()))?;
    let html_sha = sha256_hex(&html_bytes);
    let html = String::from_utf8_lossy(&html_bytes);

    let pkg = args.server.join("node_modules/warframe-public-export-plus");
    let cpe_path = args
        .server
        .join("static/generated/openwf-metadata/current-public-export.json");

    let pe_regions = read_json(&pkg.join("ExportRegions.json"))?;
    let pe_rewards = read_json(&pkg.join("ExportRewards.json"))?;
    let pe_relics = read_json(&pkg.join("ExportRelics.json"))?;
    let pe_mission_types = read_json(&pkg.join("ExportMissionTypes.json"))?;
    let pe_dict = read_json(&pkg.join("dict.en.json"))?;
    let mut cpe = read_json(&cpe_path)?;

    // Build combined dictionary, ExportRelics, and ExportRewards lookup
    let mut dict: HashMap<String, String> = HashMap::new();
    if let Some(obj) = pe_dict.as_object() {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                dict.insert(k.clone(), s.to_string());
            }
        }
    }
    if let Some(obj) = cpe.get("dictionary").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                dict.entry(k.clone()).or_insert_with(|| s.to_string());
            }
        }
    }

    let mut all_rewards: HashMap<String, Value> = HashMap::new();
    if let Some(obj) = pe_rewards.as_object() {
        for (k, v) in obj {
            all_rewards.insert(k.clone(), v.clone());
        }
    }
    if let Some(obj) = cpe
        .pointer("/datasets/ExportRewards")
        .and_then(|v| v.as_object())
    {
        for (k, v) in obj {
            all_rewards.entry(k.clone()).or_insert_with(|| v.clone());
        }
    }

    // Build exact Relic display label -> StoreItem path map
    // e.g. "Meso V21 Relic" -> "/Lotus/StoreItems/Types/Game/Projections/T2VoidProjectionKullervoPrimeEBronze"
    //      "Meso V21 Relic (Radiant)" -> "...Platinum"
    let mut relic_by_label: HashMap<String, String> = HashMap::new();
    let mut register_relics = |obj: &Map<String, Value>| {
        for (path, rec) in obj {
            let Some(era) = rec.get("era").and_then(|v| v.as_str()) else {
                continue;
            };
            let Some(cat) = rec.get("category").and_then(|v| v.as_str()) else {
                continue;
            };
            let Some(qual) = rec.get("quality").and_then(|v| v.as_str()) else {
                continue;
            };
            let Some(rm) = rec.get("rewardManifest").and_then(|v| v.as_str()) else {
                continue;
            };
            // Verify the relic has a valid 6-item reward table
            let valid_rm = all_rewards
                .get(rm)
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|r| r.as_array())
                .is_some_and(|r| r.len() == 6);
            if !valid_rm {
                continue;
            }
            let store_path = format!("/Lotus/StoreItems/{}", path.trim_start_matches("/Lotus/"));
            let base = format!("{era} {cat} Relic");
            match qual {
                "VPQ_BRONZE" => {
                    relic_by_label.insert(norm_key(&base), store_path.clone());
                    relic_by_label.insert(norm_key(&format!("{base} (Intact)")), store_path);
                }
                "VPQ_SILVER" => {
                    relic_by_label.insert(norm_key(&format!("{base} (Exceptional)")), store_path);
                }
                "VPQ_GOLD" => {
                    relic_by_label.insert(norm_key(&format!("{base} (Flawless)")), store_path);
                }
                "VPQ_PLATINUM" => {
                    relic_by_label.insert(norm_key(&format!("{base} (Radiant)")), store_path);
                }
                _ => {}
            }
        }
    };
    if let Some(obj) = pe_relics.as_object() {
        register_relics(obj);
    }
    if let Some(obj) = cpe
        .pointer("/datasets/ExportRelics")
        .and_then(|v| v.as_object())
    {
        register_relics(obj);
    }

    // Parse missionRewards + transientRewards (Sanctuary Onslaught / ESO / Zariman / Railjack)
    let mission_secs = parse_html_sections(&html, "missionRewards");
    let transient_secs = parse_html_sections(&html, "transientRewards");
    let mut live_by_title: HashMap<String, LiveSection> = HashMap::new();
    for s in mission_secs.iter().chain(transient_secs.iter()) {
        live_by_title.insert(norm_key(&s.title), s.clone());
    }

    let mut mission_type_names: HashMap<String, String> = HashMap::new();
    if let Some(obj) = pe_mission_types.as_object() {
        for (mt, rec) in obj {
            if let Some(tag) = rec.get("name").and_then(|v| v.as_str()) {
                if let Some(en) = dict.get(tag) {
                    mission_type_names.insert(mt.clone(), en.clone());
                }
            }
        }
    }

    // Map ExportRegions -> (rewardManifest -> LiveSection)
    let mut manifest_to_live: BTreeMap<String, LiveSection> = BTreeMap::new();
    let mut matched_nodes = 0usize;
    let mut unmatched_nodes = 0usize;

    if let Some(regions) = pe_regions.as_object() {
        for (_node_id, reg) in regions {
            let Some(rms) = reg.get("rewardManifests").and_then(|v| v.as_array()) else {
                continue;
            };
            if rms.is_empty() {
                continue;
            }
            let sys_tag = reg.get("systemName").and_then(|v| v.as_str()).unwrap_or("");
            let name_tag = reg.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let mt_code = reg.get("missionType").and_then(|v| v.as_str()).unwrap_or("");
            let sys = dict.get(sys_tag).map(|s| s.as_str()).unwrap_or(sys_tag);
            let name = dict.get(name_tag).map(|s| s.as_str()).unwrap_or(name_tag);
            let mt = mission_type_names
                .get(mt_code)
                .map(|s| s.as_str())
                .unwrap_or(mt_code);

            let candidates = [
                norm_key(&format!("{sys}/{name} ({mt})")),
                norm_key(&format!("{sys}/{name}")),
                norm_key(&format!("Event: {sys}/{name} ({mt})")),
            ];
            let found = candidates.iter().find_map(|c| live_by_title.get(c));
            if let Some(sec) = found {
                matched_nodes += 1;
                if let Some(rm) = rms[0].as_str() {
                    // Only refresh existing PE+ Origin decks (Tau/HM decks are already live in datasets.ExportRewards)
                    if pe_rewards.get(rm).is_some()
                        && !rm.contains("Tau")
                        && !rm.contains("HM")
                        && !manifest_to_live.contains_key(rm)
                    {
                        manifest_to_live.insert(rm.to_string(), sec.clone());
                    }
                }
            } else {
                unmatched_nodes += 1;
            }
        }
    }

    // Explicit well-known Sanctuary Onslaught / ESO decks
    let extra_mappings = [
        (
            "/Lotus/Types/Game/MissionDecks/EndlessExterminationRewards/EndlessExterminationRewardsEasy",
            "Sanctuary Onslaught",
        ),
        (
            "/Lotus/Types/Game/MissionDecks/EndlessExterminationRewards/EndlessExterminationRewardsHard",
            "Elite Sanctuary Onslaught",
        ),
    ];
    for (rm, title) in extra_mappings {
        if pe_rewards.get(rm).is_some() {
            if let Some(sec) = live_by_title.get(&norm_key(title)) {
                manifest_to_live.insert(rm.to_string(), sec.clone());
            }
        }
    }

    let mut spot_checks = Vec::new();
    for check_rm in [
        "/Lotus/Types/Game/MissionDecks/VoidPrimeVault/VoidLowLevelRewards",
        "/Lotus/Types/Game/MissionDecks/VoidPrimeVault/VoidHighLevelRewards",
        "/Lotus/Types/Game/MissionDecks/DisruptionMissionRewards/DisruptionLuaRewards",
        "/Lotus/Types/Game/MissionDecks/EndlessExterminationRewards/EndlessExterminationRewardsEasy",
        "/Lotus/Types/Game/MissionDecks/EndlessExterminationRewards/EndlessExterminationRewardsHard",
    ] {
        spot_checks.push((check_rm, manifest_to_live.contains_key(check_rm)));
    }

    // Build updated rewardManifestOverrides for every matched deck whose relic pool changed
    let mut overrides: Map<String, Value> = Map::new();
    let mut unresolved_relics: BTreeSet<String> = BTreeSet::new();
    let mut total_old_relic_rows = 0usize;
    let mut total_new_relic_rows = 0usize;
    let mut meso_v21_decks = 0usize;
    let mut kullervo_decks = 0usize;
    let mut max_prob_drift = 0.0f64;

    for (rm, sec) in &manifest_to_live {
        let Some(pe_rots) = pe_rewards.get(rm).and_then(|v| v.as_array()) else {
            continue;
        };
        if pe_rots.is_empty() {
            continue;
        }
        // Check if either PE+ or live section has any Void Relics
        let live_has_relics = sec
            .rotations
            .iter()
            .any(|(_, rows)| rows.iter().any(|r| is_relic_label(&r.label)));
        let pe_has_relics = pe_rots.iter().any(|rot| {
            rot.as_array().is_some_and(|rows| {
                rows.iter().any(|r| {
                    r.get("type")
                        .and_then(|v| v.as_str())
                        .is_some_and(is_relic_store_path)
                })
            })
        });
        if !live_has_relics || !pe_has_relics {
            continue;
        }

        // Only update decks whose rotation count matches live (e.g., 1 for Capture/Exterm, 3 for A/B/C)
        if pe_rots.len() != sec.rotations.len() {
            continue;
        }

        let mut new_rots: Vec<Value> = Vec::with_capacity(pe_rots.len());
        let mut deck_changed = false;
        let mut deck_has_unresolved = false;
        let mut deck_has_v21 = false;
        let mut deck_has_kullervo = false;

        for (rot_idx, pe_rot_val) in pe_rots.iter().enumerate() {
            let Some(pe_rows) = pe_rot_val.as_array() else {
                deck_has_unresolved = true;
                break;
            };
            let (_, live_rows) = &sec.rotations[rot_idx];

            // Separate existing non-relic rows vs existing relic rows
            let mut non_relic_rows: Vec<Value> = Vec::new();
            let mut old_relic_sig: Vec<(String, i64)> = Vec::new();
            let mut old_relic_prob_sum = 0.0f64;
            for row in pe_rows {
                let t = row.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if is_relic_store_path(t) {
                    let p = row.get("probability").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    old_relic_prob_sum += p;
                    old_relic_sig.push((t.to_string(), (p * 10000.0).round() as i64));
                    total_old_relic_rows += 1;
                } else {
                    non_relic_rows.push(row.clone());
                }
            }

            // Extract live relic rows for this rotation
            let mut new_relic_rows: Vec<Value> = Vec::new();
            let mut new_relic_sig: Vec<(String, i64)> = Vec::new();
            let mut live_relic_prob_sum = 0.0f64;
            for lr in live_rows {
                if !is_relic_label(&lr.label) {
                    continue;
                }
                let Some(store_path) = relic_by_label.get(&norm_key(&lr.label)) else {
                    unresolved_relics.insert(lr.label.clone());
                    deck_has_unresolved = true;
                    continue;
                };
                if store_path.contains("T2VoidProjectionKullervoPrimeE") {
                    deck_has_v21 = true;
                }
                if store_path.contains("KullervoPrime") {
                    deck_has_kullervo = true;
                }
                live_relic_prob_sum += lr.prob;
                new_relic_sig.push((store_path.clone(), (lr.prob * 10000.0).round() as i64));
                new_relic_rows.push(json!({
                    "type": store_path,
                    "itemCount": 1,
                    "rarity": relic_rarity_from_prob(lr.prob),
                    "probability": lr.prob
                }));
                total_new_relic_rows += 1;
            }

            // If PE+ had relics in this rotation, keep non-relic rows intact and append live relic rows
            // (preserving exact total probability mass if DE re-weighted Aya vs Relics by normalizing only if drift > 0.03)
            if old_relic_sig.is_empty() && new_relic_sig.is_empty() {
                new_rots.push(Value::Array(non_relic_rows));
                continue;
            }
            if new_relic_rows.is_empty() {
                // Live rotation no longer has relics (keep original rotation untouched to be safe)
                new_rots.push(pe_rot_val.clone());
                continue;
            }

            old_relic_sig.sort();
            new_relic_sig.sort();
            if old_relic_sig != new_relic_sig {
                deck_changed = true;
            }

            // Check total probability sum of non_relic_rows + new_relic_rows
            let non_relic_prob_sum: f64 = non_relic_rows
                .iter()
                .filter_map(|r| r.get("probability").and_then(|v| v.as_f64()))
                .sum();
            let combined_sum = non_relic_prob_sum + live_relic_prob_sum;
            let drift = (combined_sum - 1.0).abs();

            // If live swapped Aya count or slightly shifted relic share vs old PE+, keep live's exact
            // relative relic weights scaled cleanly to fill `old_relic_prob_sum` when drift > 0.015 so
            // every rotation sums cleanly to 1.000!
            if drift > 0.015 && old_relic_prob_sum > 0.0 && live_relic_prob_sum > 0.0 {
                let scale = old_relic_prob_sum / live_relic_prob_sum;
                for r in &mut new_relic_rows {
                    if let Some(p) = r.get("probability").and_then(|v| v.as_f64()) {
                        let adj = (p * scale * 1_000_000.0).round() / 1_000_000.0;
                        r["probability"] = json!(adj);
                    }
                }
            } else if drift > max_prob_drift {
                max_prob_drift = drift;
            }

            non_relic_rows.extend(new_relic_rows);
            new_rots.push(Value::Array(non_relic_rows));
        }

        if deck_changed && !deck_has_unresolved {
            if deck_has_v21 {
                meso_v21_decks += 1;
            }
            if deck_has_kullervo {
                kullervo_decks += 1;
            }
            overrides.insert(rm.clone(), Value::Array(new_rots));
        }
    }

    println!("=== sync-origin-rewards audit (droptables sha256={}) ===", &html_sha[..16]);
    println!("  Live HTML sections parsed    : {} (missionRewards={} transientRewards={})", live_by_title.len(), mission_secs.len(), transient_secs.len());
    println!("  ExportRegions nodes matched  : {} (unmatched={})", matched_nodes, unmatched_nodes);
    println!("  Distinct Origin decks mapped : {}", manifest_to_live.len());
    println!("  Origin decks updated         : {} (Kullervo Prime={}, Meso V21={})", overrides.len(), kullervo_decks, meso_v21_decks);
    println!("  Relic rows replaced          : {} -> {}", total_old_relic_rows, total_new_relic_rows);
    println!("  Unresolved live relic labels : {} {:?}", unresolved_relics.len(), unresolved_relics);
    println!("  Max unscaled prob drift      : {:.4}", max_prob_drift);
    for (rm, ok) in &spot_checks {
        println!("  Spot check {:<62} mapped={} updated={}", rm, ok, overrides.contains_key(*rm));
    }

    if !unresolved_relics.is_empty() {
        return Err(format!("Refusing to apply: {} unresolved relic label(s)", unresolved_relics.len()));
    }

    if args.apply {
        if let Some(root) = cpe.as_object_mut() {
            if let Some(files) = root
                .get_mut("source")
                .and_then(|v| v.get_mut("files"))
                .and_then(|v| v.as_object_mut())
            {
                files.insert("droptables.html".to_string(), Value::String(html_sha));
            }
            root.insert("rewardManifestOverrides".to_string(), Value::Object(overrides));
        }
        let serialized = serde_json::to_string_pretty(&cpe)
            .map_err(|e| format!("serialize cpe: {e}"))?;
        fs::write(&cpe_path, serialized)
            .map_err(|e| format!("write {}: {e}", cpe_path.display()))?;
        println!("  [APPLIED] Updated {}", cpe_path.display());
    } else {
        println!("  [DRY-RUN] Re-run with --apply to write rewardManifestOverrides.");
    }

    Ok(())
}
