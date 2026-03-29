/**
 * ZeroLogENH — Deterministic Log-to-Narrative Enhancement Engine
 * JSX implementation of the ZeroBytes position-is-seed methodology.
 *
 * Same (log_line + profile + sequence_index + chapter) → same narrative output, always.
 *
 * Usage:
 *   import ZeroLogENH, { enhanceLog, enhanceEvent, parseLogLine } from './ZeroLogENH';
 *
 *   // React component (interactive demo UI)
 *   <ZeroLogENH profile={dungeonProfile} initialLog={rawLog} />
 *
 *   // Headless engine functions
 *   const narrative = enhanceLog(rawLogString, profile, { chapter: 1, intensity: 'moderate' });
 */

import { useState, useCallback, useMemo, useRef, useEffect } from "react";

// =============================================================================
// ZEROBYTES ENGINE — xxhash32 port (pure JS, no deps)
// =============================================================================

/**
 * xxhash32 — deterministic 32-bit hash, cross-platform identical to Python xxhash.
 * Implements the reference algorithm exactly: same bytes → same uint32 everywhere.
 */
function xxhash32(uint8Array, seed = 0) {
  const PRIME1 = 0x9e3779b1 >>> 0;
  const PRIME2 = 0x85ebca77 >>> 0;
  const PRIME3 = 0xc2b2ae3d >>> 0;
  const PRIME4 = 0x27d4eb2f >>> 0;
  const PRIME5 = 0x165667b1 >>> 0;

  const mul32 = (a, b) => Math.imul(a, b) >>> 0;
  const add32 = (a, b) => (a + b) >>> 0;
  const rotl32 = (v, n) => ((v << n) | (v >>> (32 - n))) >>> 0;

  const len = uint8Array.length;
  let pos = 0;
  let h32;

  if (len >= 16) {
    let v1 = add32(add32(seed, PRIME1), PRIME2);
    let v2 = add32(seed, PRIME2);
    let v3 = seed >>> 0;
    let v4 = (seed - PRIME1) >>> 0;

    while (pos <= len - 16) {
      const read32 = (p) =>
        (uint8Array[p] |
          (uint8Array[p + 1] << 8) |
          (uint8Array[p + 2] << 16) |
          (uint8Array[p + 3] << 24)) >>>
        0;
      v1 = mul32(rotl32(add32(v1, mul32(read32(pos), PRIME2)), 13), PRIME1);
      pos += 4;
      v2 = mul32(rotl32(add32(v2, mul32(read32(pos), PRIME2)), 13), PRIME1);
      pos += 4;
      v3 = mul32(rotl32(add32(v3, mul32(read32(pos), PRIME2)), 13), PRIME1);
      pos += 4;
      v4 = mul32(rotl32(add32(v4, mul32(read32(pos), PRIME2)), 13), PRIME1);
      pos += 4;
    }

    h32 = add32(
      add32(rotl32(v1, 1), rotl32(v2, 7)),
      add32(rotl32(v3, 12), rotl32(v4, 18))
    );
  } else {
    h32 = add32(seed, PRIME5);
  }

  h32 = add32(h32, len);

  while (pos <= len - 4) {
    const read32 = (p) =>
      (uint8Array[p] |
        (uint8Array[p + 1] << 8) |
        (uint8Array[p + 2] << 16) |
        (uint8Array[p + 3] << 24)) >>>
      0;
    h32 = mul32(rotl32(add32(h32, mul32(read32(pos), PRIME3)), 17), PRIME4);
    pos += 4;
  }

  while (pos < len) {
    h32 = mul32(rotl32(add32(h32, mul32(uint8Array[pos], PRIME5)), 11), PRIME1);
    pos++;
  }

  h32 = mul32(h32 ^ (h32 >>> 15), PRIME2);
  h32 = mul32(h32 ^ (h32 >>> 13), PRIME3);
  h32 = (h32 ^ (h32 >>> 16)) >>> 0;
  return h32;
}

