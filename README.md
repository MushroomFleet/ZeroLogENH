# ZeroLogENH

**Deterministic log-to-narrative enhancement for game event logs.**

ZeroLogENH transforms raw pipe-delimited game event logs into immersive dungeon-adventure prose using the ZeroBytes **position-is-seed** methodology. The same log file, the same profile, and the same chapter number always produce the same narrative output — on any machine, every time. No AI, no network, no randomness at runtime.

```
KILL|skeleton|corridor_b|seq=0|chapter=1
LOOT|sword_of_ruin|chest|seq=1|chapter=1
LEVEL|dungeon_floor_2|descent|seq=2|chapter=1
SAVE|waystone_alpha|rest|seq=3|chapter=1
```
↓ `zerologenh.py --profile dungeon.json --intensity moderate`

```
The shambling skeleton fell, its vigil ended at last.
From the chest, sword_of_ruin was claimed — cold iron, older than the dungeon's name.
The adventurer descended into dungeon_floor_2, the air growing heavy with each step.
At waystone_alpha, the adventurer paused, committing this moment to memory before pressing on.
```

**🟢 Live demo:** [scuffedepoch.com/zerolog-enh](https://scuffedepoch.com/zerolog-enh/) — try it in the browser without cloning the repo.

---

## How It Works

ZeroLogENH is the narrative sibling of [DJZ-ZeroENH](https://github.com/MushroomFleet/DJZ-Nodes) and shares its core engine. Each event log line is parsed into an `EventRecord` containing an event type, subject, metadata, sequence index, and chapter number. Those values are packed into a 12-byte buffer and hashed with **xxhash32** to produce a deterministic 32-bit seed. That seed, combined with a coordinate layer index, selects a template and then fills each `{placeholder}` token from the corresponding vocabulary pool — no two coordinate layers can collide, so every pool selection is independent and reproducible.

```
seed = xxhash32([sequence_index, chapter, type_ordinal], 0)

template  = pool[hash(seed, coord=0)   % len(templates)]
pool_1    = pool[hash(seed, coord=1)   % len(pool_1)]
pool_2    = pool[hash(seed, coord=2)   % len(pool_2)]
...
```

The `{subject}` token is **always** substituted with the factual value from the log line — creature names, item names, and level identifiers are never replaced by vocabulary pool selections. The rest of the sentence is deterministically woven around them.

Anti-pair rules prevent semantically incoherent combinations (e.g. `"silence"` and `"thunderous"` in the same sentence). If a conflict is detected, the engine re-selects from a higher coordinate layer, exhausting up to 10 retries before accepting the last candidate.

---

## Repository Contents

```
ZeroLogENH/
├── zerologenh.py                    # Main Python module and CLI entry point
├── ZeroLogENH-TINS.md               # Full TINS implementation specification
├── profiles/
│   ├── dungeon.json                 # Reference high-fantasy dungeon profile
│   └── default.json                 # Minimal fallback profile
├── demo/
│   ├── ZeroLogENH.jsx               # React component + headless engine (ES module)
│   └── demo.html                    # Self-contained interactive browser demo
└── skills/
    └── ZeroLogENH-Profile-Builder.skill   # Claude skill for building custom profiles
```

---

## Installation

```bash
pip install xxhash
```

`xxhash` is the only external dependency. The module uses Python standard library only otherwise (`json`, `re`, `struct`, `pathlib`, `dataclasses`, `argparse`).

---

## Usage

### CLI

```bash
# Enhance a log file and write narrative output
python zerologenh.py --input run_001.log --output run_001_narrative.txt --profile dungeon.json --intensity moderate

# Print profile statistics
python zerologenh.py --info dungeon.json
```

**Intensity levels:**

| Level | Fill Rate | Effect |
|---|---|---|
| `minimal` | 25% | Only mandatory vocabulary pools filled |
| `light` | 50% | Mandatory + standard pools |
| `moderate` | 75% | Mandatory + standard + optional pools |
| `full` | 100% | All pools filled |

### Python API

```python
from zerologenh import enhance_log, process_log_file

# Enhance a raw log string directly
narrative = enhance_log(raw_log, "dungeon.json", chapter=1, intensity="moderate")
print(narrative)

# Process a log file
process_log_file("run_001.log", "run_001_narrative.txt", "dungeon.json", intensity="moderate")
```

### Log Format

Each log line is pipe-delimited:

```
EVENT_TYPE|subject|location|key=value|key=value|seq=N
```

- `EVENT_TYPE` — one of the canonical types (see below), or any custom string
- `subject` — the factual entity: creature name, item name, level identifier
- `location` — optional context field (not parsed into seed)
- `key=value` — optional metadata pairs; `seq=N` sets the sequence index
- Lines beginning with `#` are treated as comments and skipped

**Chapter markers** break the log into named chapters and reset the sequence counter:

```
CHAPTER|2|descent_into_the_undercroft
```

Chapter breaks appear as heading lines in the narrative output and use the chapter number as a secondary seed dimension — the same event type at the same sequence index produces different prose in different chapters.

### Supported Event Types

| Event Type | Subject | Description |
|---|---|---|
| `KILL` | Creature name | Enemy defeated |
| `BOSS_KILL` | Boss name | Named boss defeated |
| `LOOT` | Item name | Item acquired |
| `LEVEL` | Level/floor ID | Level or floor transition |
| `SAVE` | Save point name | Checkpoint reached |
| `QUEST_COMPLETE` | Quest name | Objective finished |
| `DEATH` | Cause or location | Player character died |
| `XP_GAIN` | Level or XP amount | Experience threshold reached |
| `SPELL_CAST` | Spell/ability name | Ability used |
| `TRAP` | Trap type | Trap triggered |
| `EXPLORE` | Area name | New area discovered |
| `TRADE` | NPC name | Transaction completed |

Unknown event types fall back to `fallback_templates` in the active profile. No crash, no silent drop — every line produces output.

---

## Custom Profiles

A profile is a JSON file that fully controls the narrative register, vocabulary, and sentence structure. Swap the profile to go from high-fantasy dungeon prose to sparse rogue-like telegrams to lore-accurate output for a specific game world — the engine is identical.

### Profile Structure

```json
{
  "name": "My Profile",
  "description": "One-line description",
  "version": "1.0.0",
  "extends": null,

  "event_rules": {
    "KILL": "kill_templates",
    "LOOT": "loot_templates"
  },

  "templates": {
    "kill_templates": [
      "The {adjective} {subject} fell, {death_detail}.",
      "With {weapon_phrase}, {subject} was brought down, {death_detail}.",
      "Silence followed the end of the {adjective} {subject}."
    ],
    "loot_templates": [
      "From the {container}, {subject} was claimed — {item_detail}.",
      "{subject} lay waiting. {item_detail}."
    ],
    "fallback_templates": [
      "{subject} was noted.",
      "The log records: {subject}."
    ],
    "chapter_heading": "— Chapter {chapter_number}: {subject} —"
  },

  "pools": {
    "adjective":    ["shambling", "ancient", "cursed", "hollow", "wretched"],
    "death_detail": ["its vigil ended at last", "the corridor quieter for its absence"],
    "weapon_phrase":["a calculated strike", "cold steel", "whatever it took"],
    "container":    ["chest", "rubble", "alcove", "shadow"],
    "item_detail":  ["worn but serviceable", "marked with symbols no longer in use"]
  },

  "rules": {
    "mandatory":      ["death_detail"],
    "never_override": ["subject"],
    "standard":       ["adjective", "item_detail"],
    "optional":       ["weapon_phrase", "container"]
  },

  "anti_pairs": {
    "silence": ["thunderous", "cracking", "roar"],
    "ancient": ["modern", "new", "fresh"]
  }
}
```

**Key rules:**

- `{subject}` is always the factual log value. It is listed in `never_override` and is never drawn from a pool.
- Every `{placeholder}` in a template must have a matching key in `pools`.
- `fallback_templates` must always be present — it handles any unrecognised event type.
- `chapter_heading` is a single string, not an array. Only `{chapter_number}` and `{subject}` are valid tokens.
- Profiles support inheritance via `"extends": "base_profile.json"` — child pools and template groups override the parent's on a per-key basis.

### Building Custom Profiles with the Claude Skill

The repository includes `ZeroLogENH-Profile-Builder.skill` — a Claude skill that builds complete, valid JSON profiles from source material. Install it in Claude and provide any of the following:

- **Lore documents or world-building notes** — the skill extracts setting tone, creature vocabulary, place names, and narrative register
- **Game design documents (GDDs)** — event types, entity names, world structure
- **Codebase or log-emitting source files** — the skill scans for event type enums, string constants, and log-emit calls to derive event types and subject formats directly from code
- **Example log lines** — parsed directly for event types and subject formats
- **A plain description** of your game's genre, setting, and events

The skill outputs a complete profile JSON ready to drop into the `profiles/` directory. To install the skill, open Claude settings, navigate to Skills, and upload the `.skill` file.

---

## Interactive Demo

`demo/demo.html` is a fully self-contained browser demo with no external dependencies beyond a Google Fonts import. Open it locally in any modern browser.

**Features:**

- **Raw log editor** — edit the log in place; narrative output updates on every keystroke
- **Profile JSON editor** — paste any ZeroLogENH-compatible profile; output updates immediately with live JSON error feedback
- **Pools browser** — inspect all vocabulary pool entries in the active profile
- **Narrative output** — event-type badges, subject values highlighted, chapter break headings
- **Seed visualiser** — click any narrative line to inspect the exact `(seq, chapter, type_ordinal) → xxhash32 → uint32` seed computation that produced it
- **Intensity selector** — switch between minimal / light / moderate / full in place
- **Copy output** — copies the full narrative to clipboard

`demo/ZeroLogENH.jsx` is the same engine as a React ES module. It exports `enhanceLog`, `enhanceEvent`, `parseLogLine`, `DUNGEON_PROFILE`, `DEMO_LOG`, and a default `<ZeroLogENH />` component. Use it as the basis for integrating ZeroLogENH output into a React game UI, save screen, or adventure journal view.

---

## Implementation Reference

`ZeroLogENH-TINS.md` is a complete **TINS** (There Is No Source) specification for the system. It contains all data models, algorithms, the full reference profile, testing scenarios, performance targets, and extended feature guidance in sufficient detail for any capable code-generation tool to produce a working implementation from scratch. It also serves as the canonical reference for anyone building a port or embedding the engine in a different language or runtime.

---

## Determinism Guarantee

> The same log file + the same profile + the same chapter start → the same narrative output, on any machine, in any order, for any number of runs.

This is guaranteed by the xxhash32 position-is-seed methodology. Seeds are derived entirely from integer coordinates — no floating point, no system entropy, no timestamp. The Python module and the JavaScript demo produce identical seeds for identical inputs.

---

## 📚 Citation

### Academic Citation

If you use this codebase in your research or project, please cite:

```bibtex
@software{zerologenh,
  title  = {ZeroLogENH: Deterministic Log-to-Narrative Enhancement for Game Event Logs},
  author = {Drift Johnson},
  year   = {2025},
  url    = {https://github.com/MushroomFleet/ZeroLogENH},
  version = {1.0.0}
}
```

### Donate

[![Ko-Fi](https://cdn.ko-fi.com/cdn/kofi3.png?v=3)](https://ko-fi.com/driftjohnson)
