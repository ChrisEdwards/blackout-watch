// Every spoken line in Mission 01, shared by the game (subtitles, radio playback) and by
// scripts/audio/voices.mjs (which records them with ElevenLabs). Plain data: no three.js imports.
//
// LINES: id -> [speaker, subtitle text, performance direction (Eleven v4 audio tags, spoken text only)]
// BARKS: category -> texts; every hostile voice records every bark, so a squad never sounds cloned.
// Edit a line's text or direction and `node scripts/audio/voices.mjs record` re-records just that line.

// channel: radio = Wraith's earpiece (band-limited, squelch); self = Wraith's own voice;
// net = background chatter on the same net (quieter); enemyRadio = a hostile's radio, heard in 3D;
// world = a hostile shouting, heard in 3D.
export const SPEAKERS = {
  overwatch: { callsign: 'OVERWATCH', channel: 'radio' },
  // the MH-60M crew (role id kept as 'dustoff' so the cast file still matches)
  dustoff: { callsign: 'SHADOW 2-1', channel: 'radio', bed: 'rotor' },
  wraith: { callsign: 'WRAITH-ONE', channel: 'self' },
  saber: { callsign: 'SABER 2-2', channel: 'net' },
  hq: { callsign: 'HOSTILE NET', channel: 'enemyRadio' },
  merc1: { channel: 'world' }, merc2: { channel: 'world' }, merc3: { channel: 'world' }, merc4: { channel: 'world' }, merc5: { channel: 'world' },
};
export const MERCS = ['merc1', 'merc2', 'merc3', 'merc4', 'merc5'];

const OW = '[calm, clipped, professional radio voice]';
const OW_URGENT = '[urgent, focused, clipped radio voice]';
const PILOT = '[shouting over loud helicopter rotor noise]';

