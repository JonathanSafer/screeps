var assert = require("assert")
require("./lib")

const rR = require("../built/roles/runner")
const u = require("../built/lib/utils")

describe("runner bucket chain", function () {
    var room
    beforeEach(function() {
        Game.reset()
        Memory.reset()
        global.Cache = {}
        Game.time = 42
        room = new Room("W7N7")
    })

    function place(name, x, store, capacity) {
        const creep = new Creep(room, name, store)
        creep.pos = new RoomPosition(x, 10, room.name)
        creep.store = new Store(store || {}, capacity || 100)
        creep.memory.role = rR.name
        creep.memory.city = "W7N70"
        creep.fatigue = 0
        return creep
    }

    // Full at x=10 walking east, empty at x=11 walking west. Swapped paths step them apart.
    function passingPair() {
        const full = place("full", 10, { energy: 100 }, 100)
        const empty = place("empty", 11, {}, 100)
        full.memory.mode = 1
        full.memory.targetId = null
        full.memory.location = "storage"
        empty.memory.mode = 0
        empty.memory.targetId = "source"
        empty.memory.location = "storage"

        const fullPath = [
            new RoomPosition(8, 10, room.name),
            new RoomPosition(9, 10, room.name),
            new RoomPosition(10, 10, room.name),
            new RoomPosition(11, 10, room.name),
            new RoomPosition(12, 10, room.name),
            new RoomPosition(13, 10, room.name),
        ]
        const emptyPath = [
            new RoomPosition(14, 10, room.name),
            new RoomPosition(13, 10, room.name),
            new RoomPosition(12, 10, room.name),
            new RoomPosition(11, 10, room.name),
            new RoomPosition(10, 10, room.name),
            new RoomPosition(9, 10, room.name),
            new RoomPosition(8, 10, room.name),
        ]
        const fullEnd = new RoomPosition(20, 10, room.name)
        const emptyEnd = new RoomPosition(2, 10, room.name)
        const fullCache = u.getCreepCache(full.id)
        const emptyCache = u.getCreepCache(empty.id)
        fullCache.path = fullPath
        fullCache.endPos = fullEnd
        fullCache.route = ["to-storage"]
        emptyCache.path = emptyPath
        emptyCache.endPos = emptyEnd
        emptyCache.route = ["to-source"]

        full.pos.findInRange = function() { return [empty] }
        empty.pos.findInRange = function() { return [full] }

        const transfers = []
        const moves = []
        full.transfer = function(target, resource) {
            transfers.push({ to: target.name, resource: resource })
            return OK
        }
        function installMove(creep) {
            creep.moveByPath = function(path) {
                let index = -1
                for (let i = 0; i < path.length; i++) {
                    if (path[i].x == this.pos.x && path[i].y == this.pos.y && path[i].roomName == this.pos.roomName) {
                        index = i
                        break
                    }
                }
                let next = null
                if (index == -1) {
                    const first = path[0]
                    const range = Math.max(Math.abs(this.pos.x - first.x), Math.abs(this.pos.y - first.y))
                    if (range > 1) return ERR_NOT_FOUND
                    next = first
                } else if (index + 1 >= path.length) {
                    return ERR_NOT_FOUND
                } else {
                    next = path[index + 1]
                }
                moves.push({ name: this.name, x: next.x, y: next.y })
                return OK
            }
        }
        installMove(full)
        installMove(empty)

        return { full: full, empty: empty, fullPath: fullPath, emptyPath: emptyPath,
            fullEnd: fullEnd, emptyEnd: emptyEnd, fullCache: fullCache, emptyCache: emptyCache,
            transfers: transfers, moves: moves }
    }

    function assertHandoff(pair) {
        assert.deepStrictEqual(pair.transfers, [{ to: "empty", resource: RESOURCE_ENERGY }])
        assert.strictEqual(pair.fullCache.path, pair.emptyPath)
        assert.strictEqual(pair.emptyCache.path, pair.fullPath)
        assert.strictEqual(pair.fullCache.endPos, pair.emptyEnd)
        assert.strictEqual(pair.emptyCache.endPos, pair.fullEnd)
        assert.deepStrictEqual(pair.fullCache.route, ["to-source"])
        assert.deepStrictEqual(pair.emptyCache.route, ["to-storage"])
        assert.strictEqual(pair.full.memory.mode, 0)
        assert.strictEqual(pair.empty.memory.mode, 1)
        assert.strictEqual(pair.full.memory.targetId, "source")
        assert.strictEqual(pair.empty.memory.targetId, null)
        assert.strictEqual(pair.full.memory.location, "storage")
        assert.strictEqual(pair.empty.memory.location, "storage")
        // Full steps west, empty steps east: away from each other on this tick.
        assert.deepStrictEqual(pair.moves, [
            { name: "full", x: 9, y: 10 },
            { name: "empty", x: 12, y: 10 },
        ])
    }

    it("transfers and swaps paths when the full runner runs", function () {
        const pair = passingPair()
        rR.run(pair.full)
        assertHandoff(pair)
        rR.run(pair.empty)
        assert.strictEqual(pair.transfers.length, 1)
        assert.strictEqual(pair.moves.length, 2)
    })

    it("transfers and swaps paths when the empty runner runs first", function () {
        const pair = passingPair()
        rR.run(pair.empty)
        assertHandoff(pair)
        rR.run(pair.full)
        assert.strictEqual(pair.transfers.length, 1)
        assert.strictEqual(pair.moves.length, 2)
    })

    it("does not chain with a different carry size", function () {
        const pair = passingPair()
        pair.empty.store = new Store({}, 50)
        assert.strictEqual(rR.bucketChain(pair.full), false)
        assert.strictEqual(pair.transfers.length, 0)
        assert.strictEqual(pair.fullCache.path, pair.fullPath)
    })

    it("does not chain when a retreat tile is occupied", function () {
        const pair = passingPair()
        // Full retreats to x=9. A creep already there would block the reverse,
        // so the pair must keep the normal pass-through move.
        room.lookForAt = function(type, pos) {
            if (type == LOOK_CREEPS && pos.x == 9 && pos.y == 10) return [pair.full]
            return []
        }
        assert.strictEqual(rR.bucketChain(pair.full), false)
        assert.strictEqual(pair.transfers.length, 0)
        assert.strictEqual(pair.fullCache.path, pair.fullPath)
        assert.strictEqual(pair.full.memory.mode, 1)
        assert.strictEqual(pair.empty.memory.mode, 0)
    })

    it("does not chain after a traffic step-aside", function () {
        const pair = passingPair()
        u.getCreepCache(pair.empty.id).trafficMove = Game.time
        assert.strictEqual(rR.bucketChain(pair.full), false)
        assert.strictEqual(pair.transfers.length, 0)
        assert.strictEqual(pair.emptyCache.path, pair.emptyPath)
    })

    it("does not chain when the swapped paths would not separate them", function () {
        const pair = passingPair()
        // Both paths continue east, so a swap would not move them apart.
        pair.fullCache.path = [
            new RoomPosition(11, 10, room.name),
            new RoomPosition(12, 10, room.name),
        ]
        pair.emptyCache.path = [
            new RoomPosition(12, 10, room.name),
            new RoomPosition(13, 10, room.name),
        ]
        assert.strictEqual(rR.bucketChain(pair.full), false)
        assert.strictEqual(pair.transfers.length, 0)
    })

    it("does not chain a tired, partial, or power runner", function () {
        const tired = passingPair()
        tired.full.fatigue = 2
        assert.strictEqual(rR.bucketChain(tired.full), false)

        const partial = passingPair()
        partial.full.store = new Store({ energy: 40 }, 100)
        assert.strictEqual(rR.bucketChain(partial.full), false)

        const power = passingPair()
        power.full.memory.flag = "W7N7powerMine"
        assert.strictEqual(rR.bucketChain(power.full), false)

        const otherCity = passingPair()
        otherCity.empty.memory.city = "other0"
        assert.strictEqual(rR.bucketChain(otherCity.full), false)
    })

    it("swaps juicer identity onto the creep that receives the load", function () {
        const pair = passingPair()
        pair.full.memory.juicer = true
        pair.empty.memory.juicer = false
        rR.run(pair.full)
        assertHandoff(pair)
        assert.strictEqual(pair.empty.memory.juicer, true)
        assert.strictEqual(pair.full.memory.juicer, false)
    })

    it("swaps delivery identity onto the creep that receives the load", function () {
        const dest = new Room("W1N1")
        new StructureStorage(dest, { energy: 1000 })
        const pair = passingPair()
        pair.full.memory.flag = "W1N1"
        pair.full.memory.resource = RESOURCE_GHODIUM
        pair.full.memory.city = "W7N70"
        pair.empty.memory.flag = null
        pair.empty.memory.resource = null
        pair.empty.memory.city = "W7N70"
        pair.empty.memory.juicer = false
        rR.run(pair.full)
        assertHandoff(pair)
        assert.strictEqual(pair.empty.memory.flag, "W1N1")
        assert.strictEqual(pair.empty.memory.resource, RESOURCE_GHODIUM)
        assert.strictEqual(pair.empty.memory.city, "W7N70")
        assert.strictEqual(pair.full.memory.flag, null)
        assert.strictEqual(pair.full.memory.resource, null)
        assert.strictEqual(pair.full.memory.juicer, false)
    })
})
