# ZeroLogENH

<!-- TINS Specification v1.0 -->
<!-- ZS:COMPLEXITY:MEDIUM -->
<!-- ZS:PRIORITY:HIGH -->
<!-- ZS:PLATFORM:PYTHON -->
<!-- ZS:LANGUAGE:PYTHON -->

## Description

ZeroLogENH is a deterministic, AI-free narrative enhancement system that transforms raw game event logs into procedural dungeon-adventure prose. It is the narrative sibling of DJZ-ZeroENH and shares its core methodology: **position-is-seed** (ZeroBytes), where the hash of an event's metadata (event type, sequence index, coordinates, chapter number) acts as the seed that drives all template and word-pool selections.

The system consumes simple factual log lines emitted by the game at runtime — enemy kills, loot found, level transitions, save points — and rewrites them as immersive narrative sentences. Output reads like an auto-generated adventure journal: terse, flavourful, and entirely consistent across runs on identical logs.

A **JSON profile** controls vocabulary and sentence templates, meaning the same engine can produce generic high-fantasy prose, a specific game's lore-accurate language, or deliberately sparse rogue-like telegrams, simply by swapping the profile. Profiles follow the same inheritance and pool structure established by ZeroENH V2 and ZeroResponse, so authors familiar with either system can author ZeroLogENH profiles immediately.

The primary deliverable is a standalone Python module (`zerologenh.py`) and a reference profile (`dungeon.json`). The module exposes a single public function — `enhance_log(raw_log: str, profile_name: str, chapter: int) -> str` — suitable for post-processing a saved log file, or for piping log lines through in near-real-time.

---

## Functionality

### Core Feature: `enhance_log(raw_log, profile_name, chapter)`

Reads a raw log string (multi-line or single line), enhances each log line deterministically, and returns the enhanced narrative block as a string.

**Behaviour per log line:**

1. Parse the raw log line into an `EventRecord`:
   - `event_type` — one of the canonical event type strings (see Event Types)
   - `subject` — actor name, creature name, item name, or level identifier
   - `metadata` — optional dict of extra fields (e.g. `{"gold": 42}`)
   - `sequence_index` — ordinal position of this line in the full log (0-based)
   - `chapter` — integer chapter number, used as a secondary seed component

2. Compute the **event seed**: `seed = xxhash32([sequence_index, chapter, event_type_ordinal], 0)`. This means the same event at the same position in the same chapter always produces the same narrative sentence.

3. Classify the event against the profile's `event_rules` map to find applicable narrative templates for this event type.

4. Select a template from the matching template pool using `hash_to_index(enhancement_hash(seed, 0), len(templates))`.

5. For each `{placeholder}` in the selected template, select a word or phrase from the corresponding pool using `hash_to_index(enhancement_hash(seed, pool_index + 1), len(pool))`.

6. Resolve **anti-pairs**: if any selected phrase appears in an anti-pair trigger for another selected phrase, re-select the conflicting pool (using coordinate layer 1000+) until no conflict exists, or exhaust 10 retries and accept the last result.

7. Substitute the original factual subject/value from the event record into the `{subject}` token (never overridden by the pool). All other tokens draw from pools.

8. Apply **intensity filter** (minimal / light / moderate / full) to control how many optional pools are filled vs left blank.

9. Return the assembled narrative sentence.

**Example input log:**
```
KILL|skeleton|corridor_b|seq=0|chapter=1
LOOT|sword_of_ruin|chest|gold=0|seq=1|chapter=1
LEVEL|dungeon_floor_2|descent|seq=2|chapter=1
SAVE|waystone_alpha|rest|seq=3|chapter=1
```

**Example output (dungeon.json profile, intensity=moderate):**
```
The bones of a skeleton clattered to the stone, its vigil ended at last.
From the chest, a sword_of_ruin was claimed — cold iron, older than the dungeon's name.
The adventurer descended into dungeon_floor_2, the air growing heavier with each step.
At waystone_alpha, the adventurer paused, committing this moment to memory before pressing on.
```

**Determinism guarantee:** Identical input log + identical profile + identical chapter number → identical output, always, on any machine.

---

### Event Types

ZeroLogENH recognises these canonical event type strings. Profiles map each type to a named template group:

| Event Type | Description | Typical Subject Value |
|---|---|---|
| `KILL` | Enemy defeated | Creature name |
| `LOOT` | Item acquired | Item name |
| `LEVEL` | Level/floor transition | Level identifier |
| `SAVE` | Save or checkpoint triggered | Save point name |
| `BOSS_KILL` | Named boss defeated | Boss name |
| `QUEST_COMPLETE` | Quest or objective finished | Quest name |
| `DEATH` | Player character died | Cause or location |
| `XP_GAIN` | Experience threshold reached | Level number or amount |
| `SPELL_CAST` | Ability or spell used | Spell name |
| `TRAP` | Trap sprung | Trap type or location |
| `EXPLORE` | New area discovered | Area name |
| `TRADE` | Transaction with NPC | NPC name or item |

Unknown event types fall back to the profile's `fallback_templates` pool.

---

### Chapter Markers

The log file may contain chapter marker lines:

```
CHAPTER|2|save_at_waystone_alpha
```

When the parser encounters a `CHAPTER` line, it:
- Increments the internal chapter counter to the value specified
- Emits a chapter heading line in the output using the profile's `chapter_heading` template (e.g. `"— Chapter 2: save_at_waystone_alpha —"`)
- Resets `sequence_index` to 0 for the new chapter

This allows save/quit points recorded by the game to become chapter breaks in the narrative output. If no `CHAPTER` lines are present, the entire log is treated as chapter 1.

---

### Batch Processing: `process_log_file(input_path, output_path, profile_name, intensity)`

Reads a raw log file from `input_path`, processes it line by line through `enhance_log`, and writes the narrative output to `output_path`.

```
python zerologenh.py --input run_001.log --output run_001_narrative.txt --profile dungeon.json --intensity moderate
```

Progress is printed to stdout: `[ZeroLogENH] Chapter 1: 47 events enhanced.`

---

### Profile Info: `get_profile_info(profile_name) -> str`

Returns a formatted summary of the profile: name, description, pool sizes, template counts per event type, total unique combinations.

```
python zerologenh.py --info dungeon.json
```

---

## Technical Implementation

### File Structure

```
zerologenh/
├── zerologenh.py              ← Main module and CLI entry point
├── profiles/
│   ├── dungeon.json           ← Reference fantasy dungeon profile
│   └── default.json           ← Minimal fallback profile
└── README.md                  ← This file
```

---

### Data Models

#### EventRecord

```python
@dataclass
class EventRecord:
    event_type: str          # Canonical event type string (e.g. "KILL", "LOOT")
    subject: str             # The factual actor/item/location from the log line
    metadata: dict           # Optional key-value pairs from the log line
    sequence_index: int      # Position of this event within its chapter (0-based)
    chapter: int             # Current chapter number (1-based)
    raw_line: str            # Original unparsed log line (preserved for fallback)
```

#### LogProfile

```python
# (Represented as a loaded JSON dict; typed here for clarity)
{
  "name": str,               # Human-readable profile name
  "description": str,        # One-line description
  "version": str,            # Semver string e.g. "1.0.0"
  "extends": str | None,     # Optional parent profile filename for inheritance

  "event_rules": {
    "<EVENT_TYPE>": str       # Maps event type → template group name in "templates"
    # e.g. "KILL": "kill_templates", "BOSS_KILL": "boss_kill_templates"
  },

  "templates": {
    "<group_name>": [str]     # List of template strings with {placeholder} tokens
    # e.g. "kill_templates": [
    #   "The {adjective} {subject} fell, {death_detail}.",
    #   "{subject} was {verb_past}, {consequence}."
    # ]
    "fallback_templates": [str],   # Used when event_type is unrecognised
    "chapter_heading": str         # Template for chapter break lines
  },

  "pools": {
    "<pool_name>": [str]      # Word/phrase pool, referenced by {pool_name} in templates
  },

  "rules": {
    "mandatory": [str],       # Pools always filled regardless of intensity
    "never_override": [str],  # Pools never replaced with pool selections (always use subject value)
    "standard": [str],        # Pools filled at light intensity and above
    "optional": [str]         # Pools filled at moderate intensity and above
  },

  "anti_pairs": {
    "<trigger_phrase>": [str] # List of phrases incompatible with the trigger
  }
}
```

#### Intensity Levels

| Level | Fill Rate | Description |
|---|---|---|
| `"minimal"` | 0.25 | Only mandatory pools filled |
| `"light"` | 0.50 | Mandatory + standard pools |
| `"moderate"` | 0.75 | Mandatory + standard + optional pools |
| `"full"` | 1.00 | All pools filled |

---

### Core Algorithm

#### Phase 1: Log Line Parsing — `parse_log_line(line: str) -> EventRecord | None`

Log lines use pipe-delimited format: `EVENT_TYPE|subject|location|key=value|...|seq=N|chapter=N`