/** Pack two uint32s into 8 bytes (little-endian) and hash them. */
function enhancementHash(seed, coord) {
  const buf = new Uint8Array(8);
  const s = seed >>> 0;
  const c = coord >>> 0;
  buf[0] = s & 0xff;
  buf[1] = (s >>> 8) & 0xff;
  buf[2] = (s >>> 16) & 0xff;
  buf[3] = (s >>> 24) & 0xff;
  buf[4] = c & 0xff;
  buf[5] = (c >>> 8) & 0xff;
  buf[6] = (c >>> 16) & 0xff;
  buf[7] = (c >>> 24) & 0xff;
  return xxhash32(buf, s);
}

function hashToIndex(h, poolSize) {
  return (h >>> 0) % poolSize;
}

/**
 * Derive the event seed from sequence_index, chapter, and type_ordinal.
 * Mirrors Python: xxhash32([seq, chapter, type_ordinal], 0) as little-endian uint32s.
 */
function deriveEventSeed(sequenceIndex, chapter, typeOrdinal) {
  const buf = new Uint8Array(12);
  const vals = [sequenceIndex >>> 0, chapter >>> 0, typeOrdinal >>> 0];
  for (let i = 0; i < 3; i++) {
    buf[i * 4] = vals[i] & 0xff;
    buf[i * 4 + 1] = (vals[i] >>> 8) & 0xff;
    buf[i * 4 + 2] = (vals[i] >>> 16) & 0xff;
    buf[i * 4 + 3] = (vals[i] >>> 24) & 0xff;
  }
  return xxhash32(buf, 0);
}

// =============================================================================
// LOG PARSER
// =============================================================================

/**
 * Parse a single pipe-delimited log line into an EventRecord.
 * Format: EVENT_TYPE|subject|location|key=value|...|seq=N
 * Returns null for blank lines or comments (#).
 */
export function parseLogLine(line, currentChapter = 1) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;

  // Chapter marker
  if (trimmed.toUpperCase().startsWith("CHAPTER|")) {
    const parts = trimmed.split("|");
    return {
      isChapter: true,
      chapterNum: parseInt(parts[1], 10) || currentChapter + 1,
      label: parts[2] || "",
      raw: trimmed,
    };
  }

  const parts = trimmed.split("|");
  if (parts.length < 2) return null;

  const eventType = parts[0].toUpperCase();
  const subject = parts[1] || "unknown";
  const metadata = {};
  let sequenceIndex = 0;

  for (let i = 2; i < parts.length; i++) {
    if (parts[i].includes("=")) {
      const [k, v] = parts[i].split("=", 2);
      if (k === "seq") sequenceIndex = parseInt(v, 10) || 0;
      else metadata[k] = v;
    }
  }

  return {
    isChapter: false,
    eventType,
    subject,
    metadata,
    sequenceIndex,
    chapter: currentChapter,
    raw: trimmed,
  };
}

// =============================================================================
// INTENSITY FILTER
// =============================================================================

const INTENSITY_RATES = { minimal: 0.25, light: 0.5, moderate: 0.75, full: 1.0 };

function isPoolActive(poolName, rules, intensity) {
  if (rules.never_override?.includes(poolName)) return false; // handled separately
  if (rules.mandatory?.includes(poolName)) return true;
  if (rules.standard?.includes(poolName))
    return ["light", "moderate", "full"].includes(intensity);
  if (rules.optional?.includes(poolName))
    return ["moderate", "full"].includes(intensity);
  // Unlisted pools only at full
  return intensity === "full";
}

// =============================================================================
// ANTI-PAIR RESOLVER
// =============================================================================

function hasAntiPairConflict(candidate, selectedValues, antiPairs) {
  const candidateLower = candidate.toLowerCase();
  for (const existing of selectedValues) {
    const existingLower = existing.toLowerCase();
    // Check if candidate conflicts with existing
    for (const [trigger, incompatibles] of Object.entries(antiPairs)) {
      if (
        candidateLower.includes(trigger.toLowerCase()) &&
        incompatibles.some((inc) => existingLower.includes(inc.toLowerCase()))
      )
        return true;
      if (
        existingLower.includes(trigger.toLowerCase()) &&
        incompatibles.some((inc) => candidateLower.includes(inc.toLowerCase()))
      )
        return true;
    }
  }
  return false;
}

