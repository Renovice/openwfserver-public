//! Build client-present supplements from DE Public Export and decoded Packages.bin.
//! Offline only. Inputs are explicit, and no live database or node_modules are written.

use clap::Parser;
use regex::Regex;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Parser, Debug)]
#[command(name = "build-current-export")]
struct Args {
    #[arg(long)]
    exports: PathBuf,
    #[arg(long)]
    metadata: PathBuf,
    #[arg(long)]
    server: PathBuf,
    #[arg(long)]
    weapon_rules: Option<PathBuf>,
    #[arg(long)]
    market_evidence: Option<PathBuf>,
    /// DE's saved official drop-table page (warframe.com/droptables); source of mission decks and enemy drop tables
    #[arg(long)]
    droptables: Option<PathBuf>,
    /// Optional decoded Languages.bin TSV (`tag<TAB>english`) for day-1 client items and enemy names
    #[arg(long)]
    lang_tsv: Option<PathBuf>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut s = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut s, "{:02x}", b);
    }
    s
}

/// Escape raw unescaped control characters inside JSON string literals so DE's
/// Public Export JSONs (which can embed literal newlines/tabs like Python's
/// `json.loads(..., strict=False)`) parse cleanly with `serde_json`.
fn sanitize_json_control_chars(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_string = false;
    let mut escaped = false;
    for ch in input.chars() {
        if in_string {
            if escaped {
                out.push(ch);
                escaped = false;
            } else if ch == '\\' {
                out.push(ch);
                escaped = true;
            } else if ch == '"' {
                out.push(ch);
                in_string = false;
            } else if (ch as u32) < 0x20 {
                match ch {
                    '\n' => out.push_str("\\n"),
                    '\r' => out.push_str("\\r"),
                    '\t' => out.push_str("\\t"),
                    c => {
                        use std::fmt::Write;
                        let _ = write!(&mut out, "\\u{:04x}", c as u32);
                    }
                }
            } else {
                out.push(ch);
            }
        } else {
            if ch == '"' {
                in_string = true;
            }
            out.push(ch);
        }
    }
    out
}

fn read_json_file(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("Failed reading {}: {}", path.display(), e))?;
    serde_json::from_str(&text)
        .or_else(|_| serde_json::from_str(&sanitize_json_control_chars(&text)))
        .map_err(|e| format!("Failed parsing JSON {}: {}", path.display(), e))
}

fn clean(s: &str) -> String {
    s.trim_matches('"').to_string()
}

fn as_str_lossy(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(if *b { "true" } else { "false" }.to_string()),
        _ => None,
    }
}

fn props<'a>(meta: &'a Map<String, Value>, k: &str) -> Result<&'a Map<String, Value>, String> {
    meta.get(k)
        .and_then(|v| v.get("fields"))
        .and_then(|v| v.as_object())
        .ok_or_else(|| format!("No client metadata fields for {}", k))
}

fn query_list<'a>(meta: &'a Map<String, Value>, k: &str) -> &'a [Value] {
    meta.get(k)
        .and_then(|v| v.get("query"))
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[])
}

fn scalar(meta: &Map<String, Value>, k: &str, field: &str) -> Option<String> {
    let f = props(meta, k).ok()?;
    let v = f.get(field)?;
    as_str_lossy(v).map(|s| clean(&s))
}

fn scalar_or(meta: &Map<String, Value>, k: &str, field: &str, default: &str) -> String {
    scalar(meta, k, field).unwrap_or_else(|| default.to_string())
}

fn entries(meta: &Map<String, Value>, k: &str, prefix: &str) -> Vec<Map<String, Value>> {
    let mut by_idx: BTreeMap<usize, Map<String, Value>> = BTreeMap::new();
    let dot_prefix = format!("{}.", prefix);
    for q in query_list(meta, k) {
        let Some(path) = q.get("Path").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(rest) = path.strip_prefix(&dot_prefix) else {
            continue;
        };
        let Some((idx_str, sub)) = rest.split_once('.') else {
            continue;
        };
        let Ok(idx) = idx_str.parse::<usize>() else {
            continue;
        };
        if let Some(val) = q.get("Value").and_then(as_str_lossy) {
            by_idx
                .entry(idx)
                .or_default()
                .insert(sub.to_string(), Value::String(clean(&val)));
        }
    }
    by_idx.into_values().collect()
}