```python
def parse_log_line(line: str, current_chapter: int) -> EventRecord | None:
    line = line.strip()
    if not line or line.startswith("#"):
        return None
    parts = line.split("|")
    if len(parts) < 2:
        return None
    event_type = parts[0].upper()
    subject = parts[1] if len(parts) > 1 else "unknown"
    metadata = {}
    sequence_index = 0
    for part in parts[2:]:
        if "=" in part:
            k, v = part.split("=", 1)
            if k == "seq":
                sequence_index = int(v)
            elif k == "chapter":
                pass  # chapter managed by caller
            else:
                metadata[k] = v
    return EventRecord(
        event_type=event_type,
        subject=subject,
        metadata=metadata,
        sequence_index=sequence_index,
        chapter=current_chapter,
        raw_line=line
    )
```

#### Phase 2: Seed Derivation — `derive_event_seed(event: EventRecord, type_ordinal: int) -> int`

```python
import xxhash, struct

def derive_event_seed(event: EventRecord, type_ordinal: int) -> int:
    """
    Derive a 32-bit seed from event position metadata.
    type_ordinal: integer index of event_type in sorted(event_rules.keys())
    """
    h = xxhash.xxh32(seed=0)
    h.update(struct.pack('<III',
        event.sequence_index & 0xFFFFFFFF,
        event.chapter & 0xFFFFFFFF,
        type_ordinal & 0xFFFFFFFF
    ))
    return h.intdigest()
```

#### Phase 3: Enhancement Hash — `enhancement_hash(seed: int, coord: int) -> int`

Identical to ZeroENH V2's implementation. The `coord` parameter provides the coordinate layer dimension:
- `coord=0` → template selection
- `coord=1..N` → pool N-1 selection
- `coord=1000+` → anti-pair conflict re-selection

```python
def enhancement_hash(seed: int, coord: int) -> int:
    h = xxhash.xxh32(seed=seed & 0xFFFFFFFF)
    h.update(struct.pack('<I', coord & 0xFFFFFFFF))
    return h.intdigest()

def hash_to_index(h: int, pool_size: int) -> int:
    return h % pool_size
```

#### Phase 4: Template Selection — `select_template(seed, templates) -> str`

```python
def select_template(seed: int, templates: list[str]) -> str:
    h = enhancement_hash(seed, 0)
    return templates[hash_to_index(h, len(templates))]
```

#### Phase 5: Pool Selection with Anti-Pair Checks

```python
def select_from_pool(seed: int, coord: int, pool: list[str],
                     selected_so_far: list[str], anti_pairs: dict,
                     max_retries: int = 10) -> str:
    base_coord = coord
    for attempt in range(max_retries):
        h = enhancement_hash(seed, base_coord + (attempt * 1000 if attempt > 0 else 0))
        candidate = pool[hash_to_index(h, len(pool))]
        # Check candidate against all already-selected phrases
        conflict = False
        for existing in selected_so_far:
            if existing in anti_pairs and candidate in anti_pairs[existing]:
                conflict = True
                break
            if candidate in anti_pairs and existing in anti_pairs[candidate]:
                conflict = True
                break
        if not conflict:
            return candidate
    return candidate  # Accept last result after exhausting retries
```

#### Phase 6: Intensity Filtering — `apply_intensity(pools_needed, rules, intensity) -> list`

```python
INTENSITY_RATES = {"minimal": 0.25, "light": 0.50, "moderate": 0.75, "full": 1.00}

def apply_intensity(pools_needed: list[str], rules: dict, intensity: str) -> list[str]:
    filtered = []
    for pool_name in pools_needed:
        if pool_name in rules.get("mandatory", []):
            filtered.append(pool_name)
        elif pool_name in rules.get("standard", []) and intensity in ("light", "moderate", "full"):
            filtered.append(pool_name)
        elif pool_name in rules.get("optional", []) and intensity in ("moderate", "full"):
            filtered.append(pool_name)
        elif pool_name not in rules.get("mandatory", []) + rules.get("standard", []) + rules.get("optional", []):
            if intensity == "full":
                filtered.append(pool_name)  # Unlisted pools only at full intensity
    return filtered
```

#### Phase 7: Template Fill — `fill_template(template, event, seed, profile, intensity) -> str`

