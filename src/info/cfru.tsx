// Pokémon Unbound's and Radical Red's rules and AI, for the "How it works" panel: what src/games/unbound (engine, rules,
// AI) does. Both run on Complete Fire Red Upgrade and share that port; Radical Red's differences are called out with `rr`.
import { Section } from "./Section.tsx";

export function UnboundInfo() {
  return <CfruInfo rr={false} />;
}

export function RadicalRedInfo() {
  return <CfruInfo rr />;
}

function CfruInfo({ rr }: { rr: boolean }) {
  const name = rr ? "Radical Red" : "Unbound";
  return (
    <>
      <Rules rr={rr} name={name} />
      <Knowledge rr={rr} name={name} />
      <MovePick rr={rr} name={name} />
      <Switching rr={rr} />
      <WhoComesIn rr={rr} />
      <Source rr={rr} />
    </>
  );
}

type Props = { rr: boolean; name: string };

function Rules({ rr, name }: Props) {
  return (
    <Section title={`${name}'s rules in the calc`}>
      <ul>
        <li><b>crit x%</b> next to a move: the chance it crits. Click it to count that move as a critical hit everywhere.
          The base chance is 1 in 24 (4.2%), then 12.5%, 50% and 100% with more crit stages. A crit does ×1.5.</li>
        {rr ? (
          <li><b>Normal / Hardcore</b> (next to the trainer): each mode has its own boss teams. On Normal, bosses carry
            the EVs of their spreads; on Hardcore they have none (Hardcore always runs with Minimal Grinding, which gives
            trainers no EVs). <b>EVs on / off</b> counts EVs on both sides or neither.</li>
        ) : (
          <li><b>Difficult / Expert / Insane</b> (next to the trainer): each has its own boss teams, taken from the
            trainer documents. Bosses carry EVs on all three (fewer of them on Difficult); regular trainers have none
            and are the same on every difficulty. The difficulty also changes the AI (see below). <b>EVs on / off</b>{" "}
            counts EVs on both sides or neither.</li>
        )}
        <li><b>Draining moves</b> (Drain Punch, Giga Drain...) show "heals x%" of the user's max HP next to their damage.
          {rr
            ? " Most heal half the HP taken off; Draining Kiss and Oblivion Wing heal 3/4."
            : " A bug in the game makes every draining move heal 3/4 of the HP taken off, not half."}{" "}
          Big Root: ×1.3; Liquid Ooze: "loses". <b>Leech Seed / Ingrain / Aqua Ring</b> count in end-of-turn HP
          (Big Root boosts them too).</li>
        <li><b>Recoil, Life Orb, Shell Bell</b> show next to each move's damage. Recoil is 1/4, 1/3 or 1/2 of the HP
          actually taken off, depending on the move; Rock Head and Magic Guard stop it{rr ? ", and so does Bad Company" : ""}.{" "}
          {rr ? "Mind Blown and Steel Beam" : "Mind Blown, Steel Beam and Chloroblast"} cost half the user's max HP
          (rounded up) even if they miss, unless it has Magic Guard. Struggle costs 1/4 of max HP whatever the ability. <b>Life Orb</b> costs 1/10 of
          max HP; <b>Shell Bell</b> heals 1/8 of the damage dealt (nothing at full HP). Sheer Force turns off Life Orb and
          Shell Bell on the moves it boosts.</li>
        <li><b>Multi-hit moves</b> show their damage for all the hits. Pin Missile, Icicle Spear and the other 2–5 hit
          moves get a <b>×2–5</b> picker: left at ×2–5 it uses the game's odds (2 and 3 hits 1/3 each, 4 and 5 hits 1/6
          each); pick ×2…×5 to count that many. Skill Link always hits 5 times. Moves that always hit twice show ×2.{" "}
          <b>Triple Kick / Triple Axel</b> get ×1–×3 (default ×3): {rr
            ? "both hit with power 20, 40 and 60"
            : "Triple Kick hits with power 10, 20 and 30, Triple Axel 20, 40 and 60"}; each hit after the first checks
          accuracy again and a miss ends the move, unless the user has Skill Link. Loaded Dice isn't modelled.</li>
        <li><b>Side effects</b> show as small chips after the damage: status, <b>flinch</b> and stat changes (<b>▼</b>{" "}
          red, <b>▲</b> green; outlined on the user's own stats). The small number is the % chance; no number means it
          always happens. The game's roll makes each effect one point likelier than listed, so 10% shows as 11%. Serene Grace doubles the
          chance. On the moves it boosts, Sheer Force removes the extra effects, the user's own stat changes included; the target's
          Shield Dust stops status, flinch and one-stage stat drops.{rr ? " Covert Cloak isn't modelled." : ""}</li>
        {rr && (
          <li><b>Frozen</b> means <b>frostbite</b> in Radical Red: the Pokémon still moves, its special moves do half damage,
            and it loses 1/16 of its max HP each turn. Freeze chips read "frostbite". <b>Hail</b> is the only snowy
            weather (Snowscape sets it): 1/16 chip damage to non-Ice types, no Defense boost.</li>
        )}
        <li><b>2 foes / all 3 / random</b> on a move (doubles only): it hits both foes, both foes and your partner, or a
          random foe. Moves that hit more than one target do ×0.75 while two or more targets are standing.</li>
        <li><b>Mega Evolve</b> switches to the Mega form as usual. <b>Z-Moves and Max Moves</b> aren't modelled: they aren't in the move
          lists, their damage counts as 0 (in the AI's estimates too), and no one Dynamaxes.{rr
            ? " Some Hardcore bosses hold Z-Crystals; the AI may still plan a Z-Move, so its odds for those Pokémon are off."
            : ""}</li>
        {rr && (
          <li>Radical Red's new and reworked abilities, items and moves (Bone Zone, Mountaineer, ORAORAORAORA, Earth Eater,
            Mind's Eye...) follow the rr-calc damage calculator.</li>
        )}
      </ul>
    </Section>
  );
}

