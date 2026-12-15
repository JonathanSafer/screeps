import motion = require("./motion")
import { boosts, CreepActions } from "./boosts"


const actions = {
    interact: function(creep: Creep, location, fnToTry: () => ScreepsReturnCode, range=undefined, logSuccess=false, local=false): ScreepsReturnCode | 1 {
        const result = fnToTry()
        switch (result) {
        case ERR_NOT_IN_RANGE: {
            const box = local ? motion.getBoundingBox(creep.room) : null
            motion.newMove(creep, location.pos, range, true, box)
            return null
        }
        case OK:
            if (logSuccess) {
                if (DEBUG) Log.debug(() => creep.name + " at " + creep.pos + ": " + fnToTry.toString())
            }
            return 1
        case ERR_BUSY:
        case ERR_FULL:
        case ERR_TIRED:
            return result
        case ERR_NOT_ENOUGH_RESOURCES:
            creep.memory.path = null
            return result
        default:
            if (creep.hits == creep.hitsMax) {
                if (DEBUG) Log.debug(() => `${creep.memory.role} at ${creep.pos} operating on ${location}: ${result.toString()}`)
            }
            return result
        }
    },

    dismantle: function(creep, target){
        return actions.interact(creep, target, () => creep.dismantle(target), 1)
    },
    
    attack: function(creep: Creep, target){
        return actions.interact(creep, target, () => creep.attack(target), 1)
    },

    enablePower: function(creep) {
        return actions.interact(creep, 
            creep.room.controller, 
            () => creep.enableRoom(creep.room.controller), 1)
    },

    usePower: function(creep, target, power) {
        return actions.interact(creep, target, () => creep.usePower(power, target), POWER_INFO[power].range)
    },

    renewPowerCreep: function(creep, target) {
        return actions.interact(creep, target, () => creep.renew(target), 1)
    },
     
    withdraw: function(creep, location, mineral?, amount?) {
        if (mineral == undefined){
            if (!location || !location.store.getUsedCapacity(RESOURCE_ENERGY)) return ERR_NOT_ENOUGH_RESOURCES
            return actions.interact(creep, location, () => creep.withdraw(location, RESOURCE_ENERGY), 1)
        } else if (amount == undefined){
            return actions.interact(creep, location, () => creep.withdraw(location, mineral), 1)
        } else {
            return actions.interact(creep, location, () => creep.withdraw(location, mineral, amount), 1)
        }
    },

    harvest: function(creep, target) {
        const res = actions.interact(creep, target, () => creep.harvest(target), 1)
        if (res == 1) {
            // Record mining totals in memory for stat tracking
            const works = creep.getActiveBodyparts(WORK)
            if (!creep.memory.mined) {
                creep.memory.mined = 0
            }
            creep.memory.mined += works
        }
        return res
    },

    pick: function(creep, target){
        return actions.interact(creep, target, () => creep.pickup(target), 1)
    },

    upgrade: function(creep) {
        const location = creep.room.controller
        return actions.interact(creep, location, () => creep.upgradeController(location), 3)
    },
    
    charge: function(creep, location, local=false) {
        const store = creep.store
        if (Object.keys(store).length > 1){
            const mineral = _.keys(store)[1]
            const result =  actions.interact(creep, location, () => creep.transfer(location, mineral), 1, false, local)
            if(result == ERR_INVALID_TARGET)
                return creep.drop(mineral)
        } else if (Object.keys(store).length > 0) {
            return actions.interact(creep, location, () => creep.transfer(location, Object.keys(store)[0]), 1, false, local)
        }
    },

    repair: function(creep, target){
        return actions.interact(creep, target, () => creep.repair(target), 3)
    },
    
    // Pick up stuff lying next to you as you pass by
    notice: function(creep: Creep) {
        const tombstones = creep.room.find(FIND_TOMBSTONES)
        const closeStones = _.filter(tombstones, stone => stone.pos.isNearTo(creep.pos))
        if (closeStones.length) {
            // we can only get one thing per turn, success is assumed since we're close
            const result = creep.withdraw(closeStones[0], _.keys(closeStones[0])[0] as ResourceConstant)
            switch (result) {
            case ERR_FULL:
                return
            case ERR_NOT_ENOUGH_RESOURCES:
                break
            default:
                //Log.info(result);
                return result
            }
        }
        const resources = _.filter(creep.room.find(FIND_DROPPED_RESOURCES), d => d.resourceType == RESOURCE_ENERGY)
        const closeStuff = _.filter(resources, thing => thing.pos.isNearTo(creep.pos))
        if (closeStuff.length) {
            // we can only get one thing per turn, success is assumed since we're close
            return creep.pickup(closeStuff[0])
        }
    },
    
    getBoosted: function(creep: Creep, creepActions: CreepActions[], rank: number){
        if(creep.spawning){
            return
        }
        if(!Game.spawns[creep.memory.city].memory.ferryInfo.labInfo){
            creep.memory.boosted = true
            return
        }

        const boostsNeeded = boosts.getBoostsForRank(creepActions, rank)
        let nextBoost = null
        for (const boost of boostsNeeded){
            const part = boosts.mapBoostToPart(boost)
            if(_.find(creep.body, p => p.type === part && !p.boost)){
                nextBoost = boost
                break
            }
        }
        if (!nextBoost){
            creep.memory.boosted = true
            return
        }

        //{"move": "XZHO2", "tough": "XGHO2", "work": "XZH2O", "heal": "XLHO2", "ranged_attack": "XKHO2"}

        const labs = Object.keys(Game.spawns[creep.memory.city].memory.ferryInfo.labInfo.receivers)
        for(const labId of labs){
            const lab: StructureLab = Game.getObjectById(labId)
            if(lab.store[nextBoost] >= LAB_BOOST_MINERAL){
                if(!lab.store.energy){
                    return
                }
                //boost self
                if (lab.boostCreep(creep) === ERR_NOT_IN_RANGE) {
                    motion.newMove(creep, lab.pos, 1)
                }
                return
            }
        }
    },
}

export = actions
