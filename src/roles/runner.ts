import actions = require("../lib/actions")
import u = require("../lib/utils")
import roomU = require("../lib/roomUtils")
import { cU } from "../lib/creepUtils"
import motion = require("../lib/motion")
import rU = require("./upgrader")
import { cN, BodyType } from "../lib/creepNames"
import types = require("../config/types")
import linkLib = require("../buildings/link")

// Chebyshev distance. Cross-room steps count as far apart so an exit still separates the pair.
function tileRange(a: RoomPosition, b: RoomPosition) {
    if (!a || !b) return 0
    if (a.roomName && b.roomName && a.roomName != b.roomName) return 50
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
}

function sameTile(a: RoomPosition, b: RoomPosition) {
    return a.x == b.x && a.y == b.y && (!a.roomName || !b.roomName || a.roomName == b.roomName)
}

// Next tile moveByPath would step to: the successor of the creep's tile, or path[0] when standing just off the path.
function nextStep(pos: RoomPosition, path: RoomPosition[]) {
    if (!path || !path.length) return null
    let index = -1
    for (let i = 0; i < path.length; i++) {
        if (sameTile(pos, path[i])) {
            index = i
            break
        }
    }
    if (index == -1) {
        if (tileRange(pos, path[0]) > 1) return null
        return path[0]
    }
    if (index + 1 >= path.length) return null
    return path[index + 1]
}

// A retreat tile with another creep on it cannot be entered. Leaving the pair
// alone lets the normal move step them through each other.
function stepIsClear(pos: RoomPosition) {
    if (!pos || !pos.roomName) return false
    const room = Game.rooms[pos.roomName]
    if (!room) return false
    if (room.lookForAt(LOOK_CREEPS, pos).length) return false
    if (room.lookForAt(LOOK_POWER_CREEPS, pos).length) return false
    return true
}

function payloadResource(creep: Creep): ResourceConstant {
    let resource: ResourceConstant = null
    for (const type of RESOURCES_ALL) {
        if (creep.store.getUsedCapacity(type) > 0) {
            if (resource) return null
            resource = type
        }
    }
    return resource
}