function Knowledge({ rr, name }: Props) {
  const top = rr ? "Hardcore" : "Insane";
  return (
    <Section title="What the AI knows">
      <p>{name}'s AI reads your Pokémon's real moves, ability and item, whether you've shown them or not, so there's no
        "ability seen" switch. It also guesses your move each turn: it scores your moves the way its smartest trainers
        would, and if none of them looks worthwhile it expects you to switch. Most of its choices hang on that guess.</p>
      <ul>
        <li><b>Its first turn out</b>: everyone on the field has just come in. That changes Fake Out, setup and Protect
          choices{rr ? "" : ", and when it uses X items"}. Untick it for later turns.</li>
        <li><b>Item seen</b>: {rr
          ? "doesn't change anything in Radical Red: the AI always knows your item."
          : `only matters for a resist berry. Below ${top}, the AI leaves a resist berry out of its damage guesses until it has seen it; on ${top} it always knows.`}</li>
        <li><b>Moves it has seen you use</b>: only a few checks look at these (whether you've shown Wide Guard,
          Brick Break or Defog against its screens, Powder, Ion Deluge).</li>
        <li><b>Last move it used</b>: the last move your Pokémon used. It matters for Encore, Disable, Spite, Mimic and the
          like, and when two of your moves look equally good to the AI, it guesses you'll use the one that last hit it
          (in doubles, pick which of its Pokémon it hit).</li>
        <li><b>AI flags</b> (under the AI panel) say which scoring passes this trainer uses.{rr
          ? " In Radical Red every trainer gets all three, whatever the list says (see below)."
          : ""}</li>
      </ul>
    </Section>
  );
}