```python
import re

def fill_template(template: str, event: EventRecord,
                  seed: int, profile: dict, intensity: str) -> str:
    placeholders = re.findall(r'\{(\w+)\}', template)
    pools = profile["pools"]
    rules = profile.get("rules", {})
    anti_pairs = profile.get("anti_pairs", {})
    never_override = rules.get("never_override", ["subject"])

    active_placeholders = apply_intensity(
        [p for p in placeholders if p not in never_override],
        rules, intensity
    )

    selected = {}
    selected_values = []

    # Always substitute {subject} with the factual event subject
    if "subject" in placeholders:
        selected["subject"] = event.subject
        selected_values.append(event.subject)

    # Fill remaining active placeholders from pools
    for idx, ph in enumerate(active_placeholders):
        if ph in selected:
            continue
        if ph not in pools:
            selected[ph] = ""
            continue
        value = select_from_pool(
            seed=seed,
            coord=idx + 1,
            pool=pools[ph],
            selected_so_far=selected_values,
            anti_pairs=anti_pairs
        )
        selected[ph] = value
        selected_values.append(value)

    # Build output, leaving unfilled optional placeholders as empty string
    result = template
    for ph in placeholders:
        replacement = selected.get(ph, "")
        result = result.replace("{" + ph + "}", replacement)

    # Clean up double spaces from empty replacements
    result = re.sub(r'\s{2,}', ' ', result).strip()
    result = re.sub(r'\s+([,.])', r'\1', result)  # Fix space before punctuation
    return result
```

#### Phase 8: Full Enhancement Pipeline — `enhance_event(event, profile, intensity) -> str`

```python
def enhance_event(event: EventRecord, profile: dict, intensity: str = "moderate") -> str:
    event_rules = profile.get("event_rules", {})
    templates_dict = profile.get("templates", {})

    # Resolve template group for this event type
    group_name = event_rules.get(event.event_type, "fallback_templates")
    templates = templates_dict.get(group_name, templates_dict.get("fallback_templates", [event.raw_line]))

    if not templates:
        return event.raw_line  # Fallback: emit raw line unchanged

    # Derive seed from event position metadata
    type_ordinal = sorted(event_rules.keys()).index(event.event_type) \
        if event.event_type in event_rules else 0
    seed = derive_event_seed(event, type_ordinal)

    # Select template
    template = select_template(seed, templates)

    # Fill template with pool selections and subject substitution
    return fill_template(template, event, seed, profile, intensity)
```

---

### Profile Management

#### `load_profile(profile_name: str) -> dict`

Loads a JSON profile from the `profiles/` directory. Resolves `"extends"` inheritance by merging child over base:
- `templates` groups: child groups override base groups entirely per key; new child keys are added
- `pools`: child pools override base pools by name; new child pools are added
- `event_rules`: child rules override base rules by key
- `anti_pairs`: merged, child additions extend base
- `rules`: child overrides base entirely if present

```python
def load_profile(profile_name: str) -> dict:
    profiles_dir = Path(__file__).parent / "profiles"
    path = profiles_dir / profile_name
    if not path.exists():
        raise FileNotFoundError(f"Profile not found: {profile_name}")
    with open(path, 'r', encoding='utf-8') as f:
        profile = json.load(f)
    if "extends" in profile:
        base = load_profile(profile["extends"])
        profile = merge_profiles(base, profile)
    validate_profile(profile, profile_name)
    return profile

def merge_profiles(base: dict, child: dict) -> dict:
    merged = dict(base)
    merged["name"] = child.get("name", base.get("name", "Unknown"))
    merged["description"] = child.get("description", base.get("description", ""))
    merged["version"] = child.get("version", base.get("version", "1.0.0"))
    # Templates: merge by group key
    merged["templates"] = {**base.get("templates", {}), **child.get("templates", {})}
    # Pools: merge by pool name
    merged["pools"] = {**base.get("pools", {}), **child.get("pools", {})}
    # Event rules: merge by event type key
    merged["event_rules"] = {**base.get("event_rules", {}), **child.get("event_rules", {})}
    # Rules: child overrides entirely
    if "rules" in child:
        merged["rules"] = child["rules"]
    # Anti-pairs: merged
    merged["anti_pairs"] = {**base.get("anti_pairs", {}), **child.get("anti_pairs", {})}
    return merged

def validate_profile(profile: dict, name: str):
    if "templates" not in profile or not profile["templates"]:
        raise ValueError(f"Profile '{name}' missing 'templates' field")
    if "pools" not in profile or not profile["pools"]:
        raise ValueError(f"Profile '{name}' missing 'pools' field")
    if "fallback_templates" not in profile.get("templates", {}):
        raise ValueError(f"Profile '{name}' missing 'fallback_templates' in templates")
```

---

### Main Entry Points

#### `enhance_log(raw_log: str, profile_name: str, chapter: int = 1, intensity: str = "moderate") -> str`

