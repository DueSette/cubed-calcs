// Emerald Kaizo's rules and AI, for the "How it works" panel: what src/games/emeraldkaizo/engine and .../ai do
// (vanilla Emerald's Gen 3 engine and script AI, with EK 1.1's data).
import { Section } from "./Section.tsx";

export function EmeraldKaizoInfo() {
  return (
    <>
      <Section title="Emerald Kaizo's rules in the calc">
        <p>Emerald Kaizo runs vanilla Emerald's battle engine (Gen 3) with its own Pokémon, moves and trainers, so the calc
          uses Gen 3 rules throughout.</p>
        <ul>
          <li><b>crit x%</b> next to a move: the chance it crits. Click it to count that move as a critical hit everywhere.
            The base chance is 1 in 16 (6.25%), then 1 in 8, 1 in 4, 1 in 3 and 1 in 2 with more crit stages (high-crit
            moves and Scope Lens +1, Focus Energy +2). A crit doubles the damage and ignores only the attacker's lowered
            stats, the target's raised ones and screens. Battle Armor and Shell Armor stop crits.</li>
          <li><b>No physical / special split</b>: the move's type decides. Normal, Fighting, Flying, Poison, Ground, Rock,
            Bug, Ghost and Steel moves use Attack and Defense; Fire, Water, Grass, Electric, Psychic, Ice, Dragon and Dark
            use Sp. Atk and Sp. Def. So EK's Earth Power and Flash Cannon are physical, and Crunch is special.</li>
          <li><b>Badges</b>: how many gym badges you have. As in Gen 3, badge 1 raises Attack, badge 3 Speed, badge 5
            Defense and badge 7 Sp. Atk and Sp. Def by 10%, for your side only. They count in damage, in who moves first
            and in the AI's own sums.</li>
          <li><b>EVs on / off</b>: EK trainers have no EVs, so this only turns your own Pokémon's EVs on or off. Each
            trainer Pokémon's IVs come from one number in the trainer data (most are 31 in every stat), and its nature
            and ability come from the same personality value the game works out.</li>
          <li><b>Gen 3 only</b>: Gen 3 abilities and items (no Life Orb, Megas, Stealth Rock...). Sturdy only stops one-hit
            KO moves; Focus Band is the only way to hang on. Spikes are the only entry hazard.</li>
          <li><b>Draining moves</b> (Absorb, Mega Drain, Giga Drain, Leech Life, Dream Eater) show "heals x%": half the HP
            they take off (Liquid Ooze: "loses", except for Dream Eater, as in the game). <b>Leech Seed / Ingrain</b> count
            in end-of-turn HP, with Leftovers, Rain Dish, poison, burn, Curse, sandstorm and hail.</li>
          <li><b>Recoil and Shell Bell</b> show next to each move's damage. EK gives recoil to more moves: a quarter of the
            HP taken off for Take Down, Water Spout, Psycho Boost and Struggle, a third for Double-Edge, Volt Tackle, Wild
            Charge, Head Smash, Egg Bomb, Sky Attack, Superpower, Overheat and Draco Meteor. Rock Head stops it (not for
            Struggle). <b>Shell Bell</b> heals an eighth of the HP dealt, and nothing at full HP.</li>
          <li><b>Multi-hit moves</b> show their damage for all the hits. Fury Attack, Pin Missile, Rock Blast and the other
            2–5 hit moves get a <b>×2–5</b> picker: left at ×2–5 it uses Gen 3's odds (2 and 3 hits 3/8 each, 4 and 5
            hits 1/8 each); pick ×2…×5 to count that many. Double Kick, Bonemerang, Twineedle and EK's Bullet Seed always
            hit twice. <b>Triple Kick</b> gets ×1–×3 (default ×3): power 10, 20 and 30, and each hit after the first
            checks accuracy again, ending the move on a miss.</li>
          <li><b>Side effects</b> show as small chips after the damage (status, flinch, stat changes) with their % chance.
            Serene Grace doubles the chance. The target's Shield Dust hides status, confusion and flinch, but not stat
            drops.</li>
          <li><b>2 foes / all 3</b> on a move (doubles only): moves that hit both foes (Rock Slide, Surf, Muddy Water, Heat
            Wave, Blizzard, Hyper Voice, Icy Wind...) do half damage while both foes are standing. Earthquake, Magnitude,
            Explosion and Self-Destruct also hit your partner but are <b>not</b> halved. Reflect and Light Screen cut
            damage by a third in doubles (with both targets standing), by half in singles.</li>
          <li><b>Weather</b>: rain boosts Water and halves Fire by 50%, sun the reverse; Solar Beam is halved in rain, sand
            and hail; Weather Ball doubles and changes type. Sandstorm does not raise Rock types' Sp. Def in Gen 3. Cloud
            Nine and Air Lock cancel it all.</li>
          <li><b>Vanilla quirks kept</b>: Soundproof blocks Flash Cannon (EK put it where Metal Sound was in the game's
            list of sound moves). Light Ball only doubles Pikachu's Sp. Atk. Plus and Minus count a foe's ability too.
            Explosion and Self-Destruct halve the target's Defense. Struggle has no type (no STAB, and it hits Ghosts).
            Facade's doubled power is still halved by burn. Beat Up is typeless and uses base stats.</li>
          <li><b>EK's move changes</b> are in: new moves in old slots (Drill Run, Earth Power, Head Smash, Wild Charge,
            Gunk Shot, Air Slash, Shadow Sneak, Ice Shard, Draco Meteor, Flash Cannon...), fixed-type Hidden Powers (70
            power) next to the usual IV-based one, Fire and Water Weather Ball, Return and Frustration at a flat 103,
            Water Spout and Psycho Boost at full power with recoil, Superpower, Overheat and Draco Meteor with recoil
            instead of stat drops, and EK's PP (many moves at 24, 16 or 8).</li>
          <li><b>Not modelled</b> in the damage boxes: Substitute, Quick Claw's jump to the front (the AI does count it,
            below), King's Rock flinches, berries, accuracy and evasion.</li>
        </ul>
      </Section>

      <Section title="What the AI knows">
        <p>The AI reads its own Pokémon fully, but of yours only what it has seen, like the game. Your real stats feed its
          damage sums.</p>
        <ul>
          <li><b>Its first turn out</b>: some moves score differently right after a Pokémon comes in (Fake Out) or on the
            battle's first turn (the <i>setup first turn</i> flag, Baton Pass). Untick it for later turns.</li>
          <li><b>Ability seen</b>: matters. Until you reveal it, the AI guesses: each time it asks, it picks one of your
            species' two abilities at random. Shadow Tag, Magnet Pull and Arena Trap are always known.</li>
          <li><b>Moves seen</b>: matters for the moves it checks you for (Protect, recovery moves, Snatch, Dream Eater...). The last move you
            used counts as seen too.</li>
          <li><b>Item seen</b>: barely matters. The game's checks of your item are bugged and rarely read it right.</li>
          <li><b>Last move it used</b>: the last move your Pokémon used. A few moves score off it (Counter, Mirror Coat,
            Encore, Disable, Protect, Defense and Sp. Def boosts...), and if it landed on the AI's Pokémon it matters for switching (below). In doubles, also pick which
            of the AI's two it hit, or "neither".</li>
          <li><b>AI flags</b> (under the AI panel) say which scoring steps this trainer uses.</li>
          <li>The switch checks are the exception: they read your Pokémon's real types and ability.</li>
        </ul>
      </Section>

      <Section title="How the AI picks a move">
        <ol>
          <li>Every move starts at <b>100</b> (moves it can't use, out of PP, Disabled, Taunted..., get 0).</li>
          <li>Each AI flag the trainer has runs one script over the moves that adds or takes points:
            <ul>
              <li><b>check bad move</b>: big penalties (−8 to −12) for moves that do nothing: a type immunity, an ability
                that absorbs or blocks it (Volt Absorb, Levitate, Wonder Guard, Soundproof...), sleep on a statused foe, a
                stat already maxed, Explosion when it would lose the battle...</li>
              <li><b>try to faint</b>: a move that KOs gets <b>+4</b> (+6 for Quick Attack; never for Explosion), whether or
                not the AI moves first. Otherwise every damaging move that isn't its strongest gets <b>−1</b>, and a 4×
                effective move gets +2 about 69% of the time.</li>
              <li><b>check viability</b>: move-by-move judgement (setup when healthy, recovery when low, paralysing a faster
                foe, Explosion when it's low...), much of it with random rolls.</li>
              <li><b>setup first turn</b>: on the battle's first turn, stat moves, screens, status and the like get +2
                about 69% of the time.</li>
              <li><b>risky</b>: sleep, Explosion, one-hit KO, high-crit moves, Counter, Belly Drum and a few others get +2
                half the time.</li>
              <li><b>double battle</b>: added in every double battle. It avoids hitting its partner (−30 for a damaging
                move on it), and marks Earthquake down unless the partner is Flying or has Levitate.</li>
            </ul>
          </li>
          <li>The highest score wins; ties are picked at random. In doubles each move is scored against each foe (and its
            partner); it takes the target whose best move scored highest (its partner only at 100 or more), ties at
            random. The panel shows the exact odds (or an estimate from thousands of simulated turns when there are too
            many combinations). <b>Move scores</b> shows each move's final score with its odds.</li>
        </ol>
        <p>Who uses what: about 775 of EK's 854 trainers have check bad move, try to faint and check viability. About 55
          early trainers (swimmers, tubers, youngsters...) only check bad moves. Winona, Matt and some grunts add risky.
          Wallace, the rivals Brendan and May and a few Cooltrainers and Rangers use setup first turn instead of check
          viability; Sidney has both; Wally has no try to faint. A handful have no flags and pick at random.</p>
        <h4>Bugs kept from the game</h4>
        <ul>
          <li>Its type checks never see "doesn't affect" on a Pokémon with two types when the other type also reacts to
            the move: Earthquake on Skarmory or Thunderbolt on Gligar doesn't read as an immunity, so check bad move
            doesn't mark it down. Levitate reads as neutral there (the separate Levitate check still catches it if it knows or
            guesses the ability).</li>
          <li>It doesn't know Soundproof blocks Hyper Voice.</li>
          <li>Moves whose power varies (Flail, Low Kick, Magnitude, Hidden Power...) never count as its strongest or as a
            KO, and its own damage sums leave out crits.</li>
          <li>A score pushed past 127 wraps around to 0. In practice scores never get that high.</li>
        </ul>
      </Section>

      <Section title="When the AI switches out">
        <p>Before picking a move, the AI checks whether to switch. It never switches if it's trapped (Mean Look, Block,
          wrap moves, Ingrain, your Shadow Tag, your Arena Trap even if it flies or levitates, Magnet Pull on a Steel type)
          or has no one left. Otherwise, in this order:</p>
        <ol>
          <li><b>Perish Song</b> about to end.</li>
          <li><b>Against Wonder Guard</b> (singles) with no super-effective move: each super-effective move in its party
            gets a 2 in 3 roll; the first success comes in.</li>
          <li><b>Absorb your move</b>: the last move of yours that landed on it was Fire, Water or Electric and a party
            member has Flash Fire, Water Absorb or Volt Absorb: 50% per such Pokémon. If it already has a
            super-effective move it only looks 1 time in 3.</li>
          <li><b>Asleep with Natural Cure</b> and at least half its HP: often.</li>
          <li>It <b>stays in</b> if it has a super-effective move (90% per move) or more than +3 in total stat boosts.</li>
          <li><b>Bad matchup</b>: a party member is immune to (50% per move) or resists (33% per move) the last move of
            yours that landed on it, and has a super-effective move on the Pokémon that used it.</li>
        </ol>
        <p>Vanilla Emerald has no HP or "all moves bad" checks: a Pokémon with nothing useful to do just stays in.</p>
      </Section>

      <Section title="Who comes in">
        <p>The AI picks the same way whether it is switching out or replacing one that fainted (the "If ... faints, next
          in" line in the AI panel), unless the reason for switching already named someone (Wonder Guard, absorb, bad
          matchup above). It does not look at HP and doesn't plan ahead. It judges against <b>one</b> of your Pokémon: the
          one across in singles; in doubles, one of your two at random.</p>
        <ol>
          <li><b>Weakest type first.</b> It finds the Pokémon whose types take the <b>most</b> damage from your Pokémon's
            types (a single type counts twice), and sends it in if it has a super-effective move on you. If not, it tries
            the next most vulnerable, and so on. Pokémon immune to your types are never picked here. This backwards
            ranking is the game's.</li>
          <li><b>Otherwise, move types.</b> It ranks every move of every candidate by how well the move's type hits your
            Pokémon, using the damage of the last move used in the battle as the base and STAB from the Pokémon
            <i>leaving</i>, not the one coming in. Status moves count by their type too. The best move's owner comes in
            (on a tie, the one earlier in the party). The game keeps this number in a single byte, so a big hit can wrap
            around and lose to a weaker one.</li>
          <li>If even that finds nobody, the first Pokémon left in party order.</li>
        </ol>
      </Section>

      <Section title="Items">
        <p>The AI can use Full Restores, Potions, status heals, X items and Guard Spec from the trainer's bag, but no EK
          trainer you fight carries any, so it never does. Held items work as usual.</p>
      </Section>

      <Section title="Where this comes from">
        <p className="muted">Damage, Speed and the AI are ported from Emerald Kaizo 1.1's source (the pokeemerald
          decompilation it is built on), with vanilla Emerald's bugs left in, so the calc does what the game does, not what
          it should do. The AI runs the game's own AI scripts. Known gaps: Substitute, accuracy, berries and King's Rock
          aren't modelled, and the damage boxes don't count Quick Claw.</p>
      </Section>
    </>
  );
}