export const LINES = {
  // ---- insertion
  'ow.insert1': ['overwatch', 'Wraith-One, Overwatch. You are feet dry on the overlook. The comms relay is two hundred meters north at the forward outpost.', OW],
  'ow.clear': ['overwatch', 'The overlook is clear. Nearest sentries are a hundred meters out. Get your bearings.', OW],
  'ow.insert2': ['overwatch', 'Three ways in: the ridge trail east, the creek bed, or the old logging road west. Sentries are patrolling all three.', OW],
  'ow.insert3': ['overwatch', 'Optional: a fuel tanker at the western lumber mill is staging their reinforcement convoy. Blow it and the convoy stays home.', '[calm, matter-of-fact radio voice]'],
  'ow.insert4': ['overwatch', 'Once the relay is dark, Shadow two-one pulls you out from the southern helipad, up the ridge.', OW],
  'wr.insert': ['wraith', 'Wraith copies. Oscar Mike.', '[quiet, low, controlled]'],
  'ow.mill': ['overwatch', 'Eyes on the lumber mill. Fuel tanker is in the yard. Set a charge and get clear.', OW],
  'ow.outpost': ['overwatch', "You're on the outpost perimeter. The relay terminal is inside the wire. Plant the spike and we'll do the rest.", '[quiet, focused radio voice]'],
  'ow.spotted': ['overwatch', "Wraith, you've been made! Weapons free.", '[urgent, sharp]'],
  'wr.charge': ['wraith', 'Charge set. Moving.', '[quiet, breathless, hurried]'],
  'ow.charge': ['overwatch', 'Charge is hot. Eight seconds. Get some distance!', OW_URGENT],
  'ow.tanker': ['overwatch', 'Good burn, Wraith! Fuel cache is gone. Their reinforcement convoy is stalled at the mill. Grab what you need from the wreckage.', '[excited, satisfied, radio voice]'],
  // ---- hold
  'wr.spike': ['wraith', "Spike's in.", '[low, focused]'],
  'ow.hold1': ['overwatch', 'Spike is live. Upload in sixty seconds. They know you are there. Hold that terminal!', OW_URGENT],
  'ow.hold2': ['overwatch', 'Storm front is on top of you. Multiple contacts massing in the northwest and northeast tree lines!', OW_URGENT],
  'ow.convoy': ['overwatch', 'Vehicle inbound on the logging road from the west! Dismounts incoming!', '[urgent, raised voice]'],
  'ow.heavies': ['overwatch', "Heavy gunners in the tree line. They're armored. Go for the head.", OW_URGENT],
  'ow.upload50': ['overwatch', 'Upload at fifty percent. Keep them off that terminal.', OW],
  'ow.upload10': ['overwatch', 'Ten seconds! Almost there, Wraith!', '[urgent, excited]'],
  'ow.blocked1': ['overwatch', "They're on the terminal! Upload's stalled. Clear it!", '[urgent, raised voice]'],
  'ow.blocked2': ['overwatch', 'Upload interrupted! Get them off the relay!', '[urgent, raised voice]'],
  'ow.blocked3': ['overwatch', "He's pulling the spike! The upload is going backwards, Wraith!", '[urgent, alarmed, raised voice]'],
  'ow.away1': ['overwatch', "Wraith, you've left the terminal wide open. They'll walk right in and pull the spike!", OW_URGENT],
  'ow.away2': ['overwatch', 'Get back to that terminal! Nobody is holding the door!', OW_URGENT],
  // ---- extraction
  'ow.extract': ['overwatch', 'Upload complete. Relay is ours. Get to the southern helipad, one-fifty meters uphill. Ridge fog is rolling in thick.', '[relieved, then serious, radio voice]'],
  'ow.pursuit': ['overwatch', 'Pursuit team on your six, coming down from the tower road.', OW_URGENT],
  'ow.lz': ['overwatch', 'You are at the LZ. Pop green smoke to mark it for Shadow.', OW],
  'wr.smoke': ['wraith', 'Shadow, Wraith. Smoke is out. LZ is hot.', '[urgent, breathless]'],
  'df.smoke': ['dustoff', 'Wraith-One, Shadow two-one. I see green smoke. Twenty seconds out. Hold the perimeter!', PILOT],
  'df.ten': ['dustoff', 'Ten seconds! Coming in hot. Keep their heads down!', PILOT],
  'df.fire': ['dustoff', 'Taking fire from the tree line! Make it quick, Wraith!', '[urgent, shouting over loud helicopter rotor noise]'],
  'df.landed': ['dustoff', 'Wheels down! Get aboard, Wraith!', PILOT],
  'wr.board': ['wraith', "I'm on! Go, go!", '[shouting, breathless]'],
  'df.board': ['dustoff', 'Wraith-One aboard. Shadow two-one, wheels up. Nice work out there.', '[relieved, warm, shouting over helicopter rotor noise]'],
  'ow.complete': ['overwatch', 'Overwatch, all stations. Relay is dark, and the package is ours. Wraith-One, outstanding work. Overwatch out.', '[warm, proud, composed]'],
  // ---- reactive
  'ow.hurt1': ['overwatch', 'Wraith, your vitals are dropping. Get in cover and patch up.', '[concerned, urgent]'],
  'ow.hurt2': ['overwatch', "You're bleeding bad, Wraith. Use a med-pouch.", '[concerned]'],
  'ow.hurt3': ['overwatch', "Wraith, you're hit. Find cover!", '[concerned, urgent]'],
  'ow.kill1': ['overwatch', 'Tango down.', '[calm, approving]'],
  'ow.kill2': ['overwatch', 'Good kill.', '[calm, approving]'],
  'ow.kill3': ['overwatch', 'Hostile down.', '[calm]'],
  'ow.kill4': ['overwatch', "That's one less.", '[dry, approving]'],
  'ow.streak': ['overwatch', 'Nice shooting, Wraith.', '[impressed]'],
  // on death: one short line from this pool, never the same one twice running (src/game.js)
  'ow.kia.a': ['overwatch', 'Wraith? Wraith, respond.', '[concerned, tense, quiet]'],
  'ow.kia.b': ['overwatch', "I've lost Wraith's vitals.", '[shaken, quiet]'],
  'ow.kia.c': ['overwatch', 'Wraith-One is down.', '[heavy, somber]'],
  'ow.kia.d': ['overwatch', 'Wraith... damn it.', '[quiet, devastated]'],
  'ow.kia.e': ['overwatch', 'No signal from Wraith-One.', '[tense, flat]'],
  'ow.kia.f': ['overwatch', 'Wraith-One, come in... come in.', '[urgent, then fading]'],
  'wr.ack1': ['wraith', 'Wraith copies.', '[quiet, low]'],
  'wr.ack2': ['wraith', 'Solid copy.', '[quiet, low]'],
  'wr.frag': ['wraith', 'Frag out!', '[shouting]'],
  'wr.hurt1': ['wraith', 'Agh!', '[sharp pained grunt]'],
  'wr.hurt2': ['wraith', 'Argh!', '[pained grunt]'],
  'wr.hurt3': ['wraith', 'Ngh!', '[pained, through gritted teeth]'],
  'wr.hurt4': ['wraith', "Agh, I'm hit!", '[pained, breathless]'],
  // ---- background net chatter (quiet, ignorable)
  'net.a1': ['overwatch', 'Saber two-two, Overwatch. Say status.', OW],
  'net.a2': ['saber', 'Overwatch, Saber two-two. Holding at phase line Juniper. No contact.', '[calm, bored radio voice]'],
  'net.b1': ['saber', 'Overwatch, Saber two-two. Ridge road is washed out. Rerouting south.', '[calm radio voice]'],
  'net.b2': ['overwatch', 'Copy, two-two. Advise when set.', OW],
  'net.c1': ['overwatch', 'All stations, Overwatch. Weather cell moving up the valley. Expect lightning within the hour.', OW],
  'net.d1': ['saber', 'Saber two-two, set.', '[calm radio voice]'],
  'net.d2': ['overwatch', 'Roger, two-two. Hold there.', OW],
  'net.e1': ['overwatch', 'Shadow two-one, Overwatch. Stand by for extraction tasking.', OW],
  'net.e2': ['dustoff', 'Shadow two-one, standing by. Spun up and ready.', '[calm, confident radio voice]'],
  // ---- the hostiles' own net, heard from their radios
  'hq.alert': ['hq', 'All units, all units! Intruder at the relay. Converge on the outpost, now!', '[shouting, commanding]'],
  'hq.check1': ['hq', 'Patrol, radio check. Patrol, respond.', '[stern, suspicious]'],
  'hq.check2': ['hq', 'Sentry, check in... Sentry, do you copy?', '[tense, suspicious]'],
  'hq.mill': ['hq', 'Mill team, report! Mill team, respond!', '[alarmed, shouting]'],
  'hq.convoy': ['hq', 'Convoy is rolling. Dismounts, prepare to deploy.', '[commanding]'],
  'hq.lz': ['hq', "They're heading for the helipad! Cut them off!", '[furious, shouting]'],

  // ---- Mission 02 "Dead Water" (src/levels/drysea). Not recorded yet: they play as subtitles until they are.
  'k.brief1': ['overwatch', 'Karasu Basin, Wraith. This was an inland sea until somebody upstream stole the rivers. The Meridian Star has been aground here for forty years.', OW],
  'k.brief2': ['overwatch', "The data you pulled out of the Cascades leads here. Their whole network runs from her bridge. Go in through the break in the hull, or walk up the sand and take the deck.", OW],
  'k.brief3': ['overwatch', 'Three ways across: the trawlers to the west, the old shipping channel, or the dunes to the east. The channel keeps your head down.', OW],
  'k.brief4': ['overwatch', "Optional: a dust radar in the eastern dunes. While it's turning, they'll see Shadow two-one coming. Blow it.", '[calm, matter-of-fact radio voice]'],
  'k.brief5': ['overwatch', "And that is not a mountain range. That's a sandstorm, and it's coming your way. Be aboard before it gets here.", '[dry, then serious, radio voice]'],
  'wr.k.insert': ['wraith', 'Copy. Walking on water.', '[quiet, dry]'],
  'k.front': ['overwatch', "The front is picking up speed, Wraith. You're going to lose the sun.", OW],
  'k.radarNear': ['overwatch', "That's the radar truck. Put a charge on the cabin and get clear.", OW],
  'k.radarDown': ['overwatch', "Radar's dark! They're blind up there, and so is their gun truck. Take what you need and get moving.", '[excited, satisfied, radio voice]'],
  'k.shipNear': ['overwatch', "There she is. The break is right in front of you. There's a drift on the south side, all the way up to the deck.", '[quiet, focused radio voice]'],
  'k.aboard': ['overwatch', "You're aboard. The engine room has the only stairwell to the bridge. Work your way aft.", '[quiet, focused radio voice]'],
  'k.servers': ['wraith', "Hold three's full of servers. They've got a data center in a shipwreck.", '[whispering, incredulous]'],
  'k.bridge': ['overwatch', 'The bridge is above you. Look north when you get there.', '[quiet, uneasy radio voice]'],
  'k.hold1': ['overwatch', 'Copying. Sixty seconds. The storm is going to hit before it finishes. Stay on that bridge!', OW_URGENT],
  'k.hold2': ['overwatch', 'Movement below you. They are coming up the stairwell!', OW_URGENT],
  'k.wing': ['overwatch', "They've blown the starboard wing door! Outside stair, on your right!", '[urgent, raised voice]'],
  'k.adeck': ['overwatch', "They're through on A deck! More on the stairs!", '[urgent, raised voice]'],
  'ow.heaviesK': ['overwatch', "Heavy on the stairs. He's armored. Go for the head.", OW_URGENT],
  'k.scuttle1': ['overwatch', "Copy complete! Wraith, they've armed scuttling charges. They're sinking a ship with no water!", '[alarmed, urgent radio voice]'],
  'k.scuttle2': ['overwatch', 'The stairwell is burning. Out the wing door, down to the deck, and off down the sand. Seventy seconds!', OW_URGENT],
  'k.light1': ['saber', "Overwatch, Saber two-two. We're in the lighthouse. Give us a second... come on, old girl...", '[straining, breathless radio voice]'],
  'k.light2': ['saber', "There she goes! Wraith, look south. That's us.", '[exhilarated, laughing radio voice]'],
  'k.thirty': ['overwatch', 'Thirty seconds! Get off that ship!', '[urgent, shouting]'],
  'k.ten': ['overwatch', 'Ten seconds! Go! Go! Go!', '[shouting]'],
  'k.blown': ['overwatch', "Meridian Star is gone. I've lost you on every sensor I have. Follow the light, Wraith.", '[shaken, then steady, radio voice]'],
  'k.buoys': ['saber', 'We found the harbor board. Channel buoys coming on. Red on one side, green on the other, straight home.', '[warm, confident radio voice]'],
  'k.pursuit': ['overwatch', 'Survivors off the ship, behind you. They can see that light too.', OW_URGENT],
  'k.lz': ['overwatch', "You're on the salt pan. Pop smoke. Shadow will find it.", OW],
  'k.dfFar': ['dustoff', "Wraith, Shadow two-one! Their radar's still up, I have to come in low and slow. Thirty-five seconds! Hold on!", PILOT],
  'k.technical': ['overwatch', 'Headlights to the west! Gun truck, coming in fast!', '[urgent, raised voice]'],
  'k.complete': ['overwatch', "Overwatch, all stations. We have the whole network: routes, money, names. Wraith-One, welcome back to dry land.", '[warm, proud, composed]'],
  'k.netA1': ['overwatch', 'Saber two-two, Overwatch. Say status.', OW], 'k.netA2': ['saber', "Overwatch, two-two. We're at the lighthouse. Lamp's older than I am. Might be something in it.", '[amused, calm radio voice]'],
  'k.netB1': ['dustoff', 'Overwatch, Shadow two-one. That wall is higher than my ceiling. If I come, I come through it.', '[calm, wry radio voice]'], 'k.netB2': ['overwatch', 'Understood, two-one. Stand by.', OW],
  'k.netC1': ['saber', 'Two-two. There are fishing boats out there with the nets still on the drum. They just walked away.', '[quiet, sobered radio voice]'], 'k.netC2': ['overwatch', 'Copy, two-two. Keep the channel clear.', OW],
  'k.hqAlert': ['hq', 'Intruder on the bridge! Everyone, up top, now! Take the ship back!', '[shouting, commanding]'],
  'k.hqRadar': ['hq', 'Radar site, report! Radar site! Why are we blind?', '[alarmed, shouting]'],
  'k.hqLight': ['hq', 'Somebody has lit the lighthouse. Follow it. That is where they are going!', '[furious, shouting]'],
};