function MovePick({ rr }: Props) {
  return (
    <Section title="How the AI picks a move">
      <ol>
        <li>Every move it can use starts at <b>100</b> (a move it can't use, out of PP, disabled or locked out, at 0).</li>
        <li>Then up to three passes add or take points, one per AI flag:
          <ul>
            <li><b>check bad move</b>: penalties for moves that would fail or do nothing. Most are <b>−10</b>{" "}
              (status on a foe that can't get it, healing at full HP, a weather that's already up...); <b>−15</b> for an
              attack the target is immune to, <b>−20</b> for one its ability absorbs. Moves banned by Gravity drop to 0.
              In doubles every penalty counts double.{rr
                ? " Radical Red adds its own: a Ground move into a foe in the air can't be picked at all, and moves into Armor Tail, Good as Gold, Purifying Salt and the like are marked down."
                : " A trainer with only this flag goes for the kill on half the turns (one roll for the whole turn): +7 for a move that KOs, +2 for its strongest."}</li>
            <li><b>semi smart</b> (trainers without check good move): the full judgement below for common effects
              (status, setup, recovery, Protect...), and the attack bonuses for damaging moves.</li>
            <li><b>check good move</b>: move-by-move judgement, shaped by the role it gives each Pokémon from its moveset
              (sweeper, setup sweeper, staller, Baton Passer, cleric, screener, phazer, hazard setter...). For attacks
              in singles: <b>+9</b> for a move that KOs before you can act; <b>+3 to +9</b> (by role) for a slower KO;{" "}
              <b>+9</b> for its strongest move if it goes first and your guessed move would KO it; otherwise <b>+2</b>{" "}
              for its strongest move (more for roles that would rather do something else, when that move KOs).
              It won't rush a KO on a foe it expects to switch.</li>
          </ul>
        </li>
        <li><b>Doubles</b>: each move is scored against each foe (and against its partner, which it only targets with
          more than 100 points), and attacks get a bonus for how likely they are to KO with help from the partner. The
          faster of its two Pokémon picks first and the other sees that choice (no doubling up on the same status, no
          finishing a foe its partner already KOs). Among equal targets it prefers the move that KOs more, then the foe
          that can KO it (a Mega first), then the most damage, depending on the trainer.</li>
        <li>The highest score wins; ties are picked at random. Some steps roll random numbers too, so the panel shows the
          exact odds (or an estimate from thousands of simulated turns when there are too many combinations).</li>
        {rr ? (
          <li><b>Radical Red</b>: every trainer battle uses check bad move, semi smart and check good move together, so
            route trainers think like bosses. Many single rules differ from Unbound's (setup, Protect, charging moves,
            the frostbite thaw bonus...), following rr-calc's reading of the game.</li>
        ) : (
          <li><b>Difficulty</b>: on Difficult each trainer uses its own flags (bosses mostly all three, regular trainers
            only check bad move). On Expert and Insane every trainer without check good move gets semi smart too.</li>
        )}
      </ol>
      <p className="muted small">One quirk kept from the game: a score above 127 wraps around to negative and loses,
        unless that move is in the first slot, where it wins. It takes a lot of bonuses to get there.</p>
    </Section>
  );
}

function Switching({ rr }: { rr: boolean }) {
  return (
    <Section title="When the AI switches out">
      <p>Before picking a move, the AI checks whether to switch. It never switches if it's trapped or has no one left.
        {rr ? " In Radical Red it also skips every check on a random quarter of its turns." : ""} Otherwise, in this order
        (the first that fires wins):</p>
      <ol>
        <li><b>Absorb your move</b>: you're expected to use a Fire, Water, Electric or Grass attack{rr
          ? " (or Ground, against Earth Eater)" : ""} and a party member's ability takes it (Flash Fire, Water Absorb, Volt
          Absorb, Sap Sipper...). Not when it can KO you first, or is boosted and safe; only half the time when your
          Pokémon isn't an attacker; and a Pokémon that already came in this way is held back 1 time in 4.</li>
        <li><b>Pass on a Wish</b> to a party member below half HP.</li>
        <li><b>Perish Song</b> about to end.</li>
        <li><b>Against Wonder Guard</b> (singles) with no way to hurt it: brings in a Pokémon with a super-effective move.</li>
        <li><b>Only bad moves left</b>: switches to a Pokémon that is faster, walls you or resists all your moves, if your
          guessed move won't hurt it too much.</li>
        <li><b>Natural Cure</b> (asleep{rr ? "" : " or frozen"}, or another status at half HP or more) or <b>Regenerator</b> (half HP or less, and
          your guessed move would KO it).</li>
        <li><b>Yawn</b> about to put it to sleep, or <b>asleep</b> (half the time, less if boosted), unless it can play
          through it (Sleep Talk, Early Bird, Shed Skin...).</li>
        <li><b>Leech Seed</b> (1 time in 4), <b>Curse</b>, <b>Nightmare</b> or heavy bad poison, when someone better can
          come in.</li>
        <li><b>About to die</b> (singles, smart trainers): your guessed move KOs it before it moves, it has more than 20%
          HP, and a party member is immune to that move, walls you, or is faster and KOs you, and takes the hit fine.{rr
            ? " Phoenix Down stays in." : ""}</li>
        <li><b>Attack, Sp. Atk or accuracy at −3 or lower</b> (attackers whose moves all depend on that stat): switches to
          a Pokémon that walls you, resists all your moves or is faster.</li>
        <li><b>Save a sweeper for later</b> (singles, smart trainers{rr ? "" : ", Expert and Insane"}): an attacker that
          can't KO you this turn may switch out, to come back later, to a Pokémon that is faster and KOs you or that
          resists all your moves. Always when you'd KO it; otherwise when the newcomer can KO you, or on a random roll.</li>
      </ol>
      <p>If it decides to switch but has a U-turn or Volt Switch that works well here, it uses that instead.
        Kept from the game: its checks for dodging a Fly / Dig or a locked-in Outrage never actually make it switch.</p>
      {rr ? (
        <p><b>Trainer items</b>: Radical Red's trainers never use items.</p>
      ) : (
        <p><b>Trainer items</b> (Potions, Full Restores, status cures, X items): used on Difficult and Expert, never on
          Insane, where the bag is off for both sides, and not in two-trainer battles. A Potion-type item goes in as soon
          as it wouldn't overheal; a Full Restore or Max Potion below half HP when healing is a good idea (below 1/4 for
          trainers with only check bad move); status cures when the status hurts it; X items only on a Pokémon's first
          turn out. It keeps later items for when it's down to fewer Pokémon. The calc assumes it still has all its
          items.</p>
      )}
    </Section>
  );
}