function selectFromPool(seed, coord, pool, selectedValues, antiPairs, maxRetries = 10) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const coordOffset = attempt === 0 ? coord : coord + attempt * 1000;
    const h = enhancementHash(seed, coordOffset);
    const candidate = pool[hashToIndex(h, pool.length)];
    if (!hasAntiPairConflict(candidate, selectedValues, antiPairs)) return candidate;
  }
  // Fallback: return last candidate even if conflict
  const h = enhancementHash(seed, coord + (maxRetries - 1) * 1000);
  return pool[hashToIndex(h, pool.length)];
}

// =============================================================================
// TEMPLATE FILL
// =============================================================================

const PLACEHOLDER_RE = /\{(\w+)\}/g;

function fillTemplate(template, event, seed, profile, intensity) {
  const { pools, rules = {}, anti_pairs: antiPairs = {} } = profile;
  const neverOverride = rules.never_override || ["subject"];

  const placeholders = [];
  let m;
  const re = new RegExp(PLACEHOLDER_RE.source, "g");
  while ((m = re.exec(template)) !== null) {
    if (!placeholders.includes(m[1])) placeholders.push(m[1]);
  }

  const selected = {};
  const selectedValues = [];

  // Subject is always the factual event value
  if (placeholders.includes("subject") || neverOverride.includes("subject")) {
    selected["subject"] = event.subject;
    selectedValues.push(event.subject);
  }

  // Fill remaining active placeholders
  placeholders.forEach((ph, idx) => {
    if (neverOverride.includes(ph)) return; // already handled
    if (ph in selected) return;
    if (!isPoolActive(ph, rules, intensity)) {
      selected[ph] = "";
      return;
    }
    const pool = pools[ph];
    if (!pool || pool.length === 0) {
      selected[ph] = "";
      return;
    }
    const value = selectFromPool(seed, idx + 1, pool, selectedValues, antiPairs);
    selected[ph] = value;
    selectedValues.push(value);
  });

  // Substitute all placeholders
  let result = template.replace(/\{(\w+)\}/g, (_, ph) => selected[ph] ?? "");

  // Clean up artifacts from empty optional slots
  result = result.replace(/\s{2,}/g, " ");
  result = result.replace(/\s+([,.])/g, "$1");
  result = result.replace(/,\s*,/g, ",");
  result = result.replace(/\.\s*\./g, ".");
  result = result.replace(/^[,\s]+/, "");
  return result.trim();
}

// =============================================================================
// CORE ENHANCE FUNCTION
// =============================================================================

/**
 * Enhance a single parsed EventRecord into a narrative sentence.
 */
export function enhanceEvent(event, profile, intensity = "moderate") {
  const { event_rules = {}, templates = {}, pools } = profile;
  if (!pools) return event.raw;

  const groupName = event_rules[event.eventType] || "fallback_templates";
  const templateGroup = templates[groupName] || templates["fallback_templates"];
  if (!templateGroup || templateGroup.length === 0) return event.raw;

  const sortedTypes = Object.keys(event_rules).sort();
  const typeOrdinal = sortedTypes.indexOf(event.eventType);
  const safeOrdinal = typeOrdinal === -1 ? 0 : typeOrdinal;

  const seed = deriveEventSeed(event.sequenceIndex, event.chapter, safeOrdinal);

  const h = enhancementHash(seed, 0);
  const template = templateGroup[hashToIndex(h, templateGroup.length)];

  return fillTemplate(template, event, seed, profile, intensity);
}

/**
 * Enhance a full raw log string.
 * Returns array of { raw, narrative, eventType, isChapter, chapterNum, label }.
 */
export function enhanceLog(rawLog, profile, options = {}) {
  const { chapter: startChapter = 1, intensity = "moderate" } = options;
  const lines = rawLog.split("\n");
  const results = [];
  let currentChapter = startChapter;
  let seqWithinChapter = 0;

  for (const line of lines) {
    const parsed = parseLogLine(line, currentChapter);
    if (!parsed) continue;

    if (parsed.isChapter) {
      currentChapter = parsed.chapterNum;
      seqWithinChapter = 0;
      const headingTpl =
        profile.templates?.chapter_heading ||
        "— Chapter {chapter_number}: {subject} —";
      const heading = headingTpl
        .replace("{chapter_number}", String(currentChapter))
        .replace("{subject}", parsed.label);
      results.push({ isChapter: true, chapterNum: currentChapter, label: parsed.label, narrative: heading, raw: parsed.raw });
      continue;
    }

    const event = { ...parsed, sequenceIndex: seqWithinChapter, chapter: currentChapter };
    seqWithinChapter++;

    const narrative = enhanceEvent(event, profile, intensity);
    results.push({ isChapter: false, eventType: event.eventType, raw: event.raw, narrative, subject: event.subject });
  }

  return results;
}

