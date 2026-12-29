// Renegade Platinum's rules and AI, for the "How it works" panel: what src/games/platinumkaizo/engine and .../ai do with
// Renegade Platinum's data installed (vanilla Platinum's Gen 4 engine and trainer AI script, unfixed).
import { Section } from "./Section.tsx";

export function RenegadePlatinumInfo() {
  return (
    <>
      <Section title="Renegade Platinum's rules in the calc">
        <p>Renegade Platinum (1.3.0 Complete) runs Platinum's battle engine (Gen 4) with Drayano's Pokémon, moves and
          trainers, so the calc uses Gen 4 rules throughout, plus the hack's Fairy type.</p>
        <ul>
          <li><b>crit x%</b> next to a move: the chance it crits. Click it to count that move as a critical hit everywhere.
            The base chance is 1 in 16 (6.25%), then 1 in 8, 1 in 4, 1 in 3 and 1 in 2 with more crit stages (high-crit
            moves, Scope Lens and Super Luck +1, Focus Energy +2). A crit doubles the damage (Sniper: triples) and ignores
            the attacker's lowered stats, the target's raised ones and screens. Battle Armor, Shell Armor and Lucky Chant
            stop crits.</li>
          <li><b>Physical / special per move</b>, as in Gen 4: each move has its own category, whatever its type.</li>
          <li><b>EVs on / off</b>: trainers have no EVs, so this only turns your own Pokémon's EVs on or off. Trainer
            levels are fixed. Each trainer Pokémon's IVs come from its trainer's difficulty, and its nature from the
            game's own seeded roll, which the calc repeats (it matches every nature Drayano's documentation lists).</li>
          <li><b>Draining moves</b> (Absorb, Giga Drain, Drain Punch, Dream Eater, and the hack's Draining Kiss) show
            "heals x%": half the HP they take off, at least 1, ×1.3 with Big Root (Liquid Ooze: "loses"). <b>Leech Seed,
            Ingrain and Aqua Ring</b> count in end-of-turn HP, with Leftovers, poison, burn, sandstorm, hail and the
            rest.</li>
          <li><b>Recoil, Life Orb and Shell Bell</b> show next to each move's damage: a third of the HP taken off for
            Double-Edge, Brave Bird, Flare Blitz and Wood Hammer, a quarter for Take Down and the hack's Wild Charge,
            half for Head Smash. Rock Head and Magic Guard stop it. <b>Life Orb</b> costs a tenth of the max HP after a hit; <b>Shell
            Bell</b> heals an eighth of the HP dealt.</li>
          <li><b>Multi-hit moves</b> show their damage for all the hits. The 2–5 hit moves get a <b>×2–5</b> picker: left
            at ×2–5 it uses Gen 4's odds (2 and 3 hits 3/8 each, 4 and 5 hits 1/8 each); pick ×2…×5 to count that many.
            Skill Link always hits 5 times. Triple Kick gets ×1–×3 (10, 20, 30 power).</li>
          <li><b>Side effects</b> show as small chips after the damage (status, flinch, stat changes) with their % chance.
            Serene Grace doubles the chance. The target's Shield Dust hides the effects on it, but not the user's own stat
            changes.</li>
          <li><b>2 foes / all 3</b> on a move (doubles only): moves that hit both foes do ×0.75 while both foes are
            standing; moves that hit everyone around (Earthquake, Surf, Explosion...) do ×0.75 while two or more others
            are standing. Reflect and Light Screen cut damage by a third in doubles, by half in singles.</li>
          <li><b>Weather and rooms</b>: rain boosts Water and halves Fire by 50%, sun the reverse; sandstorm raises Rock
            types' Sp. Def by half; Solar Beam is halved in rain, sand and hail; Weather Ball doubles and changes type.
            Cloud Nine and Air Lock cancel it all. Trick Room flips the turn order and Gravity grounds Flying types.</li>
          <li><b>The Fairy type</b> replaces the old ??? type, with its later matchups: it beats Fighting, Dragon and Dark,
            Dragon moves can't touch it, and Poison and Steel hit it hard. Every Pokémon that's Fairy from Gen 6 on is
            Fairy here, and Charm, Moonlight and Sweet Kiss are Fairy moves.</li>
          <li><b>The hack's changes</b> are in, read from the ROM's data: new types for about 40 Pokémon (Charizard
            Fire/Dragon, Ampharos Electric/Dragon, Flygon Bug/Dragon, Rotom's forms...), new abilities and stats, move
            numbers updated to Ultra Sun and Ultra Moon, and new moves in old slots (Draining Kiss, Scald, Icicle Crash,
            Drill Run, Moonblast, Dazzling Gleam, Disarming Voice, Bulldoze, Play Rough, Hurricane, Wild Charge). Curse is
            Ghost, Cut is Grass and Rock Climb is Rock. Some new moves lost part of their effect to the engine: Hurricane
            uses Thunder's (sure to hit in rain, 50% in sun, no confusion) and Draining Kiss heals half.</li>
          <li><b>Gen 4 only</b>: no Megas or later abilities. Sturdy only stops one-hit KO moves; Focus Sash (at full HP)
            and Focus Band hang on.</li>
          <li><b>Vanilla quirks kept</b>: Explosion and Self-Destruct halve the target's Defense. Light Ball doubles
            Pikachu's move power. Fire Fang gets past Wonder Guard. Struggle has no type. Iron Fist and a few other
            checks go by the move's slot, so the moves in replaced slots act like the old move there.</li>
          <li><b>Not modelled</b> in the damage boxes: Substitute, accuracy and evasion, Quick Claw and Custap, King's Rock
            flinches. Map weather isn't set when you load a trainer: set it in the Field panel.</li>
        </ul>
      </Section>

      <Section title="What the AI knows">
        <p>The AI reads its own Pokémon fully, but of yours only what it has seen, like the game. Your real stats feed its
          damage sums.</p>
        <ul>
          <li><b>Its first turn out</b>: ticked, it is also the battle's first turn. Setup first turn and Fake Out depend on
            it. Untick it for later turns.</li>
          <li><b>Ability seen</b>: matters. Until you reveal it, the AI guesses: each time it asks, it picks one of your
            species' two abilities at random. Shadow Tag, Magnet Pull and Arena Trap are always known.</li>
          <li><b>Moves seen</b>: matters for the moves it checks you for (Protect, recovery moves, Snatch, Feint, U-turn,
            Sleep Talk...). The last move you used counts as seen too.</li>
          <li><b>Item seen</b>: matters for a few moves that look at your item (Thief, Covet, Trick, Switcheroo, Feint).</li>
          <li><b>Last move it used</b>: the last move your Pokémon used. A few moves score off it (Counter, Mirror Coat,
            Encore, Substitute, Me First, Copycat...), and if it landed on the AI's Pokémon it matters for switching
            (below). In doubles, also pick which of the AI's two it hit, or "neither".</li>
          <li><b>AI flags</b> (under the AI panel) say which scoring steps this trainer uses.</li>
        </ul>
      </Section>

      <Section title="How the AI picks a move">
        <ol>
          <li>Every move starts at <b>100</b> (moves it can't use, out of PP, Disabled, Taunted, Choice-locked..., get 0).</li>
          <li>Each AI flag the trainer has runs one script over the moves that adds or takes points. Its damage sums use
            the highest roll and no crit.
            <ul>
              <li><b>Basic</b>: big penalties (−8 to −12) for moves that do nothing: a type immunity, an ability that
                absorbs or blocks it (Volt Absorb, Motor Drive, Water Absorb, Flash Fire, Levitate, Wonder Guard,
                Soundproof...), sleep on a statused foe, a stat already maxed, a screen already up... Vanilla's bug is
                kept: it checks for Levitate twice and never for Dry Skin, so Water moves aren't marked down against
                it.</li>
              <li><b>EvalAttack</b>: a move that KOs gets <b>+4</b> (+6 for Quick Attack and the other +1 priority attacks;
                never for Explosion), whether or not the AI moves first. Otherwise every damaging move that isn't its
                strongest gets <b>−1</b>, and a 4× effective move gets +2 about 69% of the time.</li>
              <li><b>Expert</b>: move-by-move judgement (setup when healthy, recovery when low, paralysing a faster foe,
                Explosion when it's low...), much of it with random rolls.</li>
              <li><b>SetupFirstTurn</b>: on the battle's first turn, stat moves, screens, status and the like get +2 about
                69% of the time.</li>
              <li><b>PrioritizeExtremes</b>: moves it doesn't sum the damage of (status moves, fixed-damage moves and
                those listed below) get +2 about 61% of the time.</li>
              <li><b>TagStrategy</b>: added in every double battle. It avoids hitting its partner (−30 for a damaging move
                on it unless the partner absorbs it), favours the side's strongest hit and super-effective moves, and
                marks Earthquake down unless the partner is Flying, has Levitate or Magnet Rise.</li>
            </ul>
          </li>
          <li>The highest score wins; ties are picked at random. In doubles each move is scored against each foe (and its
            partner); it takes the target whose best move scored highest (its partner only at 100 or more), ties at
            random. The panel shows the exact odds (or an estimate from thousands of simulated turns when there are too
            many combinations). <b>Move scores</b> shows each move's final score with its odds.</li>
        </ol>
        <p>Who uses what: of the calc's 838 opposing trainers, all have Basic and about 800 have EvalAttack and Expert.
          Only four (Hiker Justin, Hiker Theodore's rematches, Lucian's rematch) add PrioritizeExtremes, and one
          SetupFirstTurn. A few dozen ordinary trainers, mostly rematches, have Basic alone. The flags list no
          TagStrategy, but every double battle adds it.</p>
        <h4>Bugs kept from the game</h4>
        <ul>
          <li>It never sums the damage of Explosion, Self-Destruct, Dream Eater, Hyper Beam, Giga Impact and the other
            recharge moves, Razor Wind, Sky Attack, Skull Bash, Solar Beam, Superpower, Head Smash, Spit Up, Focus Punch,
            Sucker Punch, Water Spout and Eruption, so they never count as a KO or as its strongest move.</li>
          <li>Moves whose power varies (Low Kick, Grass Knot, Return, Gyro Ball, Natural Gift, Night Shade, Psywave,
            Magnitude...) get a rough estimate of their own.</li>
          <li>Its Thunder check never runs, so neither Thunder nor Hurricane is judged on weather.</li>
          <li>It doesn't know Soundproof blocks Hyper Voice.</li>
          <li>For U-turn it guesses its teammates' damage with the U-turn user's stats.</li>
          <li>Fainted teammates count as hurt, so Healing Wish can look worthwhile with nobody to heal.</li>
        </ul>
      </Section>

      <Section title="When the AI switches out">
        <p>Before picking a move, the AI checks whether to switch. It never switches if it's trapped (your Shadow Tag,
          your Arena Trap even if it flies or levitates, Magnet Pull on a Steel type; Mean Look, Block and Ingrain too,
          but the panel can't set those) or has no one left. Otherwise, in this order:</p>
        <ol>
          <li><b>Perish Song</b> about to end (the panel can't set this either).</li>
          <li><b>Against Wonder Guard</b> (singles) with no super-effective move: each super-effective move in its party
            gets a 2 in 3 roll; the first success comes in.</li>
          <li><b>Nothing works</b>: none of its damaging moves affect your Pokémon. A teammate with a super-effective move
            comes in (2 in 3 per move), else one with a neutral move (1 in 2 per move). With fewer than two damaging
            moves it never switches for this.</li>
          <li><b>Absorb your move</b>: the last move of yours that landed on it was Fire, Water or Electric and a teammate
            has Flash Fire, Water Absorb or Volt Absorb: 50% per such Pokémon. If it already has a super-effective move it
            only looks 1 time in 3.</li>
          <li><b>Asleep with Natural Cure</b> and at least half its HP: often.</li>
          <li>It <b>stays in</b> if it has a super-effective move (90% per move) or more than +3 in total stat boosts.</li>
          <li><b>Bad matchup</b>: a teammate is immune to (50% per move) or resists (33% per move) the last move of yours
            that landed on it, and has a super-effective move on the Pokémon that used it.</li>
        </ol>
        <p>There is no HP check: a Pokémon at low HP with nothing better to do just stays in.</p>
      </Section>

      <Section title="Who comes in">
        <p>The AI picks the same way whether it is switching out or replacing one that fainted (the "If ... faints, next
          in" line in the AI panel), unless the reason for switching already named someone. It does not look at HP and
          doesn't plan ahead. It judges against <b>one</b> of your Pokémon: the one across in singles; in doubles, one of
          your two at random.</p>
        <ol>
          <li><b>Best attacking types first.</b> It ranks its Pokémon by how well their own types hit your Pokémon's types
            (a single type counts twice), and sends in the best one if it has a super-effective move on you. If not, it
            tries the next, and so on. The score is kept in a single byte, so a type that hits you 4× wraps around and
            ranks low.</li>
          <li><b>Otherwise, damage.</b> It estimates every move of every candidate and the best move's owner comes in (on
            a tie, the one earlier in the party). The estimate uses the stats, ability and item of the Pokémon
            <i>leaving</i>, not the one coming in.</li>
          <li>If even that finds nobody, the first Pokémon left in party order.</li>
        </ol>
      </Section>

      <Section title="Items">
        <p>Unlike Platinum Kaizo, many Renegade Platinum trainers carry items in their bag: about 200 have Full Restores,
          and some Potions, Hyper Potions, Full Heals or X items (Roark has a Super Potion and a Potion). The AI checks its
          bag before choosing a move, as in the game, and the panel shows when it would use one instead. Held items work
          as usual.</p>
      </Section>

      <Section title="Trainers by area">
        <p>Areas and their order follow Drayano's Trainer Pokémon document, which goes through the game in order;
          rematches the document doesn't list come after their first battle. Barry's, Dawn's and Lucas's teams follow
          your starter. Tag battles with Cheryl, Mira, Riley, Marley and Buck show their partner's team on your side where
          the calc knows who you face.</p>
      </Section>

      <Section title="Where this comes from">
        <p className="muted">Trainer parties, AI flags, bags, and the hack's Pokémon, moves and items come from a
          reconstruction of Renegade Platinum's source whose data matches the ROM byte for byte; areas come from Drayano's
          documentation. Damage, Speed and the AI follow vanilla Platinum's rules (the pokeplatinum decompilation), with
          its bugs left in, so the calc does what the game does, not what it should do. The AI runs the game's own AI
          script. Known gaps: Substitute and accuracy aren't modelled, and map weather isn't set for you.</p>
      </Section>
    </>
  );
}