const rR = {
    name: cN.RUNNER_NAME,
    type: BodyType.runner,
    target: 0,

    /** @param {Creep} creep **/
    run: function(creep: Creep) {
        // Bucket chain before any other move so the handoff and the path swap share this tick.
        if (rR.bucketChain(creep)) return
        if (creep.memory.flag && creep.memory.flag.includes("powerMine")){
            rR.runPower(creep)
            return
        }
        if (creep.memory.flag && Game.rooms[creep.memory.flag] && Game.rooms[creep.memory.flag].storage){
            rR.runDelivery(creep)
            return
        }
        if (creep.memory.juicer && rR.runController(creep)){
            return
        }
        if (creep.memory.tug){
            rR.runTug(creep)
            return
        }
        if (rR.pullStrandedMiner(creep)) return
        // notice if there's stuff next to you before wandering off!  
        if (Game.cpu.bucket > 9500 || Game.time % 2) {
            actions.notice(creep) // cost: 15% when running, so 7% now
        }
        if(creep.memory.mode == 1 && creep.store.getUsedCapacity() == 0)
            creep.memory.mode = 0
        if(creep.memory.mode == 0 && creep.store.getFreeCapacity() < 0.5 * creep.store.getCapacity()){
            creep.memory.mode = 1
            creep.memory.targetId = null
        }
        if(creep.memory.mode == 0 && !creep.memory.targetId){
            rR.checkForPullees(creep)
            if(creep.memory.tug)
                return
        }
        // if there's room for more energy, go find some more
        // else find storage
        if (creep.memory.mode == 0) {
            if(!rR.pickup(creep)){
                rR.runController(creep)
            }
        } else {
            if (!creep.memory.location || !Game.getObjectById(creep.memory.location))
                creep.memory.location =  (roomU.getStorage(Game.spawns[creep.memory.city].room) as StructureStorage).id
            const target = Game.getObjectById(creep.memory.location)
            if(target.store.energy < 2000 || !rR.runController(creep))
                rR.deposit(creep)
        }
    },

    // A runner that can give or take a full load and still step this tick.
    // Juicers and delivery runners are included. Power runners and tugs are not.
    canChain: function(creep: Creep) {
        if (!creep || creep.spawning || creep.fatigue) return false
        if (creep.getActiveBodyparts && creep.getActiveBodyparts(MOVE) == 0) return false
        if (creep.memory.role != rR.name) return false
        if (creep.memory.tug) return false
        if (creep.memory.flag && creep.memory.flag.includes("powerMine")) return false
        if (!creep.store.getCapacity()) return false
        return true
    },

    cargo: function(creep: Creep) {
        if (creep.store.getUsedCapacity() == 0) return "empty"
        if (creep.store.getFreeCapacity() == 0) return "full"
        return "partial"
    },

    // True when swapping paths makes the two creeps step farther apart.
    pathsSeparate: function(a: Creep, b: Creep) {
        const pathA = u.getCreepCache(a.id).path
        const pathB = u.getCreepCache(b.id).path
        const nextA = nextStep(a.pos, pathB)
        const nextB = nextStep(b.pos, pathA)
        if (!nextA || !nextB) return false
        if (tileRange(nextA, nextB) <= tileRange(a.pos, b.pos)) return false
        // Occupied retreat tiles mean the reverse would fail and the pair would
        // stand still swapping cargo. The usual path move passes them through.
        return stepIsClear(nextA) && stepIsClear(nextB)
    },

    exchangePaths: function(a: Creep, b: Creep) {
        const cacheA = u.getCreepCache(a.id)
        const cacheB = u.getCreepCache(b.id)
        const path = cacheA.path
        const route = cacheA.route
        const endPos = cacheA.endPos
        cacheA.path = cacheB.path
        cacheA.route = cacheB.route
        cacheA.endPos = cacheB.endPos
        cacheB.path = path
        cacheB.route = route
        cacheB.endPos = endPos
    },

    // Swap the job, not the body. The creep that receives the load continues the
    // giver's route as that juicer, delivery runner, or hauler.
    exchangeIdentity: function(a: Creep, b: Creep) {
        const mode = a.memory.mode
        const targetId = a.memory.targetId
        const location = a.memory.location
        const juicer = a.memory.juicer
        const flag = a.memory.flag
        const resource = a.memory.resource
        const city = a.memory.city
        a.memory.mode = b.memory.mode
        a.memory.targetId = b.memory.targetId
        a.memory.location = b.memory.location
        a.memory.juicer = b.memory.juicer
        a.memory.flag = b.memory.flag
        a.memory.resource = b.memory.resource
        a.memory.city = b.memory.city
        b.memory.mode = mode
        b.memory.targetId = targetId
        b.memory.location = location
        b.memory.juicer = juicer
        b.memory.flag = flag
        b.memory.resource = resource
        b.memory.city = city
    },

    followCachedPath: function(creep: Creep) {
        const ccache = u.getCreepCache(creep.id)
        if (ccache.path && ccache.path.length && creep.moveByPath(ccache.path) == OK) {
            ccache.lastMove = Game.time
            ccache.lastPos = creep.pos
        }
    },

    // Transfer a full load into an adjacent same-sized empty runner and swap paths
    // so each moves away along the other's route on this tick.
    bucketChain: function(creep: Creep) {
        const ccache = u.getCreepCache(creep.id)
        if (ccache.chainTick == Game.time) return true
        if (ccache.lastMove == Game.time || ccache.trafficMove == Game.time) return false
        if (!rR.canChain(creep)) return false

        const myCargo = rR.cargo(creep)
        if (myCargo == "partial") return false
        if (myCargo == "full" && !payloadResource(creep)) return false

        const partner = _.find(creep.pos.findInRange(FIND_MY_CREEPS, 1), (other: Creep) => {
            if (!rR.canChain(other)) return false
            if (other.memory.city != creep.memory.city) return false
            if (other.store.getCapacity() != creep.store.getCapacity()) return false
            const otherCache = u.getCreepCache(other.id)
            if (otherCache.chainTick == Game.time || otherCache.lastMove == Game.time) return false
            if (otherCache.trafficMove == Game.time) return false
            const otherCargo = rR.cargo(other)
            if (otherCargo == "partial" || otherCargo == myCargo) return false
            if (otherCargo == "full" && !payloadResource(other)) return false
            return rR.pathsSeparate(creep, other)
        }) as Creep
        if (!partner) return false

        const full = myCargo == "full" ? creep : partner
        const empty = myCargo == "full" ? partner : creep
        const resource = payloadResource(full)
        if (full.transfer(empty, resource) != OK) return false

        rR.exchangePaths(full, empty)
        rR.exchangeIdentity(full, empty)
        ccache.chainTick = Game.time
        u.getCreepCache(partner.id).chainTick = Game.time
        rR.followCachedPath(full)
        rR.followCachedPath(empty)
        return true
    },

    checkForPullees: function(creep: Creep){
        const pullee = _.find(creep.room.find(FIND_MY_CREEPS), c => c.memory.destination && !c.memory.paired)
        if(pullee){
            creep.memory.tug = true
            creep.memory.pullee = pullee.id
            pullee.memory.paired = creep.id
        }
    },

    // A full runner was ignoring static miners stuck off their source.
    pullStrandedMiner: function(creep: Creep){
        if(creep.memory.tug || creep.getActiveBodyparts(MOVE) == 0) return false
        const spawn = Game.spawns[creep.memory.city]
        if(!spawn || creep.room.name != spawn.room.name) return false
        const pullee = _.find(creep.room.find(FIND_MY_CREEPS), (c: Creep) => {
            if(c.memory.role != cN.REMOTE_MINER_NAME || c.memory.paired || c.getActiveBodyparts(MOVE) > 0) return false
            const pos = c.memory.sourcePos
            if(!c.memory.destination || !pos || pos.roomName != creep.room.name) return false
            return Math.max(Math.abs(c.pos.x - pos.x), Math.abs(c.pos.y - pos.y)) > 1
        })
        if(!pullee) return false
        creep.memory.tug = true
        creep.memory.pullee = pullee.id
        pullee.memory.paired = creep.id
        rR.runTug(creep)
        return true
    },

    runDelivery: function(creep: Creep) {
        // deliver a resource to an allied room
        // if you have a resource, deliver it
        // else pick up a resource from home room
        if (!creep.memory.resource) {
            return
        }
        if (creep.store.getUsedCapacity() > 0) {
            if (creep.memory.resource == RESOURCE_GHODIUM && creep.store.getUsedCapacity() >= SAFE_MODE_COST) {
                if (creep.generateSafeMode(Game.rooms[creep.memory.flag].controller) == ERR_NOT_IN_RANGE) {
                    motion.newMove(creep, Game.rooms[creep.memory.flag].controller.pos, 1)
                }
            } else {
                actions.charge(creep, Game.rooms[creep.memory.flag].storage)
            }
        } else if (creep.room.name == creep.memory.flag) {
            if (creep.room.controller.my) {
                creep.memory.city = creep.room.name + "0"
                creep.memory.flag = null
                creep.memory.resource = null
            } else {
                const recycleSpawn = _.find(creep.room.find(FIND_MY_SPAWNS))
                if (recycleSpawn && recycleSpawn.recycleCreep(creep) == ERR_NOT_IN_RANGE) {
                    motion.newMove(creep, recycleSpawn.pos, 1)
                } else if (!recycleSpawn) {
                    creep.suicide()
                }
            }
        } else {
            actions.withdraw(creep, Game.spawns[creep.memory.city].room.terminal, creep.memory.resource)
        }
    },

    runController: function(creep: Creep){
        const link = rU.getUpgradeLink(creep)

        // short circuits
        if(!link) return false
        if(!creep.memory.juicer && (link.store.getFreeCapacity(RESOURCE_ENERGY) == 0 || creep.room.name != link.room.name)) return false

        const tempMem = u.getsetd(Tmp, Game.spawns[creep.memory.city].room.name, {})

        if(creep.saying == "*" && creep.store.energy == 0){ //successful deposit, remove juicer tag but still reassess
            creep.memory.juicer = false
        }
        const creeps = u.splitCreepsByCity()[creep.memory.city]
        let juicersNeeded = rR.getControllerRunnersNeeded(Game.spawns[creep.memory.city])

        // if a creep has energy, it should be considered for drafting
        // if it has no energy, start by checking for juicers close to the link
        // if there are no juicers near the link, empty runners should be considered for the draft as well
        if (!creep.memory.juicer && creep.store.getUsedCapacity() == 0 
            && _.filter(creeps, c => c.memory.juicer && c.pos.inRangeTo(link.pos, 3)).length > juicersNeeded - 2) {
            return false
        }

        if (creep.store.getFreeCapacity() == 0 && link.store.getFreeCapacity() as number > creep.store.getUsedCapacity()) {
            juicersNeeded += Math.floor(link.store.getFreeCapacity() as number/creep.store.getUsedCapacity())
        }

        if (juicersNeeded == 0) {
            creep.memory.juicer = false
            return false
        }

        // draft
        if (!creep.memory.juicer) {
            if (!tempMem.juicers) {
                tempMem.juicers = _.filter(creeps, c => c.memory.juicer).length
            }
            if (tempMem.juicers < juicersNeeded) {
                creep.memory.juicer = true
                tempMem.juicers++
            } else {
                return false
            }
        }

        // do juicer things
        if (creep.store.energy > 0) {
            if (actions.charge(creep, link) == 1) {
                creep.say("*")
            }
        } else {
            if (!creep.memory.location || !Game.getObjectById(creep.memory.location))
                creep.memory.location =  (roomU.getStorage(Game.spawns[creep.memory.city].room) as StructureStorage).id
            const target = Game.getObjectById(creep.memory.location)
            if(target.store.energy < 1500) return false
            if ( actions.withdraw(creep, target) == 1) {
                motion.newMove(creep, link.pos, 1)
            }
        }
        return true
    },

    pickup: function(creep: Creep) {
        if(creep.memory.targetId) {
            const target = Game.getObjectById(creep.memory.targetId)
            if(target){
                if(!(target instanceof Resource)) {
                    const storeTarget = target as StructureStorage
                    let max = 0
                    let maxResource: string = null
                    for(const resource in storeTarget.store){
                        if(storeTarget.store[resource] > max){
                            max = storeTarget.store[resource]
                            maxResource = resource
                        }
                    }
                    if(actions.withdraw(creep, target, maxResource) == 1)
                        creep.memory.targetId = null
                } else {
                    if(actions.pick(creep, target) == 1)
                        creep.memory.targetId = null
                }
                return true
            }
        }
        const goodLoads = cU.getGoodPickups(creep)
        const runners = _.filter(u.splitCreepsByCity()[creep.memory.city], c => c.memory.role == rR.name)
        if(!goodLoads.length)
            return false
        const newTarget = _.min(goodLoads, function(drop: Resource | Tombstone){
            const distance = PathFinder.search(creep.pos, drop.pos).cost
            let amount = (drop as Resource).amount || (drop as Tombstone).store.getUsedCapacity()
            for(const runner of runners){
                if(runner.memory.targetId == drop.id)
                    amount -= runner.store.getFreeCapacity()
            }
            amount = Math.max(amount, 1)
            return distance/amount
        })
        creep.memory.targetId = (newTarget as Resource | Tombstone).id
        return rR.pickup(creep)
    },

    deposit: function(creep: Creep){
        if (!creep.memory.location || !Game.getObjectById(creep.memory.location))
            creep.memory.location =  (roomU.getStorage(Game.spawns[creep.memory.city].room) as StructureStorage).id
        const target = Game.getObjectById(creep.memory.location)
        if (actions.charge(creep, target) == ERR_FULL) 
            creep.memory.location =  (roomU.getStorage(Game.spawns[creep.memory.city].room) as StructureStorage).id
    },

    runTug: function(creep: Creep){
        const pullee = Game.getObjectById(creep.memory.pullee)
        if(!pullee){
            creep.memory.tug = false
            return
        }
        if(creep.ticksToLive == 1){
            pullee.memory.paired = null
        }
        if(creep.fatigue)
            return
        const destination = new RoomPosition(pullee.memory.destination.x, pullee.memory.destination.y, pullee.memory.destination.roomName)
        if((roomU.isOnEdge(creep.pos) && roomU.isNearEdge(pullee.pos)) || (roomU.isOnEdge(pullee.pos) && roomU.isNearEdge(creep.pos))){
            rR.runBorderTug(creep, pullee, destination)
            return
        }
        if(!pullee.pos.isNearTo(creep.pos)){
            motion.newMove(creep, pullee.pos, 1)
            return
        }
        if(creep.pos.isEqualTo(destination)){
            creep.move(pullee)
            creep.pull(pullee)
            pullee.move(creep)
            creep.memory.tug = false
            pullee.memory.paired = pullee.id
            return
        }
        const range = pullee.memory.sourcePos && new RoomPosition(destination.x, destination.y, destination.roomName).isEqualTo(pullee.memory.sourcePos.x, pullee.memory.sourcePos.y)  ? 1 : 0
        motion.newMove(creep, destination, range)
        creep.pull(pullee)
        pullee.move(creep)
    },

    runBorderTug: function(creep, pullee, destination){
        if(roomU.isOnEdge(creep.pos) && !roomU.isOnEdge(pullee.pos)){
            creep.move(pullee)
            creep.pull(pullee)
            pullee.move(creep)
            return
        }
        const endRoom = destination.roomName
        const path = PathFinder.search(creep.pos, destination).path
        let nextRoomDir = path[0].getDirectionTo(path[1]) as number
        if(nextRoomDir % 2 == 0){
            nextRoomDir = Math.random() < 0.5 ? nextRoomDir - 1 : nextRoomDir + 1
            if (nextRoomDir == 9)
                nextRoomDir = 1
        }

        const nextRoom = Game.map.describeExits(creep.pos.roomName)[nextRoomDir]
        if(roomU.isOnEdge(creep.pos) && roomU.isOnEdge(pullee.pos)){
            //_cp_
            //_pc_
            //_b__
            //__b_
            let direction = null
            if(creep.pos.x == 0){
                direction = RIGHT
            } else if(creep.pos.x == 49){
                direction = LEFT
            } else if(creep.pos.y == 0){
                direction = BOTTOM
            } else {
                direction = TOP
            }
            creep.move(direction)
            return
        }
        const sameRoom = creep.pos.roomName == pullee.pos.roomName
        let direction = null
        if(pullee.pos.x == 0){
            direction = LEFT
        } else if(pullee.pos.x == 49){
            direction = RIGHT
        } else if(pullee.pos.y == 0){
            direction = TOP
        } else {
            direction = BOTTOM
        }
        if(sameRoom && (creep.pos.roomName == endRoom || direction != nextRoomDir)){
            if(!creep.pos.isNearTo(pullee.pos)){
                motion.newMove(creep, pullee.pos, 1)
                return
            }
            const range = new RoomPosition(destination.x, destination.y, destination.roomName).isEqualTo(pullee.memory.sourcePos.x, pullee.memory.sourcePos.y)  ? 1 : 0
            motion.newMove(creep, destination, range)
            creep.pull(pullee)
            pullee.move(creep)
            return
        }
        if(!sameRoom && (pullee.pos.roomName == endRoom || pullee.pos.roomName == nextRoom)){
            motion.newMove(creep, pullee.pos)
        }
        //cases
        //_p_c --> do nothing
        //cp__ --> do nothing
    },

    runPower: function(creep){
        if (_.sum(creep.store) > 0){
            if (!creep.memory.location){
                creep.memory.location = Game.spawns[creep.memory.city].room.storage.id
            }
            const target = Game.getObjectById(creep.memory.location)
            if (target){
                actions.charge(creep, target)
            }
            return
        }
        //check for flag
        const flagName = creep.memory.flag || creep.memory.city + "powerMine"
        const flag = Memory.flags[flagName]
        if (flag && flag.roomName !== creep.pos.roomName){
            //move to flag range 5
            motion.newMove(creep, new RoomPosition(flag.x, flag.y, flag.roomName), 5)
            return
        }
        if (flag) {
            const flagPos = new RoomPosition(flag.x, flag.y, flag.roomName)
            //check for resources under flag
            const resource = Game.rooms[flag.roomName].lookForAt(LOOK_RESOURCES, flagPos)
            if (resource.length){
                //pickup resource
                if (creep.pickup(resource[0]) == ERR_NOT_IN_RANGE){
                    motion.newMove(creep, flagPos, 1)
                }

                return
            }
            const ruin = Game.rooms[flag.roomName].lookForAt(LOOK_RUINS, flagPos)
            if (ruin.length){
                //pickup resource
                if (creep.withdraw(ruin[0], RESOURCE_POWER) == ERR_NOT_IN_RANGE)
                    motion.newMove(creep, flagPos, 1)
                return
            }
            //move to flag
            if (!creep.pos.inRangeTo(flagPos, 4))
                motion.newMove(creep, flagPos, 4)
            // every 50 ticks check for powerbank
            if (Game.time % 50 == 0){
                const powerBank = Game.rooms[flag.roomName].lookForAt(LOOK_STRUCTURES, flagPos)
                // if no powerbank, remove flag
                if (!powerBank.length)
                    delete Memory.flags[flagName]
            }
            return
        }
        if (Game.time % 50 == 0)
            creep.memory.flag = null
    },

    getControllerRunnersNeeded: function(spawn: StructureSpawn){
        const roomCache = u.getRoomCache(spawn.room.name)
        const controllerRunnersNeeded = u.getsetd(roomCache, "cRunners", [0, 0])
        if (Game.time > controllerRunnersNeeded[1]) {
            controllerRunnersNeeded[0] = rR.updateControllerRunnersNeeded(spawn)
            controllerRunnersNeeded[1] = Game.time + 36
        }
        return controllerRunnersNeeded[0]
    },

    updateControllerRunnersNeeded: function(spawn: StructureSpawn){
        const upgraders = _.filter(u.splitCreepsByCity()[spawn.name], c => c.memory.role == cN.UPGRADER_NAME).length
        const upgraderBody = types.getRecipe(cN.UPGRADER_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const totalWorks = upgraders * upgraderBody.filter(part => part == WORK).length

        const runnerBody = types.getRecipe(cN.RUNNER_NAME, spawn.room.energyCapacityAvailable, spawn.room)
        const runnerCarryCapacity = runnerBody.filter(part => part == CARRY).length * CARRY_CAPACITY

        const controllerPos = linkLib.getUpgradeLinkPos(spawn.room) || spawn.room.controller.pos

        const distance = PathFinder.search(spawn.pos, {pos: controllerPos, range: 2}, {swampCost: 1}).cost
        const energyNeeded = totalWorks * distance * 2

        return Math.ceil(energyNeeded/runnerCarryCapacity)
    }
    
}
export = rR
