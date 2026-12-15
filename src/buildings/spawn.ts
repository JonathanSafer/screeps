import { boosts } from "../lib/boosts"
import types = require("../config/types")
import roomU = require("../lib/roomUtils")
import { cU } from "../lib/creepUtils"
import e = require("../operations/error")
import rM = require("../roles/remoteMiner")
import rT = require("../roles/transporter")
import rR = require("../roles/runner")

const centralSpawn = {
    makeNextCreep: function(role: CreepRole, city: string, unhealthyStore=false, creepWantsBoosts=false, flag = null, budget = null, mobile = false) {
        const room = Game.spawns[city].room
        if(Memory.flags.claim && Memory.flags.claim.roomName == room.name)
            return true
       
        const energyToSpend = budget || 
            (unhealthyStore ? room.energyAvailable : room.energyCapacityAvailable)
    
        const boostTier = creepWantsBoosts ? boosts.getBoostRank(role.actions, room) : 0
    
        const recipe = types.getRecipe(role.name, energyToSpend, room, boostTier, flag, mobile)
        const spawns = room.find(FIND_MY_SPAWNS)
        if(!Memory.counter){
            Memory.counter = 0
        }
        const name = cU.generateCreepName(Memory.counter.toString(), role.name)
        const recipeCost = types.cost(recipe)
        // null: body cannot be spawned; caller moves the queue entry so it does not block
        if (!recipeCost) return null
        if (recipeCost > room.energyAvailable) return false
    
        const spawn = roomU.getAvailableSpawn(spawns)
        if (!spawn) return false
    
        Memory.counter++
        const result = spawn.spawnCreep(recipe, name)
        if (result) { // don't spawn and throw an error at the end of the tick
            e.reportError(new Error(`Error making ${role.name} in ${city}: ${result}`))
            return false
        }
        if (boostTier > 0) {
            const boostsNeeded = boosts.getBoostsForRank(role.actions, boostTier)
            roomU.requestBoosterFill(Game.spawns[city], boostsNeeded)
        }
        Game.creeps[name].memory.role = role.name
        Game.creeps[name].memory.mode = role.target
        Game.creeps[name].memory.target = role.target as unknown as Id<RoomObject>
        Game.creeps[name].memory.city = city
        Game.creeps[name].memory.needBoost = boostTier > 0 //TODO: remove
        Game.creeps[name].memory.boostTier = boostTier
        Game.creeps[name].memory.flag = flag
        Game.creeps[name].memory.spawnTime = recipe.length * CREEP_SPAWN_TIME
        Game.creeps[name].memory.spawnTick = Game.time
        return true
    },

    makeEmergencyCreeps: function(extensions, creeps: Creep[], city, rcl8, emergency) {
        const checkTime = rcl8 ? 200 : 50
        const memory = Game.spawns[city].memory
        const spawn = Game.spawns[city]
        if(Memory.flags.claim && Memory.flags.claim.roomName == spawn.room.name)
            return
        if(!cU.homeMinerAlive(creeps, spawn))
            return
    
        if (emergency || Game.time % checkTime == 0 && extensions >= 1) {
            if (_.filter(creeps, creep => creep.memory.role == rR.name).length < 1){
                cU.queueRecoveryRunner(spawn, _.filter(creeps, creep => creep.memory.role == rM.name).length < 1)
            }
            if (_.filter(creeps, creep => creep.memory.role == rM.name).length < 1 && memory[rM.name] > 0 && cU.liveRunner(creeps)){
                Log.info(`Making Emergency Miner in ${city}`)
                centralSpawn.makeNextCreep(rM, city, true)
            }
    
            if (_.filter(creeps, creep => creep.memory.role == rT.name).length < 1 && !cU.roleQueued(spawn, rT.name)){
                Log.info(`Making Emergency Transporter in ${city}`)
                centralSpawn.makeNextCreep(rT, city, true)
            }
    
            // TODO disable if links are present (not rcl8!! links may be missing for rcl8)
            if ((emergency || !rcl8) && _.filter(creeps, creep => creep.memory.role == rR.name).length < 1) {
                Log.info(`Making Emergency Runner in ${city}`)
                centralSpawn.makeNextCreep(rR, city, true)
            }
        }
    }
}

export = centralSpawn