fn html_unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '&' {
            let mut entity = String::new();
            let mut closed = false;
            while let Some(&nc) = chars.peek() {
                if nc == ';' {
                    chars.next();
                    closed = true;
                    break;
                }
                if nc == '&' || nc.is_whitespace() || entity.len() > 12 {
                    break;
                }
                entity.push(nc);
                chars.next();
            }
            if closed {
                let decoded = match entity.as_str() {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "nbsp" => Some('\u{00A0}'),
                    e if e.starts_with("#x") || e.starts_with("#X") => {
                        u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32)
                    }
                    e if e.starts_with('#') => e[1..].parse::<u32>().ok().and_then(char::from_u32),
                    _ => None,
                };
                if let Some(ch) = decoded {
                    out.push(ch);
                } else {
                    out.push('&');
                    out.push_str(&entity);
                    out.push(';');
                }
            } else {
                out.push('&');
                out.push_str(&entity);
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn base_record(
    meta: &Map<String, Value>,
    registry_items: &Map<String, Value>,
    dictionary: &mut Map<String, Value>,
    k: &str,
    row: &Map<String, Value>,
) -> Result<Map<String, Value>, String> {
    let mut v = row.clone();
    v.remove("uniqueName");
    let f = props(meta, k)?;
    for (src, dst) in [
        ("Icon", "icon"),
        ("LocalizeTag", "name"),
        ("LocalizeDescTag", "description"),
    ] {
        if let Some(sv) = f.get(src).and_then(as_str_lossy) {
            let cleaned = clean(&sv);
            if (dst == "name" || dst == "description")
                && row.get(dst).and_then(|x| x.as_str()).is_some_and(|x| !x.is_empty())
            {
                dictionary.insert(cleaned.clone(), row[dst].clone());
            }
            v.insert(dst.to_string(), Value::String(cleaned));
        }
    }
    if let Some(cat) = registry_items
        .get(k)
        .and_then(|x| x.get("productCategory"))
        .cloned()
    {
        v.insert("productCategory".to_string(), cat);
    }
    for (src, dst) in [("PremiumPrice", "platinumCost"), ("RegularPrice", "creditsCost")] {
        if let Some(sv) = f.get(src).and_then(as_str_lossy) {
            if let Ok(num) = clean(&sv).parse::<f64>() {
                if num >= 0.0 {
                    if let Some(jn) = serde_json::Number::from_f64(num) {
                        v.insert(dst.to_string(), Value::Number(jn));
                    }
                }
            }
        }
    }
    if let Some(tr) = scalar(meta, k, "Tradable") {
        v.insert("tradable".to_string(), Value::Bool(tr == "1"));
    }
    Ok(v)
}

fn indexed_fields(e: &Map<String, Value>, prefix: &str) -> Vec<Value> {
    let dot_prefix = format!("{}.", prefix);
    let mut items: Vec<(usize, Value)> = Vec::new();
    for (k, v) in e {
        if let Some(rest) = k.strip_prefix(&dot_prefix) {
            if let Ok(idx) = rest.parse::<usize>() {
                items.push((idx, v.clone()));
            }
        }
    }
    items.sort_by_key(|(idx, _)| *idx);
    items.into_iter().map(|(_, v)| v).collect()
}

fn fusion_limit_from_qa(qa: &str) -> u64 {
    match qa {
        "QA_NONE" => 0,
        "QA_VERY_LOW" => 1,
        "QA_LOW" => 2,
        "QA_MEDIUM" => 3,
        "QA_HIGH" => 5,
        "QA_VERY_HIGH" => 10,
        other => other.parse::<u64>().unwrap_or(5),
    }
}

fn load_lang_tsv(path: &Path) -> Result<HashMap<String, String>, String> {
    let text = fs::read_to_string(path)
        .map_err(|e| format!("Failed reading {}: {}", path.display(), e))?;
    let mut map = HashMap::new();
    for line in text.lines() {
        if let Some((tag, val)) = line.split_once('\t') {
            let t = tag.trim();
            let v = val.trim();
            if !t.is_empty() && !v.is_empty() {
                map.insert(t.to_string(), v.to_string());
            }
        }
    }
    Ok(map)
}

fn resolve_rel_path(owner: &str, raw: &str) -> String {
    let s = clean(raw);
    if s.is_empty() || s.starts_with('/') {
        return s;
    }
    if let Some((dir, _)) = owner.rsplit_once('/') {
        format!("{}/{}", dir, s)
    } else {
        s
    }
}

fn build_arcane_record(
    meta: &Map<String, Value>,
    dictionary: &mut Map<String, Value>,
    lang_map: &HashMap<String, String>,
    k: &str,
    row: Option<&Map<String, Value>>,
) -> Option<Value> {
    let name_tag = scalar(meta, k, "LocalizeTag")
        .filter(|s| !s.is_empty())
        .or_else(|| {
            row.and_then(|r| r.get("name"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
        })?;
    let icon = scalar(meta, k, "Icon").filter(|s| !s.is_empty())?;
    let en_name = row
        .and_then(|r| r.get("name"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty() && !s.starts_with('/'))
        .map(|s| s.to_string())
        .or_else(|| lang_map.get(&name_tag).cloned());
    if let Some(en) = en_name {
        dictionary
            .entry(name_tag.clone())
            .or_insert_with(|| Value::String(en));
    } else if name_tag.starts_with('/') && !dictionary.contains_key(&name_tag) {
        return None;
    }

    let rarity = row
        .and_then(|r| r.get("rarity"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| scalar(meta, k, "Rarity").filter(|s| !s.is_empty()))
        .unwrap_or_else(|| "RARE".to_string());
    let fusion_limit = scalar(meta, k, "FusionLimit")
        .filter(|s| !s.is_empty())
        .map(|s| fusion_limit_from_qa(&s))
        .or_else(|| {
            row.and_then(|r| r.get("levelStats"))
                .and_then(|v| v.as_array())
                .and_then(|a| a.len().checked_sub(1))
                .map(|n| n as u64)
        })
        .unwrap_or(5);
    let codex_secret = row
        .and_then(|r| r.get("codexSecret"))
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| {
            scalar(meta, k, "CodexSecret")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false)
        });
    let exclude_from_codex = scalar(meta, k, "ExcludeFromCodex")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let distill = scalar(meta, k, "BaseDistillPointValue")
        .and_then(|s| s.parse::<u64>().ok());

    let mut rec = Map::new();
    rec.insert("name".to_string(), json!(name_tag));
    rec.insert("icon".to_string(), json!(icon));
    rec.insert("codexSecret".to_string(), json!(codex_secret));
    if exclude_from_codex {
        rec.insert("excludeFromCodex".to_string(), json!(true));
    }
    rec.insert("rarity".to_string(), json!(rarity));
    rec.insert("fusionLimit".to_string(), json!(fusion_limit));
    if let Some(d) = distill {
        rec.insert("distillPointValue".to_string(), json!(d));
    }
    Some(Value::Object(rec))
}

#[derive(Debug, Clone, PartialEq)]
struct OfficialEnemyPool {
    pool_type: String,
    chance: f64,
    items: Vec<(String, f64)>,
}

fn parse_enemy_droptables_html(html: &str) -> HashMap<String, Vec<OfficialEnemyPool>> {
    let sections = [
        ("modByAvatar", "mod"),
        ("blueprintByAvatar", "blueprint"),
        ("resourceByAvatar", "resource"),
    ];
    let header_re = Regex::new(r#"<tr><th[^>]*>([^<]+)</th><th[^>]*>([^<]*)</th></tr>"#).unwrap();
    let chance_re = Regex::new(r#"([0-9]+(?:\.[0-9]+)?)%"#).unwrap();
    let row_re = Regex::new(r#"<tr><td[^>]*></td><td>([^<]+)</td><td>([^<]+)</td></tr>"#).unwrap();

    let mut by_enemy: HashMap<String, Vec<OfficialEnemyPool>> = HashMap::new();
    for (sec_id, pool_type) in sections {
        let marker = format!("id=\"{}\"", sec_id);
        let Some(start) = html.find(&marker) else {
            continue;
        };
        let end = html[start + marker.len()..]
            .find("<h3")
            .map(|o| start + marker.len() + o)
            .unwrap_or(html.len());
        let sec = &html[start..end];

        let headers: Vec<_> = header_re.captures_iter(sec).collect();
        for (i, cap) in headers.iter().enumerate() {
            let full = cap.get(0).unwrap();
            let block_start = full.end();
            let block_end = if i + 1 < headers.len() {
                headers[i + 1].get(0).unwrap().start()
            } else {
                sec.len()
            };
            let block = &sec[block_start..block_end];
            let raw_enemy = html_unescape(cap[1].trim());
            let enemy_clean = if let Some(idx) = raw_enemy.find(" (Level ") {
                raw_enemy[..idx].trim().to_string()
            } else {
                raw_enemy.clone()
            };
            let chance = chance_re
                .captures(&cap[2])
                .and_then(|c| c[1].parse::<f64>().ok())
                .map(|p| (p / 100.0 * 10000.0).round() / 10000.0)
                .unwrap_or(1.0);

            let mut items = Vec::new();
            for rcap in row_re.captures_iter(block) {
                let item_name = html_unescape(rcap[1].trim());
                let prob = chance_re
                    .captures(&rcap[2])
                    .and_then(|c| c[1].parse::<f64>().ok())
                    .map(|p| (p / 100.0 * 10000.0).round() / 10000.0)
                    .unwrap_or(0.0);
                items.push((item_name, prob));
            }
            if !items.is_empty() {
                by_enemy.entry(enemy_clean).or_default().push(OfficialEnemyPool {
                    pool_type: pool_type.to_string(),
                    chance,
                    items,
                });
            }
        }
    }
    by_enemy
}

fn load_export(
    exports: &Path,
    source_files: &mut Map<String, Value>,
    name: &str,
) -> Result<Vec<Value>, String> {
    let p = exports.join(format!("{}_en.json", name));
    let bytes = fs::read(&p).map_err(|e| format!("Failed reading {}: {}", p.display(), e))?;
    source_files.insert(
        p.file_name().unwrap().to_string_lossy().into_owned(),
        Value::String(sha256_hex(&bytes)),
    );
    let text = String::from_utf8(bytes)
        .map_err(|e| format!("Invalid UTF-8 in {}: {}", p.display(), e))?;
    let val: Value = serde_json::from_str(&text)
        .or_else(|_| serde_json::from_str(&sanitize_json_control_chars(&text)))
        .map_err(|e| format!("Failed parsing {}: {}", p.display(), e))?;
    val.get(name)
        .and_then(|v| v.as_array())
        .cloned()
        .ok_or_else(|| format!("Missing array key '{}' in {}", name, p.display()))
}

fn run(args: &Args) -> Result<(), String> {
    let meta_val = read_json_file(&args.metadata)?;
    let meta = meta_val
        .as_object()
        .ok_or("metadata root must be a JSON object")?;
    let pkg = args.server.join("node_modules/warframe-public-export-plus");
    let registry_val = read_json_file(
        &args
            .server
            .join("static/generated/openwf-metadata/challenge-metadata.json"),
    )?;
    let registry_items = registry_val
        .get("generatedItems")
        .and_then(|v| v.as_object())
        .ok_or("challenge-metadata.json missing generatedItems")?;

    let mut source_files: Map<String, Value> = Map::new();
    let mut datasets: Map<String, Value> = Map::new();
    let mut dictionary: Map<String, Value> = Map::new();
    let mut riven_contracts: Map<String, Value> = Map::new();

    let lang_map = if let Some(lp) = &args.lang_tsv {
        let bytes = fs::read(lp).map_err(|e| format!("Failed reading {}: {}", lp.display(), e))?;
        source_files.insert(
            lp.file_name().unwrap().to_string_lossy().into_owned(),
            Value::String(sha256_hex(&bytes)),
        );
        load_lang_tsv(lp)?
    } else {
        HashMap::new()
    };

    let re_additional = Regex::new(r"^AdditionalItems\.\d+$").unwrap();
    let re_compat = Regex::new(r"^CompatibilityTags\.\d+$").unwrap();

    for name in [
        "ExportResources",
        "ExportRecipes",
        "ExportWarframes",
        "ExportWeapons",
        "ExportUpgrades",
    ] {
        let old_val = read_json_file(&pkg.join(format!("{}.json", name)))?;
        let old = old_val.as_object().ok_or("PE+ dataset must be object")?;
        let mut new_map: Map<String, Value> = Map::new();

        for row_val in load_export(&args.exports, &mut source_files, name)? {
            let row = row_val.as_object().ok_or("Export row must be object")?;
            let k = row
                .get("uniqueName")
                .and_then(|v| v.as_str())
                .ok_or("Export row missing uniqueName")?;
            if old.contains_key(k) {
                continue;
            }
            if !meta.contains_key(k) {
                return Err(format!("No client metadata for {}", k));
            }
            let mut v = base_record(meta, registry_items, &mut dictionary, k, row)?;
            let f = props(meta, k)?;

            if name == "ExportWarframes" || name == "ExportWeapons" {
                v.insert("parentName".to_string(), meta[k]["parent"].clone());
                v.insert(
                    "variantType".to_string(),
                    Value::String(scalar_or(meta, k, "VariantType", "VT_NORMAL")),
                );
                let extra: Vec<String> = query_list(meta, k)
                    .iter()
                    .filter(|q| {
                        q.get("Path")
                            .and_then(|p| p.as_str())
                            .is_some_and(|p| re_additional.is_match(p))
                    })
                    .filter_map(|q| q.get("Value").and_then(as_str_lossy).map(|s| clean(&s)))
                    .collect();
                if !extra.is_empty() {
                    if extra.iter().any(|x| !x.starts_with("/Lotus/")) {
                        return Err(format!("Unresolved AdditionalItems for {}", k));
                    }
                    v.insert(
                        "additionalItems".to_string(),
                        Value::Array(extra.into_iter().map(Value::String).collect()),
                    );
                }
                if let Some(lc) = f.get("LevelCap").and_then(as_str_lossy) {
                    let parsed: i64 = clean(&lc)
                        .parse()
                        .map_err(|_| format!("Invalid LevelCap for {}: {}", k, lc))?;
                    v.insert("maxLevelCap".to_string(), json!(parsed));
                }
            }

            if name == "ExportWarframes" {
                let mut abilities: Vec<Value> = Vec::new();
                if let Some(abs) = row.get("abilities").and_then(|v| v.as_array()) {
                    for ab in abs {
                        let ak = ab["abilityUniqueName"]
                            .as_str()
                            .ok_or("Missing abilityUniqueName")?;
                        let af = props(meta, ak)?;
                        let ab_name = ab["abilityName"].as_str().unwrap_or("");
                        let ab_desc = ab["description"].as_str().unwrap_or("");
                        let name_tag = scalar_or(meta, ak, "LocalizeTag", ab_name);
                        let desc_tag = scalar_or(meta, ak, "LocalizeDescTag", ab_desc);
                        let icon = scalar(meta, ak, "Icon");
                        let energy: f64 = af
                            .get("EnergyRequiredToActivate")
                            .and_then(as_str_lossy)
                            .and_then(|s| clean(&s).parse::<f64>().ok())
                            .unwrap_or(25.0);
                        dictionary.insert(name_tag.clone(), Value::String(ab_name.to_string()));
                        dictionary.insert(desc_tag.clone(), Value::String(ab_desc.to_string()));
                        abilities.push(json!({
                            "uniqueName": ak,
                            "name": name_tag,
                            "description": desc_tag,
                            "icon": icon,
                            "energyRequiredToActivate": energy
                        }));
                    }
                }
                v.insert("abilities".to_string(), Value::Array(abilities));
                let special: Vec<Value> = query_list(meta, k)
                    .iter()
                    .filter(|q| {
                        q.get("Path")
                            .and_then(|p| p.as_str())
                            .is_some_and(|p| p.starts_with("SpecialSlotItem."))
                            && q.get("Key").and_then(|x| x.as_str()) == Some("ItemType")
                            && q.get("Value").and_then(|x| x.as_str()) != Some("\"\"")
                    })
                    .filter_map(|q| q.get("Value").cloned())
                    .collect();
                if !special.is_empty() {
                    v.insert("exalted".to_string(), Value::Array(special));
                }
            }

            if name == "ExportWeapons" {
                v.insert(
                    "tradable".to_string(),
                    Value::Bool(scalar_or(meta, k, "Tradable", "0") == "1"),
                );
                if scalar(meta, k, "CompatibilityTags").is_some_and(|s| !s.is_empty()) {
                    let tags: Vec<Value> = query_list(meta, k)
                        .iter()
                        .filter(|q| {
                            q.get("Path")
                                .and_then(|p| p.as_str())
                                .is_some_and(|p| re_compat.is_match(p))
                        })
                        .filter_map(|q| q.get("Value").cloned())
                        .collect();
                    v.insert("compatibilityTags".to_string(), Value::Array(tags));
                }
            }

            if name == "ExportRecipes" {
                v.remove("productCategory");
                let ingredients: Vec<Value> = row
                    .get("ingredients")
                    .and_then(|x| x.as_array())
                    .map(|arr| {
                        arr.iter()
                            .map(|x| {
                                json!({
                                    "ItemType": x["ItemType"],
                                    "ItemCount": x["ItemCount"]
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                v.insert("ingredients".to_string(), Value::Array(ingredients));
            }

            if name == "ExportUpgrades" {
                v.insert(
                    "compat".to_string(),
                    scalar(meta, k, "ItemCompatibility")
                        .map(Value::String)
                        .unwrap_or(Value::Null),
                );
                v.insert(
                    "canBeTransmutation".to_string(),
                    Value::Bool(scalar_or(meta, k, "CanBeTransmutation", "0") == "1"),
                );
                v.insert(
                    "tradable".to_string(),
                    Value::Bool(scalar_or(meta, k, "Tradable", "0") == "1"),
                );
                v.insert(
                    "levelStats".to_string(),
                    row.get("levelStats")
                        .cloned()
                        .unwrap_or_else(|| Value::Array(vec![])),
                );
            }

            new_map.insert(k.to_string(), Value::Object(v));
        }
        datasets.insert(name.to_string(), Value::Object(new_map));
    }

    // Day-1 client sweep for playable mods present in Packages.bin + registry_items before DE
    // refreshes ExportUpgrades_en.json (e.g., new Parazon DataSpike mods).
    {
        let old_upgrades_val = read_json_file(&pkg.join("ExportUpgrades.json"))?;
        let old_upgrades = old_upgrades_val.as_object().ok_or("ExportUpgrades must be object")?;
        let cur_upgrades = datasets
            .entry("ExportUpgrades".to_string())
            .or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut()
            .unwrap();
        let mut reg_keys: Vec<&String> = registry_items.keys().collect();
        reg_keys.sort();
        for k in reg_keys {
            if !k.starts_with("/Lotus/Upgrades/Mods/")
                || k.contains("/FusionBundles/")
                || k.contains("/Randomized/")
                || k.contains("/PvPMods/")
                || k.contains("/Beginner/")
                || old_upgrades.contains_key(k)
                || cur_upgrades.contains_key(k)
                || !meta.contains_key(k)
            {
                continue;
            }
            let Some(name_tag) = scalar(meta, k, "LocalizeTag").filter(|s| !s.is_empty()) else {
                continue;
            };
            let Some(icon) = scalar(meta, k, "Icon").filter(|s| !s.is_empty()) else {
                continue;
            };
            if let Some(en) = lang_map.get(&name_tag) {
                dictionary
                    .entry(name_tag.clone())
                    .or_insert_with(|| Value::String(en.clone()));
            }
            if !dictionary.contains_key(&name_tag) {
                continue;
            }
            let polarity = scalar_or(meta, k, "ArtifactPolarity", "AP_UNIVERSAL");
            let rarity = scalar_or(meta, k, "Rarity", "UNCOMMON");
            let base_drain = scalar(meta, k, "BaseDrain")
                .and_then(|v| v.parse::<i64>().ok())
                .unwrap_or(0);
            let fusion_limit = scalar(meta, k, "FusionLimit")
                .map(|v| fusion_limit_from_qa(&v))
                .unwrap_or(0);
            let compat = scalar(meta, k, "ItemCompatibility");
            let is_parazon = k.contains("/DataSpike/")
                || compat.as_deref().is_some_and(|c| c.contains("HackingDevice"));
            let mut rec = Map::new();
            rec.insert("name".to_string(), json!(name_tag));
            rec.insert("icon".to_string(), json!(icon));
            rec.insert("polarity".to_string(), json!(polarity));
            rec.insert("rarity".to_string(), json!(rarity));
            rec.insert("codexSecret".to_string(), json!(false));
            rec.insert("baseDrain".to_string(), json!(base_drain));
            rec.insert("fusionLimit".to_string(), json!(fusion_limit));
            if let Some(c) = compat {
                rec.insert("compat".to_string(), json!(c));
            }
            if is_parazon {
                rec.insert("compatName".to_string(), json!("Parazon"));
                rec.insert("type".to_string(), json!("PARAZON"));
            }
            rec.insert(
                "tradable".to_string(),
                json!(scalar_or(meta, k, "Tradable", "1") == "1"),
            );
            cur_upgrades.insert(k.clone(), Value::Object(rec));
        }
    }

    // Relics, Arcanes & Rewards
    let old_relics_val = read_json_file(&pkg.join("ExportRelics.json"))?;
    let old_relics = old_relics_val.as_object().ok_or("ExportRelics must be object")?;
    let old_arcanes_val = read_json_file(&pkg.join("ExportArcanes.json"))?;
    let old_arcanes = old_arcanes_val.as_object().ok_or("ExportArcanes must be object")?;
    let old_rewards_val = read_json_file(&pkg.join("ExportRewards.json"))?;
    let old_rewards = old_rewards_val.as_object().ok_or("ExportRewards must be object")?;
    let mut relics: Map<String, Value> = Map::new();
    let mut arcanes: Map<String, Value> = Map::new();
    let mut rewards: Map<String, Value> = Map::new();

    for row_val in load_export(&args.exports, &mut source_files, "ExportRelicArcane")? {
        let row = row_val.as_object().ok_or("Relic/Arcane row must be object")?;
        let k = row["uniqueName"].as_str().ok_or("Missing uniqueName")?;
        if !row.contains_key("relicRewards") {
            // Arcane row inside ExportRelicArcane_en.json — never skip Arcanes!
            if !old_arcanes.contains_key(k) && !arcanes.contains_key(k) && meta.contains_key(k) {
                if let Some(rec) = build_arcane_record(meta, &mut dictionary, &lang_map, k, Some(row)) {
                    arcanes.insert(k.to_string(), rec);
                }
            }
            continue;
        }
        if old_relics.contains_key(k) {
            continue;
        }
        if !meta.contains_key(k) {
            return Err(format!("No relic metadata for {}", k));
        }
        let words: Vec<&str> = row["name"]
            .as_str()
            .unwrap_or("")
            .split_whitespace()
            .collect();
        let manifest = scalar(meta, k, "RewardManifest")
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("No reward manifest for {}", k))?;
        relics.insert(
            k.to_string(),
            json!({
                "era": words.first().copied().unwrap_or(""),
                "category": words.get(1).copied().unwrap_or(""),
                "icon": scalar(meta, k, "Icon"),
                "codexSecret": row.get("codexSecret").and_then(|x| x.as_bool()).unwrap_or(false),
                "description": scalar_or(meta, k, "LocalizeDescTag", row.get("description").and_then(|x| x.as_str()).unwrap_or("")),
                "quality": scalar_or(meta, k, "Quality", "VPQ_BRONZE"),
                "rewardManifest": manifest
            }),
        );
        let deck_tier: Vec<Value> = row["relicRewards"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                json!({
                    "type": r["rewardName"],
                    "itemCount": r["itemCount"],
                    "rarity": r["rarity"]
                })
            })
            .collect();
        let deck = Value::Array(vec![Value::Array(deck_tier)]);
        if !old_rewards.contains_key(&manifest) {
            if let Some(existing) = rewards.get(&manifest) {
                if existing != &deck {
                    return Err(format!("Inconsistent refinement rewards: {}", manifest));
                }
            }
            rewards.insert(manifest, deck);
        }
    }

    // Day-1 client sweep for playable Arcanes in Packages.bin + registry_items before DE
    // refreshes ExportRelicArcane_en.json.
    {
        let mut reg_keys: Vec<&String> = registry_items.keys().collect();
        reg_keys.sort();
        for k in reg_keys {
            if !k.starts_with("/Lotus/Upgrades/CosmeticEnhancers/")
                || k.contains("/Peculiars/")
                || old_arcanes.contains_key(k)
                || arcanes.contains_key(k)
                || !meta.contains_key(k)
            {
                continue;
            }
            if let Some(rec) = build_arcane_record(meta, &mut dictionary, &lang_map, k, None) {
                arcanes.insert(k.clone(), rec);
            }
        }
    }

    // Optional --droptables: mission chest decks + missing enemy drop tables (ExportEnemyDroptables)
    let mut enemy_droptables: Map<String, Value> = Map::new();
    if let Some(dt_path) = &args.droptables {
        let dt_bytes =
            fs::read(dt_path).map_err(|e| format!("Failed reading {}: {}", dt_path.display(), e))?;
        source_files.insert(
            dt_path.file_name().unwrap().to_string_lossy().into_owned(),
            Value::String(sha256_hex(&dt_bytes)),
        );
        let page = String::from_utf8(dt_bytes)
            .map_err(|e| format!("Invalid UTF-8 in {}: {}", dt_path.display(), e))?;
        let pe_dict_val = read_json_file(&pkg.join("dict.en.json"))?;
        let pe_dict = pe_dict_val.as_object().ok_or("dict.en.json must be object")?;

        let re_leading_tags = Regex::new(r"^(<[^>]+>\s*)+").unwrap();
        let mut names: HashMap<String, HashSet<String>> = HashMap::new();
        let mut add_name = |n: &str, k: &str| {
            let unescaped = html_unescape(n);
            let stripped = re_leading_tags.replace(&unescaped, "");
            let key = stripped.trim().to_lowercase();
            names.entry(key).or_default().insert(k.to_string());
        };
        for name in ["ExportResources", "ExportUpgrades"] {
            for row in load_export(&args.exports, &mut source_files, name)? {
                if let (Some(n), Some(k)) = (row["name"].as_str(), row["uniqueName"].as_str()) {
                    add_name(n, k);
                }
            }
        }
        for name in ["ExportResources", "ExportUpgrades", "ExportBundles"] {
            let tval = read_json_file(&pkg.join(format!("{}.json", name)))?;
            if let Some(tobj) = tval.as_object() {
                for (k, v) in tobj {
                    if let Some(nkey) = v.get("name").and_then(|x| x.as_str()) {
                        if let Some(localized) = pe_dict.get(nkey).and_then(|x| x.as_str()) {
                            add_name(localized, k);
                        }
                    }
                }
            }
        }
        let re_count = Regex::new(r"^([\d,]+)X (.+)$").unwrap();
        let deck_type = |k: &str| -> String {
            if k.starts_with("/Lotus/StoreItems/") || k.starts_with("/Lotus/Types/StoreItems/") {
                k.to_string()
            } else {
                format!("/Lotus/StoreItems/{}", k.trim_start_matches("/Lotus/"))
            }
        };
        let resolve = |label: &str| -> Result<(String, i64), String> {
            let (count, name) = if let Some(cap) = re_count.captures(label) {
                let c: i64 = cap[1]
                    .replace(',', "")
                    .parse()
                    .map_err(|_| format!("Invalid count in {}", label))?;
                (c, cap[2].to_string())
            } else {
                (1, label.to_string())
            };
            let mut found: Vec<String> = names
                .get(&name.to_lowercase())
                .map(|s| s.iter().cloned().collect())
                .unwrap_or_default();
            if name.ends_with(" Riven Mod") {
                found.retain(|k| k.starts_with("/Lotus/Upgrades/Mods/Randomized/Raw"));
            }
            found.sort();
            if found.len() != 1 {
                return Err(format!(
                    "Unmapped drop-table row {:?}: {:?}",
                    label,
                    if found.is_empty() {
                        vec!["no match".to_string()]
                    } else {
                        found
                    }
                ));
            }
            Ok((deck_type(&found[0]), count))
        };

        let chest_decks = [
            (
                "The Icebind: Crested Frozen Chests",
                "/Lotus/Types/Game/MissionDecks/KuvaPathRewards/KuvaPathGoldRewards",
            ),
            (
                "The Icebind: Frozen Chests",
                "/Lotus/Types/Game/MissionDecks/KuvaPathRewards/KuvaPathSilverRewards",
            ),
        ];
        let re_row = Regex::new(
            r#"<tr><th>([^<]*)</th><td></td></tr>|<tr><td>([^<]*)</td><td>[^<(]*\(([\d.]+)%\)</td></tr>"#,
        )
        .unwrap();
        for (title, manifest) in chest_decks {
            let sec_re = Regex::new(&format!(
                r#"(?s)<tr id="[^"]*"><th colspan="2">{}</th></tr>(.*?)<tr class="blank-row">"#,
                regex::escape(title)
            ))
            .unwrap();
            let cap = sec_re
                .captures(&page)
                .ok_or_else(|| format!("Drop-table section missing: {}", title))?;
            let mut rotations: Vec<Vec<Value>> = Vec::new();
            let mut labels: Vec<String> = Vec::new();
            for row_cap in re_row.captures_iter(&cap[1]) {
                if let Some(hdr) = row_cap.get(1) {
                    labels.push(hdr.as_str().trim().to_string());
                    rotations.push(Vec::new());
                    continue;
                }
                if rotations.is_empty() {
                    return Err(format!("Row before a rotation header in {}", title));
                }
                let item_label = html_unescape(row_cap[2].trim());
                let (t, count) = resolve(&item_label)?;
                let pct: f64 = row_cap[3]
                    .parse()
                    .map_err(|_| format!("Invalid probability in {}", title))?;
                let prob = (pct / 100.0 * 1_000_000.0).round() / 1_000_000.0;
                rotations.last_mut().unwrap().push(json!({
                    "type": t,
                    "itemCount": count,
                    "probability": prob
                }));
            }
            if labels != ["Rotation A", "Rotation B"] || rotations.iter().any(|r| r.is_empty()) {
                return Err(format!("Unexpected rotations in {}: {:?}", title, labels));
            }
            if !old_rewards.contains_key(manifest) {
                rewards.insert(
                    manifest.to_string(),
                    Value::Array(rotations.into_iter().map(Value::Array).collect()),
                );
            }
        }

        // Parse enemy drop tables (modByAvatar, blueprintByAvatar, resourceByAvatar) for any
        // DropTable referenced by client enemies in `meta` that is absent from PE+ ExportEnemies.json.
        let old_enemies_val = read_json_file(&pkg.join("ExportEnemies.json"))?;
        let old_dt = old_enemies_val
            .get("droptables")
            .and_then(|v| v.as_object())
            .ok_or("ExportEnemies.json missing droptables object")?;
        let official_enemies = parse_enemy_droptables_html(&page);

        // Build localized item name -> typed /Lotus/... index across PE+ and newly generated datasets.
        let mut combined_dict: HashMap<String, String> = HashMap::new();
        for (dk, dv) in pe_dict {
            if let Some(s) = dv.as_str() {
                combined_dict.insert(dk.clone(), s.to_string());
            }
        }
        for (dk, dv) in &dictionary {
            if let Some(s) = dv.as_str() {
                combined_dict.entry(dk.clone()).or_insert_with(|| s.to_string());
            }
        }
        for (dk, dv) in &lang_map {
            combined_dict.entry(dk.clone()).or_insert_with(|| dv.clone());
        }

        let mut item_index: HashMap<String, Vec<String>> = HashMap::new();
        let mut index_table = |obj: &Map<String, Value>, pref: &str| {
            for (k, rec) in obj {
                let Some(ntag) = rec.get("name").and_then(|v| v.as_str()) else {
                    continue;
                };
                let disp = combined_dict.get(ntag).map(|s| s.as_str()).unwrap_or(ntag);
                let lkey = disp.trim().to_ascii_lowercase();
                let entry = item_index.entry(lkey).or_default();
                let tagged = format!("{}:{}", pref, k);
                if !entry.contains(&tagged) {
                    entry.push(tagged);
                }
            }
        };
        for (fname, pref) in [
            ("ExportUpgrades.json", "mod"),
            ("ExportArcanes.json", "arcane"),
            ("ExportResources.json", "res"),
            ("ExportRecipes.json", "recipe"),
            ("ExportFusionBundles.json", "fusion"),
        ] {
            if let Ok(v) = read_json_file(&pkg.join(fname)) {
                if let Some(obj) = v.as_object() {
                    index_table(obj, pref);
                }
            }
        }
        for (ds, pref) in [
            ("ExportUpgrades", "mod"),
            ("ExportResources", "res"),
            ("ExportRecipes", "recipe"),
        ] {
            if let Some(obj) = datasets.get(ds).and_then(|v| v.as_object()) {
                index_table(obj, pref);
            }
        }
        index_table(&arcanes, "arcane");

        let resolve_enemy_item = |disp: &str, pool_type: &str| -> Option<String> {
            match disp {
                "15 Endo" => return Some("/Lotus/Upgrades/Mods/FusionBundles/CommonFusionBundle".to_string()),
                "50 Endo" => return Some("/Lotus/Upgrades/Mods/FusionBundles/UncommonFusionBundle".to_string()),
                "80 Endo" => return Some("/Lotus/Upgrades/Mods/FusionBundles/RareFusionBundle".to_string()),
                "Region Resource" => return Some("/Lotus/Types/Items/MiscItems/RegionResource".to_string()),
                "Steel Essence" => return Some("/Lotus/Types/Items/MiscItems/SteelEssence".to_string()),
                _ => {}
            }
            let cands = item_index.get(&disp.trim().to_ascii_lowercase())?;
            let prefs: &[&str] = match pool_type {
                "mod" => &["arcane:", "mod:", "fusion:", "res:"],
                "blueprint" => &["recipe:", "res:"],
                "resource" => &["res:", "recipe:", "mod:"],
                _ => &["mod:", "arcane:", "res:", "recipe:"],
            };
            for pref in prefs {
                let matches: Vec<&str> = cands
                    .iter()
                    .filter_map(|c| c.strip_prefix(pref))
                    .filter(|p| {
                        !p.contains("/PvPMods/")
                            && !p.contains("/Beginner/")
                            && !p.contains("Flawed")
                            && !p.contains("/StoreItems/")
                    })
                    .collect();
                if !matches.is_empty() {
                    return Some(matches[0].to_string());
                }
            }
            None
        };

        // Map missing /Lotus/Types/DropTables/* -> enemy localized display names from `meta`.
        let mut dt_to_enemy_names: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for (k, _) in meta {
            if !k.starts_with("/Lotus/") {
                continue;
            }
            let avatar = scalar(meta, k, "AvatarType")
                .or_else(|| {
                    query_list(meta, k).iter().find_map(|q| {
                        if q.get("Path").and_then(|p| p.as_str()) == Some("AvatarTypes.STANDARD") {
                            q.get("Value").and_then(as_str_lossy)
                        } else {
                            None
                        }
                    })
                })
                .map(|raw| resolve_rel_path(k, &raw))
                .unwrap_or_else(|| k.clone());
            let Some(raw_dt) = scalar(meta, k, "DropTable")
                .or_else(|| scalar(meta, &avatar, "DropTable"))
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let dt_path = resolve_rel_path(k, &raw_dt);
            if !dt_path.starts_with("/Lotus/Types/DropTables/") || old_dt.contains_key(&dt_path) {
                continue;
            }
            let loc_tag = scalar(meta, &avatar, "LocTag")
                .or_else(|| scalar(meta, &avatar, "LocalizeTag"));
            if let Some(en) = loc_tag.as_deref().and_then(|t| combined_dict.get(t)) {
                if !en.trim().is_empty() {
                    dt_to_enemy_names
                        .entry(dt_path)
                        .or_default()
                        .insert(en.trim().to_string());
                }
            }
        }

        for (dt_path, en_names) in &dt_to_enemy_names {
            let Some(pools) = en_names.iter().find_map(|n| official_enemies.get(n)) else {
                continue;
            };
            let mut out_pools = Vec::new();
            let mut seen_types = BTreeSet::new();
            let mut all_resolved = true;
            for pool in pools {
                if !seen_types.insert(pool.pool_type.clone()) {
                    continue;
                }
                let mut out_items = Vec::new();
                for (item_disp, prob) in &pool.items {
                    if let Some(t) = resolve_enemy_item(item_disp, &pool.pool_type) {
                        out_items.push(json!({ "type": t, "probability": prob }));
                    } else {
                        all_resolved = false;
                        break;
                    }
                }
                if !all_resolved {
                    break;
                }
                if !out_items.is_empty() {
                    out_pools.push(json!({
                        "type": pool.pool_type,
                        "chance": pool.chance,
                        "items": out_items
                    }));
                }
            }
            if all_resolved && !out_pools.is_empty() {
                enemy_droptables.insert(dt_path.clone(), Value::Array(out_pools));
            }
        }
    }

    datasets.insert("ExportArcanes".to_string(), Value::Object(arcanes));
    datasets.insert("ExportEnemyDroptables".to_string(), Value::Object(enemy_droptables));
    datasets.insert("ExportRelics".to_string(), Value::Object(relics));
    datasets.insert("ExportRewards".to_string(), Value::Object(rewards));

    // ExportKeys
    let old_keys_val = read_json_file(&pkg.join("ExportKeys.json"))?;
    let old_keys = old_keys_val.as_object().ok_or("ExportKeys must be object")?;
    let mut keys: Map<String, Value> = Map::new();
    let re_items_triggered = Regex::new(r"^ItemsToGiveWhenTriggered\.\d+$").unwrap();

    let key_record = |dictionary: &mut Map<String, Value>,
                      k: &str,
                      row: &Map<String, Value>|
     -> Result<Map<String, Value>, String> {
        let mut v = base_record(meta, registry_items, dictionary, k, row)?;
        v.insert("parentName".to_string(), meta[k]["parent"].clone());
        let mut mission: Map<String, Value> = Map::new();
        let mut reward_fields: HashMap<String, String> = HashMap::new();
        for q in query_list(meta, k) {
            let Some(path) = q.get("Path").and_then(|x| x.as_str()) else {
                continue;
            };
            if path == "Mission.minEnemyLevel" || path == "Mission.maxEnemyLevel" {
                if let Some(val) = q.get("Value").and_then(as_str_lossy) {
                    let num: i64 = clean(&val)
                        .parse()
                        .map_err(|_| format!("Invalid {} for {}", path, k))?;
                    mission.insert(path[8..].to_string(), json!(num));
                }
            } else if let Some(rest) = path.strip_prefix("Reward.") {
                if let Some(val) = q.get("Value").and_then(as_str_lossy) {
                    reward_fields.insert(rest.to_string(), clean(&val));
                }
            }
        }
        v.insert("mission".to_string(), Value::Object(mission));
        if reward_fields.is_empty() {
            v.insert("rewards".to_string(), Value::Array(vec![]));
        } else if reward_fields.get("RewardType").map(|s| s.as_str()) == Some("RT_STORE_ITEM")
            && reward_fields.contains_key("StoreItemType")
        {
            v.insert(
                "rewards".to_string(),
                json!([{"rewardType": "RT_STORE_ITEM", "itemType": reward_fields["StoreItemType"]}]),
            );
        } else if !reward_fields.contains_key("RewardType")
            && reward_fields.contains_key("StoreItemType")
            && reward_fields
                .get("ProductCategory")
                .is_some_and(|s| !s.is_empty())
        {
            v.insert(
                "rewards".to_string(),
                json!([{"rewardType": "RT_STORE_ITEM", "itemType": reward_fields["StoreItemType"]}]),
            );
        } else {
            return Err(format!(
                "Quest reward conversion needs explicit support: {} {:?}",
                k, reward_fields
            ));
        }
        if scalar(meta, k, "QuestRewards").is_some_and(|s| !s.is_empty()) {
            return Err(format!("Quest reward conversion needs explicit support: {}", k));
        }
        Ok(v)
    };

    for row_val in load_export(&args.exports, &mut source_files, "ExportKeys")? {
        let row = row_val.as_object().ok_or("Key row must be object")?;
        let k = row["uniqueName"].as_str().ok_or("Missing uniqueName")?;
        if old_keys.contains_key(k) {
            continue;
        }
        let mut v = key_record(&mut dictionary, k, row)?;
        v.insert(
            "replayable".to_string(),
            Value::Bool(scalar_or(meta, k, "CanReplay", "0") == "1"),
        );
        let mut stages: Vec<Value> = Vec::new();
        for stage in entries(meta, k, "ChainStages") {
            let items: Vec<Value> = stage
                .iter()
                .filter(|(p, _)| re_items_triggered.is_match(p))
                .map(|(_, val)| val.clone())
                .collect();
            let mut sv: Map<String, Value> = Map::new();
            sv.insert("itemsToGiveWhenTriggered".to_string(), Value::Array(items));
            if let Some(sk_raw) = stage.get("Key").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                let sk = if sk_raw.starts_with('/') {
                    sk_raw.to_string()
                } else {
                    let parent = k.rsplit_once('/').map(|(p, _)| p).unwrap_or("");
                    format!("{}/{}", parent, sk_raw)
                };
                sv.insert("key".to_string(), Value::String(sk.clone()));
                if !old_keys.contains_key(&sk) {
                    let mut dummy = Map::new();
                    dummy.insert("uniqueName".to_string(), Value::String(sk.clone()));
                    let rec = key_record(&mut dictionary, &sk, &dummy)?;
                    keys.insert(sk, Value::Object(rec));
                }
            }
            if stage
                .get("MessageToSendWhenTriggered.sub")
                .and_then(|x| x.as_str())
                .is_some_and(|s| !s.is_empty())
            {
                let mut msg: Map<String, Value> = Map::new();
                for field in [
                    "sub",
                    "sndr",
                    "msg",
                    "icon",
                    "transmission",
                    "ordisReactionTransmission",
                ] {
                    let full = format!("MessageToSendWhenTriggered.{}", field);
                    if let Some(val) = stage.get(&full).and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                        msg.insert(field.to_string(), Value::String(val.to_string()));
                    }
                }
                let mut att_items: Vec<(usize, Value)> = Vec::new();
                for (p, val) in &stage {
                    if let Some(idx_str) = p.strip_prefix("MessageToSendWhenTriggered.att.") {
                        if let Ok(idx) = idx_str.parse::<usize>() {
                            att_items.push((idx, val.clone()));
                        }
                    }
                }
                if !att_items.is_empty() {
                    att_items.sort_by_key(|(idx, _)| *idx);
                    msg.insert(
                        "attachments".to_string(),
                        Value::Array(att_items.into_iter().map(|(_, v)| v).collect()),
                    );
                }
                for field in ["countedAtt", "attSpecial", "syndicateAttachment"] {
                    let pref = format!("MessageToSendWhenTriggered.{}.", field);
                    if stage.keys().any(|p| p.starts_with(&pref)) {
                        return Err(format!("Unconverted quest attachment: {}", k));
                    }
                }
                msg.insert(
                    "highPriority".to_string(),
                    Value::Bool(
                        stage
                            .get("MessageToSendWhenTriggered.highPriority")
                            .and_then(|x| x.as_str())
                            == Some("1"),
                    ),
                );
                sv.insert("messageToSendWhenTriggered".to_string(), Value::Object(msg));
            }
            stages.push(Value::Object(sv));
        }
        v.insert("chainStages".to_string(), Value::Array(stages));
        keys.insert(k.to_string(), Value::Object(v));
    }
    datasets.insert("ExportKeys".to_string(), Value::Object(keys));

    // Riven contracts
    let re_upg_val = Regex::new(r"^Upgrades\.\d+\.Upgrade\.Value$").unwrap();
    for (k, v) in meta {
        if !k.contains("/Randomized/") {
            continue;
        }
        let Some(fields) = v.get("fields").and_then(|x| x.as_object()) else {
            continue;
        };
        if !fields.contains_key("UpgradeEntries") {
            continue;
        }
        let es = entries(meta, k, "UpgradeEntries");
        let merges = entries(meta, k, "MergeOptions");
        let entry_vals: Vec<Value> = es
            .iter()
            .map(|e| {
                let mut upg_vals: Vec<Value> = Vec::new();
                for (ek, ev) in e {
                    if re_upg_val.is_match(ek) {
                        let val_num: f64 = ev
                            .as_str()
                            .and_then(|s| s.parse::<f64>().ok())
                            .unwrap_or(0.0);
                        let loc_key = ek.replace(".Upgrade.Value", ".Schema.LocTag");
                        let rev_key = ek.replace(".Upgrade.Value", ".Schema.ReverseValueSymbol");
                        upg_vals.push(json!({
                            "value": val_num,
                            "locTag": e.get(&loc_key).and_then(|x| x.as_str()).unwrap_or(""),
                            "reverseValueSymbol": e.get(&rev_key).and_then(|x| x.as_str()) == Some("1")
                        }));
                    }
                }
                json!({
                    "tag": e.get("Tag").cloned().unwrap_or(Value::Null),
                    "canBeBuff": e.get("CanBeBuff").and_then(|x| x.as_str()) == Some("1"),
                    "canBeCurse": e.get("CanBeCurse").and_then(|x| x.as_str()) == Some("1"),
                    "isAdvancedTrait": e.get("IsAdvancedTrait").and_then(|x| x.as_str()) == Some("1"),
                    "buffRestrictions": indexed_fields(e, "BuffRestrictions"),
                    "curseRestrictions": indexed_fields(e, "CurseRestrictions"),
                    "damageType": e.get("Upgrades.0.Upgrade.DamageType").cloned().unwrap_or(Value::Null),
                    "compatibilityTags": indexed_fields(e, "CompatibilityTags"),
                    "prefixTag": e.get("LocalizePrefixTag").cloned().unwrap_or(Value::Null),
                    "suffixTag": e.get("LocalizeSuffixTag").cloned().unwrap_or(Value::Null),
                    "upgradeValues": upg_vals
                })
            })
            .collect();
        let compat_items: Vec<Value> = entries(meta, k, "ItemCompatibilities")
            .into_iter()
            .filter(|e| {
                !matches!(
                    e.get("Rarity").and_then(|x| x.as_str()),
                    None | Some("NONE")
                )
            })
            .filter_map(|e| e.get("ItemType").cloned())
            .collect();
        let sentinel_compat: Vec<Value> = entries(meta, k, "SentinelItemCompatibilities")
            .into_iter()
            .filter(|e| {
                !matches!(
                    e.get("Rarity").and_then(|x| x.as_str()),
                    None | Some("NONE")
                )
            })
            .filter_map(|e| e.get("ItemType").cloned())
            .collect();
        let merge_opts: Vec<Value> = merges
            .into_iter()
            .filter(|x| x.get("ResultTag").and_then(|r| r.as_str()).is_some_and(|s| !s.is_empty()))
            .map(|x| {
                json!({
                    "resultTag": x["ResultTag"],
                    "primaryIngredient": x["PrimaryIngredient"],
                    "secondaryIngredient": x["SecondaryIngredient"]
                })
            })
            .collect();
        riven_contracts.insert(
            k.clone(),
            json!({
                "entries": entry_vals,
                "compatibleItems": compat_items,
                "sentinelCompatibleItems": sentinel_compat,
                "mergeOptions": merge_opts
            }),
        );
    }

    // Physical Riven rules
    let unroll_val = read_json_file(&pkg.join("supplementals/riven_unrollables.json"))?;
    let unroll = unroll_val.as_object().ok_or("riven_unrollables.json must be object")?;
    let pew_val = read_json_file(&pkg.join("ExportWeapons.json"))?;
    let pew = pew_val.as_object().ok_or("ExportWeapons.json must be object")?;
    let newest: i64 = unroll
        .keys()
        .filter_map(|w| pew.get(w))
        .filter_map(|v| v.get("introducedAt").and_then(|x| x.as_i64()))
        .max()
        .unwrap_or(0);

    let rules_val = if let Some(p) = &args.weapon_rules {
        let bytes = fs::read(p).map_err(|e| format!("Failed reading {}: {}", p.display(), e))?;
        source_files.insert(
            p.file_name().unwrap().to_string_lossy().into_owned(),
            Value::String(sha256_hex(&bytes)),
        );
        read_json_file(p)?
    } else {
        json!({})
    };
    let rules = rules_val.as_object().ok_or("weapon_rules must be object")?;

    let market_val = if let Some(p) = &args.market_evidence {
        let bytes = fs::read(p).map_err(|e| format!("Failed reading {}: {}", p.display(), e))?;
        source_files.insert(
            p.file_name().unwrap().to_string_lossy().into_owned(),
            Value::String(sha256_hex(&bytes)),
        );
        read_json_file(p)?
    } else {
        json!({"weapons": {}})
    };
    let market = market_val
        .get("weapons")
        .and_then(|x| x.as_object())
        .ok_or("market_evidence missing weapons object")?;

    let mut weapons: BTreeSet<String> = BTreeSet::new();
    for c in riven_contracts.values() {
        for key in ["compatibleItems", "sentinelCompatibleItems"] {
            if let Some(arr) = c.get(key).and_then(|x| x.as_array()) {
                for item in arr {
                    if let Some(s) = item.as_str() {
                        weapons.insert(s.to_string());
                    }
                }
            }
        }
    }

    let mut riven_physical_rules: Map<String, Value> = Map::new();
    for w in weapons {
        let mut blocked: BTreeSet<String> = BTreeSet::new();
        if let Some(arr) = unroll.get(&w).and_then(|x| x.as_array()) {
            for t in arr.iter().filter_map(|x| x.as_str()) {
                blocked.insert(t.to_string());
            }
        } else if (!pew.contains_key(&w)
            || pew[&w]
                .get("introducedAt")
                .and_then(|x| x.as_i64())
                .unwrap_or(0)
                > newest)
            && rules
                .get(&w)
                .and_then(|x| x.get("unrollablePhysical"))
                .and_then(|x| x.as_array())
                .is_some()
        {
            for t in rules[&w]["unrollablePhysical"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|x| x.as_str())
            {
                blocked.insert(t.to_string());
            }
        }
        if let Some(m) = market.get(&w).and_then(|x| x.as_object()) {
            if let Some(arr) = m.get("unrollable").and_then(|x| x.as_array()) {
                for t in arr.iter().filter_map(|x| x.as_str()) {
                    blocked.insert(t.to_string());
                }
            }
            if let Some(arr) = m.get("rollable").and_then(|x| x.as_array()) {
                for t in arr.iter().filter_map(|x| x.as_str()) {
                    blocked.remove(t);
                }
            }
        }
        if !blocked.is_empty() {
            riven_physical_rules.insert(
                w,
                Value::Array(blocked.into_iter().map(Value::String).collect()),
            );
        }
    }

    let out = json!({
        "schemaVersion": 1,
        "source": {
            "packagesSha256": registry_val["source"].get("packagesSha256").cloned().unwrap_or(Value::Null),
            "files": source_files
        },
        "datasets": datasets,
        "dictionary": dictionary,
        "rivenContracts": riven_contracts,
        "rivenPhysicalRules": riven_physical_rules
    });

    let output_path = args
        .server
        .join("static/generated/openwf-metadata/current-public-export.json");
    let mut rendered =
        serde_json::to_string_pretty(&out).map_err(|e| format!("Failed serializing output: {}", e))?;
    rendered.push('\n');
    fs::write(&output_path, rendered)
        .map_err(|e| format!("Failed writing {}: {}", output_path.display(), e))?;

    let counts: BTreeMap<&str, usize> = out["datasets"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_object().map(|m| m.len()).unwrap_or(0)))
        .collect();
    println!(
        "{:?} rivenContracts {}",
        counts,
        out["rivenContracts"].as_object().unwrap().len()
    );
    Ok(())
}

fn main() {
    let args = Args::parse();
    if let Err(e) = run(&args) {
        eprintln!("Error: {}", e);
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_html_unescape() {
        assert_eq!(html_unescape("A &amp; B &lt;tag&gt; &#39;x&#x21;"), "A & B <tag> 'x!");
        assert_eq!(html_unescape("plain text"), "plain text");
    }

    #[test]
    fn test_sanitize_json_control_chars() {
        let raw = "{\"a\":\"line1\nline2\tval\"}";
        let sanitized = sanitize_json_control_chars(raw);
        let parsed: Value = serde_json::from_str(&sanitized).unwrap();
        assert_eq!(parsed["a"].as_str().unwrap(), "line1\nline2\tval");
    }

    #[test]
    fn test_entries_ordering() {
        let meta: Map<String, Value> = serde_json::from_value(json!({
            "/Lotus/Test": {
                "fields": {},
                "query": [
                    {"Path": "ChainStages.10.Key", "Value": "\"B\""},
                    {"Path": "ChainStages.2.Key", "Value": "\"A\""}
                ]
            }
        }))
        .unwrap();
        let es = entries(&meta, "/Lotus/Test", "ChainStages");
        assert_eq!(es.len(), 2);
        assert_eq!(es[0]["Key"].as_str().unwrap(), "A");
        assert_eq!(es[1]["Key"].as_str().unwrap(), "B");
    }

    #[test]
    fn test_fusion_limit_from_qa() {
        assert_eq!(fusion_limit_from_qa("QA_NONE"), 0);
        assert_eq!(fusion_limit_from_qa("QA_MEDIUM"), 3);
        assert_eq!(fusion_limit_from_qa("QA_HIGH"), 5);
        assert_eq!(fusion_limit_from_qa("QA_VERY_HIGH"), 10);
    }

    #[test]
    fn test_arcane_extraction_from_relic_arcane() {
        let meta: Map<String, Value> = serde_json::from_value(json!({
            "/Lotus/Upgrades/CosmeticEnhancers/Defensive/DamageReductionWhileExalted": {
                "fields": {
                    "LocalizeTag": "\"/Lotus/Language/Arcanes/DamageReductionWhileExaltedName\"",
                    "Icon": "\"/Lotus/Interface/Icons/CosmeticEnhancers/Arcanes/Projections/ArcaneTauL.png\"",
                    "Rarity": "\"RARE\"",
                    "FusionLimit": "\"QA_HIGH\"",
                    "BaseDistillPointValue": "20"
                },
                "query": []
            }
        }))
        .unwrap();
        let row: Map<String, Value> = serde_json::from_value(json!({
            "uniqueName": "/Lotus/Upgrades/CosmeticEnhancers/Defensive/DamageReductionWhileExalted",
            "name": "Arcane Barricade",
            "codexSecret": false,
            "rarity": "RARE"
        }))
        .unwrap();
        let mut dict = Map::new();
        let lang = HashMap::new();
        let rec = build_arcane_record(
            &meta,
            &mut dict,
            &lang,
            "/Lotus/Upgrades/CosmeticEnhancers/Defensive/DamageReductionWhileExalted",
            Some(&row),
        )
        .expect("Arcane record must be emitted");
        assert_eq!(rec["name"], "/Lotus/Language/Arcanes/DamageReductionWhileExaltedName");
        assert_eq!(rec["fusionLimit"], 5);
        assert_eq!(rec["distillPointValue"], 20);
        assert_eq!(
            dict["/Lotus/Language/Arcanes/DamageReductionWhileExaltedName"],
            "Arcane Barricade"
        );
    }

    #[test]
    fn test_parse_enemy_droptables_html() {
        let html = r#"
<h3 id="modByAvatar">Mod Drops by Source:</h3>
<table>
<tr><th colspan="2">Hokra-Zef (Level 0 - 100)</th><th>Mod Drop Chance: 100.00%</th></tr>
<tr><td class="blank-row"></td><td>Arcane Barricade</td><td>Uncommon (20.00%)</td></tr>
<tr><td class="blank-row"></td><td>Secondary Targe</td><td>Uncommon (20.00%)</td></tr>
</table>
<h3 id="resourceByAvatar">Resource Drops by Source:</h3>
<table>
<tr><th colspan="2">Hokra-Zef</th><th>Resource Drop Chance: 100.00%</th></tr>
<tr><td class="blank-row"></td><td>Steel Essence</td><td>Very Common (100.00%)</td></tr>
</table>
"#;
        let parsed = parse_enemy_droptables_html(html);
        let pools = parsed.get("Hokra-Zef").expect("Hokra-Zef parsed");
        assert_eq!(pools.len(), 2);
        assert_eq!(pools[0].pool_type, "mod");
        assert!((pools[0].chance - 1.0).abs() < 1e-6);
        assert_eq!(pools[0].items.len(), 2);
        assert_eq!(pools[0].items[0].0, "Arcane Barricade");
        assert!((pools[0].items[0].1 - 0.2).abs() < 1e-6);
        assert_eq!(pools[1].pool_type, "resource");
        assert_eq!(pools[1].items[0].0, "Steel Essence");
    }
}
