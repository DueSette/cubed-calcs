// Platinum Kaizo's rules and AI, for the "How it works" panel: what src/games/platinumkaizo/engine and .../ai do
// (vanilla Platinum's Gen 4 engine and trainer AI script, with Platinum Kaizo's data).
import { Section } from "./Section.tsx";

export function PlatinumKaizoInfo() {
  return (
    <>
      <Section title="Platinum Kaizo's rules in the calc">
        <p>Platinum Kaizo runs vanilla Platinum's battle engine (Gen 4) with its own Pokémon, moves and trainers, so the
          calc uses Gen 4 rules throughout.</p>
        <ul>
          <li><b>crit x%</b> next to a move: the chance it crits. Click it to count that move as a critical hit everywhere.
            The base chance is 1 in 16 (6.25%), then 1 in 8, 1 in 4, 1 in 3 and 1 in 2 with more crit stages (high-crit
            moves, Scope Lens and Super Luck +1, Focus Energy +2). A crit doubles the damage (Sniper: triples) and ignores
            the attacker's lowered stats, the target's raised ones and screens. Battle Armor, Shell Armor and Lucky Chant
            stop crits.</li>
          <li><b>Physical / special per move</b>, as in Gen 4: each move has its own category, whatever its type.</li>
          <li><b>EVs on / off</b>: Platinum Kaizo trainers have no EVs, so this only turns your own Pokémon's EVs on or
            off. Trainer levels are fixed, and each trainer Pokémon's IVs, nature and ability come from its set.</li>
          <li><b>Draining moves</b> (Absorb, Giga Drain, Drain Punch, Dream Eater, and the hack's Heart Swap) show "heals
            x%": half the HP they take off, at least 1, ×1.3 with Big Root (Liquid Ooze: "loses"). <b>Leech Seed, Ingrain
            and Aqua Ring</b> count in end-of-turn HP, with Leftovers, poison, burn, sandstorm, hail and the rest.</li>
          <li><b>Recoil, Life Orb and Shell Bell</b> show next to each move's damage. The hack gives recoil to many moves:
            half the HP taken off for Hyper Beam, Giga Impact, Outrage, Superpower, Hydro Cannon, Draco Meteor and Head
            Smash; a third for Double-Edge, Wood Hammer, Flare Blitz, Volt Tackle, Wild Charge, Overheat, Eruption, Blast
            Burn, Frenzy Plant, Sky Attack, Thrash and Roar of Time; a quarter for Take Down, Close Combat and Brave Bird.
            Rock Head and Magic Guard stop it. Struggle costs a quarter of the max HP. <b>Life Orb</b> costs a tenth of
            the max HP after a hit; <b>Shell Bell</b> heals an eighth of the HP dealt, and nothing at full HP.</li>
          <li><b>Multi-hit moves</b> show their damage for all the hits. Pin Missile, Rock Blast, Bullet Seed and the other
            2–5 hit moves get a <b>×2–5</b> picker: left at ×2–5 it uses Gen 4's odds (2 and 3 hits 3/8 each, 4 and 5
            hits 1/8 each); pick ×2…×5 to count that many. Skill Link always hits 5 times. Double Kick, DoubleSlap,
            Bonemerang, Double Hit and Twineedle hit twice. <b>Triple Kick, Rock Wrecker, Triple Axel and Fury Cutter</b>
            are three-hit moves in the hack and get ×1–×3 (default ×3). Each hit after the first checks accuracy again
            and a miss ends the move. The calc gives the hits the move's power, then +10, then +20; the exact powers in
            the game aren't confirmed.</li>
          <li><b>Side effects</b> show as small chips after the damage (status, flinch, stat changes) with their % chance.
            Serene Grace doubles the chance. The target's Shield Dust hides the effects on it, but not the user's own stat
            changes.</li>
          <li><b>2 foes / all 3</b> on a move (doubles only): moves that hit both foes do ×0.75 while both foes are
            standing; moves that hit everyone around (Earthquake, Surf, Explosion...) do ×0.75 while two or more others
            are standing. Reflect and Light Screen cut damage by a third in doubles (with both targets standing), by half
            in singles.</li>
          <li><b>Weather and rooms</b>: rain boosts Water and halves Fire by 50%, sun the reverse; sandstorm raises Rock
            types' Sp. Def by half; Solar Beam is halved in rain, sand and hail; Weather Ball doubles and changes type.
            Cloud Nine and Air Lock cancel it all. <b>Trick Room</b> flips the turn order and <b>Gravity</b> grounds
            Flying types and Levitate. Loading a trainer sets the weather, Trick Room and Gravity of the place you fight
            them (they last the whole battle); you can still change them in the Field panel. Deep fog isn't offered.</li>
          <li><b>Gen 4 only</b>: no Megas, Fairy type or later moves and abilities beyond the hack's own. Sturdy only stops
            one-hit KO moves; Focus Sash (at full HP) and Focus Band hang on.</li>
          <li><b>The hack's changes</b> are in: new moves in old slots (Hurricane, Triple Axel, Bulldoze, Drill Run, Scald,
            Wild Charge, Mystical Fire, Aqua Cutter, fixed-type Hidden Powers, Water, Fire, Rock and Ice Weather Balls, a
            second Solar-Beam), nearly a hundred moves with new effects (the recoil above; Memento now hits like
            Explosion; Lunar Dance heals like Recover), Plates at ×1.5, PP cuts (Swords Dance has 2, Agility 1), and
            Stealth Rock and Rollout at +1 priority. Hurricane gets Thunder's accuracy in sun and rain, every Pokémon obeys,
            and some maps start the battle with Gravity, harsh sun or Trick Room.</li>
          <li><b>Vanilla quirks kept</b>: Explosion and Self-Destruct halve only the physical Defense, so the hack's
            special Memento gets nothing from it. Light Ball doubles Pikachu's move power. Fire Fang gets past Wonder
            Guard. Struggle has no type (no STAB, and it hits Ghosts). The hack's second Solar-Beam isn't halved by
            weather. Iron Fist works by the move's slot, so it boosts Weather Ball Water (Comet Punch's old slot).</li>
          <li><b>Not modelled</b> in the damage boxes: Substitute, accuracy and evasion, Quick Claw and Custap, King's Rock
            flinches, and deep fog.</li>
        </ul>
      </Section>

      <Section title="What the AI knows">
        <p>The AI reads its own Pokémon fully, but of yours only what it has seen, like the game. Your real stats feed its
          damage sums.</p>
        <ul>
          <li><b>Its first turn out</b>: ticked, it is also the battle's first turn. Setup first turn, Weather and Baton Pass
            score differently then, and Fake Out only works on a Pokémon's first turn. Untick it for later turns.</li>
          <li><b>Ability seen</b>: matters. Until you reveal it, the AI guesses: each time it asks, it picks one of your
            species' two abilities at random. Shadow Tag, Magnet Pull and Arena Trap are always known.</li>
          <li><b>Moves seen</b>: matters for the moves it checks you for (Protect, recovery moves, Snatch, Feint, U-turn,
            Sleep Talk...). The last move you used counts as seen too.</li>
          <li><b>Item seen</b>: matters for a few moves that look at your item (Thief, Covet, Trick, Switcheroo, Feint).</li>
          <li><b>Last move it used</b>: the last move your Pokémon used. A few moves score off it (Counter, Mirror Coat,
            Encore, Substitute, Me First, Copycat...), and if it landed on the AI's Pokémon it matters for switching
            (below). In doubles, also pick which of the AI's two it hit, or "neither".</li>
          <li><b>AI flags</b> (under the AI panel) say which scoring steps this trainer uses.</li>
          <li>The switch checks are the exception: they read your Pokémon's real types and ability.</li>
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
                Soundproof...), sleep on a statused foe, a stat already maxed, a screen already up... The hack fixed one
                bug here: it now marks Water moves down against Dry Skin.</li>
              <li><b>EvalAttack</b>: a move that KOs gets <b>+4</b> (+6 for Quick Attack, Mach Punch, Aqua Jet and the other
                +1 priority attacks, but not Rollout; never for Explosion), whether or not the AI moves first. Otherwise every damaging move that isn't its
                strongest gets <b>−1</b>, and a 4× effective move gets +2 about 69% of the time.</li>
              <li><b>Expert</b>: move-by-move judgement (setup when healthy, recovery when low, paralysing a faster foe,
                Explosion when it's low...), much of it with random rolls. It goes by each move's effect, so the hack's
                new effects change it: Hyper Beam and the other half-recoil moves score as recoil moves (+1 with Rock Head
                or Magic Guard), and Take Down, Close Combat and Brave Bird score like Superpower (−1 when slower or
                low).</li>
              <li><b>SetupFirstTurn</b>: on the battle's first turn, stat moves, screens, status and the like get +2 about
                69% of the time.</li>
              <li><b>Risky</b>: sleep, Explosion, one-hit KO, high-crit moves, Counter, Belly Drum and a few others get +2
                half the time. In the hack this includes Triple Axel and Fury Cutter.</li>
              <li><b>PrioritizeExtremes</b>: moves it doesn't sum the damage of (status moves, fixed-damage moves and
                those listed below) get +2 about 61% of the time.</li>
              <li><b>BatonPass</b>: with someone left to pass to, status moves get +3, Swords Dance, Dragon Dance, Calm
                Mind and Nasty Plot +5 on the first turn (−10 under 60% HP), and Baton Pass more for each Attack or Sp.
                Atk boost.</li>
              <li><b>TagStrategy</b>: added in every double battle. It avoids hitting its partner (−30 for a damaging move
                on it unless the partner absorbs it), favours the side's strongest hit and super-effective moves, and
                marks Earthquake down unless the partner is Flying, has Levitate or Magnet Rise (−10 if the partner is
                weak to it). Trainers with this flag in singles mark Earthquake down by 3 too.</li>
              <li><b>CheckHP</b>: −2 about 80% of the time for moves that suit another HP: recovery and Explosion at high
                HP, stat moves and screens at mid or low HP, and status and stat moves when your Pokémon is low.</li>
              <li><b>Weather</b>: on the battle's first turn, +5 to every move unless the sun is up. So it only changes
                anything for weather moves: one whose weather is already up loses out, and in sun Rain Dance, Sandstorm
                and Hail get +5.</li>
              <li><b>Harassment</b>: status moves, stat drops, Spikes, Toxic Spikes, Encore, Torment and the like get +2
                half the time.</li>
            </ul>
          </li>
          <li>The highest score wins; ties are picked at random. In doubles each move is scored against each foe (and its
            partner); it takes the target whose best move scored highest (its partner only at 100 or more), ties at
            random. The panel shows the exact odds (or an estimate from thousands of simulated turns when there are too
            many combinations). <b>Move scores</b> shows each move's final score with its odds.</li>
        </ol>
        <p>Who uses what: about 470 of PK's 483 trainers have Basic, EvalAttack and Expert. On top of that, 172 have
          SetupFirstTurn, 106 Harassment, 97 Risky, 97 CheckHP, 66 PrioritizeExtremes, 30 BatonPass and 19 Weather; 142
          list TagStrategy, which every double battle adds anyway. Barry's first three teams and a few early trainers
          have no Expert, and Bug Catcher Logan and Tuber Chelsea only have Basic. Pokémon Ranger Allison has no flags
          and picks at random.</p>
        <h4>Bugs kept from the game</h4>
        <ul>
          <li>It never sums the damage of Close Combat, Brave Bird, Take Down, Head Smash, Explosion, Self-Destruct, Dream
            Eater, Solar Beam, Focus Punch, Water Spout, Flail, Reversal and fixed-damage moves, so they never count as
            a KO or as its strongest move. In vanilla, Hyper Beam, Giga Impact, Superpower and Hydro Cannon were on that
            list; in the hack they aren't.</li>
          <li>It estimates some moves by their slot. Triple Axel sits in Psywave's slot, so the AI reckons it does a random
            50–150% of the user's level. Bulldoze sits in Magnitude's, so it gets a random power from 10 to 150, and
            doubles partners treat it like Earthquake.</li>
          <li>Its Thunder check never runs, and Hurricane has none: neither is judged on weather.</li>
          <li>It doesn't know Soundproof blocks Hyper Voice.</li>
          <li>For U-turn it guesses its teammates' damage with the U-turn user's stats.</li>
          <li>Fainted teammates count as hurt, so Healing Wish and Lunar Dance can look worthwhile with nobody to heal.</li>
          <li>A score pushed past 127 wraps around to 0. In practice scores never get that high.</li>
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
          in" line in the AI panel), unless the reason for switching already named someone (Wonder Guard, nothing works,
          absorb, bad matchup above). It does not look at HP and doesn't plan ahead. It judges against <b>one</b> of your
          Pokémon: the one across in singles; in doubles, one of your two at random.</p>
        <ol>
          <li><b>Best attacking types first.</b> It ranks its Pokémon by how well their own types hit your Pokémon's types
            (a single type counts twice), and sends in the best one if it has a super-effective move on you. If not, it
            tries the next, and so on. The game keeps this score in a single byte, so a type that hits you 4× wraps around
            and ranks low.</li>
          <li><b>Otherwise, damage.</b> It estimates every move of every candidate and the best move's owner comes in (on
            a tie, the one earlier in the party). The estimate uses the stats, ability and item of the Pokémon
            <i>leaving</i>, not the one coming in, and big numbers wrap around in a single byte too.</li>
          <li>If even that finds nobody, the first Pokémon left in party order.</li>
        </ol>
      </Section>

      <Section title="Items">
        <p>The AI can use Full Restores, Potions, status heals, X items and Guard Spec from the trainer's bag, but no PK
          trainer in the calc's data carries any, so it never does. Held items work as usual.</p>
      </Section>

      <Section title="Where this comes from">
        <p className="muted">Trainer sets, AI flags and the hack's Pokémon, moves and items come from PKCalc and the hack's
          own documentation. What the hack changed in the ROM (move effects, the AI and the battle code) comes from
          kaizo-battle-planner's ROM notes. Damage, Speed and the AI follow vanilla Platinum's rules (the pokeplatinum
          decompilation), with its bugs left in, so the calc does what the game does, not what it should do. The AI runs
          the game's own AI script. Known gaps: PKCalc's sets differ from the ROM's on about 90 Pokémon and leave out a
          few trainers; the three-hit moves' exact powers aren't confirmed; Substitute, accuracy and deep fog aren't
          modelled.</p>
      </Section>
    </>
  );
}
