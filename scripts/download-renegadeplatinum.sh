#!/bin/sh
# Downloads what the Renegade Platinum data scripts read, into data-source/renegadeplatinum/ (git-ignored):
# - Scrapper38-alt/renegade-platinum-decomp (no licence: facts only, no code copied): a reconstruction of
#   Renegade Platinum v1.3.0's source on pret/pokeplatinum. Its trainer, Pokémon and move data are byte-identical to
#   the hack's ROM: trainer parties and AI flags, species (and form) stats and learnsets, the move table (res/moves/:
#   the prebuilt waza_tbl.narc is vanilla's and unused), names, and the AI script; plus the few sources that say how
#   trainer Pokémon get their personality (trainer_data.c, math_util.c, trainer class genders).
# - KewaunC/Renegade-Platinum-Documentation: Drayano's official documentation as HTML (trainer areas, natures,
#   abilities, the hack's changes).
set -eu
cd "$(dirname "$0")/.."
OUT=data-source/renegadeplatinum

fetch() { # repo commit dest-subdir regex
  curl -sSfL --retry 6 --retry-all-errors ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "https://api.github.com/repos/$1/git/trees/$2?recursive=1" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const re=new RegExp(process.argv[1]);
      for (const x of JSON.parse(s).tree) if (x.type==="blob" && re.test(x.path)) console.log(x.path)})' "$4" |
    REPO="$1" COMMIT="$2" DEST="$OUT/$3" xargs -P 8 -n 1 sh -c 'mkdir -p "$DEST/$(dirname "$0")" && curl -sSfL --retry 6 --retry-all-errors "https://raw.githubusercontent.com/$REPO/$COMMIT/$0" -o "$DEST/$0"'
  echo "$2" > "$OUT/$3/COMMIT"
}

fetch Scrapper38-alt/renegade-platinum-decomp 1fc0685144267e42909785363e4103756245bb37 decomp '^(README\.md|res/trainers/data/.*\.json|res/pokemon/[^/]+/(forms/[^/]+/)?data\.json|res/moves/[^/]+/data\.json|res/pokemon/move_tutors\.json|res/prebuilt/poketool/(waza/waza_tbl|personal/personal)\.narc|res/text/[a-z_]*(names|descriptions)[a-z_]*\.json|res/items/.*\.json|src/battle/trainer_ai/.*|src/battle/(battle_lib\.c|type_matchups\.inc)|src/(trainer_data|math_util)\.c|include/(trainer_data|math_util)\.h|include/data/trainer_class_genders\.h|include/constants/.*\.h|include/battle/.*\.h|generated/.*\.txt)$'
fetch KewaunC/Renegade-Platinum-Documentation e335a2592ebc3a0011ed3c25e908c9d9cfcaddc2 docs '^(README\.md|Folder/[^/]+\.html)$'
du -sh "$OUT"/*
