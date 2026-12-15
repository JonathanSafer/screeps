import u = require("../lib/utils")
import template = require("../config/template")
import { cN } from "../lib/creepNames"
import settings = require("../config/settings")
import types = require("../config/types")
import { planLayout, planRoom } from "../lib/stamps"
import { getCutTiles, rectAround } from "../lib/minCut"
import baseArea = require("../lib/baseArea")
import { cU } from "../lib/creepUtils"

function plannedBuilding(plan, x, y){
    const buildings = plan.buildings
    if(!buildings) return null
    for(const type in buildings){
        if(type == "road") continue
        for(const tile of buildings[type]){
            if(tile.x == x && tile.y == y) return type
        }
    }
    return null
}

function buildingReady(room: Room, x, y, type){
    const pos = new RoomPosition(x, y, room.name)
    if(_.find(pos.lookFor(LOOK_STRUCTURES), s => s.structureType == type)) return true
    return !!_.find(pos.lookFor(LOOK_CONSTRUCTION_SITES), s => s.structureType == type)
}

// The two tiles inside a room edge cannot hold a wall, and a protected tile
// next to them is connected to the exit. Keep the cut inside that band.
const CUT_INSET = 4

function insetRect(rect){
    const x1 = Math.max(rect.x1, CUT_INSET)
    const y1 = Math.max(rect.y1, CUT_INSET)
    const x2 = Math.min(rect.x2, 49 - CUT_INSET)
    const y2 = Math.min(rect.y2, 49 - CUT_INSET)
    if(x2 - x1 < 2 || y2 - y1 < 2) return null
    return { x1, y1, x2, y2 }
}

function enclosedExtra(pos){
    const rect = rectAround(pos.x, pos.y, 1)
    if(rect.x1 < CUT_INSET || rect.y1 < CUT_INSET || rect.x2 > 49 - CUT_INSET || rect.y2 > 49 - CUT_INSET) return null
    return rect
}

function travelGates(roomName: string, origin, goals, tiles){
    if(!origin || !goals.length || !tiles.length) return ""
    const terrain = Game.map.getRoomTerrain(roomName)
    const cut = new Uint8Array(2500)
    for(const tile of tiles) cut[tile.x * 50 + tile.y] = 1
    const goal = new Uint8Array(2500)
    for(const pos of goals){
        if(pos.x < 1 || pos.y < 1 || pos.x > 48 || pos.y > 48) continue
        goal[pos.x * 50 + pos.y] = 1
    }
    const prev = new Int16Array(2500)
    prev.fill(-1)
    const start = origin.x * 50 + origin.y
    const queue = [start]
    prev[start] = start
    let found = -1
    let read = 0
    while(read < queue.length){
        const index = queue[read++]
        if(goal[index] && index !== start){
            found = index
            break
        }
        const x = Math.floor(index / 50)
        const y = index % 50
        for(let dx = -1; dx <= 1; dx++){
            for(let dy = -1; dy <= 1; dy++){
                if(!dx && !dy) continue
                const nx = x + dx
                const ny = y + dy
                if(nx < 1 || ny < 1 || nx > 48 || ny > 48) continue
                if(terrain.get(nx, ny) & TERRAIN_MASK_WALL) continue
                if(dx && dy && ((terrain.get(x + dx, y) & TERRAIN_MASK_WALL) || (terrain.get(x, y + dy) & TERRAIN_MASK_WALL))) continue
                const next = nx * 50 + ny
                if(prev[next] !== -1) continue
                prev[next] = index
                queue.push(next)
            }
        }
    }
    if(found < 0) return ""
    const gates = []
    let cur = found
    while(cur !== start){
        if(cut[cur]) gates.push(cur)
        cur = prev[cur]
    }
    return gates.join(",")
}