```python
def enhance_log(raw_log: str, profile_name: str,
                chapter: int = 1, intensity: str = "moderate") -> str:
    profile = load_profile(profile_name)
    lines = raw_log.strip().splitlines()
    output_lines = []
    current_chapter = chapter
    seq_within_chapter = 0

    for line in lines:
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Chapter marker handling
        if line.upper().startswith("CHAPTER|"):
            parts = line.split("|")
            new_ch = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else current_chapter + 1
            ch_label = parts[2] if len(parts) > 2 else ""
            current_chapter = new_ch
            seq_within_chapter = 0
            heading_tpl = profile.get("templates", {}).get(
                "chapter_heading", "— Chapter {chapter_number}: {subject} —"
            )
            heading = heading_tpl.replace("{chapter_number}", str(current_chapter))
            heading = heading.replace("{subject}", ch_label)
            output_lines.append("")
            output_lines.append(heading)
            output_lines.append("")
            continue
        event = parse_log_line(line, current_chapter)
        if event is None:
            continue
        event.sequence_index = seq_within_chapter
        seq_within_chapter += 1
        narrative = enhance_event(event, profile, intensity)
        output_lines.append(narrative)

    return "\n".join(output_lines)
```

#### `process_log_file(input_path, output_path, profile_name, intensity)`

```python
def process_log_file(input_path: str, output_path: str,
                     profile_name: str, intensity: str = "moderate"):
    with open(input_path, 'r', encoding='utf-8') as f:
        raw_log = f.read()
    narrative = enhance_log(raw_log, profile_name, chapter=1, intensity=intensity)
    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(narrative)
    print(f"[ZeroLogENH] Done. Output written to {output_path}")
```

#### CLI

```python
if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="ZeroLogENH — Deterministic Log Narrative Enhancer")
    parser.add_argument("--input", "-i", help="Input raw log file path")
    parser.add_argument("--output", "-o", help="Output narrative file path")
    parser.add_argument("--profile", "-p", default="dungeon.json", help="Profile filename")
    parser.add_argument("--intensity", default="moderate",
                        choices=["minimal", "light", "moderate", "full"])
    parser.add_argument("--info", metavar="PROFILE", help="Print profile info and exit")
    args = parser.parse_args()

    if args.info:
        profile = load_profile(args.info)
        print(get_profile_info(profile))
    elif args.input and args.output:
        process_log_file(args.input, args.output, args.profile, args.intensity)
    else:
        parser.print_help()
```

---

### Reference Profile: `dungeon.json`

The reference profile for a generic fantasy dungeon setting. All pool entries and template strings are lore-neutral and suitable for any high-fantasy dungeon crawler.