// =============================================================================
// BUILT-IN DUNGEON PROFILE
// =============================================================================

export const DUNGEON_PROFILE = {
  name: "Dungeon Chronicle",
  description: "High-fantasy dungeon adventure narrative profile",
  version: "1.0.0",
  event_rules: {
    KILL: "kill_templates",
    BOSS_KILL: "boss_kill_templates",
    LOOT: "loot_templates",
    LEVEL: "level_templates",
    SAVE: "save_templates",
    QUEST_COMPLETE: "quest_templates",
    DEATH: "death_templates",
    XP_GAIN: "xp_templates",
    SPELL_CAST: "spell_templates",
    TRAP: "trap_templates",
    EXPLORE: "explore_templates",
    TRADE: "trade_templates",
  },
  templates: {
    kill_templates: [
      "The {adjective} {subject} fell, {death_detail}.",
      "{subject} was {collapse_verb}, {consequence}.",
      "With {weapon_phrase}, {subject} was brought down, {death_detail}.",
      "The {subject} {collapse_verb}, {consequence}.",
      "Silence followed the end of the {adjective} {subject}.",
    ],
    boss_kill_templates: [
      "The {boss_adjective} {subject} was defeated at last — {triumph_detail}.",
      "A {boss_adjective} roar faded as {subject} fell. {triumph_detail}.",
      "{subject} perished, and with it, {consequence}.",
      "Where {subject} once held dominion, only {aftermath} remained.",
      "The {subject}'s reign ended here. {triumph_detail}.",
    ],
    loot_templates: [
      "From the {container}, {subject} was claimed — {item_detail}.",
      "{subject} — {item_detail} — was added to the pack.",
      "The adventurer found {subject}. {item_detail}.",
      "Amid the {container}, {subject} caught the eye. {item_detail}.",
      "{subject} lay waiting. {item_detail}.",
    ],
    level_templates: [
      "The adventurer descended into {subject}, the air growing {atmosphere_word} with each step.",
      "{subject} opened ahead, {transition_phrase}.",
      "Beyond the threshold lay {subject}. {transition_phrase}.",
      "The path led deeper — into {subject}, where {atmosphere_word} shadows gathered.",
      "{subject}: {transition_phrase}.",
    ],
    save_templates: [
      "At {subject}, the adventurer paused, {save_detail} before pressing on.",
      "{subject} offered a moment of {rest_word}. The journey was committed to memory.",
      "The adventurer rested at {subject}. {save_detail}.",
      "{subject} — a brief stillness, {rest_word} in the dark.",
      "Progress was secured at {subject}. {save_detail}.",
    ],
    quest_templates: [
      "The task was done. {subject} was complete — {triumph_detail}.",
      "{subject} — finished at last. {consequence}.",
      "The adventurer crossed {subject} from the ledger. {triumph_detail}.",
      "What was asked had been delivered. {subject}: {consequence}.",
    ],
    death_templates: [
      "Darkness took the adventurer in {subject}. {death_detail}.",
      "The run ended at {subject}. {death_detail}.",
      "{subject} proved too much. {death_detail}.",
      "Here, the adventurer fell — {death_detail}.",
    ],
    xp_templates: [
      "Experience hardened into skill. {subject} reached.",
      "The weight of past struggles resolved into {subject}.",
      "{subject}: the next threshold crossed.",
      "Something shifted. {subject} acknowledged.",
    ],
    spell_templates: [
      "{subject} was invoked, {spell_detail}.",
      "The adventurer called upon {subject}. {spell_detail}.",
      "{subject} tore through the {atmosphere_word} air.",
      "With {subject}, {spell_detail}.",
    ],
    trap_templates: [
      "The {adjective} {subject} was triggered. {consequence}.",
      "{subject} sprung from the {atmosphere_word} dark. {consequence}.",
      "A {subject} caught the adventurer unprepared. {death_detail}.",
    ],
    explore_templates: [
      "{subject} lay unmapped until now. {transition_phrase}.",
      "The adventurer charted {subject} — {atmosphere_word}, {item_detail}.",
      "New ground: {subject}. {transition_phrase}.",
    ],
    trade_templates: [
      "An exchange was made with {subject}. {item_detail}.",
      "{subject} parted with goods. {consequence}.",
      "The adventurer traded with {subject} — {item_detail}.",
    ],
    fallback_templates: [
      "{subject} was noted.",
      "The log records: {subject}.",
      "{subject} — an entry in the chronicle.",
    ],
    chapter_heading: "— Chapter {chapter_number}: {subject} —",
  },
  pools: {
    adjective: ["shambling","ancient","cursed","hollow","rusted","bloated","wretched","gibbering","fetid","withered","forgotten","corrupted","lurching","silent","relentless","rotting","bound","ashen"],
    boss_adjective: ["final","thunderous","ancient","hollow","echoing","dreadful","long-silent","terrible","vast","agonised"],
    death_detail: ["its purpose dissolved into the dark","the last echoes of its existence swallowed by stone","nothing remaining but dust and the memory of threat","its vigil ended at last","the corridor quieter for its absence","whatever drove it now extinguished","the dark reclaiming what it had lent","silence settling like sediment"],
    triumph_detail: ["the dungeon felt the weight of it","something in the deep shifted","a long chapter closed","the air itself seemed to exhale","it would not trouble this place again","the stones bore witness","legends, perhaps, would remember"],
    consequence: ["the path forward now clear","the silence that followed was earned","the dungeon's calculus adjusted","what had been blocked was now open","the threat extinguished, at least here","a debt of sorts repaid"],
    aftermath: ["echoes","the dark","cold stone","dust and ruin","silence","a faint warmth","nothing worth naming"],
    collapse_verb: ["collapsed","crumpled","fell","buckled","toppled","dissolved","unravelled","shattered","stilled"],
    weapon_phrase: ["a calculated strike","cold steel","patience and timing","a final blow","fire and conviction","the edge of necessity","whatever it took"],
    container: ["chest","rubble","bones","alcove","shadow","old crate","fallen pack","hidden cache","dust"],
    item_detail: ["cold iron, older than the dungeon's name","its purpose unclear but its weight undeniable","worn but serviceable","marked with symbols no longer in use","light but sharp","useful, and that was enough","something about it felt deliberate"],
    transition_phrase: ["the torchlight barely reached the far wall","the air colder and thicker here","something in the geometry felt wrong","older stonework than anything above","the map offered no certainty here","deeper than before","sound travelled differently here"],
    atmosphere_word: ["heavy","cold","damp","fetid","thin","thick","stale","ancient","still","charged","quiet","hollow"],
    save_detail: ["committing this moment to memory before pressing on","the waystone warm beneath a careful hand","taking stock before the next descent","marking the moment against what was coming","a breath, no longer"],
    rest_word: ["stillness","respite","clarity","certainty","silence","pause","gravity"],
    spell_detail: ["the air cracking with the effort of it","light and force obeying a will that knew the words","the cost felt in bone and breath","old language spoken into the dark","brief, precise, and sufficient"],
  },
  rules: {
    mandatory: ["death_detail","consequence","triumph_detail"],
    never_override: ["subject"],
    standard: ["adjective","atmosphere_word","item_detail","transition_phrase"],
    optional: ["weapon_phrase","container","rest_word","boss_adjective","collapse_verb"],
  },
  anti_pairs: {
    "cold stone": ["warm beneath","warmth"],
    "silence": ["thunderous","cracking","roar"],
    "ancient": ["modern","new","fresh"],
    hollow: ["full","rich","vibrant"],
  },
};

