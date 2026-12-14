// Rename the spawn `manage bot add --spawn` creates ("Spawn1") to `${room}0`.
// This bot looks cities up as Game.spawns[roomName + "0"].
//
// Run it from the xxscreeps install directory, after `manage bot add --spawn`:
//   node /path/to/screeps/scripts/xxscreeps/rename-spawn.mjs W8N3
//
// XXSCREEPS_HOME defaults to the current directory.

import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const home = process.env.XXSCREEPS_HOME ?? process.cwd();
const dist = path.join(home, 'node_modules/xxscreeps/dist');
const load = (rel) => import(pathToFileURL(path.join(dist, rel)).href);

const roomName = process.argv[2];
const nextName = process.argv[3] ?? `${roomName}0`;
if (!roomName) {
	console.error('Usage: node rename-spawn.mjs <room> [spawnName]');
	process.exit(2);
}

await load('config/mods.js');
const { Database, Shard } = await load('engine/db/index.js');
const { config } = await load('config/index.js');

await using db = await Database.connect();
await using shard = await Shard.connect(db, config.shards[0].name);
const time = Number(await shard.data.get('time'));

const room = await shard.loadRoom(roomName, time);
const spawns = [...room['#objects']].filter(obj => obj.constructor?.name === 'StructureSpawn');
if (spawns.length !== 1) {
	throw new Error(`${roomName} has ${spawns.length} spawns`);
}
const before = spawns[0].name;
spawns[0].name = nextName;
// Room state is double-buffered. Write the rename into the current slot and the next one.
await shard.saveRoom(roomName, time, room);
await shard.saveRoom(roomName, time + 1, room);
await Promise.all([db.save(), shard.save()]);

const check = await shard.loadRoom(roomName, time);
const renamed = [...check['#objects']].find(obj => obj.constructor?.name === 'StructureSpawn');
console.log(`${before} -> ${renamed.name} at ${renamed.pos.x},${renamed.pos.y} in ${roomName}`);