```json
{
  "name": "Dungeon Chronicle",
  "description": "High-fantasy dungeon adventure narrative profile",
  "version": "1.0.0",

  "event_rules": {
    "KILL":           "kill_templates",
    "BOSS_KILL":      "boss_kill_templates",
    "LOOT":           "loot_templates",
    "LEVEL":          "level_templates",
    "SAVE":           "save_templates",
    "QUEST_COMPLETE": "quest_templates",
    "DEATH":          "death_templates",
    "XP_GAIN":        "xp_templates",
    "SPELL_CAST":     "spell_templates",
    "TRAP":           "trap_templates",
    "EXPLORE":        "explore_templates",
    "TRADE":          "trade_templates"
  },

  "templates": {
    "kill_templates": [
      "The {adjective} {subject} fell, {death_detail}.",
      "{subject} was {verb_past}, {consequence}.",
      "With {weapon_phrase}, {subject} was brought down, {death_detail}.",
      "The {subject} {collapse_verb}, {consequence}.",
      "Silence followed the end of the {adjective} {subject}."
    ],
    "boss_kill_templates": [
      "The {adjective} {subject} was defeated at last — {triumph_detail}.",
      "A {boss_adjective} roar faded as {subject} fell. {triumph_detail}.",
      "{subject} perished, and with it, {consequence}.",
      "Where {subject} once held dominion, only {aftermath} remained.",
      "The {subject}'s reign ended here. {triumph_detail}."
    ],
    "loot_templates": [
      "From the {container}, {subject} was claimed — {item_detail}.",
      "{subject} — {item_detail} — was added to the pack.",
      "The adventurer found {subject}. {item_detail}.",
      "Amid the {container}, {subject} caught the eye. {item_detail}.",
      "{subject} lay waiting. {item_detail}."
    ],
    "level_templates": [
      "The adventurer descended into {subject}, the air growing {atmosphere_word} with each step.",
      "{subject} opened ahead, {transition_phrase}.",
      "Beyond the threshold lay {subject}. {transition_phrase}.",
      "The path led deeper — into {subject}, where {atmosphere_word} shadows gathered.",
      "{subject}: {transition_phrase}."
    ],
    "save_templates": [
      "At {subject}, the adventurer paused, {save_detail} before pressing on.",
      "{subject} offered a moment of {rest_word}. The journey was committed to memory.",
      "The adventurer rested at {subject}. {save_detail}.",
      "{subject} — a brief stillness, {rest_word} in the dark.",
      "Progress was secured at {subject}. {save_detail}."
    ],
    "quest_templates": [
      "The task was done. {subject} was complete — {triumph_detail}.",
      "{subject} — finished at last. {consequence}.",
      "The adventurer crossed {subject} from the ledger. {triumph_detail}.",
      "What was asked had been delivered. {subject}: {consequence}."
    ],
    "death_templates": [
      "Darkness took the adventurer in {subject}. {death_detail}.",
      "The run ended at {subject}. {death_detail}.",
      "{subject} proved too much. {death_detail}.",
      "Here, the adventurer fell — {death_detail}."
    ],
    "xp_templates": [
      "Experience hardened into skill. {subject} reached.",
      "The weight of past struggles resolved into {subject}.",
      "{subject}: the next threshold crossed.",
      "Something shifted. {subject} acknowledged."
    ],
    "spell_templates": [
      "{subject} was invoked, {spell_detail}.",
      "The adventurer called upon {subject}. {spell_detail}.",
      "{subject} tore through the {atmosphere_word} air.",
      "With {subject}, {spell_detail}."
    ],
    "trap_templates": [
      "The {adjective} {subject} was triggered. {consequence}.",
      "{subject} sprung from the {atmosphere_word} dark. {consequence}.",
      "A {subject} caught the adventurer unprepared. {death_detail}."
    ],
    "explore_templates": [
      "{subject} lay unmapped until now. {transition_phrase}.",
      "The adventurer charted {subject} — {atmosphere_word}, {item_detail}.",
      "New ground: {subject}. {transition_phrase}."
    ],
    "trade_templates": [
      "An exchange was made with {subject}. {item_detail}.",
      "{subject} parted with goods. {consequence}.",
      "The adventurer traded with {subject} — {item_detail}."
    ],
    "fallback_templates": [
      "{subject} was noted.",
      "The log records: {subject}.",
      "{subject} — an entry in the chronicle."
    ],
    "chapter_heading": "— Chapter {chapter_number}: {subject} —"
  },

  "pools": {
    "adjective": [
      "shambling", "ancient", "cursed", "hollow", "rusted", "bloated",
      "wretched", "gibbering", "fetid", "withered", "forgotten", "corrupted",
      "lurching", "silent", "relentless", "rotting", "bound", "ashen"
    ],
    "boss_adjective": [
      "final", "thunderous", "ancient", "hollow", "echoing", "dreadful",
      "long-silent", "terrible", "vast", "agonised"
    ],
    "death_detail": [
      "its purpose dissolved into the dark",
      "the last echoes of its existence swallowed by stone",
      "nothing remaining but dust and the memory of threat",
      "its vigil ended at last",
      "the corridor quieter for its absence",
      "whatever drove it now extinguished",
      "the dark reclaiming what it had lent",
      "silence settling like sediment"
    ],
    "triumph_detail": [
      "the dungeon felt the weight of it",
      "something in the deep shifted",
      "a long chapter closed",
      "the air itself seemed to exhale",
      "it would not trouble this place again",
      "the stones bore witness",
      "legends, perhaps, would remember"
    ],
    "consequence": [
      "the path forward now clear",
      "the silence that followed was earned",
      "the dungeon's calculus adjusted",
      "what had been blocked was now open",
      "the threat extinguished, at least here",
      "a debt of sorts repaid"
    ],
    "aftermath": [
      "echoes", "the dark", "cold stone", "dust and ruin",
      "silence", "a faint warmth", "nothing worth naming"
    ],
    "collapse_verb": [
      "collapsed", "crumpled", "fell", "buckled", "toppled",
      "dissolved", "unravelled", "shattered", "stilled"
    ],
    "weapon_phrase": [
      "a calculated strike", "cold steel", "patience and timing",
      "a final blow", "fire and conviction", "the edge of necessity",
      "whatever it took"
    ],
    "container": [
      "chest", "rubble", "bones", "alcove", "shadow",
      "old crate", "fallen pack", "hidden cache", "dust"
    ],
    "item_detail": [
      "cold iron, older than the dungeon's name",
      "its purpose unclear but its weight undeniable",
      "worn but serviceable",
      "marked with symbols no longer in use",
      "light but sharp",
      "useful, and that was enough",
      "something about it felt deliberate"
    ],
    "transition_phrase": [
      "the torchlight barely reached the far wall",
      "the air colder and thicker here",
      "something in the geometry felt wrong",
      "older stonework than anything above",
      "the map offered no certainty here",
      "deeper than before",
      "sound travelled differently here"
    ],
    "atmosphere_word": [
      "heavy", "cold", "damp", "fetid", "thin", "thick",
      "stale", "ancient", "still", "charged", "quiet", "hollow"
    ],
    "save_detail": [
      "committing this moment to memory before pressing on",
      "the waystone warm beneath a careful hand",
      "taking stock before the next descent",
      "marking the moment against what was coming",
      "a breath, no longer"
    ],
    "rest_word": [
      "stillness", "respite", "clarity", "certainty",
      "silence", "pause", "gravity"
    ],
    "spell_detail": [
      "the air cracking with the effort of it",
      "light and force obeying a will that knew the words",
      "the cost felt in bone and breath",
      "old language spoken into the dark",
      "brief, precise, and sufficient"
    ]
  },

  "rules": {
    "mandatory": ["death_detail", "consequence", "triumph_detail"],
    "never_override": ["subject"],
    "standard": ["adjective", "atmosphere_word", "item_detail", "transition_phrase"],
    "optional": ["weapon_phrase", "container", "rest_word", "boss_adjective", "collapse_verb"]
  },

  "anti_pairs": {
    "cold stone":  ["warm beneath a careful hand", "warmth"],
    "silence":     ["cracking with the effort", "thunderous"],
    "dust":        ["warm beneath", "charged"],
    "ancient":     ["modern", "new", "light"],
    "hollow":      ["full", "rich", "vibrant"]
  }
}
```

