#!/bin/sh
# Downloads what the Platinum Kaizo data scripts read, into data-source/platinumkaizo/ (git-ignored):
# - MarcinInDisguise/PKCalc (MIT): Platinum Kaizo's calc, with every trainer's sets, its species/move/item/ability
#   tables and AI flags.
# - Deriohig/kaizo-battle-planner (MIT): a Platinum Kaizo battle planner; its Gen 4 damage and AI code and its notes on
#   how the hack's AI and data differ from vanilla Platinum.
# - pret/pokeplatinum (no licence: rules only, no code copied): vanilla Platinum's trainer AI script and its C code,
#   which Platinum Kaizo keeps apart from one fix (see the planner's docs/ai-changes.md).
# - The hack's official docs (Google Sheets, split tabs) for trainer locations and ids.
set -eu
cd "$(dirname "$0")/.."
OUT=data-source/platinumkaizo

fetch() { # repo commit dest-subdir regex
  curl -sSfL --retry 6 --retry-all-errors ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "https://api.github.com/repos/$1/git/trees/$2?recursive=1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const re=new RegExp(process.argv[1]);
      for (const x of JSON.parse(s).tree) if (x.type==="blob" && re.test(x.path)) console.log(x.path)})' "$4" |
    REPO="$1" COMMIT="$2" DEST="$OUT/$3" xargs -P 8 -n 1 sh -c 'mkdir -p "$DEST/$(dirname "$0")" && curl -sSfL --retry 6 --retry-all-errors "https://raw.githubusercontent.com/$REPO/$COMMIT/$0" -o "$DEST/$0"'
  echo "$2" > "$OUT/$3/COMMIT"
}

fetch MarcinInDisguise/PKCalc c7a408edc74eebe1bccc1bf28c4cf92c04f26ee4 pkcalc   '^(LICENSE|README\.md|src/js/data/[^/]+\.js|src/js/data/dex/[^/]+\.js|calc/src/data/.*\.ts|calc/src/mechanics/(gen4|util)\.ts|calc/src/(stats|items|util)\.ts)$'
fetch Deriohig/kaizo-battle-planner 35c050a3be594786452c22e934583d979243b453 planner   '^(LICENSE|README\.md|docs/[^/]+\.md|src/.*\.ts)$'
fetch pret/pokeplatinum 458f65910f3e7a7dc0b3aca3b28c2086ca1b5b96 pokeplatinum   '^(src/battle/trainer_ai/.*|include/battle/(trainer_ai|ai_context|battle_context)\.h|include/constants/battle/.*\.h|include/constants/(species|moves|items|abilities|pokemon|trainer|types)\.h|generated/.*\.txt|res/battle/moves/.*\.json|src/battle/battle_lib\.c|res/prebuilt/poketool/waza/waza_tbl\.narc|res/items/data/[^/]+\.json|generated/move_battle_effects\.txt)$'

# The hack's official documentation (SinisterHoodedFigure & Mr. Keating and their community): the split tabs give each
# trainer's location, ROM id, notes and the player's starter for rival fights.
mkdir -p "$OUT/docs"
for t in "Roark Split" "Gardenia Split" "Fantina Split" "Maylene Split" "Wake Split" "Byron Split" "Candice Split" "Volkner Split" "Galactic Split" "Elite Four Split"; do
  curl -sSfL --retry 6 --retry-all-errors -G "https://docs.google.com/spreadsheets/d/1y95UYKY9HNgZjUlbeZbQ3BWf5IqcFqAkmstC-OSa6vc/gviz/tq" \
    --data-urlencode "tqx=out:csv" --data-urlencode "headers=0" --data-urlencode "sheet=$t" -o "$OUT/docs/$t.csv"
done
du -sh "$OUT"/*