function WhoComesIn({ rr }: { rr: boolean }) {
  return (
    <Section title="Who comes in">
      <p>The AI ranks its Pokémon the same way whether it's switching out or replacing one that fainted (the "If ...
        faints, next in" line in the AI panel). Some switch reasons above name the Pokémon themselves (the one that
        absorbs your move, the one with a super-effective move on Wonder Guard...); otherwise the best-ranked one comes in.</p>
      <h4>The ranking</h4>
      <p>Each candidate is scored against each of your Pokémon on the field (both of them in doubles), counting the
        entry hazards it would take coming in:</p>
      <ul>
        <li><b>+14</b> if it's at least as fast.</li>
        <li><b>+31</b> if it can KO, and <b>+8</b> more if that KO is a priority move (which also counts as faster),
          Pursuit or Fell Stinger, or it has Moxie or a trapping ability. Otherwise <b>+2</b> if it can take half your
          remaining HP.</li>
        <li>Against your moves: <b>−39</b> if one of them KOs it and it's slower; <b>−15</b> if it's faster but can't
          KO you; <b>−1</b> if it takes a 2HKO (or would be KO'd but is faster and KOs first); <b>+17</b> if nothing you have even 3HKOs it; <b>+2</b> if its Defense
          and Sp. Defense beat your attacking stats. Only smart trainers in singles (or against your last Pokémon) run
          these damage numbers; the others go by type matchups.</li>
      </ul>
      <p>The highest total wins; on a tie it prefers one that doesn't faint to you, else flips a coin. Asleep{rr
        ? "" : " or frozen"} Pokémon, and ones the hazards would KO, aren't considered. One exception: unless its best
        pick resists all your moves or is faster and KOs you, the first Pokémon that can clear the hazards on its side
        (Rapid Spin, Defog) without being KO'd comes in instead, or a grounded Poison type to soak up Toxic Spikes.</p>
      <p>If nobody can be ranked it takes the last Pokémon it looked at, then the first one left in party order. In a
        two-trainer battle each trainer only picks from its own Pokémon.</p>
    </Section>
  );
}

function Source({ rr }: { rr: boolean }) {
  return (
    <Section title="Where this comes from">
      <p className="muted">{rr
        ? "Radical Red (4.1) runs on Complete Fire Red Upgrade, the same engine as Unbound, so the calc uses the same port of CFRU's damage, Speed and AI, with Radical Red's changes taken from rr-calc (its data, its damage rules and its reading of the game's AI). Where rr-calc doesn't say, CFRU's own behaviour is kept."
        : "Damage, Speed and the AI are ported from the source of Complete Fire Red Upgrade, the engine Unbound (2.1.1.1) runs on, with Unbound's own settings switched on, oddities included, so the calc does what the game does, not what it should do. Trainer teams come from the community trainer documents. The game's own trainer AI flags aren't public, so they're a best guess, and so is how Difficult, Expert and Insane map onto the engine's difficulty levels."}</p>
      <p className="muted">Not modelled: Z-Moves, Max Moves and Dynamax, Illusion, Substitute, Roost's lost Flying type,
        Fusion Flare / Bolt, Round and Pledge combinations, binding damage and Nightmare at the end of the turn
        {rr ? "" : ", and Unbound's special battle modes"}.{rr
          ? " Radical Red's newest additions are only partly in: Protosynthesis, Quark Drive, Booster Energy, Supreme Overlord, Zero to Hero, Toxic Debris, Electromorphosis, the Ogerpon masks, Loaded Dice and Covert Cloak do nothing, and Last Respects, Rage Fist, Temper Flare and Fickle Beam always hit with their listed power."
          : ""} Mega Evolution is counted: the AI expects any Pokémon holding its Mega Stone, yours included, to Mega
        Evolve, and judges it as the Mega.</p>
    </Section>
  );
}