---

## Style Guide

Output prose follows these constraints:
- Sentences complete with a full stop; no trailing commas.
- Subject values from the log (creature names, item names) are used verbatim — do not title-case, abbreviate, or alter them.
- Empty optional pool slots removed cleanly (no double spaces or orphaned commas).
- Maximum output line length: one sentence per input log line. No paragraph joins.
- Chapter headings: padded with blank lines above and below.

---

## Testing Scenarios

### Determinism Tests

| Test | Input | Assertion |
|---|---|---|
| Repeat call | Same log line, same profile, same chapter | Output identical across 5 runs |
| Sequence matters | Same event_type + subject, seq=0 vs seq=1 | Different output |
| Chapter matters | Same event, chapter=1 vs chapter=2 | Different output |
| Profile matters | Same log, dungeon.json vs default.json | Different output |
| Subject preserved | `KILL\|skeleton_lord\|...` | Output contains `skeleton_lord` verbatim |

### Coverage Tests

| Test | Method | Assertion |
|---|---|---|
| All event types | One line per event type | Each returns non-empty string |
| Unknown event type | `CUSTOM\|thing\|...` | Falls back to fallback_templates, no crash |
| CHAPTER marker | Log with `CHAPTER\|2\|...` | Heading emitted, chapter counter advances |
| Missing pools | Template references `{undefined_pool}` | Empty string substituted, no crash |
| Anti-pair resolution | Seed that would select conflicting pair | Re-selection produces conflict-free output |

### Intensity Tests

| Test | Input | Assertion |
|---|---|---|
| minimal | All event types | Only mandatory pools filled |
| full | All event types | No empty `{}` tokens in output |

### Edge Cases

| Test | Input | Assertion |
|---|---|---|
| Empty log | `""` | Returns empty string, no crash |
| Single-word subject | `KILL\|x\|...` | Produces valid sentence |
| Very long subject | 200-character item name | Subject appears verbatim, sentence valid |
| seq=0 chapter=0 | Edge coordinate values | No crash, valid output |
| Log with comment lines | Lines starting with `#` | Comments skipped silently |

---

## Performance Goals

| Metric | Target |
|---|---|
| Single `enhance_event` call | < 0.5ms |
| 10,000-line log file processing | < 5 seconds |
| Profile load (cold) | < 50ms |
| Profile load (cached) | < 1ms |
| Memory per profile | < 100KB |
| No runtime AI calls | Guaranteed — zero network, zero model |

---

## Extended Features (Optional)

### World Seed Prefix

If the game provides a global world seed (e.g. from its procedural level generator), incorporate it into event seed derivation:

