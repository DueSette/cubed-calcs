#!/bin/sh
# Downloads what scripts/build-radicalred-data.mjs reads, into data-source/radicalred/ (git-ignored), from rr-calc
# (kvarflow/rr-calc, MIT licence: see its LICENSE and CREDITS.md): Radical Red 4.1's species, move, item and ability
# tables read from the ROM, the trainer teams built from the official Normal and Hardcore boss docs, the walking order
# and the area names. The build also reuses the generated Unbound tables: run download-unbound.sh and
# npm run data:unbound first.
set -eu
COMMIT=b40777df1ec853419bfc3e796b88eb4240beacfc
cd "$(dirname "$0")/.."
OUT=data-source/radicalred
mkdir -p "$OUT"

FILES="
LICENSE
calc/src/data/abilities.ts
calc/src/data/interface.ts
calc/src/data/items.ts
calc/src/data/moves.ts
calc/src/data/species.ts
calc/src/data/types.ts
calc/src/items.ts
calc/src/mechanics/gen789.ts
calc/src/mechanics/util.ts
import/radical-red-trainers/ai_flags.js
import/radical-red-trainers/boss_teams.json
import/radical-red-trainers/build_trainers.js
import/radical-red-trainers/locations.js
import/radical-red-trainers/parallel_fights.json
import/radical-red-trainers/rival_teams.json
import/radical-red-trainers/rom_teams.json
import/radical-red-trainers/route_trainers.json
import/radical-red-trainers/trainer_ids.json
src/js/data/ability_descriptions.js
src/js/data/encounters.js
src/js/data/learnsets/radicalred.js
src/js/data/radical_red_save_data.js
src/js/data/trainer_ai.js
src/js/data/trainer_walk/radicalred.js
src/js/data/trainers/hardcore.js
src/js/data/trainers/normal.js
src/js/trainer_ai.js
"
for f in $FILES; do
  mkdir -p "$OUT/$(dirname "$f")"
  curl -sSfL --retry 6 --retry-all-errors "https://raw.githubusercontent.com/kvarflow/rr-calc/$COMMIT/$f" -o "$OUT/$f"
done
echo "$COMMIT" > "$OUT/COMMIT"
du -sh "$OUT"