// =============================================================================
// MOCK LOG DATA
// =============================================================================

export const DEMO_LOG = `# Chapter 1: The first descent
CHAPTER|1|the first descent
KILL|skeleton|corridor_b|x=3|y=7|seq=0
KILL|rot_hound|junction|x=5|y=8|seq=1
LOOT|rusted_shortsword|chest|rarity=common|seq=2
EXPLORE|the ossuary|x=6|y=10|seq=3
TRAP|pressure_plate|x=7|y=11|seq=4
KILL|gibbering_wretch|ossuary_east|x=9|y=11|seq=5
LOOT|void_lantern|alcove|rarity=rare|seq=6
SAVE|waystone_alpha|floor=1|seq=7
# Chapter 2: Deeper
CHAPTER|2|deeper still
LEVEL|dungeon_floor_2|depth=2|seq=0
KILL|tomb_guardian|antechamber|x=12|y=3|seq=1
KILL|tomb_guardian|antechamber|x=14|y=3|seq=2
SPELL_CAST|soul_drain|target=tomb_guardian|seq=3
LOOT|sigil_of_unmaking|tomb|rarity=legendary|seq=4
BOSS_KILL|the_pale_warden|throne_room|x=20|y=20|seq=5
QUEST_COMPLETE|cleanse_the_ossuary|reward=500xp|seq=6
XP_GAIN|level_4|total_xp=2400|seq=7
SAVE|waystone_beta|floor=2|seq=8`;

