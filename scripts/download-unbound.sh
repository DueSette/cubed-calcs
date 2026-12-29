#!/bin/sh
# Downloads what the Unbound data scripts read, into data-source/unbound/ (git-ignored):
#  - Complete Fire Red Upgrade (Skeli789), the engine Pokémon Unbound runs on: battle, AI and data files.
#  - Dynamic Pokémon Expansion (Skeli789), its Unbound branch: base stats, learnsets, evolutions.
#  - The community "Pokémon Unbound 2.1.1.1 Trainers Documentation" sheets, exported as .xlsx (trainer teams).
# Neither repo has a licence: we read the rules and write our own code (see CREDITS.md).
set -eu
CFRU_COMMIT=b637a27898b14e25dd24d0f69a3e302f0069deb8
DPE_COMMIT=fe058e0e3ac23cf968cf950de43332135bc1549d # the Unbound branch
# The doc is an index sheet linking one sheet per difficulty (bosses) and one for regular trainers.
SHEETS="insane:1pLTQKQkWTnSkev4_kcjHbY0AkBujbTUDybxXFNZ_aVY expert:1yl1AXKfarFb8_8-iF8We9zmLB135kxJ82yOGQDoMHOs difficult:1_HF-bxEfamTW8S3q7tLjHWWPjo9E1QLS5dtMIhJHoeY regular:1s7f-S_d9WNK6vUKUJcTr7xX_dsbJ8eSebvYFSNPo9FU"
cd "$(dirname "$0")/.."
OUT=data-source/unbound
mkdir -p "$OUT"

# Lists every file under the given folders at a commit (GitHub tree API), filtered by a path regex.
list() { # repo commit regex
  curl -sSfL --retry 6 --retry-all-errors ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "https://api.github.com/repos/$1/git/trees/$2?recursive=1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const re=new RegExp(process.argv[1]);
      for (const x of JSON.parse(s).tree) if (x.type==="blob" && re.test(x.path)) console.log(x.path)})' "$3"
}
fetch_all() { # repo commit outdir (paths on stdin)
  export REPO="$1" COMMIT="$2" DEST="$3"
  tr '\n' '\0' | xargs -0 -P 8 -n 1 sh -c 'mkdir -p "$DEST/$(dirname "$0")" && curl -sSfL --retry 6 --retry-all-errors "https://raw.githubusercontent.com/$REPO/$COMMIT/$(printf %s "$0" | sed "s/ /%20/g")" -o "$DEST/$0"'
}

CFRU_FILES='^(src/Battle_AI/.*\.c|src/Tables/(battle_moves\.c|item_tables\.c|terrain_tables\.c|type_tables\.h|trainers_with_evs_table\.h)|src/(config|defines|defines_battle)\.h|src/(damage_calc|accuracy_calc|ability_battle_effects|ability_util|item_battle_effects|battle_util|switching|battle_controller_opponent|end_turn|set_effect|stat_buffs|cmd49|item|general_bs_commands|battle_script_util|dynamax|multi|frontier|set_z_effect|battle_terrain|mega|battle_start_turn_start|attackcanceler|build_pokemon|form_change|util)\.c|include/.*\.h|assembly/battle_scripts/[^/]*\.s|assembly/data/(ability|item|move|species|type|z_move|battle_script_commands)[^/]*|strings/(attack_name_table|attack_descriptions|ability_name_table|ability_descriptions|type_names)\.string)$'
list Skeli789/Complete-Fire-Red-Upgrade "$CFRU_COMMIT" "$CFRU_FILES" | fetch_all Skeli789/Complete-Fire-Red-Upgrade "$CFRU_COMMIT" "$OUT/cfru"
echo "$CFRU_COMMIT" > "$OUT/cfru/COMMIT"

DPE_FILES='^(src/(Base_Stats|Learnsets|Egg_Moves|Evolution Table|Pokedex_Data_Table)\.c|strings/Pokemon_Name_Table\.string|include/.*\.h)$'
list Skeli789/Dynamic-Pokemon-Expansion "$DPE_COMMIT" "$DPE_FILES" | fetch_all Skeli789/Dynamic-Pokemon-Expansion "$DPE_COMMIT" "$OUT/dpe"
echo "$DPE_COMMIT" > "$OUT/dpe/COMMIT"

mkdir -p "$OUT/trainers"
for kv in $SHEETS; do
  curl -sSfL --retry 6 --retry-all-errors "https://docs.google.com/spreadsheets/d/${kv#*:}/export?format=xlsx" -o "$OUT/trainers/${kv%%:*}.xlsx"
done
date -u +%Y-%m-%d > "$OUT/trainers/DATE"
du -sh "$OUT/cfru" "$OUT/dpe" "$OUT/trainers"
