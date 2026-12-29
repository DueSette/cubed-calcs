#!/bin/sh
# Downloads what the Emerald Kaizo data scripts read, into data-source/emeraldkaizo/ (git-ignored), from
# CreamElDudJafar/Pokemon-Emerald-Kaizo: SinisterHoodedFigure's Emerald Kaizo 1.1 rebuilt on pret's pokeemerald
# decompilation (by Anastarawneh). The battle code (damage formula), the AI scripts and their interpreter, the species,
# move, item and trainer tables, the constants and the maps (areas, walking order).
# The repo has no licence: we read the rules and write our own code (see CREDITS.md).
set -eu
COMMIT=967905dcb797e7c93a5930909704374e4ab9ad60
REPO=CreamElDudJafar/Pokemon-Emerald-Kaizo
cd "$(dirname "$0")/.."
OUT=data-source/emeraldkaizo
mkdir -p "$OUT"

FILES='^(src/(battle_ai_script_commands|battle_ai_switch_items|battle_script_commands|battle_util|pokemon|battle_main|battle_controller_opponent)\.c|data/(battle_ai_scripts|battle_scripts_1)\.s|src/data/(trainers|trainer_parties|battle_moves|items)\.h|src/data/pokemon/(species_info|level_up_learnsets|level_up_learnset_pointers|tmhm_learnsets|evolution)\.h|src/data/text/(move_names|abilities|species_names)\.h|src/data/region_map/region_map_entries\.h|include/constants/[^/]*\.h|include/(config|battle_ai_script_commands)\.h|data/maps/map_groups\.json|data/maps/[^/]+/map\.json)$'

curl -sSfL --retry 6 --retry-all-errors ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "https://api.github.com/repos/$REPO/git/trees/$COMMIT?recursive=1" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const re=new RegExp(process.argv[1]);
    for (const x of JSON.parse(s).tree) if (x.type==="blob" && re.test(x.path)) console.log(x.path)})' "$FILES" |
  REPO="$REPO" COMMIT="$COMMIT" DEST="$OUT" xargs -P 8 -n 1 sh -c 'mkdir -p "$DEST/$(dirname "$0")" && curl -sSfL --retry 6 --retry-all-errors "https://raw.githubusercontent.com/$REPO/$COMMIT/$0" -o "$DEST/$0"'
echo "$COMMIT" > "$OUT/COMMIT"
du -sh "$OUT"