const p = {
    judgeNextRoom: function(){
        if(!Cache.roomData) return true
        const roomData = Cache.roomData
        const nextRoom = _.find(Object.keys(roomData), roomName => roomData[roomName].ctrlP && !roomData[roomName].s)
        if(nextRoom){
            p.scoreRoom(nextRoom)
            return false
        }
        p.expand()
        return true
    },

    scoreRoom: function(roomName: string){
        const roomData = Cache.roomData[roomName]
        if (Object.keys(roomData.src).length < 2){
            roomData.s = -1
            return
        }
        const sources = Object.values(roomData.src).map(pos => u.unpackPos(pos, roomName))
        const controllerPos = u.unpackPos(roomData.ctrlP, roomName)
        const terrain = Game.map.getRoomTerrain(roomName)
        const layout = planLayout((x, y) => p.isOpen(terrain, x, y), sources, controllerPos)
        if(!layout){
            roomData.s = -1
            return
        }
        const centerX = layout.anchor.x + template.centerOffset.x
        const centerY = layout.anchor.y + template.centerOffset.y
        let sourceDistance = 0
        for(const source of sources){
            sourceDistance += Math.max(Math.abs(source.x - centerX), Math.abs(source.y - centerY))
        }
        const controllerDistance = Math.max(Math.abs(controllerPos.x - centerX), Math.abs(controllerPos.y - centerY))
        const controllerScore = controllerDistance < 12 ? 5 : Math.max(25 - controllerDistance, 0)
        const sourceScore = Math.max((70 - sourceDistance)/5, 0)
        const mineralScore = roomData.min == RESOURCE_CATALYST ? 5 : 0
        roomData.s = controllerScore + sourceScore + mineralScore
        roomData.c = centerX * 50 + centerY
        roomData.stamp = layout.mode === "stamps" ? 1 : 0
    },

    isOpen: function(terrain: RoomTerrain, x: number, y: number){
        if(x <= 0 || y <= 0 || x >= 49 || y >= 49) return false
        return !(terrain.get(x, y) & TERRAIN_MASK_WALL)
    },

    myUsername: function(){
        for(const name in Game.spawns){
            const spawn = Game.spawns[name]
            if(spawn && spawn.owner && spawn.owner.username) return spawn.owner.username
        }
        for(const name in Game.rooms){
            const controller = Game.rooms[name].controller
            if(controller && controller.my && controller.owner && controller.owner.username) return controller.owner.username
        }
        return ""
    },

    makeStampPlan: function(room: Room){
        const terrain = Game.map.getRoomTerrain(room.name)
        const sources = room.find(FIND_SOURCES)
        if(sources.length < 2 || !room.controller) return null
        const mineral = room.find(FIND_MINERALS)[0]
        const named = Game.spawns[room.name + "0"]
        const live = named || room.find(FIND_MY_SPAWNS)[0]
        const layout = planRoom(terrain, room.controller.pos, sources.map(source => source.pos), mineral ? mineral.pos : null, live ? live.pos : undefined)
        if(!layout) return null
        return {
            v: 2,
            x: layout.anchor.x,
            y: layout.anchor.y,
            buildings: layout.buildings,
            upgrade: layout.upgrade,
        }
    },

    narrowBySourcePos: function(candidates: _.Dictionary<CandidateData>, roomData, roomName){
        //TODO sources should be map from src
        const sources = [u.unpackPos(Object.values(roomData.src)[0], roomName), u.unpackPos(Object.values(roomData.src)[1], roomName)]
        for(const pos of Object.keys(candidates)){
            const intPos = parseInt(pos)
            const realPos = new RoomPosition(Math.floor(intPos/50), intPos%50, roomName)
            candidates[pos].sourceDistance = PathFinder.search(realPos, {pos: sources[0], range: 1}, {plainCost: 1, swampCost: 1}).cost +
                PathFinder.search(realPos, {pos: sources[1], range: 1}, {plainCost: 1, swampCost: 1}).cost
        }
        const bestSourceDist = _.min(candidates, "sourceDistance").sourceDistance
        for(const pos of Object.keys(candidates)){
            if(candidates[pos].sourceDistance > bestSourceDist)
                delete candidates[pos]
        }
    },

    narrowByControllerPos: function(candidates: _.Dictionary<CandidateData>, roomData, roomName, levelNeeded){
        const controllerPos = u.unpackPos(roomData.ctrlP, roomName)
        for(const pos of Object.keys(candidates)){
            const intPos = parseInt(pos)
            candidates[pos].controllerDistance = PathFinder.search(new RoomPosition(Math.floor(intPos/50), intPos%50, roomName), {pos: controllerPos, range: 1}, {plainCost: 1, swampCost: 1}).cost
        }
        const topCandidates = _.filter(candidates, pos => pos.controllerDistance >= levelNeeded + template.wallDistance)
        if(topCandidates.length){
            for(const pos of Object.keys(candidates)){
                if(!topCandidates.includes(candidates[pos]))
                    delete candidates[pos]
            }
        }
        const bestControllerDist = _.min(candidates, "controllerDistance").controllerDistance
        for(const pos of Object.keys(candidates)){
            if(candidates[pos].controllerDistance > bestControllerDist)
                delete candidates[pos]
        }
    },

    spreadWall: function(x, y, wallMap, level){
        const maxX = Math.min(x + 1, 49)
        const minX = Math.max(x - 1, 0)
        const maxY = Math.min(y + 1, 49)
        const minY = Math.max(y - 1, 0)
        for(let i = minX; i <= maxX; i++){
            for(let j = minY; j <= maxY; j++){
                if(wallMap.get(i, j) > level){
                    wallMap.set(i, j, level + 1)
                }
            }
        }
    },

    isNearExit: function(x ,y, exits){
        const distance = 2 + template.wallDistance
        if((x > distance && x < 49 - distance) && (y > distance && y < 49 - distance)){
            return false
        }
        for(const exit of exits){
            if(exit.inRangeTo(x,y, distance)){
                return true
            }
        }
        return false
    },

    expand: function(){
        if(Game.cpu.bucket != 10000 || Memory.flags["claim"] || !PServ) return
        const myCities = u.getMyCities()
        if(Game.gcl.level == myCities.length || Game.gcl.level > myCities.length + 1) return
        const candidates = _.reject(Object.keys(Cache.roomData), roomName => !Cache.roomData[roomName].s 
            || Cache.roomData[roomName].s == -1 
            || Cache.roomData[roomName].rcl 
            || Cache.roomData[roomName].sct < Game.time + CREEP_LIFE_TIME 
            || (Cache.roomData[roomName].cB && Cache.roomData[roomName].cB > Game.time)
            || (Cache.roomData[roomName].sMC && Cache.roomData[roomName].sMC > Game.time + CREEP_LIFE_TIME))
        if(!candidates.length) return
        //Log.info("attempting expansion")
        const expoRooms = _.sortBy(candidates, roomName => Cache.roomData[roomName].s).reverse()
        let expoRoomName = null
        for(const candidate of expoRooms){
            if(expoRoomName) break
            for(const room of myCities){
                const controllerPos = u.unpackPos(Cache.roomData[candidate].ctrlP, candidate)
                const result = PathFinder.search(room.controller.pos, {pos: controllerPos, range: 1}, {
                    plainCost: 1, swampCost: 1, maxOps: 10000, roomCallback: (roomName) => {
                        if(!Cache.roomData[roomName] || (Cache.roomData[roomName].rcl && CONTROLLER_STRUCTURES[STRUCTURE_TOWER][Cache.roomData[roomName].rcl] && !Memory.settings.allies.includes(Cache.roomData[roomName].own)))
                            return false
                    }
                })
                if(!result.incomplete && result.path.length < CREEP_CLAIM_LIFE_TIME){
                    expoRoomName = controllerPos.roomName
                    break
                }
            }
        }
        if(!expoRoomName){
            if (DEBUG) Log.debug("No valid rooms in range for expansion")
            return
        }
        const expoRoom = Cache.roomData[expoRoomName]
        u.placeFlag("claim", new RoomPosition(25, 25, expoRoomName))
        u.placeFlag("plan", new RoomPosition(Math.floor(expoRoom.c/50) - template.centerOffset.x, expoRoom.c%50 - template.centerOffset.y, expoRoomName))
    },

    searchForRemote: function(cities){
        let remote = null
        if (DEBUG) Log.debug("Searching for new remotes")
        if(!Memory.remotes) Memory.remotes = {}
        for(const city of cities){
            const spawn = Game.spawns[city.memory.city]
            if(spawn && cU.homeUnmined(spawn)) continue
            const result = p.findBestRemote(city)
            if(result && (!remote || result.score < remote.score))
                remote = result
        }//result object will have roomName, score, and homeName
        if(remote){
            p.addRemote(remote.roomName, remote.homeName)
            Log.info(`Remote ${remote.roomName} added to ${remote.homeName}`)
        } else {
            if (DEBUG) Log.debug("No valid remotes found")
        }
    },

    addRemote: function(roomName, homeName){
        const memory = Memory.spawns[homeName + "0"]
        if(!memory) return
        if(!memory.sources) memory.sources = {}
        const roomInfo = Cache.roomData[roomName]
        if(!roomInfo || !roomInfo.src) return
        Memory.remotes[roomName] = 1
        for(const sourceId in roomInfo.src){
            memory.sources[sourceId] = u.unpackPos(roomInfo.src[sourceId], roomName)
        }
    },

    findBestRemote: function(city) {
        let remote = null
        const spawn = Game.spawns[city.name + "0"]
        if(!spawn) return null
        const memory = spawn.memory
        const spawnFreeTime = memory.spawnAvailability
        if(spawnFreeTime < settings.spawnFreeTime) return null
        let distance = 1
        const roomCoords = u.roomNameToPos(city.name)
        while(!remote){
            if(distance > 2) break
            const min = 0 - distance
            const max = distance + 1
            for(let i = min; i < max; i++){
                for(let j = min; j < max; j++){
                    if(j != min && j != max - 1 && i != min && i != max - 1)
                        continue
                    const roomPos = [roomCoords[0] + i, roomCoords[1] + j]
                    const roomName = u.roomPosToName(roomPos)
                    const score = p.scoreRemoteRoom(roomName, spawn)
                    //lower score is better
                    if(score > 0 && (!remote || score < remote.score))
                        remote = {roomName: roomName, homeName: city.name, score: score}
                }
            }
            if(remote) break
            distance++
        }
        //make sure we can afford this remote in terms of spawn time and that it is profitable
        if(remote){
            const resourcesNeeded = p.calcSpawnTimeNeeded(remote.roomName, spawn)
            const spawnTimeNeeded = resourcesNeeded.time
            const profitMargin = resourcesNeeded.profit
            if (DEBUG) Log.debug(() => `Remote ${remote.roomName}: profit: ${profitMargin}, spawn time: ${spawnTimeNeeded}, e/spawn: ${profitMargin/spawnTimeNeeded}`)
            if(spawnFreeTime - spawnTimeNeeded < settings.spawnFreeTime || profitMargin < 3)
                return null
        }
        return remote
    },

    reassessRemote: function(roomName, spawn){
        const roomInfo = Cache.roomData[roomName]
        if(!roomInfo) 
            return -1
        if(roomInfo.rcl || (roomInfo.sT && roomInfo.sT > Game.time))
            return 100000 //very high number bc this remote should've been dropped anyway
        let totalDistance = 0
        for(const source in roomInfo.src){
            const sourcePos = u.unpackPos(roomInfo.src[source], roomName)
            const result = PathFinder.search(spawn.pos, {pos: sourcePos, range: 1}, {
                plainCost: 1,
                swampCost: 1,
                maxOps: 20000,
                roomCallback: function(rN){
                    const safe = Memory.remotes[rN] 
                        || (Cache.roomData[rN] && Cache.roomData[rN].own == settings.username)
                        || u.isHighway(rN)
                        || rN == roomName
                    if(!safe) return false
                }
            })
            if(result.incomplete) return 100000
            totalDistance += result.cost
        }
        return totalDistance/Object.keys(roomInfo.src).length
    },

    scoreRemoteRoom: function(roomName, spawn){
        const roomInfo = Cache.roomData[roomName]
        if(roomInfo && roomInfo.d >= 4){
            // if room doesn't have an invader core reduce defcon level
            if (!roomInfo.sME || roomInfo.sME < Game.time) {
                if (Math.random() < 0.5)
                    Cache.roomData[roomName].d = 3
            }
        }
        if(!roomInfo 
            || roomInfo.rcl 
            || !roomInfo.src 
            || !Object.keys(roomInfo.src).length 
            || Memory.remotes[roomName] 
            || (spawn.room.energyCapacityAvailable < 2300 && !roomInfo.ctrlP)
            || roomInfo.res && Memory.settings.allies.includes(roomInfo.res) && settings.username != roomInfo.res
            || roomInfo.sT && roomInfo.sT > Game.time
            || roomInfo.d >= 4) 
            return -1
        let totalDistance = 0
        for(const source in roomInfo.src){
            const sourcePos = u.unpackPos(roomInfo.src[source], roomName)
            const sourceDistance = u.getRemoteSourceDistance(spawn.pos, sourcePos)
            if(sourceDistance == -1) return -1
            totalDistance += sourceDistance
        }
        return totalDistance/Object.keys(roomInfo.src).length
    },

    dropRemote: function(cities){
        let remote = null
        Log.info("CPU too high, dropping least profitable remote...")
        if(!Memory.remotes) Memory.remotes = {}
        for(const city of cities){
            const result = p.findWorstRemote(city)
            if(result && (!remote || result.score > remote.score))
                remote = result
        }//result object will have roomName, score, and homeName
        if(remote){
            p.removeRemote(remote.roomName, remote.homeName)
            Log.info(`Remote ${remote.roomName} removed from ${remote.homeName}`)
        } else {
            if (DEBUG) Log.debug("No remotes to remove")
        }
    },

    removeRemote: function(roomName, room){
        delete Memory.remotes[roomName]
        const memory = Memory.spawns[room + "0"]
        for(const sourceId in memory.sources){
            if(memory.sources[sourceId].roomName == roomName)
                delete memory.sources[sourceId]
        }
    },

    findWorstRemote: function(room){
        let remote = null
        const spawn = Game.spawns[room.name + "0"]
        if(!spawn) return null
        const remotes = Object.keys(_.countBy(spawn.memory.sources, s => s.roomName))
        for(const roomName of remotes){
            if(roomName == room.name)
                continue
            const score = p.reassessRemote(roomName, spawn)
            if(score > 0 && (!remote || score > remote.score))
                remote = {roomName: roomName, homeName: room.name, score: score}
        }
        return remote
    },

    calcSpawnTimeNeeded: function(roomName, spawn){
        //return 3 for invalid (no room can handle 3 spawns worth of spawn time)
        //reserver = 2 body parts every lifetime - distance from controller to spawn
        let totalTime = 0 //spawn time cost per tick
        let totalCost = 0 //cost per tick
        const roomInfo = Cache.roomData[roomName]
        if(roomInfo.ctrlP){
            const controllerPos = u.unpackPos(roomInfo.ctrlP, roomName)
            const path = PathFinder.search(spawn.pos, {pos: controllerPos, range: 1}, {
                plainCost: 1,
                swampCost: 1,
                maxOps: 10000
            })
            if(path.incomplete) return {profit: 0, time: 3}
            totalTime += (2 * CREEP_SPAWN_TIME)/ (CREEP_CLAIM_LIFE_TIME - path.cost)
            totalCost += types.cost([MOVE, CLAIM])/ (CREEP_CLAIM_LIFE_TIME - path.cost)
        }

        const minerBody = types.getRecipe(cN.REMOTE_MINER_NAME, spawn.room.energyCapacityAvailable, spawn.room, 0, roomName)
        const minerCost = types.cost(minerBody)
        const minerSize = minerBody.length   
        const runnerBody = types.getRecipe(cN.RUNNER_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const runnerCost = types.cost(runnerBody)
        const runnerSize = runnerBody.length
        const energyCarried = types.store(runnerBody)
        const harasserBody = types.getRecipe(cN.HARASSER_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const harasserCost = types.cost(harasserBody)
        const harasserSize = harasserBody.length
        const quadBody = types.getRecipe(cN.QUAD_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const quadCost = types.cost(quadBody) * 4
        const quadSize = quadBody.length * 4
        const roadUpkeep = ROAD_DECAY_AMOUNT/ROAD_DECAY_TIME * REPAIR_COST
        const sourceEnergy = roomInfo.ctrlP ? SOURCE_ENERGY_CAPACITY : SOURCE_ENERGY_KEEPER_CAPACITY
        const sKGuardBody = types.getRecipe(cN.SK_GUARD_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const sKGuardCost = types.cost(sKGuardBody)
        const sKGuardSize = sKGuardBody.length

        totalTime += harasserSize * CREEP_SPAWN_TIME/CREEP_LIFE_TIME
        totalCost += harasserCost/CREEP_LIFE_TIME

        if(u.isSKRoom(roomName)){
            if (spawn.room.controller.level < 7) {
                totalTime += quadSize * CREEP_SPAWN_TIME/(CREEP_LIFE_TIME - quadSize)//subtracting quad size to account for prespawn
                totalCost += quadCost/(CREEP_LIFE_TIME - quadSize)
            } else {
                // increase time by sKGuard spawn time factoring in 300 ticks of buffer to get to the room
                totalTime += sKGuardSize * CREEP_SPAWN_TIME/(CREEP_LIFE_TIME - sKGuardSize - 300)
                totalCost += sKGuardCost/(CREEP_LIFE_TIME - 300)
            }
        }

        let energyProduced = 0
        let localCost = 0
        const containerCost = CONTAINER_DECAY/CONTAINER_DECAY_TIME * REPAIR_COST

        for(const source in roomInfo.src){
            const sourcePos = u.unpackPos(roomInfo.src[source], roomName)
            const result = PathFinder.search(spawn.pos, {pos: sourcePos, range: 1}, {
                plainCost: 1,
                swampCost: 1,
                maxOps: 10000
            })
            if(result.incomplete) return {profit: 0, time: 3}

            // this is how much energy is mined from the source in the time that a runner can move to the source and back
            energyProduced += 2 * result.cost * sourceEnergy/ENERGY_REGEN_TIME 
            totalTime += (minerSize * CREEP_SPAWN_TIME)/ (CREEP_LIFE_TIME - result.cost)
            totalCost += (minerCost/ (CREEP_LIFE_TIME - result.cost)) + (roadUpkeep * result.cost)
            localCost += containerCost + (roadUpkeep * result.cost)
        }

        const runnersNeeded = (energyProduced - localCost) / energyCarried
        totalTime += (runnersNeeded * runnerSize * CREEP_SPAWN_TIME/CREEP_LIFE_TIME)
        totalCost += (runnersNeeded * runnerCost/CREEP_LIFE_TIME)

        const revenue = sourceEnergy * Object.keys(roomInfo.src).length/ENERGY_REGEN_TIME
        const profit = revenue - totalCost
        return {profit: profit, time: totalTime}
    },

    buildConstructionSites: function() {
        const noobMode = Object.keys(Game.rooms).length < 5 || Game.gcl.level < 2 // We've seen less than 5 rooms
        for(const roomName of Object.keys(Game.rooms)){
            const room = Game.rooms[roomName]
            if(!room.controller || !room.controller.my){
                continue
            }
            const planFlag = Memory.flags.plan
            const flagHere = planFlag && planFlag.roomName == roomName && room.controller.owner
                && room.controller.owner.username == p.myUsername()
            const noSpawnYet = !Game.spawns[roomName + "0"] && room.find(FIND_MY_SPAWNS).length == 0
            if(room.memory.plan && room.memory.plan.fail){
                if(flagHere) delete Memory.flags.plan
            } else if(flagHere || (!room.memory.plan && (noSpawnYet || Game.spawns[roomName + "0"]))){
                if(Game.cpu.bucket < settings.bucket.colony){
                    if(!room.memory.plan) continue
                } else if(!room.memory.plan || flagHere){
                    const plan = p.makeStampPlan(room)
                    if(!plan){
                        if(!room.memory.plan) room.memory.plan = { v: 2, fail: 1 }
                        if(flagHere) delete Memory.flags.plan
                    } else {
                        room.memory.plan = plan
                        if(flagHere){
                            delete Memory.flags.plan
                            p.clearAllStructures(room)
                        }
                    }
                }
            }
            if (room.memory.plan && room.memory.plan.v === 2) {
                if(!room.memory.plan.buildings) continue
                const firstSpawn = room.memory.plan.buildings && room.memory.plan.buildings.spawn && room.memory.plan.buildings.spawn[0]
                if(firstSpawn && !Game.spawns[roomName + "0"] && room.find(FIND_MY_SPAWNS).length == 0){
                    p.buildConstructionSite(room, STRUCTURE_SPAWN, firstSpawn, roomName + "0")
                }
                p.buildStamp(room)
                continue
            }
            if (room.memory.plan) {
                const plan = room.memory.plan
                let spawnCount = 0
                _.forEach(template.buildings, function(locations, structureType) {
                    locations.pos.forEach(location => {
                        const pos = {"x": plan.x + location.x - template.offset.x, 
                            "y": plan.y + location.y - template.offset.y}
                        const name = roomName + spawnCount
                        spawnCount = structureType == STRUCTURE_SPAWN ? spawnCount + 1 : spawnCount
                        if (Game.cpu.getUsed() + 20 > Game.cpu.tickLimit) {
                            return
                        }
                        if(!noobMode || room.energyCapacityAvailable >= 800 || structureType != STRUCTURE_ROAD){
                            p.buildConstructionSite(room, structureType, pos, name)
                        }
                    })
                })
                if(room.controller.level >= 2)
                    p.buildControllerLink(room, room.controller.level)
                if(!noobMode || room.energyCapacityAvailable >= 800){//rcl3 with extensions done
                    p.buildRoads(room, plan)
                }
                if (room.controller.level >= 4 && room.storage && p.fortify(room)) {
                    p.buildWalls(room, plan)
                }
                if (room.controller.level >= 6) {
                    p.buildExtractor(room)
                    p.buildSourceLinks(room)
                }
            }
        }
    },

    buildConstructionSite: function(room: Room, structureType, pos: Position, name?: string) {
        if(!room)
            return

        const roomInfo = u.getsetd(Cache.roomData, room.name, {})
        if(Game.time != roomInfo.pTick){
            roomInfo.pTick = Game.time
            roomInfo.cSites = room.find(FIND_MY_CONSTRUCTION_SITES).length
        }

        if(roomInfo.cSites > 3)
            return

        if([STRUCTURE_FACTORY, STRUCTURE_POWER_SPAWN, STRUCTURE_NUKER].includes(structureType) && PServ)
            return
        if(structureType == STRUCTURE_LAB) {
            if (room.controller.level < 7 && Game.gcl.level < 4)
                return
            if (!room.storage || room.storage.store[RESOURCE_ENERGY] < 160000)
                return
        }
        if(structureType == STRUCTURE_TOWER && room.controller.safeMode > 5000)
            return
        if(room.controller && room.controller.level < 5 && structureType == STRUCTURE_EXTENSION && (p.besideSpawn(room, pos) || p.liveSpawnNearby(room, pos)))
            return
        if(room.controller && room.controller.level < 5 && structureType == STRUCTURE_ROAD && p.looseSpawnNearby(room, pos))
            return

        const look = room.lookAt(pos.x, pos.y)
        if(structureType == STRUCTURE_TERMINAL && room.controller.level < 5 && room.controller.level > 1 && !room.storage){
            structureType = STRUCTURE_CONTAINER
        } else if(structureType == STRUCTURE_TERMINAL){
            const containerObj = _.find(look, object => object.type == LOOK_STRUCTURES && object[LOOK_STRUCTURES].structureType == STRUCTURE_CONTAINER)
            if(containerObj){
                containerObj[LOOK_STRUCTURES].destroy()
            }
        }
        const terrain = _.find(look, item => item.type == LOOK_TERRAIN)
        if (terrain && (terrain[LOOK_TERRAIN] == "wall" && structureType == STRUCTURE_ROAD) || _.find(look, item => item.type == LOOK_STRUCTURES && item[LOOK_STRUCTURES].structureType == structureType))
            return

        if(room.createConstructionSite(pos.x, pos.y, structureType, name) == 0)
            roomInfo.cSites++
    },

    besideSpawn: function(room: Room, pos){
        const plan = room.memory.plan
        if(!plan) return false
        const spawns = plan.buildings && plan.buildings.spawn
        if(spawns){
            for(const spawn of spawns){
                if(Math.max(Math.abs(spawn.x - pos.x), Math.abs(spawn.y - pos.y)) <= 1) return true
            }
            return false
        }
        for(const location of template.buildings.spawn.pos){
            const x = plan.x + location.x - template.offset.x
            const y = plan.y + location.y - template.offset.y
            if(Math.max(Math.abs(x - pos.x), Math.abs(y - pos.y)) <= 1) return true
        }
        return false
    },

    liveSpawnNearby: function(room: Room, pos){
        for(const name in Game.spawns){
            const spawn = Game.spawns[name]
            if(!spawn || !spawn.pos || spawn.pos.roomName != room.name) continue
            if(Math.max(Math.abs(spawn.pos.x - pos.x), Math.abs(spawn.pos.y - pos.y)) <= 1) return true
        }
        return false
    },

    looseSpawnNearby: function(room: Room, pos){
        const plan = room.memory.plan
        const planned = {}
        const spawns = plan && plan.buildings && plan.buildings.spawn
        if(spawns){
            for(const spawn of spawns) planned[spawn.x * 50 + spawn.y] = 1
        }
        for(const name in Game.spawns){
            const spawn = Game.spawns[name]
            if(!spawn || !spawn.pos || spawn.pos.roomName != room.name) continue
            if(planned[spawn.pos.x * 50 + spawn.pos.y]) continue
            if(Math.max(Math.abs(spawn.pos.x - pos.x), Math.abs(spawn.pos.y - pos.y)) <= 1) return true
        }
        return false
    },

    buildExtractor: function(room) {
        const minerals = room.find(FIND_MINERALS) as Mineral[]
        if (minerals.length) {
            const mineralPos = minerals[0].pos
            if (!mineralPos.lookFor(LOOK_STRUCTURES).length) {
                p.buildConstructionSite(room, STRUCTURE_EXTRACTOR, mineralPos)
            }
        }
    },

    buildStamp: function(room: Room){
        const plan = room.memory.plan
        const noobMode = Object.keys(Game.rooms).length < 5 || Game.gcl.level < 2
        let spawnCount = 0
        for(const structureType of Object.keys(plan.buildings)){
            for(const pos of plan.buildings[structureType]){
                const name = room.name + spawnCount
                spawnCount = structureType == STRUCTURE_SPAWN ? spawnCount + 1 : spawnCount
                if(Game.cpu.getUsed() + 20 > Game.cpu.tickLimit) return
                if(!noobMode || room.energyCapacityAvailable >= 800 || structureType != STRUCTURE_ROAD){
                    p.buildConstructionSite(room, structureType, pos, name)
                }
            }
        }
        if(room.controller.level >= 2) p.buildControllerLink(room, room.controller.level)
        if(!noobMode || room.energyCapacityAvailable >= 800) p.buildRoads(room, plan)
        if(p.wantCut(room)) p.ensureCut(room, plan)
        if(room.controller.level >= 6){
            p.buildExtractor(room)
            p.buildSourceLinks(room)
        }
    },

    fortify: function(room: Room){
        return room.controller.level >= 6 && !!room.storage && room.storage.store[RESOURCE_ENERGY] >= settings.energy.repair
    },

    wantCut: function(room: Room){
        if(room.storage) return true
        if(!p.firstRoom(room)) return false
        const left = room.controller && room.controller.safeMode
        return !!left && left < settings.earlyWallSafeMode
    },

    firstRoom: function(room: Room){
        const level = room.controller.level
        const progress = room.controller.progress
        for(const other of u.getMyCities()){
            if(other.name == room.name || !other.controller) continue
            if(other.controller.level > level) return false
            if(other.controller.level == level && other.controller.progress > progress) return false
        }
        return true
    },

    ensureCut: function(room: Room, plan){
        if(!p.wantCut(room)) return
        if(plan.cut || plan.cutFail){
            if(plan.cut) p.buildStoredCut(room, plan)
            return
        }
        if(Game.cpu.bucket < settings.bucket.colony) return
        const buildings = plan.buildings
        const sources = room.find(FIND_SOURCES)
        const chosen = p.chooseCut(room.name, buildings, room.controller.pos, sources.map(source => source.pos))
        if(!chosen){
            plan.cutFail = 1
            return
        }
        plan.cut = chosen.tiles.map(tile => tile.x * 50 + tile.y).join(",")
        if(chosen.ramps.length) plan.ramps = chosen.ramps.map(tile => tile.x * 50 + tile.y).join(",")
        const origin = (buildings.storage && buildings.storage[0]) || (buildings.spawn && buildings.spawn[0])
        const terrain = Game.map.getRoomTerrain(room.name)
        const gates = []
        const spotsAround = (x, y, range) => {
            const spots = []
            for(let dx = -range; dx <= range; dx++){
                for(let dy = -range; dy <= range; dy++){
                    if(!dx && !dy) continue
                    const nx = x + dx
                    const ny = y + dy
                    if(nx < 1 || ny < 1 || nx > 48 || ny > 48) continue
                    if(terrain.get(nx, ny) & TERRAIN_MASK_WALL) continue
                    spots.push({ x: nx, y: ny })
                }
            }
            return spots
        }
        for(const source of sources){
            const packed = travelGates(room.name, origin, spotsAround(source.pos.x, source.pos.y, 1), chosen.tiles)
            if(packed) gates.push(packed)
        }
        const controllerGates = travelGates(room.name, origin, spotsAround(room.controller.pos.x, room.controller.pos.y, 3), chosen.tiles)
        if(controllerGates) gates.push(controllerGates)
        if(gates.length) plan.gates = gates.join(",")
        p.buildStoredCut(room, plan)
    },

    structureBounds: function(buildings){
        let minX = 48
        let minY = 48
        let maxX = 1
        let maxY = 1
        const structures = []
        for(const type of Object.keys(buildings)){
            if(type === STRUCTURE_ROAD) continue
            for(const pos of buildings[type]){
                minX = Math.min(minX, pos.x)
                minY = Math.min(minY, pos.y)
                maxX = Math.max(maxX, pos.x)
                maxY = Math.max(maxY, pos.y)
                structures.push(pos)
            }
        }
        return { minX, minY, maxX, maxY, structures }
    },

    baseRect: function(bounds, extra){
        const pad = Math.ceil(Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 2) + extra
        return rectAround((bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, pad)
    },

    outsideOf: function(roomName, tiles){
        const cut = new Uint8Array(2500)
        for(const tile of tiles) cut[tile.x * 50 + tile.y] = 1
        const terrain = Game.map.getRoomTerrain(roomName)
        const outside = new Uint8Array(2500)
        const queue = []
        for(let i = 0; i < 50; i++){
            queue.push(i, 49 * 50 + i, i * 50, i * 50 + 49)
        }
        let read = 0
        while(read < queue.length){
            const index = queue[read++]
            if(outside[index] || cut[index]) continue
            const x = Math.floor(index / 50)
            const y = index % 50
            if(terrain.get(x, y) & TERRAIN_MASK_WALL) continue
            outside[index] = 1
            for(let dx = -1; dx <= 1; dx++){
                for(let dy = -1; dy <= 1; dy++){
                    if(!dx && !dy) continue
                    const nx = x + dx
                    const ny = y + dy
                    if(nx < 0 || ny < 0 || nx > 49 || ny > 49) continue
                    queue.push(nx * 50 + ny)
                }
            }
        }
        return outside
    },

    exposedStructures: function(structures, outside){
        const ramps = []
        for(const pos of structures){
            let exposed = false
            for(let dx = -3; dx <= 3 && !exposed; dx++){
                for(let dy = -3; dy <= 3; dy++){
                    if(Math.max(Math.abs(dx), Math.abs(dy)) > 3) continue
                    const x = pos.x + dx
                    const y = pos.y + dy
                    if(x < 0 || y < 0 || x > 49 || y > 49) continue
                    if(outside[x * 50 + y]){
                        exposed = true
                        break
                    }
                }
            }
            if(exposed) ramps.push(pos)
        }
        return ramps
    },

    chooseCut: function(roomName, buildings, controller, sources){
        const bounds = p.structureBounds(buildings)
        const extras = []
        const controllerRect = enclosedExtra(controller)
        if(controllerRect) extras.push(controllerRect)
        for(const source of sources){
            const rect = enclosedExtra(source)
            if(rect) extras.push(rect)
        }
        const total = bounds.structures.length
        const wideRect = insetRect(p.baseRect(bounds, 3))
        const wide = wideRect ? getCutTiles(roomName, [wideRect].concat(extras)) : []
        if(wide.length && wide.length <= 100){
            const exposed = p.exposedStructures(bounds.structures, p.outsideOf(roomName, wide))
            if(exposed.length <= 12 && exposed.length * 2 < total) return { tiles: wide, ramps: exposed, fallback: false }
        }
        const tightRect = insetRect(p.baseRect(bounds, 1))
        const tiles = tightRect ? getCutTiles(roomName, [tightRect].concat(extras)) : []
        if(!tiles.length) return null
        const ramps = p.exposedStructures(bounds.structures, p.outsideOf(roomName, tiles))
        if(ramps.length * 2 >= total) return null
        return { tiles, ramps, fallback: true }
    },

    buildStoredCut: function(room: Room, plan){
        const terrain = new Room.Terrain(room.name)
        const roads = {}
        if(plan.buildings.road){
            for(const road of plan.buildings.road) roads[road.x * 50 + road.y] = 1
        }
        const gates = {}
        if(plan.gates){
            for(const packed of plan.gates.split(",")) if(packed) gates[parseInt(packed)] = 1
        }
        for(const packed of plan.cut.split(",")){
            const index = parseInt(packed)
            const x = Math.floor(index / 50)
            const y = index % 50
            if(terrain.get(x, y) === TERRAIN_MASK_WALL) continue
            const pos = new RoomPosition(x, y, room.name)
            const structures = pos.lookFor(LOOK_STRUCTURES)
            let blocked = false
            for(const structure of structures){
                if(structure.structureType === STRUCTURE_WALL || structure.structureType === STRUCTURE_RAMPART){
                    blocked = true
                    break
                }
            }
            if(blocked) continue
            const planned = plannedBuilding(plan, x, y)
            if(planned && !buildingReady(room, x, y, planned)) continue
            const rampart = !!planned || structures.length || roads[index] || gates[index] || pos.getRangeTo(room.controller) <= 3
            p.buildConstructionSite(room, rampart ? STRUCTURE_RAMPART : STRUCTURE_WALL, pos)
        }
        if(!plan.ramps) return
        for(const packed of plan.ramps.split(",")){
            const index = parseInt(packed)
            const x = Math.floor(index / 50)
            const y = index % 50
            const planned = plannedBuilding(plan, x, y)
            if(planned && !buildingReady(room, x, y, planned)) continue
            p.buildConstructionSite(room, STRUCTURE_RAMPART, new RoomPosition(x, y, room.name))
        }
    },

    buildWalls: function(room: Room, plan){
        //first identify all locations to be walled, if there is a road there,
        //place a rampart instead. if there is a terrain wall don't make anything
        const startX = plan.x - template.wallDistance 
        const startY = plan.y - template.wallDistance
        const wallSpots = []
        for(let i = startX; i < startX + template.dimensions.x + (template.wallDistance * 2); i++){
            if(i > 0 && i < 49){
                if(startY > 0 && startY < 49){
                    wallSpots.push(new RoomPosition(i, startY, room.name))
                }
                if(startY + template.dimensions.y + (template.wallDistance * 2) - 1 > 0 && startY + template.dimensions.y + (template.wallDistance * 2) - 1 < 49){
                    wallSpots.push(new RoomPosition(i, startY + template.dimensions.y + (template.wallDistance * 2) - 1, room.name))
                }
            }
        }
        for(let i = startY; i < startY + template.dimensions.y + (template.wallDistance * 2); i++){
            if(i > 0 && i < 49){
                if(startX > 0 && startX < 49){
                    wallSpots.push(new RoomPosition(startX, i, room.name))
                }
                if(startX + template.dimensions.x + (template.wallDistance * 2) - 1 > 0 && startX + template.dimensions.x + (template.wallDistance * 2) - 1 < 49){
                    wallSpots.push(new RoomPosition(startX + template.dimensions.x + (template.wallDistance * 2) - 1, i, room.name))
                }
            }  
        }
        const terrain = new Room.Terrain(room.name)

        const costs = new PathFinder.CostMatrix()
        _.forEach(wallSpots, function(wallSpot) {//CM of just walls
            costs.set(wallSpot.x, wallSpot.y, 0xff)
        })
        room.wallCosts = costs

        for(let i = 0; i < wallSpots.length; i++){//build stuff
            if(terrain.get(wallSpots[i].x, wallSpots[i].y) === TERRAIN_MASK_WALL){
                continue
            }
            const structures = room.lookForAt(LOOK_STRUCTURES, wallSpots[i])
            let wall = false
            for(let j = 0; j < structures.length; j++){
                if(structures[j].structureType === STRUCTURE_WALL || structures[j].structureType === STRUCTURE_RAMPART){
                    wall = true
                    break
                }
            }
            if(wall){
                continue
            }
            //if we make it here, no wall or rampart has been placed on this spot
            //first we will check to see if we even need a barrier
            //then, if we do need one, it'll be a ramp if structures.length, else it'll be a wall

            //check by attempting to path to all exits
            let wallNeeded = false
            const roomExits = Object.keys(Game.map.describeExits(room.name))
            const origin = new RoomPosition(wallSpots[i].x, wallSpots[i].y, room.name)
            const searchSettings: PathFinderOpts = {
                plainCost: 1,
                swampCost: 1,
                maxOps: 1000,
                maxRooms: 1,
                roomCallback: function(roomName: string) {
                    return Game.rooms[roomName].wallCosts
                }
            }
            for(const exitDirection of roomExits){
                const exits = room.find(parseInt(exitDirection) as FindConstant) as Array<RoomPosition>
                const path = PathFinder.search(origin, exits, searchSettings)
                //if path is complete, we need a wall
                if(!path.incomplete){
                    wallNeeded = true
                    break
                }
            }
            const interiorPos = new RoomPosition(plan.x, plan.y, room.name)
            const spawnPath = PathFinder.search(origin, {pos: interiorPos, range: 1}, searchSettings)
            if(!wallNeeded || spawnPath.incomplete){
                continue
            }

            //now we need a wall
            if(structures.length || wallSpots[i].getRangeTo(room.controller) == 3){//rampart
                p.buildConstructionSite(room, STRUCTURE_RAMPART, wallSpots[i])
                room.visual.circle(wallSpots[i], {fill: "transparent", radius: 0.25, stroke: "green"})
            } else {//wall
                p.buildConstructionSite(room, STRUCTURE_WALL, wallSpots[i])
                room.visual.circle(wallSpots[i], {fill: "transparent", radius: 0.25, stroke: "blue"})
            }
        }
    },

    buildStorageLink: function(room: Room){
        const storage = room.storage
        if(!storage) return
        if(_.find(storage.pos.findInRange(FIND_STRUCTURES, 2), s => s.structureType == STRUCTURE_LINK)) return
        if(_.find(storage.pos.findInRange(FIND_MY_CONSTRUCTION_SITES, 2), s => s.structureType == STRUCTURE_LINK)) return
        const planned = room.memory.plan && room.memory.plan.buildings && room.memory.plan.buildings.link
        if(planned){
            for(const spot of planned){
                if(Math.max(Math.abs(spot.x - storage.pos.x), Math.abs(spot.y - storage.pos.y)) <= 2){
                    p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(spot.x, spot.y, room.name))
                    return
                }
            }
        }
        const terrain = Game.map.getRoomTerrain(room.name)
        for(let dx = -1; dx <= 1; dx++){
            for(let dy = -1; dy <= 1; dy++){
                if(!dx && !dy) continue
                const x = storage.pos.x + dx
                const y = storage.pos.y + dy
                if(terrain.get(x, y) & TERRAIN_MASK_WALL) continue
                const blocked = _.find(room.lookForAt(LOOK_STRUCTURES, x, y), s => s.structureType != STRUCTURE_ROAD && s.structureType != STRUCTURE_RAMPART)
                if(blocked) continue
                p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(x, y, room.name))
                return
            }
        }
    },

    buildControllerLink: function(room: Room, rcl: number) {
        const spawn = Game.spawns[room.name + "0"]
        if(!spawn) return
        if(!spawn.memory.upgradeLinkPos && room.memory.plan && room.memory.plan.upgrade){
            const spot = room.memory.plan.upgrade
            spawn.memory.upgradeLinkPos = spot.x * 50 + spot.y
        }
        if(spawn.memory.upgradeLinkPos){
            const pos = spawn.memory.upgradeLinkPos
            if(rcl < 5){
                p.buildConstructionSite(room, STRUCTURE_CONTAINER, new RoomPosition(Math.floor(pos/50), pos%50, room.name))
            } else {
                const look = room.lookAt(Math.floor(pos/50), pos%50)
                for(const item of look){
                    if(item.type == LOOK_STRUCTURES && item[LOOK_STRUCTURES].structureType == STRUCTURE_CONTAINER)
                        item[LOOK_STRUCTURES].destroy()
                }
                p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(Math.floor(pos/50), pos%50, room.name))
                p.buildStorageLink(room)
            }
            return
        }
        const creeps = room.controller.pos.findInRange(FIND_MY_CREEPS, 3)
        const upgrader = _.find(creeps, c => c.memory.role == cN.UPGRADER_NAME)
        if(!upgrader)
            return
        let location = null
        let bestScore = 0
        for(let i = upgrader.pos.x - 1; i <= upgrader.pos.x + 1; i++){
            for(let j = upgrader.pos.y - 1; j <= upgrader.pos.y + 1; j++){
                const look = room.lookAt(i, j)
                let isValidPos = true
                for(const item of look){
                    if(item.type == LOOK_STRUCTURES 
                        || (item.type == LOOK_TERRAIN && item[LOOK_TERRAIN] == "wall"))
                        isValidPos = false
                }
                if(isValidPos){
                    //score by empty positions in range of controller
                    let currentScore = 0
                    for(let k = i - 1; k <= i + 1; k++){
                        for(let l = j - 1; l <= j + 1; l++){
                            const look2 = room.lookAt(k,l)
                            for(const item of look2){
                                if(!((item.type == LOOK_STRUCTURES && item[LOOK_STRUCTURES].structureType != STRUCTURE_ROAD && item[LOOK_STRUCTURES].structureType != STRUCTURE_RAMPART) 
                                    || (item.type == LOOK_TERRAIN && item[LOOK_TERRAIN] == "wall")) && room.controller.pos.inRangeTo(k,l,3))
                                    currentScore++
                            }
                        }
                    }
                    if(currentScore > bestScore){
                        location = i*50+j
                        bestScore = currentScore
                    }
                }
            }
        }
        if(location){
            spawn.memory.upgradeLinkPos = location
            p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(Math.floor(location/50), location%50, room.name))
        } else {
            if (DEBUG) Log.debug(() => `No link placement for controller in ${room.name}`)
        }
    },

    buildSourceLinks: function(room: Room) {
        const sources = room.find(FIND_SOURCES)
        const spawn = Game.spawns[room.name + "0"]
        if(!spawn) return
        for(const source of sources){
            if(spawn.memory.sources[source.id] && spawn.memory.sources[source.id][STRUCTURE_LINK + "Pos"]){
                const pos = spawn.memory.sources[source.id][STRUCTURE_LINK + "Pos"]
                p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(Math.floor(pos/50), pos%50, room.name))
                continue
            }
            const creeps = source.pos.findInRange(FIND_MY_CREEPS, 1)
            const miner = _.find(creeps, c => c.memory.source = source.id)
            if(!miner)
                continue
            let location = null
            for(let i = miner.pos.x - 1; i <= miner.pos.x + 1; i++){
                if(location)
                    break
                for(let j = miner.pos.y - 1; j <= miner.pos.y + 1; j++){
                    if(miner.pos.isEqualTo(i,j) || i <= 2 || j <= 2)
                        continue
                    const look = room.lookAt(i, j)
                    let go = true
                    for(const item of look){
                        if(item.type == LOOK_STRUCTURES 
                            || (item.type == LOOK_CREEPS && item[LOOK_CREEPS].memory.role == cN.REMOTE_MINER_NAME)
                            || (item.type == LOOK_TERRAIN && item[LOOK_TERRAIN] == "wall"))
                            go = false
                    }
                    if(go){
                        location = i*50+j
                        break 
                    } 
                }
            }
            if(location){
                if(!spawn.memory.sources[source.id]){
                    Log.error(`Source not in memory at ${source.pos}`)
                    return
                }
                spawn.memory.sources[source.id][STRUCTURE_LINK + "Pos"] = location
                p.buildConstructionSite(room, STRUCTURE_LINK, new RoomPosition(Math.floor(location/50), location%50, room.name))
            } else {
                if (DEBUG) Log.debug(() => `No link placement for source at ${source.pos}`)
            }
        }
    },

    makeRoadMatrix: function(room, plan){
        const costs = new PathFinder.CostMatrix()
        if(plan && !plan.buildings){
            _.forEach(template.buildings, function(locations, structureType) {//don't make roads anywhere that a structure needs to go
                locations.pos.forEach(location => {
                    const pos = {"x": plan.x + location.x - template.offset.x, 
                        "y": plan.y + location.y - template.offset.y}
                    if(structureType !== STRUCTURE_ROAD){
                        costs.set(pos.x, pos.y, 0xff)
                    }
                })
            })
        } 
        room.find(FIND_STRUCTURES).forEach(function(struct) {
            if (struct.structureType === STRUCTURE_ROAD) {
                // Favor roads over plain tiles
                costs.set(struct.pos.x, struct.pos.y, 1)
            } else if (struct.structureType !== STRUCTURE_CONTAINER &&
                        (struct.structureType !== STRUCTURE_WALL) && //allow roads on walls so that path to controller still works
                         (struct.structureType !== STRUCTURE_RAMPART)) {
                // Can't walk through non-walkable buildings
                costs.set(struct.pos.x, struct.pos.y, 0xff)
            } else if(!struct.my){//allow roads on walls so that path to controller still works
                costs.set(struct.pos.x, struct.pos.y, 5)
            }
        })
        room.find(FIND_MY_CONSTRUCTION_SITES).forEach(function(site) {
            if (site.structureType === STRUCTURE_ROAD) {
                // Favor roads over plain tiles
                costs.set(site.pos.x, site.pos.y, 1)
            }
        })
        if(plan && plan.buildings){
            for(const structureType of Object.keys(plan.buildings)){
                for(const pos of plan.buildings[structureType]){
                    costs.set(pos.x, pos.y, structureType === STRUCTURE_ROAD ? 1 : 0xff)
                }
            }
        }
        return costs
    },

    getSourcePaths: function(room: Room, exits, roadMatrix){
        const sources = Object.keys(Game.spawns[room.memory.city].memory.sources).reverse()
        const sourcePaths = []
        for (let i = 0; i < sources.length; i++) {
            const source: Source = Game.getObjectById(sources[i])
            if(!source) continue
            const sourcePos = source.pos
            if(sourcePos.roomName == room.name && room.memory.plan && room.memory.plan.buildings) continue
            const sourcePath = PathFinder.search(sourcePos, exits, {
                plainCost: room.memory.plan && room.memory.plan.buildings ? 16 : 4,
                swampCost: room.memory.plan && room.memory.plan.buildings ? 16 : 5,
                maxRooms: sourcePos.roomName == room.name ? 1 : 5, 
                roomCallback: function(roomName){
                    if(roomName == room.name)
                        return roadMatrix
                    if(Game.rooms[roomName]){
                        return p.makeRoadMatrix(Game.rooms[roomName], Game.rooms[roomName].memory.plan)
                    }
                }
            })
            const upgrade = room.memory.plan && room.memory.plan.upgrade
            const controller = room.controller
            for(let j = 0; j < sourcePath.path.length; j++){
                const step = sourcePath.path[j]
                if(controller && Math.max(Math.abs(step.x - controller.pos.x), Math.abs(step.y - controller.pos.y)) <= 3) continue
                if(upgrade && Math.max(Math.abs(step.x - upgrade.x), Math.abs(step.y - upgrade.y)) <= 1) continue
                sourcePaths.push(step)
            }
        }
        return sourcePaths.reverse()
    },

    getMineralPath: function(room: Room, exits, roadMatrix){
        const mineralPos = room.find(FIND_MINERALS)[0].pos
        const mineralPath = PathFinder.search(mineralPos, exits, {
            plainCost: room.memory.plan && room.memory.plan.buildings ? 16 : 4,
            swampCost: room.memory.plan && room.memory.plan.buildings ? 16 : 4,
            maxRooms: 1, 
            roomCallback: () => roadMatrix
        })
        return mineralPath.path.reverse()
    },

    getControllerPath: function(room: Room, exits, roadMatrix){
        if(room.memory.plan && room.memory.plan.buildings) return []
        const path = []
        const structures = room.find(FIND_MY_STRUCTURES)
        const controller = _.find(structures, structure => structure.structureType === STRUCTURE_CONTROLLER)
        const controllerPos = controller.pos
        const controllerPath = PathFinder.search(controllerPos, exits, {
            plainCost: 4, swampCost: 4, maxRooms: 1, 
            roomCallback: () => roadMatrix
        })
        const upgrade = room.memory.plan && room.memory.plan.upgrade
        for(let i = 0; i < controllerPath.path.length; i++){
            const step = controllerPath.path[i]
            if(Math.max(Math.abs(step.x - controllerPos.x), Math.abs(step.y - controllerPos.y)) <= 3) continue
            if(upgrade && Math.max(Math.abs(step.x - upgrade.x), Math.abs(step.y - upgrade.y)) <= 1) continue
            path.push(step)
        } 
        return path.reverse()
    },

    getExitPaths: function(room, exits, plan, roadMatrix){
        const roomExits = Object.keys(Game.map.describeExits(room.name))
        const path = []

        const startPoint = template.buildings.storage.pos[0]
        const startPos = new RoomPosition(plan.x + startPoint.x - template.offset.x, plan.y + startPoint.y - template.offset.y, room.name)
        for(const exitDirection of roomExits){
            const exitSpots = room.find(parseInt(exitDirection))
            const exitPath0 = PathFinder.search(startPos, exitSpots, {
                plainCost: 4, swampCost: 4, maxRooms: 1, 
                roomCallback: () => roadMatrix
            })
            const exitPoint = exitPath0.path[exitPath0.path.length - 1]
            //now path from this point to template exits
            const exitPath = PathFinder.search(exitPoint, exits, {
                plainCost: 4, swampCost: 4, maxRooms: 1, 
                roomCallback: () => roadMatrix
            })
            const exitPathPath = exitPath.path
            exitPathPath.reverse()
            const bounds = plan.v === 2 ? baseArea.protectedBounds(room) : null
            const safeZoneDimensions = bounds ? {
                "x": [bounds.left, bounds.right],
                "y": [bounds.top, bounds.bottom]
            } : {
                "x": [plan.x - template.wallDistance, plan.x + template.dimensions.x + template.wallDistance - 1],
                "y": [plan.y - template.wallDistance, plan.y + template.dimensions.y + template.wallDistance - 1]
            }
            for(const pathPoint of exitPathPath){
                if(pathPoint.x < safeZoneDimensions.x[0] 
                    || pathPoint.x > safeZoneDimensions.x[1]
                    || pathPoint.y < safeZoneDimensions.y[0]
                    || pathPoint.y > safeZoneDimensions.y[1]){
                    break
                }
                path.push(pathPoint)
            }
        }
        return path
    },

    compileRoads: function(a, b, c, d){
        return a.concat(b, c, d)
    },

    networkGoals: function(room, plan){
        const goals = []
        const roads = plan.buildings.road || []
        for(const road of roads) goals.push({ pos: new RoomPosition(road.x, road.y, room.name), range: 0 })
        const storage = plan.buildings.storage && plan.buildings.storage[0]
        if(storage) goals.push({ pos: new RoomPosition(storage.x, storage.y, room.name), range: 1 })
        return goals
    },

    templateExits: function(room, plan){
        const exits = []
        for(let i = 0; i < template.exits.length; i++){
            const posX = plan.x + template.exits[i].x - template.offset.x
            const posY = plan.y + template.exits[i].y - template.offset.y
            exits.push(new RoomPosition(posX, posY, room.name))
        }
        return exits
    },

    buildRoads: function(room, plan){
        //need roads to sources, mineral, controller (3 spaces away), exits (nearest exit point for each)
        if(!(room.memory.city && Game.spawns[room.memory.city] && Game.spawns[room.memory.city].memory.sources)){
            return
        }
        const stamp = plan.buildings
        const exits = stamp ? p.networkGoals(room, plan) : p.templateExits(room, plan)
        if(!exits.length) return

        //generateCM
        const roadMatrix = p.makeRoadMatrix(room, plan)

        //roads from sources
        const sourcePaths = p.getSourcePaths(room, exits, roadMatrix)

        //road from mineral, once an extractor can be built
        const mineralPath = !stamp || room.controller.level >= 6 ? p.getMineralPath(room, exits, roadMatrix) : []

        //road from controller
        const controllerPath = p.getControllerPath(room, exits, roadMatrix)

        const exitPaths = stamp ? [] : p.getExitPaths(room, exits, plan, roadMatrix)

        //push all paths onto big list
        const roads = p.compileRoads(controllerPath, sourcePaths, mineralPath, exitPaths)
        const planned = {}
        if(stamp && stamp.road){
            for(const road of stamp.road) planned[road.x * 50 + road.y] = 1
        }
        
        //place Csites
        for(let i = 0; i < roads.length; i++){
            if(roads[i].roomName == room.name && planned[roads[i].x * 50 + roads[i].y]) continue
            new RoomVisual(roads[i].roomName).circle(roads[i], {fill: "#ff1111", radius: 0.1, stroke: "red"})
            p.buildConstructionSite(Game.rooms[roads[i].roomName], STRUCTURE_ROAD, roads[i])
        }
    },

    clearAllStructures: function(room) {
        const structures = room.find(FIND_STRUCTURES)
        _.forEach(structures, structure => {
            if(!structure.my){
                structure.destroy()
            }
        })
    },

    planRoom: function(roomName) {
        const ter = Game.map.getRoomTerrain(roomName)
        const sqd = _(Array(50)).map((r, i) => { 
            return _(Array(50))
                .map((v, j) => ter.get(i, j) == TERRAIN_MASK_WALL ? 0 : Infinity)
                .value()
        }).value()
        const b = 4 // buffer
        const r = 50 // room size
        const min = b 
        const max = r - b - 1

        for (let i = min; i <= max; i++) {
            for (let j = min; j <= max; j++) {
                sqd[i][j] = Math.min(sqd[i][j], sqd[i - 1][j] + 1, sqd[i - 1][j - 1] + 1)     
            }
        }
        
        for (let i = max; i >= min; i--) {
            for (let j = min; j <= max; j++) {
                sqd[i][j] = Math.min(sqd[i][j], sqd[i][j - 1] + 1, sqd[i + 1][j - 1] + 1)
            }
        }
        
        for (let i = max; i >= min; i--) {
            for (let j = max; j >= min; j--) {
                sqd[i][j] = Math.min(sqd[i][j], sqd[i + 1][j] + 1, sqd[i + 1][j + 1] + 1)
            }
        }
        
        for (let i = min; i <= max; i++) {
            for (let j = max; j >= min; j--) {
                sqd[i][j] = Math.min(sqd[i][j], sqd[i][j + 1] + 1, sqd[i - 1][j + 1] + 1)
            }
        }

        return _(sqd).find(row => _(row).find(score => score >= 7))
    },
}

export = p