// =============================================================================
// EVENT TYPE COLOUR MAP (for UI badges)
// =============================================================================

const EVENT_COLORS = {
  KILL:           { bg: "#3C3489", text: "#CECBF6" },
  BOSS_KILL:      { bg: "#A32D2D", text: "#F7C1C1" },
  LOOT:           { bg: "#3B6D11", text: "#C0DD97" },
  LEVEL:          { bg: "#185FA5", text: "#B5D4F4" },
  SAVE:           { bg: "#085041", text: "#9FE1CB" },
  QUEST_COMPLETE: { bg: "#854F0B", text: "#FAC775" },
  DEATH:          { bg: "#501313", text: "#F09595" },
  XP_GAIN:        { bg: "#3B6D11", text: "#EAF3DE" },
  SPELL_CAST:     { bg: "#534AB7", text: "#EEEDFE" },
  TRAP:           { bg: "#993C1D", text: "#FAECE7" },
  EXPLORE:        { bg: "#0C447C", text: "#E6F1FB" },
  TRADE:          { bg: "#444441", text: "#D3D1C7" },
};

function eventColor(type) {
  return EVENT_COLORS[type] || { bg: "#444441", text: "#D3D1C7" };
}

// =============================================================================
// REACT COMPONENT
// =============================================================================