```python
def derive_event_seed(event: EventRecord, type_ordinal: int, world_seed: int = 0) -> int:
    h = xxhash.xxh32(seed=world_seed & 0xFFFFFFFF)
    h.update(struct.pack('<III',
        event.sequence_index & 0xFFFFFFFF,
        event.chapter & 0xFFFFFFFF,
        type_ordinal & 0xFFFFFFFF
    ))
    return h.intdigest()
```

The `enhance_log` and `enhance_event` signatures gain an optional `world_seed: int = 0` parameter threaded through to `derive_event_seed`.

### Coordinate Integration

If the game emits coordinates with events, encode them into the seed for spatial variation — the same skeleton killed at `(10, 25)` narrates differently from one killed at `(44, 8)`:

Log format extension: `KILL|skeleton|corridor_b|x=10|y=25|seq=0|chapter=1`

```python
def derive_event_seed(event: EventRecord, type_ordinal: int) -> int:
    x = int(event.metadata.get("x", 0))
    y = int(event.metadata.get("y", 0))
    h = xxhash.xxh32(seed=0)
    h.update(struct.pack('<IIIII',
        event.sequence_index & 0xFFFFFFFF,
        event.chapter & 0xFFFFFFFF,
        type_ordinal & 0xFFFFFFFF,
        x & 0xFFFFFFFF,
        y & 0xFFFFFFFF
    ))
    return h.intdigest()
```

### Streaming Mode

For near-real-time tail processing (game writes log → ZeroLogENH reads and enhances → narrative output file updates live):

```python
def tail_and_enhance(log_path: str, output_path: str,
                     profile_name: str, intensity: str = "moderate"):
    """Tail a live log file and append enhanced lines to output_path."""
    import time
    profile = load_profile(profile_name)
    current_chapter = 1
    seq = 0
    with open(log_path, 'r') as log_f, open(output_path, 'a') as out_f:
        log_f.seek(0, 2)  # Seek to end
        while True:
            line = log_f.readline()
            if not line:
                time.sleep(0.05)
                continue
            event = parse_log_line(line.strip(), current_chapter)
            if event:
                event.sequence_index = seq
                seq += 1
                out_f.write(enhance_event(event, profile, intensity) + "\n")
                out_f.flush()
```

### Multiple Profile Mixing

For games with distinct biomes or dungeon tiers, each section of the log can be enhanced with a different profile by embedding profile hints in CHAPTER markers:

```
CHAPTER|2|descent_to_underdark|profile=underdark.json
```

The parser checks for `profile=` in the CHAPTER line and switches the active profile for that chapter.

### Adding New Event Types

1. Add the new event type string to `event_rules` in the profile JSON, mapping it to a new template group key.
2. Add the template group and its template strings to the `templates` section.
3. Add any new pool names required by the templates to `pools`.
4. Add new pool names to `rules.standard` or `rules.optional` as appropriate.

No changes to `zerologenh.py` are required.

---

## Dependencies

```
xxhash>=3.0.0
```

Install: `pip install xxhash`

xxhash is the only external dependency. The module uses only Python standard library otherwise (`json`, `re`, `struct`, `pathlib`, `dataclasses`, `argparse`).

---

## Glossary

| Term | Definition |
|---|---|
| **ZeroBytes** | Position-is-seed procedural generation methodology. Same input coordinates always produce the same output. |
| **ZeroLogENH** | This system. Deterministic narrative enhancement for game event logs. |
| **EventRecord** | Parsed representation of one log line: event_type, subject, metadata, sequence_index, chapter. |
| **event seed** | 32-bit integer derived from `(sequence_index, chapter, type_ordinal)`. Defines the narrative universe for this event instance. |
| **sequence_index** | 0-based position of an event within its chapter. Advancing the index produces a different sentence for the same event type. |
| **chapter** | Integer grouping of events, typically bounded by save/quit points. Acts as a secondary seed dimension. |
| **profile** | JSON file containing event_rules, templates, pools, rules, and anti_pairs. Swap to change narrative register. |
| **template group** | A named list of template strings within a profile, associated with one event type via event_rules. |
| **pool** | Named array of word or phrase options, selected deterministically by position-hash. |
| **intensity** | Controls how many optional pools are filled: minimal / light / moderate / full. |
| **anti_pairs** | Pairs of phrases that should not appear together in the same sentence. Violations trigger re-selection. |
| **never_override** | Pool names whose token is always substituted with the factual subject value, never a pool selection. Default: `["subject"]`. |
| **xxhash32** | 32-bit non-cryptographic hash function. Fast, deterministic, platform-independent. |
| **coord** | Third dimension of the enhancement hash: 0 = template selection, 1..N = pool N-1 selection, 1000+ = anti-pair retry. |