// spoken subtitle text -> what the voice should say
export const SPOKEN = [[/\bLZ\b/g, 'L-Z'], [/Wraith-One/g, 'Wraith One']];

// hostile callouts. Ordered loosely from "lower stakes" to "combat".
export const BARKS = {
  suspicious: ['[suspicious, hushed] Hold up... you hear that?', '[quietly, suspicious] Something is moving out there.', '[calling out, suspicious] Who is there?', '[tense, hushed] I heard something.'],
  clear: ['[relaxed, muttering] Nothing. Probably a deer.', '[sighs] All clear. Back to it.', '[muttering] Jumping at shadows.'],
  contact: ['[shouting] Contact! Contact!', '[shouting] There! In the trees!', '[shouting] Shooter, front!', '[shouting] Eyes on! Engaging!'],
  search: ['[shouting] Where did they go?', '[shouting] Spread out! Find them!', '[shouting] Lost visual!'],
  frag: ['[shouting] Frag out!', '[shouting] Grenade! Heads down!'],
  smoke: ['[shouting] Popping smoke!', '[shouting] Smoke out! Move!'],
  dodge: ['[panicked shout] Grenade! Move, move!', '[panicked shout] Get clear!'],
  suppressed: ['[shouting] Taking fire!', '[shouting, panicked] I am pinned down!', '[shouting] Covering fire!'],
  flank: ['[shouting] Moving left!', '[shouting] Flanking!', '[shouting] Go around! Go around!'],
  mandown: ['[shouting] Man down!', '[shouting] We lost one!', '[shouting, angry] I have got one down!'],
  push: ['[shouting] Push the terminal!', '[shouting] Move up! Move up!', '[shouting] Take back the relay!'],
  reload: ['[shouting] Reloading!', '[shouting] Changing mag!', '[shouting] Cover me, reloading!'],
  hit: ["[pained shout] Agh! I'm hit!", '[pained grunt] Argh!', '[pained] Ugh! Damn it!'],
  death: ['[dying groan] Ugh...', '[short pained gasp] Hngh—', '[choking, pained] Aagh...'],
};
// barks the speech-to-text check skips (non-verbal)
export const NONVERBAL = new Set(['hit', 'death']);
export const barkId = (voice, cat, i) => `${voice}.${cat}.${i}`;
export const stripTags = (s) => s.replace(/\[[^\]]*\]\s*/g, '').trim();