export default function ZeroLogENH({
  profile: profileProp = DUNGEON_PROFILE,
  initialLog = DEMO_LOG,
}) {
  const [rawLog, setRawLog] = useState(initialLog);
  const [intensity, setIntensity] = useState("moderate");
  const [activeTab, setActiveTab] = useState("output"); // 'output' | 'log' | 'profile'
  const [profileJson, setProfileJson] = useState(() => JSON.stringify(profileProp, null, 2));
  const [profileError, setProfileError] = useState(null);
  const [parsedProfile, setParsedProfile] = useState(profileProp);
  const [copied, setCopied] = useState(false);
  const outputRef = useRef(null);

  // Parse profile JSON when it changes
  const handleProfileChange = useCallback((val) => {
    setProfileJson(val);
    try {
      const p = JSON.parse(val);
      setParsedProfile(p);
      setProfileError(null);
    } catch (e) {
      setProfileError(e.message);
    }
  }, []);

  // Enhance log
  const results = useMemo(() => {
    try {
      return enhanceLog(rawLog, parsedProfile, { intensity, chapter: 1 });
    } catch {
      return [];
    }
  }, [rawLog, parsedProfile, intensity]);

  // Copy output to clipboard
  const handleCopy = useCallback(() => {
    const text = results.map((r) => r.narrative).join("\n");
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }, [results]);

  const chapterCount = results.filter((r) => r.isChapter).length;
  const eventCount = results.filter((r) => !r.isChapter).length;

  return (
    <div style={{ fontFamily: "var(--font-mono, 'Courier New', monospace)", maxWidth: 860, margin: "0 auto", padding: "1.5rem 0" }}>

      {/* Header */}
      <div style={{ marginBottom: "1.5rem" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 6 }}>
          <h1 style={{ fontSize: 22, fontWeight: 500, margin: 0, color: "var(--color-text-primary)", letterSpacing: "-0.5px" }}>
            ZeroLogENH
          </h1>
          <span style={{ fontSize: 12, color: "var(--color-text-tertiary)", fontFamily: "var(--font-mono)", background: "var(--color-background-secondary)", padding: "2px 8px", borderRadius: 4, border: "0.5px solid var(--color-border-tertiary)" }}>
            v1.0 · position-is-seed
          </span>
        </div>
        <p style={{ fontSize: 13, color: "var(--color-text-secondary)", margin: 0, lineHeight: 1.6 }}>
          Deterministic log-to-narrative enhancement. Same log + profile → same prose, always. No AI at runtime.
        </p>
      </div>

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8, marginBottom: "1.5rem" }}>
        {[
          { label: "events", value: eventCount },
          { label: "chapters", value: chapterCount },
          { label: "intensity", value: intensity },
          { label: "profile", value: parsedProfile.name?.split(" ")[0] || "—" },
        ].map(({ label, value }) => (
          <div key={label} style={{ background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)", padding: "10px 12px" }}>
            <div style={{ fontSize: 11, color: "var(--color-text-tertiary)", marginBottom: 3, textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
            <div style={{ fontSize: 18, fontWeight: 500, color: "var(--color-text-primary)" }}>{value}</div>
          </div>
        ))}
      </div>

      {/* Intensity picker */}
      <div style={{ display: "flex", gap: 6, marginBottom: "1.25rem", alignItems: "center" }}>
        <span style={{ fontSize: 12, color: "var(--color-text-secondary)", marginRight: 4 }}>intensity:</span>
        {["minimal", "light", "moderate", "full"].map((lvl) => (
          <button
            key={lvl}
            onClick={() => setIntensity(lvl)}
            style={{
              fontSize: 12,
              padding: "4px 12px",
              borderRadius: "var(--border-radius-md)",
              border: intensity === lvl ? "0.5px solid var(--color-border-primary)" : "0.5px solid var(--color-border-tertiary)",
              background: intensity === lvl ? "var(--color-background-secondary)" : "transparent",
              color: intensity === lvl ? "var(--color-text-primary)" : "var(--color-text-secondary)",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {lvl}
          </button>
        ))}
      </div>

      {/* Tab bar */}
      <div style={{ display: "flex", borderBottom: "0.5px solid var(--color-border-tertiary)", marginBottom: "1rem", gap: 0 }}>
        {[
          { id: "output", label: "narrative output" },
          { id: "log", label: "raw log" },
          { id: "profile", label: "profile JSON" },
        ].map(({ id, label }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            style={{
              fontSize: 12,
              padding: "8px 16px",
              background: "transparent",
              border: "none",
              borderBottom: activeTab === id ? "2px solid var(--color-text-primary)" : "2px solid transparent",
              color: activeTab === id ? "var(--color-text-primary)" : "var(--color-text-secondary)",
              cursor: "pointer",
              fontFamily: "inherit",
              marginBottom: -1,
            }}
          >
            {label}
          </button>
        ))}
        {activeTab === "output" && (
          <button
            onClick={handleCopy}
            style={{ marginLeft: "auto", fontSize: 11, padding: "6px 12px", background: "transparent", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-md)", color: "var(--color-text-secondary)", cursor: "pointer", fontFamily: "inherit", alignSelf: "center", marginBottom: 4 }}
          >
            {copied ? "copied" : "copy"}
          </button>
        )}
      </div>

      {/* NARRATIVE OUTPUT TAB */}
      {activeTab === "output" && (
        <div ref={outputRef} style={{ minHeight: 320 }}>
          {results.length === 0 && (
            <p style={{ fontSize: 13, color: "var(--color-text-tertiary)", padding: "2rem 0" }}>No events to display.</p>
          )}
          {results.map((r, i) => {
            if (r.isChapter) {
              return (
                <div key={i} style={{ margin: "1.5rem 0 0.75rem", textAlign: "center" }}>
                  <span style={{ fontSize: 11, letterSpacing: "0.12em", color: "var(--color-text-tertiary)", textTransform: "uppercase" }}>
                    {r.narrative}
                  </span>
                  <div style={{ height: "0.5px", background: "var(--color-border-tertiary)", margin: "6px 0 0" }} />
                </div>
              );
            }
            const { bg, text } = eventColor(r.eventType);
            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  gap: 12,
                  alignItems: "flex-start",
                  padding: "10px 0",
                  borderBottom: "0.5px solid var(--color-border-tertiary)",
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    padding: "3px 7px",
                    borderRadius: 4,
                    background: bg,
                    color: text,
                    whiteSpace: "nowrap",
                    letterSpacing: "0.04em",
                    marginTop: 2,
                    flexShrink: 0,
                    fontFamily: "var(--font-mono)",
                  }}
                >
                  {r.eventType}
                </span>
                <span style={{ fontSize: 14, color: "var(--color-text-primary)", lineHeight: 1.65 }}>
                  {r.narrative}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* RAW LOG TAB */}
      {activeTab === "log" && (
        <div>
          <p style={{ fontSize: 12, color: "var(--color-text-secondary)", marginBottom: 8 }}>
            Edit the log below — output updates instantly. Format: <code style={{ fontSize: 11, color: "var(--color-text-secondary)" }}>EVENT_TYPE|subject|location|key=value|seq=N</code>
          </p>
          <textarea
            value={rawLog}
            onChange={(e) => setRawLog(e.target.value)}
            style={{
              width: "100%",
              minHeight: 340,
              fontSize: 12,
              fontFamily: "var(--font-mono)",
              lineHeight: 1.7,
              padding: "12px",
              boxSizing: "border-box",
              background: "var(--color-background-secondary)",
              border: "0.5px solid var(--color-border-tertiary)",
              borderRadius: "var(--border-radius-md)",
              color: "var(--color-text-primary)",
              resize: "vertical",
            }}
          />
        </div>
      )}

      {/* PROFILE JSON TAB */}
      {activeTab === "profile" && (
        <div>
          <p style={{ fontSize: 12, color: "var(--color-text-secondary)", marginBottom: 8 }}>
            Edit the profile JSON below. Changes apply immediately. Paste a custom profile to use your own vocabulary and templates.
          </p>
          {profileError && (
            <div style={{ fontSize: 12, color: "var(--color-text-danger)", background: "var(--color-background-danger)", border: "0.5px solid var(--color-border-danger)", borderRadius: "var(--border-radius-md)", padding: "8px 12px", marginBottom: 8 }}>
              JSON error: {profileError}
            </div>
          )}
          <textarea
            value={profileJson}
            onChange={(e) => handleProfileChange(e.target.value)}
            style={{
              width: "100%",
              minHeight: 420,
              fontSize: 11,
              fontFamily: "var(--font-mono)",
              lineHeight: 1.6,
              padding: "12px",
              boxSizing: "border-box",
              background: "var(--color-background-secondary)",
              border: profileError ? "0.5px solid var(--color-border-danger)" : "0.5px solid var(--color-border-tertiary)",
              borderRadius: "var(--border-radius-md)",
              color: "var(--color-text-primary)",
              resize: "vertical",
            }}
          />
          <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
            <button
              onClick={() => handleProfileChange(JSON.stringify(DUNGEON_PROFILE, null, 2))}
              style={{ fontSize: 12, padding: "6px 14px", background: "transparent", border: "0.5px solid var(--color-border-tertiary)", borderRadius: "var(--border-radius-md)", color: "var(--color-text-secondary)", cursor: "pointer", fontFamily: "inherit" }}
            >
              reset to dungeon profile
            </button>
          </div>
        </div>
      )}

      {/* Determinism note */}
      <div style={{ marginTop: "1.5rem", padding: "10px 14px", background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)", border: "0.5px solid var(--color-border-tertiary)", fontSize: 12, color: "var(--color-text-secondary)", lineHeight: 1.6 }}>
        <strong style={{ fontWeight: 500, color: "var(--color-text-primary)" }}>Determinism guarantee:</strong>{" "}
        The same log line at the same sequence index in the same chapter always produces the same narrative sentence. Seed = xxhash32(seq, chapter, type_ordinal). No AI, no network, no randomness at runtime.
      </div>
    </div>
  );
}
